import { useEffect, useRef, useState, type ReactNode } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { ltrIsolate } from "../lib/bidi";
import { colors } from "../lib/colors";
import { getCurrentCurrencySymbol, getCurrencyLabel } from "../lib/currency";
import { rowDir } from "../lib/direction";
import { formatAmount } from "../lib/format";
import { fonts, monoLineHeight, sansLineHeight } from "../lib/fonts";
import { t } from "../lib/i18n";
import type { TallyFlowSummary as FlowSummary } from "../lib/tally-summary";
import { TOUCH_MIN } from "../lib/tokens";
import { BalanceFilterButton } from "./BalanceFilterButton";
import { useCustomerBalancePageMotion } from "./CustomerBalanceCarousel";
import { useSheetMotionPreference } from "./SheetBackdrop";

export type TallyFlowDirection = "received" | "gave";

function flowAccessibilityHint(direction: TallyFlowDirection, carryover = 0, selected = false) {
  const includesCarryover = direction === "gave" ? carryover > 0 : carryover < 0;
  if (!includesCarryover)
    return t(selected ? "customers.balanceFilter.clear" : "person.flows.hint");
  const hint = t("person.flows.carryoverHint");
  return selected ? `${hint} ${t("customers.balanceFilter.clear")}` : hint;
}

/** Handovers and any carried balance needed to reconcile the two amounts. */
export function TallyFlowSummary({
  summary,
  isRTL,
  currency: currencyCode,
  variant = "inline",
  filter = "all",
  onDirectionChange,
  interactionEnabled = true,
  amountsPending = false,
}: {
  summary: FlowSummary;
  isRTL: boolean;
  currency?: string;
  variant?: "inline" | "footer";
  filter?: "all" | TallyFlowDirection;
  onDirectionChange?: (direction: TallyFlowDirection) => void;
  interactionEnabled?: boolean;
  amountsPending?: boolean;
}) {
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const interactive = variant === "footer" && onDirectionChange;
  const carryover = summary.carryover ?? 0;
  if (summary.gave.count === 0 && summary.received.count === 0 && carryover === 0 && !interactive)
    return null;
  const currency = currencyCode ? getCurrencyLabel(currencyCode) : getCurrentCurrencySymbol();
  const carryoverNote =
    carryover === 0 ? null : (
      <Text
        testID="tally-flow-carryover"
        style={[
          styles.footerLabel,
          interactive && styles.interactiveCarryover,
          { textAlign: isRTL ? "right" : "left", writingDirection: isRTL ? "rtl" : "ltr" },
        ]}
      >
        {t("person.flows.carryover", {
          amount: ltrIsolate(`${carryover > 0 ? "+" : "−"}${formatAmount(carryover)} ${currency}`),
        })}
      </Text>
    );
  if (interactive)
    return (
      <TallyFlowFilterFooter
        summary={summary}
        isRTL={isRTL}
        currency={currency}
        filter={filter}
        onDirectionChange={interactive}
        interactionEnabled={interactionEnabled}
        amountsPending={amountsPending}
        carryoverNote={carryoverNote}
      />
    );
  if (variant === "footer") {
    return (
      <View style={styles.footer}>
        <View style={[styles.footerColumns, largeText && styles.largeColumns]}>
          {(["received", "gave"] as const).map((direction) => {
            const flow = summary[direction];
            const label = t(direction === "gave" ? "person.flows.gave" : "person.flows.received", {
              count: flow.count,
            });
            return (
              <View
                key={direction}
                accessible
                accessibilityLabel={`${label}, ${formatAmount(flow.amount)} ${currency}`}
                accessibilityHint={flowAccessibilityHint(direction, carryover)}
                style={[
                  styles.footerColumn,
                  direction === "received" ? styles.footerReceived : styles.footerGave,
                  largeText && styles.largeFooterColumn,
                ]}
              >
                <Text style={[styles.footerLabel, { writingDirection: isRTL ? "rtl" : "ltr" }]}>
                  {label}
                </Text>
                <Text
                  style={styles.footerAmount}
                  numberOfLines={largeText ? undefined : 1}
                  adjustsFontSizeToFit={!largeText}
                  minimumFontScale={largeText ? undefined : 0.1}
                  maxFontSizeMultiplier={largeText ? 0 : 1.3}
                >
                  {formatAmount(flow.amount)}
                </Text>
              </View>
            );
          })}
        </View>
        {carryoverNote}
      </View>
    );
  }
  return (
    <View style={largeText ? [styles.summary, styles.largeSummary] : styles.summary}>
      {(["gave", "received"] as const).map((direction) => {
        const flow = summary[direction];
        // Keep the translated label and parentheses, with Latin digits matching
        // the amounts in every language.
        const label = t(direction === "gave" ? "person.flows.gave" : "person.flows.received", {
          count: flow.count,
        });
        return (
          <View
            key={direction}
            accessible
            accessibilityLabel={`${label}, ${formatAmount(flow.amount)} ${currency}`}
            // On each row: a hint on the non-accessible container was never read.
            accessibilityHint={flowAccessibilityHint(direction, carryover)}
            style={[styles.line, rowDir(isRTL), largeText && styles.largeLine]}
          >
            <Text
              style={[styles.label, { writingDirection: isRTL ? "rtl" : "ltr" }]}
              numberOfLines={largeText ? undefined : 1}
            >
              {label}
            </Text>
            <Text
              style={[styles.amount, largeText && styles.largeAmount]}
              numberOfLines={largeText ? undefined : 1}
              adjustsFontSizeToFit={!largeText}
              minimumFontScale={largeText ? undefined : 0.65}
            >
              {formatAmount(flow.amount)}
            </Text>
          </View>
        );
      })}
      {carryoverNote}
    </View>
  );
}

