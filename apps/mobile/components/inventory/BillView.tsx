import { Ionicons } from "@expo/vector-icons";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { colors } from "../../lib/colors";
import { amountLabelWithCurrency, getCurrencyLabel } from "../../lib/currency";
import { parseQuantity } from "../../lib/inventory-model";
import type { InventorySize } from "../../lib/inventory-units";
import { countOf, moneyText } from "../../lib/stock-text";
import { radius, space, TOUCH_MIN, typography } from "../../lib/tokens";
import { Button } from "../Button";
import { EntrySaveBar } from "../EntrySaveBar";
import { FormField, LTR_INPUT } from "../FormField";
import { ScreenHeader } from "../SettingsScreen";
import { p, Stepper, useLocaleText, type IconName } from "./parts";

export type BillLine = {
  key: string;
  name: string;
  unit: string;
  /** Only a product with several sizes has a choice. Largest first. */
  sizes?: readonly Pick<InventorySize, "id" | "name">[];
  sizeId?: string;
  quantity: string;
  price: string;
  priceMinor: number;
  totalMinor: number | null;
  /** Said in amber on the line. It never stops the sale. */
  warning?: string;
};
export type Paid = "cash" | "online" | "account";

/** The bill reads like paper. A tap opens one line to change it, and the three
 *  buttons below say what happened with the money, so nothing else is asked. */
export function BillView({
  lines,
  open,
  onOpen,
  currency,
  totalMinor,
  onBack,
  onAnother,
  onAmountOnly,
  onDiscount,
  onSize,
  onStep,
  onQuantity,
  onPrice,
  onRemove,
  onPaid,
}: {
  lines: readonly BillLine[];
  open: string | null;
  onOpen: (key: string | null) => void;
  currency: string;
  totalMinor: number | null;
  onBack: () => void;
  onAnother: () => void;
  onAmountOnly: () => void;
  onDiscount: () => void;
  onSize: (key: string, sizeId: string) => void;
  onStep: (key: string, by: 1 | -1) => void;
  onQuantity: (key: string, value: string) => void;
  onPrice: (key: string, value: string) => void;
  onRemove: (key: string) => void;
  onPaid: (how: Paid) => void;
}) {
  const { c, rtl, row, dir } = useLocaleText();
  const total = totalMinor === null ? "—" : moneyText(totalMinor, getCurrencyLabel(currency));
  return (
    <View style={p.page}>
      <ScreenHeader title={c.billTitle} isRTL={rtl} onBack={onBack} />
      <ScrollView
        style={p.grow}
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {lines.map((line) => (
          <Line
            key={line.key}
            line={line}
            open={open === line.key}
            currency={currency}
            onToggle={() => onOpen(open === line.key ? null : line.key)}
            onSize={(id) => onSize(line.key, id)}
            onStep={(by) => onStep(line.key, by)}
            onQuantity={(value) => onQuantity(line.key, value)}
            onPrice={(value) => onPrice(line.key, value)}
            onRemove={() => onRemove(line.key)}
          />
        ))}
        <View style={[s.adds, row]}>
          <Small icon="add" label={c.addLine} onPress={onAnother} />
          <Small icon="calculator-outline" label={c.amountLine} onPress={onAmountOnly} />
          <Small icon="pricetag-outline" label={c.discount} onPress={onDiscount} />
        </View>
      </ScrollView>
      <EntrySaveBar>
        <View style={[s.total, row]}>
          <Text style={[p.title, dir]}>{c.total}</Text>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={s.totalAmount}>
            {total}
          </Text>
        </View>
        <Button
          size="hero"
          fullWidth
          icon="cash-outline"
          label={c.cashTaken}
          disabled={!totalMinor}
          onPress={() => onPaid("cash")}
        />
        <View style={[s.others, row]}>
          {(["account", "online"] as const).map((how) => (
            <View key={how} style={p.grow}>
              <Button
                variant="secondary"
                fullWidth
                label={how === "account" ? c.onAccount : c.onlineTaken}
                disabled={!totalMinor}
                onPress={() => onPaid(how)}
              />
            </View>
          ))}
        </View>
      </EntrySaveBar>
    </View>
  );
}

function Line({
  line,
  open,
  currency,
  onToggle,
  onSize,
  onStep,
  onQuantity,
  onPrice,
  onRemove,
}: {
  line: BillLine;
  open: boolean;
  currency: string;
  onToggle: () => void;
  onSize: (id: string) => void;
  onStep: (by: 1 | -1) => void;
  onQuantity: (value: string) => void;
  onPrice: (value: string) => void;
  onRemove: () => void;
}) {
  const { c, rtl, row, dir, locale } = useLocaleText();
  const unit = line.sizes?.find((size) => size.id === line.sizeId)?.name ?? line.unit;
  const milli = parseQuantity(line.quantity);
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
          <Text style={[p.hint, dir]}>
            {(milli ? countOf(locale, unit, milli) : "—") + " × " + moneyText(line.priceMinor)}
          </Text>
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
                onChange={onQuantity}
                onStep={onStep}
              />
            </View>
            <View style={s.price}>
              <FormField
                label={amountLabelWithCurrency(c.price, currency)}
                value={line.price}
                onChangeText={onPrice}
                keyboardType="decimal-pad"
                selectTextOnFocus
                placeholder="0"
                style={[LTR_INPUT, s.priceInput]}
              />
            </View>
          </View>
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

function Small({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const { row } = useLocaleText();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => [s.small, row, pressed && p.pressed]}
    >
      <Ionicons name={icon} size={16} color={colors.textEmphasis} />
      <Text style={s.smallText}>{label}</Text>
    </Pressable>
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
  remove: { minHeight: TOUCH_MIN, alignItems: "center", gap: 6 },
  adds: { flexWrap: "wrap", gap: space.sm, paddingTop: space.md },
  small: {
    minHeight: 38,
    alignItems: "center",
    gap: 6,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  smallText: {
    ...typography.bodySm,
    fontFamily: typography.label.fontFamily,
    color: colors.textEmphasis,
  },
  total: { alignItems: "center", justifyContent: "space-between", gap: space.md },
  totalAmount: {
    ...typography.display,
    color: colors.textEmphasis,
    flexShrink: 1,
    fontVariant: ["tabular-nums"],
  },
  others: { gap: space.sm },
});
