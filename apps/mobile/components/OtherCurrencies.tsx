import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { getCurrencyLabel, getCurrencyName } from "../lib/currency";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts, sansLineHeight } from "../lib/fonts";
import { t } from "../lib/i18n";
import { typography } from "../lib/tokens";
import { formatTransactionAmount } from "../lib/transaction-view";
import { sideText } from "./CurrencyRail";
import { MetalMark } from "./MetalMark";

/** A shop with two currencies must never read one of them as the whole. */
export function OtherCurrencies({
  totals,
  onPick,
}: {
  totals: readonly { currency: string; amount: bigint }[];
  onPick: (currency: string) => void;
}) {
  const rtl = useIsRTL();
  if (!totals.length) return null;
  return (
    <View testID="other-currencies" style={[s.group, rowDir(rtl)]}>
      <Text style={[s.label, textDir(rtl)]}>{t("currency.others")}</Text>
      {totals.map(({ currency, amount }) => {
        const side = amount > 0n ? "collect" : amount < 0n ? "pay" : "neutral";
        const text =
          (amount > 0n ? "+" : amount < 0n ? "−" : "") +
          formatTransactionAmount(amount < 0n ? -amount : amount);
        return (
          <Pressable
            key={currency}
            testID={`other-currency-${currency}`}
            accessibilityRole="button"
            accessibilityLabel={`${getCurrencyName(currency)}: ${ltrIsolate(text)}`}
            hitSlop={{ top: 6, bottom: 6 }}
            onPress={() => onPick(currency)}
            style={({ pressed }) => [s.chip, rowDir(rtl), pressed && s.pressed]}
          >
            <View style={s.amount}>
              <MetalMark code={currency} />
              <Text style={s.code}>{getCurrencyLabel(currency)}</Text>
              <Text style={[s.value, { color: sideText(side) }]}>{text}</Text>
            </View>
            <Ionicons
              name={rtl ? "chevron-back" : "chevron-forward"}
              size={12}
              color={colors.textSubtle}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  group: { flexWrap: "wrap", alignItems: "center", gap: 8 },
  label: { ...typography.bodySm, color: colors.textSubtle },
  chip: {
    minHeight: 34,
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: 9,
    backgroundColor: colors.bgDefault,
  },
  pressed: { backgroundColor: colors.bgMuted },
  amount: { direction: "ltr", flexDirection: "row", alignItems: "center", gap: 5 },
  code: {
    fontFamily: fonts.sansMedium,
    fontSize: 12,
    lineHeight: sansLineHeight(12, 18),
    color: colors.textDefault,
  },
  value: { fontFamily: fonts.sansSemi, fontSize: 13, lineHeight: sansLineHeight(13, 18) },
});