function TallyFlowFilterFooter({
  summary,
  isRTL,
  currency,
  filter,
  onDirectionChange,
  interactionEnabled,
  amountsPending,
  carryoverNote,
}: {
  summary: FlowSummary;
  isRTL: boolean;
  currency: string;
  filter: "all" | TallyFlowDirection;
  onDirectionChange: (direction: TallyFlowDirection) => void;
  interactionEnabled: boolean;
  amountsPending: boolean;
  carryoverNote: ReactNode;
}) {
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const reducedMotion = useSheetMotionPreference();
  const animationEnabled = useCustomerBalancePageMotion();
  const [measurement, setMeasurement] = useState({ windowWidth, width: 0 });
  const width = Math.max(
    0,
    measurement.windowWidth === windowWidth && measurement.width > 0
      ? measurement.width
      : windowWidth - 34,
  );
  const compactWidth = Math.min(width / 2, Math.max(TOUCH_MIN, fontScale > 1.3 ? 104 : 80));
  const targetReceivedWidth =
    filter === "received" ? width - compactWidth : filter === "gave" ? compactWidth : width / 2;
  const receivedWidth = useSharedValue(targetReceivedWidth);
  const receivedStyle = useAnimatedStyle(() => ({
    width: largeText ? width : Math.max(0, Math.min(width, receivedWidth.value)),
  }));
  const gaveStyle = useAnimatedStyle(() => ({
    width: largeText ? width : Math.max(0, width - receivedWidth.value),
  }));
  const previousLayout = useRef({ width, targetReceivedWidth });
  const mounted = useRef(true);
  const latest = useRef({ windowWidth, interactionEnabled });
  latest.current = { windowWidth, interactionEnabled };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const resized = previousLayout.current.width !== width;
    const changed = previousLayout.current.targetReceivedWidth !== targetReceivedWidth;
    previousLayout.current = { width, targetReceivedWidth };
    // Compare requested targets on JS; reading the UI value here can block it.
    if (!resized && !changed && animationEnabled && !reducedMotion) return;
    receivedWidth.value =
      reducedMotion || resized || !animationEnabled
        ? targetReceivedWidth
        : withTiming(targetReceivedWidth, { duration: 200, reduceMotion: ReduceMotion.System });
  }, [width, targetReceivedWidth, receivedWidth, reducedMotion, animationEnabled]);
  return (
    <View
      testID="tally-flow-filter-footer"
      style={[styles.footer, styles.interactiveFooter]}
      onLayout={(event) => {
        const measured = event.nativeEvent.layout.width;
        if (
          mounted.current &&
          latest.current.windowWidth === windowWidth &&
          Number.isFinite(measured) &&
          measured > 0
        )
          setMeasurement((previous) =>
            previous.windowWidth === windowWidth && previous.width === measured
              ? previous
              : { windowWidth, width: measured },
          );
      }}
    >
      <View style={[styles.footerColumns, largeText && styles.largeColumns]}>
        {(["received", "gave"] as const).map((direction) => {
          const flow = summary[direction];
          const selected = filter === direction;
          const compact = !largeText && filter !== "all" && !selected;
          const received = direction === "received";
          const targetWidth = largeText
            ? width
            : received
              ? targetReceivedWidth
              : width - targetReceivedWidth;
          const amount = formatAmount(flow.amount);
          const label = t(received ? "person.flows.received" : "person.flows.gave", {
            count: flow.count,
          });
          return (
            <BalanceFilterButton
              key={direction}
              ids={{
                button: `tally-flow-filter-${direction}`,
                content: `tally-flow-content-${direction}`,
                label: `tally-flow-label-${direction}`,
              }}
              incoming={received}
              selected={selected}
              compact={compact}
              disabled={!interactionEnabled}
              isRTL={isRTL}
              largeText={largeText}
              widthStyle={received ? receivedStyle : gaveStyle}
              targetWidth={targetWidth}
              label={
                compact ? t(received ? "person.action.iReceived" : "person.action.iGave") : label
              }
              amount={amount}
              amountsPending={amountsPending}
              accessibilityLabel={`${label}, ${amount} ${currency}`}
              accessibilityHint={flowAccessibilityHint(direction, summary.carryover, selected)}
              onPress={() => {
                if (mounted.current && latest.current.interactionEnabled)
                  onDirectionChange(direction);
              }}
            />
          );
        })}
      </View>
      {carryoverNote}
    </View>
  );
}

