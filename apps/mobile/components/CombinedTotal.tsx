import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { getCurrencyName } from "../lib/currency";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { quotePair } from "../lib/exchange-quote";
import { useRates } from "../lib/exchange-rates-store";
import { getLocale, t } from "../lib/i18n";
import { toMinorUnits } from "../lib/money";
import { rateTime } from "../lib/rate-time";
import { originName, ratesCopy } from "../lib/rates-copy";
import { combinedTotal, priceText } from "../lib/rates-model";
import { isMetal } from "../lib/receipt-method";
import { gutter, space, TOUCH_MIN, typography } from "../lib/tokens";
import { formatTransactionAmount } from "../lib/transaction-view";
import { BottomSheet } from "./BottomSheet";

type Balance = { currency: string; collect: number; pay: number; pending?: boolean };

/** Every currency in one, when the kaata asked for that total. */
export function useCombinedTotal(balances: readonly Balance[] | undefined) {
  const { rates } = useRates();
  return useMemo(() => {
    const used = (balances ?? []).filter(({ collect, pay, pending }) => pending || collect || pay);
    // A shared account that is still downloading would make the total wrong.
    if (!rates?.settings.total || used.length < 2 || used.some(({ pending }) => pending))
      return null;
    return combinedTotal(
      used.map(({ currency, collect, pay }) => ({
        currency,
        collect: BigInt(toMinorUnits(collect)),
        pay: BigInt(toMinorUnits(pay)),
      })),
      rates,
    );
  }, [balances, rates]);
}

/** Everything in one currency, for a kaata that asked for it. The accounts keep
 * their own currencies, so this is always an estimate and says so. */
export function CombinedTotal({
  balances,
  inset = true,
  note = false,
  onOpenChange,
}: {
  balances: readonly Balance[] | undefined;
  inset?: boolean;
  /** Below a card that already shows the total, only how it was worked out. */
  note?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const rtl = useIsRTL();
  const router = useRouter();
  const row = rowDir(rtl);
  const dir = textDir(rtl);
  const { rates } = useRates();
  const [open, setOpen] = useState(false);
  const locale = getLocale();
  const r = ratesCopy[locale];
  const total = useCombinedTotal(balances);
  if (!rates || !total) return null;

  const show = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  const net = total.collect - total.pay;
  const side = net > 0n ? "collect" : net < 0n ? "pay" : null;
  const amount = (minor: bigint) =>
    ltrIsolate(`≈ ${formatTransactionAmount(minor < 0n ? -minor : minor)} ${total.currency}`);
  const title = r.all.replace("{currency}", ltrIsolate(total.currency));
  const meaning = t(side ? `home.total.net.${side}` : "home.total.net");
  const ink =
    side === "collect"
      ? colors.collectStrong
      : side === "pay"
        ? colors.payStrong
        : colors.textEmphasis;
  const separator = rtl ? "، " : " · ";
  const first = total.applied[0];
  const basis = [r.middle, first && first.at > 0 && rateTime(first.at)].filter(Boolean) as string[];
  return (
    <>
      <Pressable
        testID="combined-total"
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${meaning}: ${amount(net)}`}
        hitSlop={{ top: 4, bottom: 4 }}
        onPress={() => show(true)}
        style={({ pressed }) => [s.line, row, inset && s.inset, pressed && s.pressed]}
      >
        <Text style={[s.title, dir]} numberOfLines={2}>
          {note ? basis.map(bidiIsolate).join(separator) : title}
        </Text>
        {!note && (
          <Text style={[s.amount, { color: ink }]} numberOfLines={1} adjustsFontSizeToFit>
            {amount(net)}
          </Text>
        )}
        <Ionicons
          name={rtl ? "chevron-back" : "chevron-forward"}
          size={14}
          color={colors.textSubtle}
        />
      </Pressable>
      <BottomSheet
        visible={open}
        title={title}
        onDismiss={() => show(false)}
        actions={[
          { label: r.open, icon: "swap-horizontal-outline", onPress: () => router.push("/rates") },
        ]}
      >
        <View style={s.sheet}>
          {(
            [
              [t("home.total.label.collect"), total.collect, colors.collectStrong],
              [t("home.total.label.pay"), total.pay, colors.payStrong],
            ] as const
          ).map(([label, minor, color]) => (
            <View key={label} style={[s.figure, row]} accessible>
              <Text style={[s.label, s.grow, dir]}>{label}</Text>
              <Text style={[s.value, { color }]} numberOfLines={1} adjustsFontSizeToFit>
                {amount(minor)}
              </Text>
            </View>
          ))}
          <View style={[s.figure, s.net, row]} accessible>
            <Text style={[s.netLabel, s.grow, dir]}>{meaning}</Text>
            <Text style={[s.value, { color: ink }]} numberOfLines={1} adjustsFontSizeToFit>
              {amount(net)}
            </Text>
          </View>
          <Text style={[s.caption, dir]}>{r.middle}</Text>
          {total.applied.map((rate) => {
            const pair = quotePair(rate.currency, total.currency);
            const count = pair.unit === rate.currency ? pair.count : 1;
            const price = Number((rate.middle * count).toPrecision(8));
            const source =
              rate.at > 0 &&
              (rate.origin === "own" ? r.own : originName(r, rate, rates.settings.source));
            return (
              <View key={rate.currency} accessible style={s.rate}>
                <Text style={[s.pair, dir]}>
                  {ltrIsolate(
                    `${count.toLocaleString("en-US")} ${rate.currency} = ${priceText(price)} ${total.currency}`,
                  )}
                </Text>
                {!!source && (
                  <Text style={[s.hint, dir]}>
                    {[source, rateTime(rate.at)].map(bidiIsolate).join(separator)}
                  </Text>
                )}
              </View>
            );
          })}
          {total.without.length > 0 && (
            <Text style={[s.hint, dir]} testID="combined-without">
              {r.without.replace("{codes}", () =>
                total.without
                  .map((code) => bidiIsolate(isMetal(code) ? getCurrencyName(code) : code))
                  .join(locale === "en" ? ", " : "، "),
              )}
            </Text>
          )}
          <Text style={[s.hint, dir]}>{r.estimate}</Text>
        </View>
      </BottomSheet>
    </>
  );
}

const s = StyleSheet.create({
  line: { alignItems: "center", gap: space.sm, minHeight: 36 },
  inset: { marginHorizontal: gutter.ledger, marginTop: -space.sm, marginBottom: space.sm },
  pressed: { opacity: 0.6 },
  title: { ...typography.bodySm, color: colors.textSubtle, flex: 1, minWidth: 0 },
  amount: { ...typography.numRow, flexShrink: 1 },
  sheet: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.xs },
  figure: { alignItems: "center", gap: space.md, minHeight: TOUCH_MIN },
  grow: { flex: 1, minWidth: 0 },
  label: { ...typography.body, color: colors.textDefault },
  netLabel: { ...typography.labelBold, color: colors.textEmphasis },
  value: { ...typography.numRow, maxWidth: "62%" },
  net: { borderTopWidth: 1, borderTopColor: colors.borderDefault },
  caption: { ...typography.labelBold, color: colors.textEmphasis, marginTop: space.md },
  rate: { paddingVertical: space.xs },
  pair: { ...typography.body, color: colors.textDefault },
  hint: { ...typography.bodySm, color: colors.textSubtle },
});
