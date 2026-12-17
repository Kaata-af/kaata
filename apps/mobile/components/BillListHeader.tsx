import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { BillRow } from "../lib/bill-book";
import { billBookCopy } from "../lib/bill-book-copy";
import { colors } from "../lib/colors";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { space, typography } from "../lib/tokens";
import { formatTransactionAmount, postedSale } from "../lib/transaction-view";

function totalsByCurrency(bills: readonly BillRow[]) {
  const totals = new Map<string, { total: bigint; paid: bigint }>();
  for (const draft of bills) {
    // An unapproved edit can still have a previously posted sale.
    const sale = postedSale(draft);
    if (!sale?.bill || sale.deleted || sale.kind !== "sale") continue;
    const group = totals.get(sale.currency) ?? { total: BigInt(0), paid: BigInt(0) };
    group.total += BigInt(sale.amount_minor);
    group.paid += BigInt(sale.bill.paid_minor);
    totals.set(sale.currency, group);
  }
  return Array.from(totals, ([currency, { total, paid }]) => ({
    currency,
    amounts: [total, paid, total - paid].map(formatTransactionAmount),
  }));
}

export function BillListHeader({ bills }: { bills: readonly BillRow[] }) {
  const rtl = useIsRTL();
  const groups = useMemo(() => totalsByCurrency(bills), [bills]);
  if (!groups.length) return null;
  const c = billBookCopy[getLocale()];
  const labels = [c.total, c.paid, c.due];
  const row = rowDir(rtl);
  const trailing = { ...textDir(rtl), textAlign: rtl ? ("left" as const) : ("right" as const) };
  return (
    <View testID="bill-list-summary" style={s.summary}>
      <View style={[s.row, row]} aria-hidden>
        <View style={s.currency} />
        {labels.map((label) => (
          <Text key={label} style={[s.label, trailing]} numberOfLines={2}>
            {label}
          </Text>
        ))}
      </View>
      {groups.map(({ currency, amounts }) => (
        <View
          key={currency}
          testID={`bill-summary-${currency}`}
          style={[s.row, row]}
          accessible
          accessibilityLabel={[
            ltrIsolate(currency),
            ...amounts.map((value, i) => labels[i] + " " + ltrIsolate(value)),
          ].join(", ")}
        >
          <Text style={[s.currency, s.code, textDir(rtl)]} numberOfLines={1} adjustsFontSizeToFit>
            {ltrIsolate(currency)}
          </Text>
          {amounts.map((value, i) => (
            <Text
              key={labels[i]}
              style={[s.amount, i === 0 && s.total, trailing]}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              {ltrIsolate(value)}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  summary: {
    gap: space.sm,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderDefault,
  },
  row: { alignItems: "center", gap: space.sm },
  currency: { width: 38 },
  code: { ...typography.caption, color: colors.textSubtle },
  label: { ...typography.hint, flex: 1, color: colors.textSubtle },
  amount: { ...typography.numMeta, flex: 1, color: colors.textDefault },
  total: { ...typography.numRow, color: colors.textEmphasis },
});
