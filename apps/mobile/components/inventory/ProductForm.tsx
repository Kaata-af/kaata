import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type TextInputInstance,
} from "react-native";
import { colors } from "../../lib/colors";
import {
  amountLabelWithCurrency,
  getCurrentCurrencyCode,
  getEnabledCurrencies,
  hasCurrencyChoice,
} from "../../lib/currency";
import { editText } from "../../lib/edit-text";
import { t } from "../../lib/i18n";
import { inventoryCopy } from "../../lib/inventory-copy";
import {
  formatQuantity,
  parseQuantity,
  type Product,
  type ProductInput,
} from "../../lib/inventory-model";
import { unitSuggestions } from "../../lib/inventory-units";
import { parsePrice, productSuggestions, stockProblem } from "../../lib/inventory-view";
import { sameProductCode } from "../../lib/product-barcode";
import { countOf, say } from "../../lib/stock-text";
import { radius, space, TOUCH_MIN, typography } from "../../lib/tokens";
import { transactionCopy } from "../../lib/transaction-copy";
import { ConfirmDialog } from "../ConfirmDialog";
import { CurrencySelector } from "../CurrencySelector";
import { EntrySaveBar } from "../EntrySaveBar";
import { FormField, LTR_INPUT } from "../FormField";
import { priceInput, type Inventory } from "../InventoryControls";
import { SheetKeyboardAvoidingView, SheetScrollView } from "../PageSheet";
import { ProductBarcodeScanner } from "../ProductBarcodeScanner";
import { useProductPhotoEditor } from "../ProductPhoto";
import { ProtectedModal } from "../ProtectedModal";
import { ScreenHeader } from "../SettingsScreen";
import { useSheetMotionPreference } from "../SheetBackdrop";
import { SheetSurface } from "../SheetSurface";
import { useDraftDismissal } from "../useDraftDismissal";
import { Heading, p, useLocaleText } from "./parts";

type Extra = "opening" | "cost" | "sizes" | "sku" | "low" | "category";
const extras: readonly Extra[] = ["opening", "cost", "sizes", "sku", "low", "category"];
type Field = "name" | "price" | "unit" | "opening" | "cost" | "sku" | "low" | "category";
const tooLong = (value: string, most: number) => Array.from(value).length > most;
const amount = (milli?: number) => (milli ? formatQuantity(milli) : "");
/** The number pad opens over a form that stands still. */
const FIELD_STANDS_MS = 60;

