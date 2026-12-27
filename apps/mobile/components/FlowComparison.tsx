import { Ionicons } from "@expo/vector-icons";
import { StyleSheet, Text, View } from "react-native";
import { moneyPaper } from "../lib/colors";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts, sansLineHeight } from "../lib/fonts";
import { formatTransactionAmount } from "../lib/transaction-view";
import { BalanceBar } from "./CurrencyRail";
import { MoneyPaper } from "./MoneyPaper";
import { MoneyFigure } from "./RollingNumber";

type Props = {
  incoming: bigint;
  outgoing: bigint;
  inLabel: string;
  outLabel: string;
  /** What the figures are of. Light runs over the paper when it changes. */
  name?: string;
  unit?: string;
  incomplete?: boolean;
  testID?: string;
};

// Money in on mint paper and money out on rose, with the bar of their shares.
// The amounts stay in minor units.
export function FlowComparison({
  incoming,
  outgoing,
  inLabel,
  outLabel,
  name = "",
  unit,
  incomplete,
  testID,
}: Props) {
  const rtl = useIsRTL();
  const row = rowDir(rtl);
  const dir = textDir(rtl);
  const sides = [
    { label: inLabel, value: incoming, icon: "arrow-down", tone: "collect" },
    { label: outLabel, value: outgoing, icon: "arrow-up", tone: "pay" },
  ] as const;
  return (
    <View style={s.group}>
      <View style={[s.pair, row]}>
        {sides.map(({ label, value, icon, tone }) => {
          const amount = incomplete ? "…" : formatTransactionAmount(value);
          return (
            <MoneyPaper
              key={tone}
              tone={tone}
              name={name}
              style={s.side}
              accessible
              accessibilityLabel={`${label}: ${ltrIsolate(unit ? `${amount} ${unit}` : amount)}`}
            >
              <View style={[s.heading, row]}>
                <Ionicons name={icon} size={14} color={moneyPaper[tone].text} />
                <Text
                  style={[s.label, dir, { color: moneyPaper[tone].text }]}
                  numberOfLines={2}
                  maxFontSizeMultiplier={1.4}
                >
                  {label}
                </Text>
              </View>
              <MoneyFigure
                value={amount}
                unit={unit}
                size={19}
                color={moneyPaper[tone].ink}
                right={rtl}
              />
            </MoneyPaper>
          );
        })}
      </View>
      {!incomplete && incoming + outgoing > 0n && (
        // The bar follows the cards above it.
        <View style={rtl && s.mirrored} testID={testID}>
          <BalanceBar collect={incoming} pay={outgoing} />
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  group: { gap: 8 },
  pair: { gap: 8 },
  side: { flex: 1, minWidth: 0, paddingHorizontal: 12, paddingVertical: 9, gap: 2 },
  heading: { alignItems: "center", gap: 5 },
  label: {
    flexShrink: 1,
    fontFamily: fonts.sansMedium,
    fontSize: 13,
    lineHeight: sansLineHeight(13, 19),
  },
  mirrored: { transform: [{ scaleX: -1 }] },
});
