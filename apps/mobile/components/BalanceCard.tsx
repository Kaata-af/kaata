import type { ReactElement, ReactNode } from "react";
import { StyleSheet, Text, View, type ViewProps } from "react-native";
import { colors } from "../lib/colors";
import { ltrIsolate, rowDir } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { radius, typography } from "../lib/tokens";
import { BalanceCardGlass } from "./BalanceCardGlass";

type Tone = "collect" | "pay" | "neutral";

/** One currency per card. The footer belongs to the screen's filter controls. */
export function BalanceCard({
  tone,
  gold,
  style,
  children,
  ...view
}: ViewProps & { tone: Tone; gold?: boolean }) {
  return (
    <View {...view} style={[styles.card, gold && styles.goldCard, style]}>
      {!gold && <BalanceCardGlass tone={tone} />}
      {children}
    </View>
  );
}

/** Keep the digits and currency together in LTR order in every language.
 * Status chips may wrap, or stack below the amount at large text sizes. */
export function BalanceHeadline({
  value,
  color,
  unit,
  gold,
  symbol,
  largeText,
  isRTL,
  accessibilityLabel,
  ids,
  children,
}: {
  value: string | ReactElement;
  color: string;
  unit?: string;
  gold?: boolean;
  symbol: boolean;
  largeText: boolean;
  isRTL: boolean;
  accessibilityLabel: string;
  ids: { amount: string; value: string; unit: string; status: string };
  children?: ReactNode;
}) {
  return (
    <View style={[styles.headline, largeText && styles.largeHeadline]}>
      <View
        testID={ids.amount}
        style={[styles.amountRow, largeText && styles.largeAmountRow]}
        accessible
        accessibilityLabel={accessibilityLabel}
      >
        {typeof value === "string" ? (
          <Text
            testID={ids.value}
            style={[styles.amount, { color }]}
            numberOfLines={largeText ? undefined : 1}
            adjustsFontSizeToFit={!largeText}
            minimumFontScale={largeText ? 1 : 0.1}
            maxFontSizeMultiplier={largeText ? 0 : 1.4}
          >
            {value}
          </Text>
        ) : (
          value
        )}
        {unit ? (
          <Text
            testID={ids.unit}
            style={[symbol ? styles.symbol : styles.currency, gold && { color }]}
            numberOfLines={1}
            maxFontSizeMultiplier={largeText ? 0 : 1.4}
          >
            {ltrIsolate(unit)}
          </Text>
        ) : null}
      </View>
      {children ? (
        <View
          testID={ids.status}
          style={[
            styles.status,
            gold && styles.goldStatus,
            largeText && styles.largeStatus,
            rowDir(isRTL),
            { justifyContent: isRTL ? "flex-start" : "flex-end" },
          ]}
        >
          {children}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderColor: colors.borderBalanceGlass,
    borderRadius: radius.lg,
    backgroundColor: colors.bgBalanceGlass,
    overflow: "hidden",
  },
  goldCard: { borderColor: colors.goldBorder, backgroundColor: colors.goldBlack },
  headline: {
    direction: "ltr",
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minWidth: 0,
  },
  largeHeadline: { flexDirection: "column", alignItems: "stretch" },
  amountRow: {
    flex: 1,
    direction: "ltr",
    flexDirection: "row",
    alignItems: "baseline",
    gap: 8,
    minWidth: 0,
  },
  largeAmountRow: { flex: 0, flexWrap: "wrap" },
  amount: {
    ...typography.numHero,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: "100%",
    letterSpacing: -0.5,
    writingDirection: "ltr",
    textAlign: "left",
  },
  symbol: {
    fontFamily: fonts.sansSemi,
    fontSize: 22,
    color: colors.textSubtle,
    writingDirection: "ltr",
    flexShrink: 0,
  },
  currency: {
    ...typography.bodySm,
    fontFamily: fonts.sansSemi,
    color: colors.textSubtle,
    writingDirection: "ltr",
    flexShrink: 0,
  },
  status: {
    minWidth: 0,
    maxWidth: "48%",
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  // The single Home badge needs room for the longer Pashto balance directions.
  goldStatus: { maxWidth: "55%" },
  largeStatus: { maxWidth: "100%", alignSelf: "flex-start" },
});
