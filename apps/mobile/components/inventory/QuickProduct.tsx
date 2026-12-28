import { Ionicons } from "@expo/vector-icons";
import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { colors } from "../../lib/colors";
import { unitSuggestions } from "../../lib/inventory-units";
import { say } from "../../lib/stock-text";
import { radius, space, TOUCH_MIN, typography } from "../../lib/tokens";
import { EntrySaveBar } from "../EntrySaveBar";
import { FormField, LTR_INPUT } from "../FormField";
import { ScreenHeader } from "../SettingsScreen";
import { Heading, p, useLocaleText } from "./parts";

export type Extra = "stock" | "cost" | "barcode" | "low" | "category" | "sizes";
const extras = ["stock", "cost", "sizes", "barcode", "low", "category"] as const;

/** Name, price, done. Everything else waits as a word that unfolds its field. */
export function QuickProduct({
  name,
  price,
  unit,
  units,
  currency,
  photo,
  open,
  fields,
  saving,
  onName,
  onPrice,
  onUnit,
  onExtra,
  onBack,
  onSave,
}: {
  name: string;
  price: string;
  unit: string;
  /** Units this shop already uses. The usual ones fill up the row. */
  units: readonly string[];
  /** The currency switcher. It stays beside the price while the number pad is open. */
  currency: ReactNode;
  photo: ReactNode;
  open: ReadonlySet<Extra>;
  fields: Partial<Record<Extra, ReactNode>>;
  saving?: boolean;
  onName: (value: string) => void;
  onPrice: (value: string) => void;
  onUnit: (value: string) => void;
  onExtra: (extra: Extra) => void;
  onBack: () => void;
  onSave: () => void;
}) {
  const { c, rtl, row, locale } = useLocaleText();
  const label: Record<Extra, string> = {
    stock: c.stockNow,
    cost: c.purchaseCost,
    sizes: c.cartonPiece,
    barcode: c.barcode,
    low: c.warnLow,
    category: c.category,
  };
  // They keep their places while one is chosen.
  const [choices] = useState(() =>
    [...new Set([unit, ...units, ...[...unitSuggestions[locale]].reverse()])]
      .filter(Boolean)
      .slice(0, 5),
  );
  const [writing, setWriting] = useState(false);
  return (
    <View style={p.page}>
      <ScreenHeader title={c.addProduct} isRTL={rtl} onBack={onBack} backDisabled={saving} />
      <ScrollView
        style={p.grow}
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <View style={[s.first, row]}>
          <View style={p.grow}>
            <FormField label={c.name} value={name} onChangeText={onName} maxLength={200} />
          </View>
          {photo}
        </View>
        <FormField
          label={unit ? `${c.sellingPrice} · ${say(locale, "per", { unit })}` : c.sellingPrice}
          value={price}
          onChangeText={onPrice}
          keyboardType="decimal-pad"
          selectTextOnFocus
          placeholder="0"
          style={[LTR_INPUT, s.price]}
          trailing={currency}
        />
        <View style={[s.chips, row, s.units]}>
          {choices.map((value) => {
            const selected = !writing && value === unit;
            return (
              <Pressable
                key={value}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                onPress={() => {
                  setWriting(false);
                  onUnit(value);
                }}
                style={[s.chip, selected && s.chosen]}
              >
                <Text style={[p.body, selected && s.chosenText]}>{value}</Text>
              </Pressable>
            );
          })}
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ checked: writing }}
            onPress={() => {
              setWriting(true);
              onUnit("");
            }}
            style={[s.chip, s.extra, row, writing && s.chosen]}
          >
            {!writing && <Ionicons name="add" size={16} color={colors.textSubtle} />}
            <Text style={[p.body, writing && s.chosenText]}>{c.otherUnit}</Text>
          </Pressable>
        </View>
        {writing && (
          <FormField label={c.otherUnit} value={unit} onChangeText={onUnit} maxLength={20} />
        )}
        {extras.map((extra) => open.has(extra) && <View key={extra}>{fields[extra]}</View>)}
        <Heading title={c.ifYouLike} />
        <View style={[s.chips, row]}>
          {extras
            .filter((extra) => !open.has(extra))
            .map((extra) => (
              <Pressable
                key={extra}
                accessibilityRole="button"
                onPress={() => onExtra(extra)}
                style={({ pressed }) => [s.chip, s.extra, row, pressed && p.pressed]}
              >
                <Ionicons name="add" size={16} color={colors.textSubtle} />
                <Text style={p.body}>{label[extra]}</Text>
              </Pressable>
            ))}
        </View>
      </ScrollView>
      <EntrySaveBar
        action={{
          label: c.save,
          loading: saving,
          disabled: !name.trim() || !unit.trim(),
          onPress: onSave,
        }}
      />
    </View>
  );
}

const s = StyleSheet.create({
  content: { padding: space.lg },
  first: { alignItems: "flex-start", gap: space.md },
  price: { ...typography.heading, fontFamily: typography.numRow.fontFamily, minHeight: 56 },
  chips: { flexWrap: "wrap", gap: space.sm },
  units: { marginTop: -space.sm, marginBottom: space.xl },
  chip: {
    minHeight: TOUCH_MIN - 4,
    justifyContent: "center",
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  chosen: { borderColor: colors.textEmphasis, borderWidth: 1.5 },
  chosenText: { fontFamily: typography.labelBold.fontFamily, color: colors.textEmphasis },
  extra: { alignItems: "center", gap: 4 },
});