const styles = StyleSheet.create({
  // Content-sized up to half the row, so a large balance keeps its room.
  summary: { flexShrink: 1, maxWidth: "50%", minWidth: 0, justifyContent: "center", gap: 6 },
  largeSummary: { width: "100%", maxWidth: "100%" },
  largeLine: { flexDirection: "column", alignItems: "flex-start", gap: 4 },
  largeAmount: { flexShrink: 1, maxWidth: "100%" },
  line: { alignItems: "baseline", justifyContent: "space-between", gap: 10 },
  label: {
    flexShrink: 1,
    fontFamily: fonts.sansRegular,
    fontSize: 12,
    lineHeight: sansLineHeight(12, 18),
    color: colors.textSubtle,
  },
  amount: {
    flexShrink: 0,
    fontFamily: fonts.monoMedium,
    fontSize: 15,
    lineHeight: monoLineHeight(15, 20),
    color: colors.textEmphasis,
  },
  footer: {
    width: "100%",
    maxWidth: "100%",
    minWidth: 0,
    borderTopWidth: 1,
    borderTopColor: colors.borderDefault,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  footerColumns: { direction: "ltr", flexDirection: "row", alignItems: "stretch" },
  largeColumns: { flexDirection: "column", gap: 8 },
  largeFooterColumn: { flex: 0, paddingLeft: 0, paddingRight: 0, borderLeftWidth: 0 },
  interactiveFooter: { paddingHorizontal: 0, paddingVertical: 0, gap: 0 },
  interactiveCarryover: { marginHorizontal: 12, marginBottom: 10 },
  footerColumn: { flex: 1, minWidth: 0, gap: 4 },
  footerReceived: { paddingRight: 14 },
  footerGave: { paddingLeft: 14, borderLeftWidth: 1, borderLeftColor: colors.borderDefault },
  footerLabel: {
    fontFamily: fonts.sansRegular,
    fontSize: 12,
    lineHeight: sansLineHeight(12, 18),
    color: colors.textSubtle,
    textAlign: "left",
  },
  footerAmount: {
    width: "100%",
    minWidth: 0,
    fontFamily: fonts.monoMedium,
    fontSize: 15,
    lineHeight: monoLineHeight(15, 20),
    color: colors.textEmphasis,
    writingDirection: "ltr",
    textAlign: "left",
  },
});
