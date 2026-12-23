import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { colors } from "../lib/colors";
import {
  amountLabelWithCurrency,
  getCurrentCurrencyCode,
  getEnabledCurrencies,
  hasCurrencyChoice,
} from "../lib/currency";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import type { useInventory } from "../lib/inventory";
import { inventoryCopy } from "../lib/inventory-copy";
import {
  formatQuantity,
  parseQuantity,
  type Product,
  type ProductInput,
} from "../lib/inventory-model";
import { parsePrice, productSuggestions, stockLevel, stockProblem } from "../lib/inventory-view";
import { fromMinorUnits } from "../lib/money";
import { sameProductCode } from "../lib/product-barcode";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { CurrencySelector } from "./CurrencySelector";
import { FormField, LTR_INPUT } from "./FormField";
import { ProductBarcodeScanner } from "./ProductBarcodeScanner";
import { ProductThumbnail, useProductPhotoEditor } from "./ProductPhoto";
import { SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";

export type Inventory = ReturnType<typeof useInventory>;
export const units = (product: Product, milli = product.on_hand_milli) =>
  ltrIsolate(formatQuantity(milli)) + " " + product.unit;
export const priceInput = (minor: number) => (minor ? String(fromMinorUnits(minor)) : "");

export function ProductSearch({
  value,
  set,
  scan,
}: {
  value: string;
  set: (text: string) => void;
  scan?: (value: string) => void;
}) {
  const rtl = useIsRTL();
  const copy = inventoryCopy[getLocale()];
  return (
    <View style={[s.search, rowDir(rtl)]}>
      <Ionicons name="search-outline" size={20} color={colors.textSubtle} />
      <TextInput
        style={[s.grow, s.body, textDir(rtl)]}
        value={value}
        onChangeText={set}
        placeholder={copy.search}
        accessibilityLabel={copy.search}
        placeholderTextColor={colors.textSubtle}
        autoCorrect={false}
        returnKeyType="search"
      />
      {!!value && (
        <Pressable
          onPress={() => set("")}
          accessibilityRole="button"
          accessibilityLabel={transactionCopy[getLocale()].reset}
          style={s.clear}
        >
          <Ionicons name="close-circle" size={20} color={colors.textSubtle} />
        </Pressable>
      )}
      {scan && <ProductBarcodeScanner onScan={scan} />}
    </View>
  );
}

export function ProductLabel({ product, inventory }: { product: Product; inventory?: Inventory }) {
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const copy = inventoryCopy[getLocale()];
  const tx = transactionCopy[getLocale()];
  const meta = [product.sku, product.category].filter(Boolean).join(" · ");
  const level = stockLevel(product);
  const color =
    level === "archived"
      ? colors.textSubtle
      : level === "onHand"
        ? colors.collectText
        : colors.payText;
  return (
    <View style={[s.grow, s.line, rowDir(rtl)]}>
      {inventory && <ProductThumbnail inventory={inventory} id={product.id} />}
      <View style={s.grow}>
        <Text style={[s.title, dir]}>{product.name}</Text>
        {!!meta && (
          <Text style={[s.hint, dir]} numberOfLines={2}>
            {meta}
          </Text>
        )}
        {stockProblem(product) ? (
          <Text style={[s.hint, dir, s.warn]}>{tx.review}</Text>
        ) : product.status === "pending" && inventory?.onlineAccount ? (
          <Text style={[s.hint, dir]}>{tx.pending}</Text>
        ) : null}
      </View>
      <View style={s.stock}>
        <Text style={[s.title, textDir(!rtl), { color }]}>{units(product)}</Text>
        <Text style={[s.hint, textDir(!rtl), { color }]}>{copy[level]}</Text>
      </View>
    </View>
  );
}

export function ProductEditor({
  inventory,
  original,
  currency,
  initialName,
  initialSku,
  close,
}: {
  inventory: Inventory;
  original?: Product;
  currency?: string;
  initialName?: string;
  initialSku?: string;
  close: (saved?: ProductInput, id?: string) => void;
}) {
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const copy = inventoryCopy[getLocale()];
  const tx = transactionCopy[getLocale()];
  const reduced = useSheetMotionPreference();
  const [initial] = useState(() => ({
    name: original?.name ?? initialName ?? "",
    category: original?.category ?? "",
    sku: original?.sku ?? initialSku ?? "",
    unit: original?.unit ?? copy.piece,
    opening: formatQuantity(original?.opening_milli ?? 0),
    low: formatQuantity(original?.low_milli ?? 0),
    currency: original?.currency ?? currency ?? getCurrentCurrencyCode(),
    price: priceInput(original?.price_minor ?? 0),
    cost: priceInput(original?.cost_minor ?? 0),
  }));
  const [form, setForm] = useState(initial);
  const [field, setField] = useState<"category" | "unit" | null>(null);
  const suggestions = useMemo(() => {
    if (!field) return [];
    const current = form[field];
    const isDefault = field === "unit" && current === copy.piece;
    return productSuggestions(inventory.products, field, isDefault ? "" : current).filter(
      (value) => value !== current,
    );
  }, [field, form.category, form.unit, copy.piece, inventory.products]);
  const [currencies, setCurrencies] = useState<string[]>([]);
  const currencyChoices = [...new Set([initial.currency, ...currencies])];
  const canChooseCurrency = hasCurrencyChoice(form.currency, currencyChoices);
  const [error, setError] = useState("");
  const [submitting, setBusy] = useState(false);
  const saving = useRef(false);
  const [confirm, setConfirm] = useState<"leave" | "save" | null>(null);
  const photo = useProductPhotoEditor(inventory, original?.id, submitting || !!confirm);
  const busy = submitting || photo.busy;
  const duplicate = useMemo(
    () =>
      !!form.sku.trim() &&
      inventory.products.some(
        (item) => item.id !== original?.id && sameProductCode(item.sku, form.sku),
      ),
    [inventory.products, form.sku, original?.id],
  );
  const dirty =
    !!photo.draft ||
    Object.keys(initial).some(
      (key) => form[key as keyof typeof form] !== initial[key as keyof typeof initial],
    );
  const dismiss = () => {
    if (saving.current || photo.busy) return;
    if (!dirty) close();
    else {
      Keyboard.dismiss();
      setConfirm("leave");
    }
  };
  useEffect(() => {
    if (!inventory.vaultId) return;
    let active = true;
    void getEnabledCurrencies(inventory.vaultId)
      .then((values) => {
        if (active) setCurrencies(values);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [inventory.vaultId]);
  const bind = (key: keyof typeof form) => ({
    value: form[key],
    editable: !busy,
    onChangeText: (value: string) => {
      setError("");
      setForm((current) => ({ ...current, [key]: value }));
    },
  });
  const submit = async () => {
    if (!inventory.canManage || saving.current || photo.busy || duplicate) return;
    const name = form.name.trim(),
      unit = form.unit.trim(),
      sku = form.sku.trim(),
      category = form.category.trim();
    if (
      !name ||
      !unit ||
      Array.from(name).length > 100 ||
      Array.from(sku).length > 50 ||
      Array.from(category).length > 60 ||
      Array.from(unit).length > 20
    )
      return setError(copy.invalidProduct);
    const opening = parseQuantity(form.opening.trim() || "0"),
      low = parseQuantity(form.low.trim() || "0");
    if (opening === null || low === null) return setError(copy.invalidQty);
    const price = parsePrice(form.price),
      cost = parsePrice(form.cost);
    if (price === null || cost === null) return setError(copy.invalidPrice);
    const input = {
      name,
      unit,
      category,
      sku,
      currency: form.currency,
      opening_milli: opening,
      low_milli: low,
      price_minor: price,
      cost_minor: cost,
      archived: original?.archived ?? false,
    };
    saving.current = true;
    setBusy(true);
    try {
      const id = await inventory.saveProduct(input, original, photo.draft);
      close(input, id);
    } catch {
      setError(copy.saveFailed);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  return (
    <ProtectedModal
      sheet={busy || confirm ? "locked" : dirty ? "guarded" : "dismissible"}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={dismiss}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader
          title={original ? copy.edit : copy.create}
          isRTL={rtl}
          onBack={dismiss}
          backDisabled={busy}
        />
        <SheetKeyboardAvoidingView
          style={s.grow}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <SheetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.form}>
            {photo.controls}
            <FormField label={copy.name} required {...bind("name")} maxLength={200} />
            <FormField
              label={copy.sku}
              {...bind("sku")}
              autoCapitalize="characters"
              autoCorrect={false}
              error={duplicate ? copy.duplicate : undefined}
              maxLength={100}
              style={LTR_INPUT}
              accessory={
                <ProductBarcodeScanner
                  disabled={busy || !inventory.canManage}
                  onScan={(code) => {
                    if (saving.current || !inventory.canManage) return;
                    bind("sku").onChangeText(code);
                  }}
                />
              }
            />
            <View style={[s.pair, rowDir(rtl)]}>
              <View style={s.grow}>
                <FormField
                  label={tx.category}
                  {...bind("category")}
                  maxLength={120}
                  onFocus={() => setField("category")}
                  onBlur={() => setField(null)}
                />
              </View>
              <View style={s.grow}>
                <FormField
                  label={copy.unit}
                  required
                  {...bind("unit")}
                  onFocus={() => setField("unit")}
                  onBlur={() => setField(null)}
                  maxLength={40}
                  selectTextOnFocus
                  placeholder={copy.unitHint}
                  editable={!busy && !original}
                />
              </View>
            </View>
            {field && suggestions.length > 0 && (
              <View style={[s.suggestions, rowDir(rtl)]}>
                {suggestions.map((value) => (
                  <Pressable
                    key={value}
                    accessibilityRole="button"
                    disabled={busy}
                    style={({ pressed }) => [s.suggestion, pressed && s.pressed]}
                    onPress={() => {
                      bind(field).onChangeText(value);
                      Keyboard.dismiss();
                    }}
                  >
                    <Text numberOfLines={1} style={[s.body, dir]}>
                      {value}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
            <View style={[s.pair, rowDir(rtl)]}>
              <View style={s.grow}>
                <FormField
                  label={copy.opening}
                  {...bind("opening")}
                  placeholder="0"
                  selectTextOnFocus
                  style={LTR_INPUT}
                  keyboardType="decimal-pad"
                  calculatorPrecision={3}
                  editable={!busy && !original}
                />
              </View>
              <View style={s.grow}>
                <FormField
                  label={copy.lowLevel}
                  {...bind("low")}
                  placeholder="0"
                  selectTextOnFocus
                  style={LTR_INPUT}
                  keyboardType="decimal-pad"
                  calculatorPrecision={3}
                />
              </View>
            </View>
            <Text style={[s.hint, dir]}>{copy.openingHint}</Text>
            <View style={[s.line, s.priceRow, rowDir(rtl)]}>
              <Text style={[s.title, s.grow, dir]}>{copy.prices}</Text>
              {canChooseCurrency ? (
                <View style={s.currency}>
                  <CurrencySelector
                    value={form.currency}
                    disabled={busy}
                    allowedCurrencies={currencyChoices}
                    onOpen={Keyboard.dismiss}
                    onChange={(value) => {
                      if (value !== form.currency)
                        setForm((prev) => ({ ...prev, currency: value, price: "", cost: "" }));
                    }}
                  />
                </View>
              ) : null}
            </View>
            {initial.currency !== form.currency && (
              <Text style={[s.hint, dir, s.gap]}>{copy.currencyHint}</Text>
            )}
            <View style={[s.pair, rowDir(rtl)]}>
              <View style={s.grow}>
                <FormField
                  label={
                    canChooseCurrency
                      ? copy.salePrice
                      : amountLabelWithCurrency(copy.salePrice, form.currency)
                  }
                  {...bind("price")}
                  style={LTR_INPUT}
                  keyboardType="decimal-pad"
                  placeholder="0"
                />
              </View>
              <View style={s.grow}>
                <FormField
                  label={
                    canChooseCurrency
                      ? copy.costPrice
                      : amountLabelWithCurrency(copy.costPrice, form.currency)
                  }
                  {...bind("cost")}
                  style={LTR_INPUT}
                  keyboardType="decimal-pad"
                  placeholder="0"
                />
              </View>
            </View>
          </SheetScrollView>
          <View style={s.footer}>
            {!!error && (
              <Text style={[s.warn, dir]} accessibilityLiveRegion="polite">
                {error}
              </Text>
            )}
            <Button
              fullWidth
              size="hero"
              label={original ? t("entry.saveChanges") : copy.create}
              loading={submitting}
              disabled={
                busy ||
                duplicate ||
                !inventory.canManage ||
                (!!original && !stockProblem(original) && !dirty)
              }
              onPress={() => {
                Keyboard.dismiss();
                if (original?.server) setConfirm("save");
                else void submit();
              }}
            />
          </View>
        </SheetKeyboardAvoidingView>
        <ConfirmDialog
          visible={!!confirm}
          destructive={confirm === "leave"}
          title={confirm === "save" ? tx.replaceTitle : tx.draftTitle}
          description={confirm === "save" ? tx.replaceBody : tx.draftBody}
          confirmLabel={confirm === "save" ? t("entry.save") : t("credit.discard")}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const action = confirm;
            setConfirm(null);
            if (action === "save") void submit();
            else if (action === "leave") close();
          }}
        />
      </SheetSurface>
    </ProtectedModal>
  );
}

export const inventoryStyles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  grow: { flex: 1, minWidth: 0 },
  form: { padding: space.lg },
  footer: {
    padding: space.lg,
    gap: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  search: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
  },
  clear: { width: TOUCH_MIN, minHeight: TOUCH_MIN, alignItems: "center", justifyContent: "center" },
  line: { alignItems: "center", gap: space.md },
  pair: { alignItems: "flex-start", gap: space.md },
  suggestions: { flexWrap: "wrap", gap: space.xs, marginTop: -space.md, marginBottom: space.md },
  suggestion: {
    maxWidth: "100%",
    minHeight: TOUCH_MIN,
    justifyContent: "center",
    paddingHorizontal: space.md,
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
  },
  stock: { maxWidth: "45%" },
  currency: { width: 108 },
  priceRow: { marginTop: space.xl, marginBottom: space.lg },
  gap: { marginBottom: space.md },
  title: { ...typography.labelBold, color: colors.textEmphasis },
  body: { ...typography.body, color: colors.textDefault },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  warn: { ...typography.bodySm, color: colors.payText },
  surface: {
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    padding: space.md,
    gap: space.sm,
  },
  banner: {
    backgroundColor: colors.payBg,
    borderRadius: radius.md,
    padding: space.md,
    gap: space.sm,
  },
  row: {
    alignItems: "center",
    gap: space.sm,
    minHeight: TOUCH_MIN,
    paddingVertical: space.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  pressed: { opacity: 0.55 },
});
const s = inventoryStyles;
