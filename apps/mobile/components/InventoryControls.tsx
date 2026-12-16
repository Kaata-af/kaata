import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { colors } from "../lib/colors";
import { getCurrentCurrencyCode, getEnabledCurrencies } from "../lib/currency";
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
import { parsePrice, stockLevel, stockProblem } from "../lib/inventory-view";
import { fromMinorUnits } from "../lib/money";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { CurrencySelector } from "./CurrencySelector";
import { FormField, LTR_INPUT } from "./FormField";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";

export type Inventory = ReturnType<typeof useInventory>;
export const units = (product: Product, milli = product.on_hand_milli) =>
  ltrIsolate(formatQuantity(milli)) + " " + product.unit;
export const priceInput = (minor: number) => (minor ? String(fromMinorUnits(minor)) : "");

export function ProductSearch({ value, set }: { value: string; set: (text: string) => void }) {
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
    </View>
  );
}

export function ProductLabel({ product, online }: { product: Product; online: boolean }) {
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
      <View style={s.grow}>
        <Text style={[s.title, dir]}>{product.name}</Text>
        {!!meta && (
          <Text style={[s.hint, dir]} numberOfLines={2}>
            {meta}
          </Text>
        )}
        {stockProblem(product) ? (
          <Text style={[s.hint, dir, s.warn]}>{tx.review}</Text>
        ) : product.status === "pending" && online ? (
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
  close,
}: {
  inventory: Inventory;
  original?: Product;
  currency?: string;
  close: (saved?: ProductInput) => void;
}) {
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const copy = inventoryCopy[getLocale()];
  const tx = transactionCopy[getLocale()];
  const reduced = useSheetMotionPreference();
  const [initial] = useState(() => ({
    name: original?.name ?? "",
    category: original?.category ?? "",
    sku: original?.sku ?? "",
    unit: original?.unit ?? copy.piece,
    opening: formatQuantity(original?.opening_milli ?? 0),
    low: formatQuantity(original?.low_milli ?? 0),
    currency: original?.currency ?? currency ?? getCurrentCurrencyCode(),
    price: priceInput(original?.price_minor ?? 0),
    cost: priceInput(original?.cost_minor ?? 0),
  }));
  const [form, setForm] = useState(initial);
  const [currencies, setCurrencies] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [confirm, setConfirm] = useState<"leave" | "save" | null>(null);
  const dirty = Object.keys(initial).some(
    (key) => form[key as keyof typeof form] !== initial[key as keyof typeof initial],
  );
  const dismiss = () => {
    if (saving.current) return;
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
    if (!inventory.canManage || saving.current) return;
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
    if (
      sku &&
      inventory.products.some(
        (item) => item.id !== original?.id && item.sku.toLowerCase() === sku.toLowerCase(),
      )
    )
      return setError(copy.duplicate);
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
      await inventory.saveProduct(input, original);
      close(input);
    } catch {
      setError(copy.saveFailed);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  return (
    <ProtectedModal visible animationType={reduced ? "none" : "slide"} onRequestClose={dismiss}>
      <SafeAreaView style={s.page}>
        <ScreenHeader
          title={original ? copy.edit : copy.create}
          isRTL={rtl}
          onBack={dismiss}
          backDisabled={busy}
        />
        <KeyboardAvoidingView
          style={s.grow}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.form}>
            <FormField label={copy.name} required {...bind("name")} maxLength={200} />
            <View style={[s.pair, rowDir(rtl)]}>
              <View style={s.grow}>
                <FormField
                  label={copy.sku}
                  {...bind("sku")}
                  autoCapitalize="characters"
                  maxLength={100}
                />
              </View>
              <View style={s.grow}>
                <FormField
                  label={copy.unit}
                  required
                  {...bind("unit")}
                  maxLength={40}
                  selectTextOnFocus
                  placeholder={copy.unitHint}
                  editable={!busy && !original}
                />
              </View>
            </View>
            <FormField label={tx.category} {...bind("category")} maxLength={120} />
            <View style={[s.pair, rowDir(rtl)]}>
              <View style={s.grow}>
                <FormField
                  label={copy.opening}
                  {...bind("opening")}
                  placeholder="0"
                  selectTextOnFocus
                  style={LTR_INPUT}
                  keyboardType="decimal-pad"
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
                />
              </View>
            </View>
            <Text style={[s.hint, dir]}>{copy.openingHint}</Text>
            <View style={[s.line, s.priceRow, rowDir(rtl)]}>
              <Text style={[s.title, s.grow, dir]}>{copy.prices}</Text>
              <View style={s.currency}>
                <CurrencySelector
                  value={form.currency}
                  disabled={busy}
                  allowedCurrencies={[...new Set([initial.currency, ...currencies])]}
                  onOpen={Keyboard.dismiss}
                  onChange={(value) => {
                    if (value !== form.currency)
                      setForm((prev) => ({ ...prev, currency: value, price: "", cost: "" }));
                  }}
                />
              </View>
            </View>
            {initial.currency !== form.currency && (
              <Text style={[s.hint, dir, s.gap]}>{copy.currencyHint}</Text>
            )}
            <View style={[s.pair, rowDir(rtl)]}>
              <View style={s.grow}>
                <FormField
                  label={copy.salePrice}
                  {...bind("price")}
                  style={LTR_INPUT}
                  keyboardType="decimal-pad"
                  placeholder="0"
                />
              </View>
              <View style={s.grow}>
                <FormField
                  label={copy.costPrice}
                  {...bind("cost")}
                  style={LTR_INPUT}
                  keyboardType="decimal-pad"
                  placeholder="0"
                />
              </View>
            </View>
          </ScrollView>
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
              loading={busy}
              disabled={!inventory.canManage || (!!original && !stockProblem(original) && !dirty)}
              onPress={() => {
                Keyboard.dismiss();
                if (original?.server) setConfirm("save");
                else void submit();
              }}
            />
          </View>
        </KeyboardAvoidingView>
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
      </SafeAreaView>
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
