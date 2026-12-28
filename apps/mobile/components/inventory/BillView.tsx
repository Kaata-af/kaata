import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { colors } from "../../lib/colors";
import { amountLabelWithCurrency, getCurrencyLabel } from "../../lib/currency";
import { parseQuantity } from "../../lib/inventory-model";
import type { InventorySize } from "../../lib/inventory-units";
import { countOf, moneyText } from "../../lib/stock-text";
import { radius, space, TOUCH_MIN, typography } from "../../lib/tokens";
import type { Paid } from "../../lib/use-sale";
import { Button } from "../Button";
import { EntrySaveBar } from "../EntrySaveBar";
import { FormField, LTR_INPUT } from "../FormField";
import { SheetScrollView } from "../PageSheet";
import { ScreenHeader } from "../SettingsScreen";
import { IconButton, p, Stepper, useLocaleText, type IconName } from "./parts";

export type BillLine = {
  key: string;
  name: string;
  unit: string;
  /** Only a product with several sizes has a choice. Largest first. */
  sizes?: readonly Pick<InventorySize, "id" | "name">[];
  sizeId?: string;
  /** Sold by the piece, so there is no half of it. */
  whole?: boolean;
  quantity: string;
  price: string;
  priceMinor: number;
  totalMinor: number | null;
  /** Said in amber on the line. It never stops the sale. */
  warning?: string;
  /** Under an open line, such as its price in another currency. */
  hint?: string;
  /** A line without a product has a name of its own. */
  ownName?: string;
};
export type { Paid };

/** The bill reads like paper. A tap opens one line to change it, and the three
 *  buttons below say what happened with the money, so nothing else is asked. */
export function BillView({
  lines,
  open,
  onOpen,
  currency,
  totalMinor,
  discountMinor,
  problem,
  saving,
  head,
  children,
  currencySwitch,
  discountOpen,
  onBack,
  onEmpty,
  onAnother,
  onAmountOnly,
  onDiscount,
  onSize,
  onStep,
  onQuantity,
  onPrice,
  onName,
  onRemove,
  onPaid,
}: {
  lines: readonly BillLine[];
  open: string | null;
  onOpen: (key: string | null) => void;
  currency: string;
  totalMinor: number | null;
  discountMinor?: number | null;
  /** What has to be put right before the bill can be saved. */
  problem?: string;
  saving?: Paid;
  /** Who buys, and on which day. */
  head?: ReactNode;
  /** Under the lines: discount, exchange rate, number and note. */
  children?: ReactNode;
  /** Beside the price that is open. */
  currencySwitch?: ReactNode;
  discountOpen?: boolean;
  onBack: () => void;
  onEmpty?: () => void;
  onAnother: () => void;
  onAmountOnly: () => void;
  onDiscount: () => void;
  onSize: (key: string, sizeId: string) => void;
  onStep: (key: string, by: 1 | -1) => void;
  onQuantity: (key: string, value: string) => void;
  onPrice: (key: string, value: string) => void;
  onName?: (key: string, value: string) => void;
  onRemove: (key: string) => void;
  onPaid: (how: Paid) => void;
}) {
  const { c, rtl, row, dir } = useLocaleText();
  const total = totalMinor === null ? "—" : moneyText(totalMinor, getCurrencyLabel(currency));
  const busy = !!saving;
  return (
    <>
      <ScreenHeader
        title={c.billTitle}
        isRTL={rtl}
        onBack={onBack}
        backDisabled={busy}
        trailing={
          onEmpty && (
            <IconButton
              name="trash-outline"
              label={c.emptyBill}
              disabled={busy}
              onPress={onEmpty}
            />
          )
        }
      />
      <SheetScrollView
        style={p.grow}
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        pointerEvents={busy ? "none" : "auto"}
      >
        {head}
        {lines.map((line) => (
          <Line
            key={line.key}
            line={line}
            open={open === line.key}
            currency={currency}
            currencySwitch={currencySwitch}
            onToggle={() => onOpen(open === line.key ? null : line.key)}
            onSize={(id) => onSize(line.key, id)}
            onStep={(by) => onStep(line.key, by)}
            onQuantity={(value) => onQuantity(line.key, value)}
            onPrice={(value) => onPrice(line.key, value)}
            onName={onName && ((value) => onName(line.key, value))}
            onRemove={() => onRemove(line.key)}
          />
        ))}
        <View style={[s.adds, row]}>
          <Pill icon="add" label={c.addLine} onPress={onAnother} />
          <Pill icon="calculator-outline" label={c.amountLine} onPress={onAmountOnly} />
          <Pill
            icon="pricetag-outline"
            label={c.discount}
            expanded={discountOpen}
            onPress={onDiscount}
          />
        </View>
        {children}
      </SheetScrollView>
      <EntrySaveBar>
        {!!problem && (
          <Text accessibilityLiveRegion="polite" style={[p.attention, dir]}>
            {problem}
          </Text>
        )}
        <View style={[s.total, row]}>
          <View>
            <Text style={[p.title, dir]}>{c.total}</Text>
            {!!discountMinor && (
              <Text style={[p.hint, dir]}>{`${c.discount} ${moneyText(discountMinor)}`}</Text>
            )}
          </View>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={s.totalAmount}>
            {total}
          </Text>
        </View>
        <Button
          size="hero"
          fullWidth
          icon="cash-outline"
          label={c.cashTaken}
          loading={saving === "cash"}
          disabled={!lines.length || busy}
          onPress={() => onPaid("cash")}
        />
        <View style={[s.others, row]}>
          {(["account", "online"] as const).map((how) => (
            <View key={how} style={p.grow}>
              <Button
                variant="secondary"
                fullWidth
                label={how === "account" ? c.onAccount : c.onlineTaken}
                loading={saving === how}
                disabled={!lines.length || busy}
                onPress={() => onPaid(how)}
              />
            </View>
          ))}
        </View>
      </EntrySaveBar>
    </>
  );
}

