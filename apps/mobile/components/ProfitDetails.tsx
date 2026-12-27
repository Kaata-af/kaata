import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { getCurrencyLabel } from "../lib/currency";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { faDigits } from "../lib/jalali";
import type { Profit } from "../lib/profit";
import { profitCopy } from "../lib/profit-copy";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { formatTransactionAmount } from "../lib/transaction-view";
import { BottomSheet } from "./BottomSheet";

/** The link under a profit, and behind it every figure that made it. */
export function ProfitDetails({
  profit,
  currency,
  showProducts,
  onOpenChange,
}: {
  profit: Profit;
  currency: string;
  showProducts: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const router = useRouter();
  const rtl = useIsRTL();
  const row = rowDir(rtl);
  const dir = textDir(rtl);
  const t = profitCopy[getLocale()];
  const [open, setOpen] = useState(false);
  const show = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  const missing = profit.unknownSales;
  const amount = (minor: bigint) =>
    ltrIsolate(formatTransactionAmount(minor) + " " + getCurrencyLabel(currency));
  const lines: readonly [string, bigint, (string | false)?][] = [
    [t.sales, profit.sales],
    [t.unknownCost, -profit.unknown],
    [t.costOfSales, -profit.cost, profit.estimated && t.estimatedCost],
    [t.income, profit.income],
    [t.commission, profit.commission],
    [t.expenses, -profit.expenses],
    [t.purchases, -profit.purchases],
  ];
  const notes = [
    profit.needsCost && t.needsCost,
    profit.needsRate && t.needsRate,
    profit.stocked > 0n && t.stocked.replace("{amount}", amount(profit.stocked)),
    profit.purchases > 0n && profit.cost > 0n && t.countedTwice,
  ].filter((note): note is string => !!note);
  return (
    <>
      <Pressable
        testID="profit-why"
        accessibilityRole="button"
        onPress={() => show(true)}
        hitSlop={{ top: 6, bottom: 6 }}
        style={({ pressed }) => [s.why, row, pressed && s.pressed]}
      >
        {missing > 0 && <Ionicons name="alert-circle-outline" size={16} color={colors.payText} />}
        <Text style={[s.hint, dir, missing > 0 && s.warn]}>
          {missing
            ? (missing === 1 ? t.uncountedOne : t.uncounted).replace(
                "{count}",
                rtl ? faDigits(String(missing)) : String(missing),
              )
            : t.profitWhy}
        </Text>
        <Ionicons
          name={rtl ? "chevron-back" : "chevron-forward"}
          size={14}
          color={missing > 0 ? colors.payText : colors.textSubtle}
        />
      </Pressable>
      <BottomSheet
        visible={open}
        title={t.profitTitle}
        onDismiss={() => show(false)}
        actions={
          profit.needsCost && showProducts
            ? [
                {
                  label: t.openProducts,
                  icon: "cube-outline",
                  onPress: () => router.push("/inventory"),
                },
              ]
            : []
        }
      >
        <View style={s.lines}>
          {lines.map(
            ([label, minor, hint]) =>
              minor !== 0n && (
                <View key={label} style={[s.line, row]} accessible>
                  <View style={s.grow}>
                    <Text style={[s.label, dir]}>{label}</Text>
                    {!!hint && <Text style={[s.hint, dir]}>{hint}</Text>}
                  </View>
                  <Text style={s.value} numberOfLines={1} adjustsFontSizeToFit>
                    {amount(minor)}
                  </Text>
                </View>
              ),
          )}
          <View style={[s.line, s.total, row]} accessible testID="profit-total">
            <Text style={[s.totalLabel, s.grow, dir]}>{t.profit}</Text>
            <Text
              style={[
                s.totalValue,
                {
                  color:
                    profit.profit < 0n
                      ? colors.payStrong
                      : profit.profit > 0n
                        ? colors.collectStrong
                        : colors.textEmphasis,
                },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              {amount(profit.profit)}
            </Text>
          </View>
          {notes.map((note) => (
            <Text key={note} style={[s.note, dir]}>
              {note}
            </Text>
          ))}
        </View>
      </BottomSheet>
    </>
  );
}

const s = StyleSheet.create({
  why: { alignItems: "center", gap: space.xs, minHeight: 32, alignSelf: "stretch" },
  pressed: { opacity: 0.6 },
  hint: { ...typography.bodySm, color: colors.textSubtle, flexShrink: 1 },
  warn: { color: colors.payText },
  lines: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.xs },
  line: { alignItems: "center", gap: space.md, minHeight: TOUCH_MIN },
  grow: { flex: 1, minWidth: 0 },
  label: { ...typography.body, color: colors.textDefault },
  value: { ...typography.numRow, color: colors.textEmphasis, maxWidth: "55%" },
  total: {
    borderTopWidth: 1,
    borderTopColor: colors.borderDefault,
    marginTop: space.xs,
    paddingTop: space.sm,
  },
  totalLabel: { ...typography.labelBold, color: colors.textEmphasis },
  totalValue: { ...typography.numRow, fontSize: 18, lineHeight: 26, maxWidth: "60%" },
  note: {
    ...typography.bodySm,
    color: colors.textDefault,
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    padding: space.md,
    marginTop: space.xs,
    overflow: "hidden",
  },
});