/** Name, price, done. Everything else waits as a word that unfolds its field. */
export function ProductForm({
  inventory,
  original,
  currency: preferred,
  initialName,
  initialSku,
  offerSizes,
  close,
}: {
  inventory: Inventory;
  original?: Product;
  /** What a new product's price is in, unless somebody changes it here. */
  currency?: string;
  initialName?: string;
  initialSku?: string;
  /** The caller can go on to the sizes of the product that was just added. */
  offerSizes?: boolean;
  close: (saved?: ProductInput, id?: string, sizes?: boolean) => void;
}) {
  const { c, rtl, row, dir, locale } = useLocaleText();
  const copy = inventoryCopy[locale];
  const reduced = useSheetMotionPreference();
  // Saved against the product as it was opened. If another phone changed it meanwhile,
  // that is said instead of overwriting it.
  const [base] = useState(original);
  const [initial] = useState(() => ({
    name: original?.name ?? initialName ?? "",
    price: priceInput(original?.price_minor ?? 0),
    unit: original?.unit ?? unitSuggestions[locale].at(-1)!,
    currency: original?.currency ?? preferred ?? getCurrentCurrencyCode(),
    opening: "",
    cost: priceInput(original?.cost_minor ?? 0),
    sku: original?.sku ?? initialSku ?? "",
    low: amount(original?.low_milli),
    category: original?.category ?? "",
    sizes: false,
  }));
  const [form, setForm] = useState(initial);
  const [open, setOpen] = useState<ReadonlySet<Extra>>(
    () => new Set(extras.filter((extra) => !!initial[extra])),
  );
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const photo = useProductPhotoEditor(inventory, base?.id, saving || replacing);
  const busy = saving || photo.busy;
  const dirty = !!photo.draft || JSON.stringify(form) !== JSON.stringify(initial);
  const { sheet, dismiss, dialog } = useDraftDismissal(dirty, busy, () => close());

  const [currencies, setCurrencies] = useState<string[]>([]);
  useEffect(() => {
    if (!inventory.vaultId) return;
    let live = true;
    void getEnabledCurrencies(inventory.vaultId)
      .then((values) => live && setCurrencies(values))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [inventory.vaultId]);
  const allowed = [...new Set([initial.currency, ...currencies])];
  const choice = hasCurrencyChoice(form.currency, allowed);

  const duplicate = useMemo(
    () =>
      !!form.sku.trim() &&
      inventory.products.some(
        (item) => item.id !== base?.id && sameProductCode(item.sku, form.sku),
      ),
    [inventory.products, form.sku, base?.id],
  );
  const write = (key: Field, value: string) => {
    setProblem("");
    setErrors((old) => ({ ...old, [key]: undefined }));
    setForm((old) => ({ ...old, [key]: value }));
  };
  const field = (key: Field) => ({
    ref: (node: TextInputInstance | null) => {
      fields.current[key] = node;
    },
    value: form[key],
    error: errors[key],
    editable: !busy,
    onChangeText: (value: string) => write(key, value),
  });

  // A word that was tapped is there to be filled in, so its field opens at once.
  const fields = useRef<Partial<Record<Field, TextInputInstance | null>>>({});
  const [asked, setAsked] = useState<Field>();
  useEffect(() => {
    if (!asked) return;
    const timer = setTimeout(() => {
      fields.current[asked]?.focus();
      setAsked(undefined);
    }, FIELD_STANDS_MS);
    return () => clearTimeout(timer);
  }, [asked]);
  const unfold = (extra: Extra) => {
    if (extra === "sizes") {
      setForm((old) => ({ ...old, sizes: !old.sizes }));
      return;
    }
    setOpen((old) => new Set(old).add(extra));
    setAsked(extra);
  };

  // Nothing is ever converted. A price that was saved in the old currency goes, and
  // comes back with it. A price somebody just typed is what they mean.
  const switchCurrency = (currency: string) =>
    setForm((old) => {
      const move = (key: "price" | "cost") =>
        currency === initial.currency
          ? old[key] || initial[key]
          : old[key] === initial[key]
            ? ""
            : old[key];
      return { ...old, currency, price: move("price"), cost: move("cost") };
    });
  const switcher = (codeOnly: boolean) =>
    choice ? (
      <CurrencySelector
        compact
        codeOnly={codeOnly}
        value={form.currency}
        disabled={busy}
        allowedCurrencies={allowed}
        onOpen={Keyboard.dismiss}
        onChange={switchCurrency}
      />
    ) : undefined;
  const per = (label: string) =>
    form.unit.trim() ? `${label} · ${say(locale, "per", { unit: form.unit.trim() })}` : label;
  const counted = (label: string) => (form.unit.trim() ? `${label} · ${form.unit.trim()}` : label);

  const save = async () => {
    if (saving || photo.busy || duplicate || !inventory.canManage) return;
    const name = form.name.trim(),
      unit = form.unit.trim(),
      sku = form.sku.trim(),
      category = form.category.trim();
    const price_minor = parsePrice(form.price),
      cost_minor = parsePrice(form.cost),
      opening = parseQuantity(form.opening.trim() || "0"),
      low_milli = parseQuantity(form.low.trim() || "0");
    const wrong: typeof errors = {
      name: !name || tooLong(name, 100) ? copy.invalidProduct : undefined,
      unit: !unit || tooLong(unit, 20) ? copy.invalidProduct : undefined,
      sku: tooLong(sku, 50) ? copy.invalidProduct : undefined,
      category: tooLong(category, 60) ? copy.invalidProduct : undefined,
      price: price_minor === null ? copy.invalidPrice : undefined,
      cost: cost_minor === null ? copy.invalidPrice : undefined,
      opening: opening === null ? copy.invalidQty : undefined,
      low: low_milli === null ? copy.invalidQty : undefined,
    };
    setErrors(wrong);
    if (
      Object.values(wrong).some(Boolean) ||
      price_minor === null ||
      cost_minor === null ||
      opening === null ||
      low_milli === null
    )
      return;
    const input: ProductInput = {
      name,
      unit,
      category,
      sku,
      currency: form.currency,
      // The first count stays as it was. Later ones are corrections.
      opening_milli: base ? base.opening_milli : opening,
      low_milli,
      price_minor,
      cost_minor,
      archived: base?.archived ?? false,
      ...(base?.sizes && {
        // A carton's own price belongs to the old currency too. Without one it is worked
        // out from the new price.
        sizes:
          form.currency === base.currency
            ? base.sizes
            : base.sizes.map(({ price_minor: _, ...size }) => size),
      }),
    };
    setSaving(true);
    setProblem("");
    try {
      const id = await inventory.saveProduct(input, base, photo.draft);
      close(input, id, form.sizes);
    } catch (error) {
      setSaving(false);
      setProblem(
        (error as { code?: string } | null)?.code === "changed"
          ? editText("changedSince")
          : copy.saveFailed,
      );
    }
  };

  // They keep their places while one is chosen.
  const [units] = useState(() =>
    [
      ...new Set([
        initial.unit,
        ...productSuggestions(inventory.products, "unit", ""),
        ...[...unitSuggestions[locale]].reverse(),
      ]),
    ]
      .filter(Boolean)
      .slice(0, 5),
  );
  const [ownUnit, setOwnUnit] = useState(false);
  const categories = useMemo(
    () =>
      open.has("category") ? productSuggestions(inventory.products, "category", form.category) : [],
    [open, inventory.products, form.category],
  );
  const lowMilli = parseQuantity(form.low.trim() || "0");
  const inputs: Record<Exclude<Extra, "sizes">, ReactNode> = {
    opening: (
      <FormField
        label={counted(c.stockNow)}
        {...field("opening")}
        keyboardType="decimal-pad"
        calculatorPrecision={3}
        selectTextOnFocus
        placeholder="0"
        style={LTR_INPUT}
      />
    ),
    cost: (
      <FormField
        label={amountLabelWithCurrency(per(c.purchaseCost), form.currency)}
        {...field("cost")}
        keyboardType="decimal-pad"
        calculatorAccessory={switcher(true)}
        selectTextOnFocus
        placeholder="0"
        style={LTR_INPUT}
      />
    ),
    sku: (
      <FormField
        label={c.barcode}
        {...field("sku")}
        error={duplicate ? copy.duplicate : errors.sku}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={100}
        style={LTR_INPUT}
        accessory={
          <ProductBarcodeScanner
            disabled={busy || !inventory.canManage}
            onScan={(code) => write("sku", code)}
          />
        }
      />
    ),
    low: (
      <FormField
        label={counted(c.warnLow)}
        {...field("low")}
        keyboardType="decimal-pad"
        calculatorPrecision={3}
        selectTextOnFocus
        placeholder="0"
        style={LTR_INPUT}
        hint={
          lowMilli && form.unit.trim()
            ? say(locale, "lowAt", { count: countOf(locale, form.unit.trim(), lowMilli) })
            : undefined
        }
      />
    ),
    category: (
      <>
        <FormField label={c.category} {...field("category")} maxLength={120} />
        {categories.length > 0 && (
          <View style={[s.chips, row, s.below]}>
            {categories.map((value) => (
              <Chip
                key={value}
                label={value}
                disabled={busy}
                onPress={() => write("category", value)}
              />
            ))}
          </View>
        )}
      </>
    ),
  };
  const label: Record<Extra, string> = {
    opening: c.stockNow,
    cost: c.purchaseCost,
    sizes: c.cartonPiece,
    sku: c.barcode,
    low: c.warnLow,
    category: c.category,
  };
  const waiting = extras.filter((extra) =>
    extra === "sizes" ? !base && offerSizes : !open.has(extra) && !(base && extra === "opening"),
  );
  return (
    <ProtectedModal
      sheet={replacing ? "locked" : sheet}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={dismiss}
    >
      <SheetSurface fullScreen style={p.page}>
        <ScreenHeader
          title={base ? copy.edit : c.addProduct}
          isRTL={rtl}
          onBack={dismiss}
          backDisabled={busy}
        />
        {/* No saveAction: the number pad says "Done", not "Add product". */}
        <SheetKeyboardAvoidingView
          style={p.grow}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <SheetScrollView
            style={p.grow}
            contentContainerStyle={s.content}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            <View style={[s.first, row]}>
              <View style={p.grow}>
                <FormField label={c.name} {...field("name")} maxLength={200} />
              </View>
              {photo.tile}
            </View>
            {photo.notice}
            <FormField
              label={
                choice
                  ? per(c.sellingPrice)
                  : amountLabelWithCurrency(per(c.sellingPrice), form.currency)
              }
              {...field("price")}
              keyboardType="decimal-pad"
              selectTextOnFocus
              placeholder="0"
              hint={
                form.currency !== initial.currency && !form.price ? copy.currencyHint : undefined
              }
              style={[LTR_INPUT, s.price]}
              trailing={switcher(false)}
              calculatorAccessory={switcher(true)}
            />
            {!base && (
              <>
                <View accessibilityRole="radiogroup" style={[s.chips, row, s.below]}>
                  {units.map((value) => (
                    <Chip
                      key={value}
                      radio
                      label={value}
                      chosen={!ownUnit && value === form.unit}
                      disabled={busy}
                      onPress={() => {
                        setOwnUnit(false);
                        write("unit", value);
                      }}
                    />
                  ))}
                  <Chip
                    radio
                    icon={ownUnit ? undefined : "add"}
                    label={c.otherUnit}
                    chosen={ownUnit}
                    disabled={busy}
                    onPress={() => {
                      if (ownUnit) return;
                      setOwnUnit(true);
                      write("unit", "");
                      setAsked("unit");
                    }}
                  />
                </View>
                {ownUnit && (
                  <FormField
                    label={c.otherUnit}
                    {...field("unit")}
                    placeholder={copy.unitHint}
                    maxLength={40}
                  />
                )}
              </>
            )}
            {extras.map(
              (extra) =>
                extra !== "sizes" &&
                open.has(extra) &&
                !(base && extra === "opening") && <View key={extra}>{inputs[extra]}</View>,
            )}
            {waiting.length > 0 && (
              <>
                <Heading title={c.ifYouLike} />
                <View style={[s.chips, row]}>
                  {waiting.map((extra) => (
                    <Chip
                      key={extra}
                      icon={extra === "sizes" && form.sizes ? "checkmark" : "add"}
                      label={label[extra]}
                      chosen={extra === "sizes" && form.sizes}
                      disabled={busy}
                      onPress={() => unfold(extra)}
                    />
                  ))}
                </View>
                {form.sizes && <Text style={[p.hint, dir, s.next]}>{c.sizesNext}</Text>}
              </>
            )}
          </SheetScrollView>
          <EntrySaveBar
            action={{
              label: form.sizes ? c.saveAndGoOn : c.save,
              loading: saving,
              disabled:
                busy ||
                duplicate ||
                !form.name.trim() ||
                !form.unit.trim() ||
                !inventory.canManage ||
                (!!base && !stockProblem(base) && !dirty),
              onPress: () => {
                Keyboard.dismiss();
                // Only a change the server refused can go over somebody else's.
                if (base && stockProblem(base)) setReplacing(true);
                else void save();
              },
            }}
          >
            {!!problem && (
              <Text accessibilityLiveRegion="polite" style={[p.attention, dir]}>
                {problem}
              </Text>
            )}
          </EntrySaveBar>
        </SheetKeyboardAvoidingView>
        {dialog}
        <ConfirmDialog
          visible={replacing}
          title={transactionCopy[locale].replaceTitle}
          description={transactionCopy[locale].replaceBody}
          confirmLabel={t("entry.save")}
          onCancel={() => setReplacing(false)}
          onConfirm={() => {
            setReplacing(false);
            void save();
          }}
        />
      </SheetSurface>
    </ProtectedModal>
  );
}

function Chip({
  label,
  icon,
  chosen,
  radio,
  disabled,
  onPress,
}: {
  label: string;
  icon?: "add" | "checkmark";
  chosen?: boolean;
  radio?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { row } = useLocaleText();
  return (
    <Pressable
      accessibilityRole={radio ? "radio" : "button"}
      accessibilityState={radio ? { checked: !!chosen, disabled } : { selected: chosen, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.chip, row, chosen && s.chosen, pressed && p.pressed]}
    >
      {icon && (
        <Ionicons
          name={icon}
          size={16}
          color={chosen ? colors.textEmphasis : colors.textSubtle}
          accessible={false}
        />
      )}
      <Text style={[p.body, chosen && s.chosenText]}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  content: { padding: space.lg, paddingBottom: space.xl },
  first: { alignItems: "flex-start", gap: space.md },
  price: { ...typography.heading, fontFamily: typography.numRow.fontFamily, minHeight: 56 },
  chips: { flexWrap: "wrap", gap: space.sm },
  below: { marginTop: -space.sm, marginBottom: space.xl },
  chip: {
    minHeight: TOUCH_MIN - 4,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  chosen: { borderColor: colors.textEmphasis, borderWidth: 1.5 },
  chosenText: { fontFamily: typography.labelBold.fontFamily, color: colors.textEmphasis },
  next: { marginTop: space.md },
});
