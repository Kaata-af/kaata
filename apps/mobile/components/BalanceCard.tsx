import type { ReactElement, ReactNode } from "react";
import { StyleSheet, View, type ViewProps } from "react-native";
import type { MoneyPaperTone } from "../lib/colors";
import { rowDir } from "../lib/direction";
import { radius } from "../lib/tokens";
import { useCustomerBalancePageMotion } from "./CustomerBalanceCarousel";
import { MoneyPaper } from "./MoneyPaper";
import { MoneyFigure } from "./RollingNumber";

/** One currency per card. The footer belongs to the screen's filter controls. */
export function BalanceCard({
  tone,
  name,
  style,
  children,
  ...view
}: ViewProps & { tone: MoneyPaperTone; name: string }) {
  const moving = useCustomerBalancePageMotion();
  return (
    <MoneyPaper
      {...view}
      tone={tone}
      name={name}
      moving={moving}
      // The amount is on the left in every language.
      wordsOn="left"
      style={[styles.card, style]}
    >
      {children}
    </MoneyPaper>
  );
}

/** Keep the digits and currency together in LTR order in every language.
 * Status chips may wrap, or stack below the amount at large text sizes. */
export function BalanceHeadline({
  value,
  amountsPending,
  color,
  unit,
  symbol,
  largeText,
  isRTL,
  accessibilityLabel,
  ids,
  children,
}: {
  value: string | ReactElement;
  amountsPending?: boolean;
  color: string;
  unit?: string;
  symbol: boolean;
  largeText: boolean;
  isRTL: boolean;
  accessibilityLabel: string;
  ids: { amount: string; value: string; unit: string; status: string };
  children?: ReactNode;
}) {
  const moving = useCustomerBalancePageMotion();
  return (
    <View style={[styles.headline, largeText && styles.largeHeadline]}>
      <View
        testID={ids.amount}
        collapsable={false}
        style={[styles.amountRow, largeText && styles.largeAmountRow, amountsPending && { opacity: 0.25 }]}
        accessible
        accessibilityLabel={accessibilityLabel}
      >
        {typeof value === "string" ? (
          <MoneyFigure
            testID={ids.value}
            unitTestID={ids.unit}
            value={value}
            unit={unit}
            size={32}
            // The words "mg silver" would leave the number no room at the size of "؋".
            unitSize={symbol && (unit?.length ?? 0) < 6 ? 20 : 14}
            color={color}
            moving={moving}
          />
        ) : (
          value
        )}
      </View>
      {children ? (
        <View
          testID={ids.status}
          style={[
            styles.status,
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
  card: { borderRadius: radius.lg },
  headline: {
    direction: "ltr",
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minWidth: 0,
  },
  largeHeadline: { flexDirection: "column", alignItems: "stretch" },
  amountRow: { flex: 1, direction: "ltr", minWidth: 0 },
  largeAmountRow: { flex: 0 },
  status: {
    minWidth: 0,
    maxWidth: "48%",
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  largeStatus: { maxWidth: "100%", alignSelf: "flex-start" },
});