/** A sheet has to stand still before the number pad can open over it. */
const SHEET_STANDS_MS = 320;

function Line({
  line,
  open,
  currency,
  currencySwitch,
  onToggle,
  onSize,
  onStep,
  onQuantity,
  onPrice,
  onName,
  onRemove,
}: {
  line: BillLine;
  open: boolean;
  currency: string;
  currencySwitch?: ReactNode;
  onToggle: () => void;
  onSize: (id: string) => void;
  onStep: (by: 1 | -1) => void;
  onQuantity: (value: string) => void;
  onPrice: (value: string) => void;
  onName?: (value: string) => void;
  onRemove: () => void;
}) {
  const { c, rtl, row, dir, locale } = useLocaleText();
  const unit = line.sizes?.find((size) => size.id === line.sizeId)?.name ?? line.unit;
  const milli = parseQuantity(line.quantity);
  const free = line.ownName !== undefined;
  const price = useRef<TextInputInstance>(null);
  // A line that is only an amount has one thing to fill in, so its number pad opens.
  const asks = open && free && !line.price;
  useEffect(() => {
    if (!asks) return;
    const timer = setTimeout(() => price.current?.focus(), SHEET_STANDS_MS);
    return () => clearTimeout(timer);
    // Only when the line opens. A price that somebody cleared must not ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const count = free ? bare(line.quantity) : milli ? countOf(locale, unit, milli) : "—";
  return (
    <View style={[s.line, open && s.lineOpen]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={({ pressed }) => [s.closed, row, pressed && p.pressed]}
      >
        <View style={p.grow}>
          <Text style={[p.title, dir]}>{line.name}</Text>
          {(!free || (milli !== 1000 && !!line.priceMinor)) && (
            <Text style={[p.hint, dir]}>
              {count + " × " + (line.priceMinor ? moneyText(line.priceMinor) : c.noPrice)}
            </Text>
          )}
          {!!line.warning && <Text style={[p.attention, dir]}>{line.warning}</Text>}
        </View>
        <Text style={p.amount}>{line.totalMinor === null ? "—" : moneyText(line.totalMinor)}</Text>
        <Ionicons
          name={open ? "chevron-up" : "create-outline"}
          size={18}
          color={colors.textSubtle}
        />
      </Pressable>
      {open && (
        <View style={s.editor}>
          {!!line.sizes?.length && (
            <View accessibilityRole="radiogroup" style={[s.sizes, row]}>
              {line.sizes.map((size) => {
                const selected = size.id === line.sizeId;
                return (
                  <Pressable
                    key={size.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    onPress={() => onSize(size.id)}
                    style={[s.size, selected && s.sizeSelected]}
                  >
                    <Text style={[s.sizeText, selected && s.sizeTextSelected]}>{size.name}</Text>
                  </Pressable>
                );
              })}
            </View>
          )}
          <View style={[s.fields, row]}>
            <View>
              <Text style={[s.label, dir]}>{c.quantity}</Text>
              <Stepper
                value={line.quantity || "0"}
                label={line.name}
                whole={line.whole}
                // The last one goes with "Remove from bill", which says what it does.
                least={1000}
                onChange={onQuantity}
                onStep={onStep}
              />
            </View>
            <View style={s.price}>
              <FormField
                ref={price}
                label={currencySwitch ? c.price : amountLabelWithCurrency(c.price, currency)}
                value={line.price}
                onChangeText={onPrice}
                keyboardType="decimal-pad"
                maxLength={24}
                selectTextOnFocus
                placeholder="0"
                trailing={currencySwitch}
                calculatorAccessory={currencySwitch}
                style={[LTR_INPUT, s.priceInput]}
              />
            </View>
          </View>
          {!!line.hint && <Text style={[p.hint, dir]}>{line.hint}</Text>}
          {free && onName && (
            <View style={s.name}>
              <FormField
                label={c.lineName}
                value={line.ownName}
                maxLength={100}
                onChangeText={onName}
              />
            </View>
          )}
          <Pressable
            accessibilityRole="button"
            onPress={onRemove}
            style={({ pressed }) => [
              s.remove,
              row,
              { alignSelf: rtl ? "flex-end" : "flex-start" },
              pressed && p.pressed,
            ]}
          >
            <Ionicons name="close" size={18} color={colors.textSubtle} />
            <Text style={[p.body, dir]}>{c.removeLine}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const bare = (quantity: string) => `\u2066${quantity || "0"}\u2069`;

/** A small button in a row of them. `onClear` takes back what it says. */
export function Pill({
  icon,
  label,
  chosen,
  expanded,
  clear,
  onPress,
  onClear,
  testID,
}: {
  icon: IconName;
  label: string;
  /** It holds an answer, such as the customer. */
  chosen?: boolean;
  expanded?: boolean;
  /** What the cross says to a screen reader. */
  clear?: string;
  onPress: () => void;
  onClear?: () => void;
  testID?: string;
}) {
  const { row, dir } = useLocaleText();
  return (
    <View style={[s.small, row, chosen && s.chosen]}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityState={expanded === undefined ? undefined : { expanded }}
        onPress={onPress}
        hitSlop={{ top: 4, bottom: 4 }}
        style={({ pressed }) => [s.smallPress, row, pressed && p.pressed]}
      >
        <Ionicons name={icon} size={16} color={colors.textEmphasis} />
        <Text numberOfLines={2} style={[s.smallText, dir]}>
          {label}
        </Text>
      </Pressable>
      {onClear && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={clear}
          onPress={onClear}
          hitSlop={{ top: 4, bottom: 4 }}
          style={({ pressed }) => [s.clear, pressed && p.pressed]}
        >
          <Ionicons name="close" size={16} color={colors.textSubtle} />
        </Pressable>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingVertical: space.sm },
  line: { borderBottomWidth: 1, borderBottomColor: colors.borderSubtle },
  lineOpen: {
    marginVertical: space.xs,
    paddingHorizontal: space.md,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderBottomColor: colors.borderDefault,
    borderRadius: radius.md,
  },
  closed: { minHeight: 60, alignItems: "center", gap: 10, paddingVertical: 10 },
  editor: { gap: space.md },
  sizes: { gap: 2, padding: 3, borderRadius: radius.md, backgroundColor: colors.bgMuted },
  size: {
    flex: 1,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
    borderRadius: radius.md - 3,
  },
  sizeSelected: {
    backgroundColor: colors.bgDefault,
    borderWidth: 1,
    borderColor: colors.borderEmphasis,
  },
  sizeText: { ...typography.label, color: colors.textSubtle, textAlign: "center" },
  sizeTextSelected: { ...typography.labelBold, color: colors.textEmphasis },
  fields: { alignItems: "flex-start", flexWrap: "wrap", gap: space.md },
  label: {
    fontSize: 13,
    fontFamily: typography.label.fontFamily,
    color: colors.textDefault,
    marginBottom: 8,
  },
  price: { flexGrow: 1, flexShrink: 1, flexBasis: 110, marginBottom: -space.xl },
  priceInput: { fontFamily: typography.numRow.fontFamily },
  name: { marginBottom: -space.xl },
  remove: { minHeight: TOUCH_MIN, alignItems: "center", gap: 6 },
  adds: { flexWrap: "wrap", gap: space.sm, paddingTop: space.md },
  small: {
    minHeight: 38,
    maxWidth: "100%",
    alignItems: "center",
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  chosen: { borderColor: colors.borderEmphasis },
  smallPress: {
    minHeight: 36,
    flexShrink: 1,
    alignItems: "center",
    gap: 6,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
  },
  smallText: {
    ...typography.bodySm,
    flexShrink: 1,
    fontFamily: typography.label.fontFamily,
    color: colors.textEmphasis,
  },
  clear: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  total: { alignItems: "center", justifyContent: "space-between", gap: space.md },
  totalAmount: {
    ...typography.display,
    color: colors.textEmphasis,
    flexShrink: 1,
    fontVariant: ["tabular-nums"],
  },
  others: { gap: space.sm },
});
