import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Dimensions,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { colors, goldMoneyPaper, lightMoneyPaper, type MoneyPaperTone } from "../lib/colors";
import { getCurrentCurrencyCode, getCurrencyLabel } from "../lib/currency";
import {
  COMBINED,
  currencyLine,
  lineAmount,
  netOf,
  type CurrencyLine,
} from "../lib/currency-lines";
import {
  selectedCustomerCurrencyCodes,
  type CustomerBalanceFilter,
  type CustomerCurrencyFilter,
} from "../lib/customer-list";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { useRates } from "../lib/exchange-rates-store";
import { fonts, sansLineHeight } from "../lib/fonts";
import { getLocale, t } from "../lib/i18n";
import { currencyBalances } from "../lib/multi-currency-view";
import { ratesCopy } from "../lib/rates-copy";
import { radius, TOUCH_MIN, typography } from "../lib/tokens";
import type { PersonWithBalance } from "../lib/types";
import { useSelfTurning } from "../lib/use-self-turning";
import { CombinedTotal, useCombinedTotal } from "./CombinedTotal";
import { BalanceBar, CurrencyBadge, CurrencyRail, SheetToggle, sideText } from "./CurrencyRail";
import { MoneyPaper, paperPalette } from "./MoneyPaper";
import { MoneyFigure } from "./RollingNumber";
import { useSheetMotionPreference } from "./SheetBackdrop";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const SIDES = ["collect", "pay"] as const;

export type HomeCurrencyBalance = ReturnType<typeof currencyBalances>[number];

export function visibleCurrencyBalances(
  balances: readonly HomeCurrencyBalance[],
  fallback: string,
): HomeCurrencyBalance[] {
  const unique = [...new Map(balances.map((row) => [row.currency, row])).values()];
  const active = unique.filter((row) => row.pending || row.collect !== 0 || row.pay !== 0);
  return active.length
    ? active
    : [
        unique.find((row) => row.currency === fallback) ?? {
          currency: fallback,
          collect: 0,
          pay: 0,
          collectCount: 0,
          payCount: 0,
          pending: false,
        },
      ];
}

/** Every currency at a glance, as in the web app. The strip names them all, the
 * figures show one of them in full and also filter the list, and the sheet lays
 * them out side by side. A kaata that asked for one total finds it in front. */
export function HomeBalanceSummary({
  people,
  balances,
  currency = getCurrentCurrencyCode(),
  gold = false,
  searchOpen = false,
  active = true,
  direction = "all",
  currencyFilter,
  onDirectionChange,
  interactionEnabled = true,
}: {
  people: readonly PersonWithBalance[];
  balances?: readonly HomeCurrencyBalance[];
  currency?: string;
  gold?: boolean;
  searchOpen?: boolean;
  active?: boolean;
  direction?: CustomerBalanceFilter;
  currencyFilter?: CustomerCurrencyFilter;
  onDirectionChange?: (side: CustomerBalanceFilter, currency?: string) => void;
  interactionEnabled?: boolean;
}) {
  const rtl = useIsRTL();
  const locale = getLocale();
  const r = ratesCopy[locale];
  const router = useRouter();
  const { fontScale = 1 } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  // Android can resize the window for the keyboard, so only the real screen
  // decides whether this is a small phone.
  const small = Dimensions.get("screen").height < 500;
  const still = useSheetMotionPreference();
  const selfTurning = useSelfTurning();
  const { loaded } = useRates();
  const rows = useMemo(
    () => visibleCurrencyBalances(balances ?? currencyBalances(people, currency), currency),
    [balances, people, currency],
  );
  const combined = useCombinedTotal(rows);
  const lines: CurrencyLine[] = rows.map(currencyLine);
  if (combined)
    lines.unshift({
      ...combined,
      key: COMBINED,
      label: r.all.replace("{currency}", getCurrencyLabel(combined.currency)),
      name: r.all.replace("{currency}", getCurrencyLabel(combined.currency)),
    });
  const many = lines.length > 1;
  const [key, setKey] = useState("");
  const [chosen, setChosen] = useState(false);
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState(0);
  const filtered = selectedCustomerCurrencyCodes(currencyFilter);
  const only = filtered.length === 1 ? filtered[0] : "";
  useEffect(() => {
    // A list of dollar accounts belongs under the dollar figures.
    if (!only) return;
    setKey(only);
    setChosen(true);
  }, [only]);
  const shown =
    combined && !chosen
      ? 0
      : Math.max(
          0,
          lines.findIndex((line) => line.key === key),
        );
  const line = lines[shown];
  const about = line.key === COMBINED;
  // Where one total says it all, nothing needs to turn by itself. After two
  // rounds the strip rests, so an open phone does not keep drawing.
  const playing =
    many &&
    active &&
    selfTurning &&
    !chosen &&
    !open &&
    !still &&
    !searchOpen &&
    !combined &&
    direction === "all" &&
    turns < lines.length * 2;
  const enabled = interactionEnabled && !!onDirectionChange;
  const show = (index: number) => {
    setChosen(true);
    setKey(lines[index].key);
  };
  const turn = (by: 1 | -1) => setKey(lines[(shown + by + lines.length) % lines.length].key);

  const figures = (
    <View>
      <View style={[styles.pair, largeText && styles.stacked]}>
        {SIDES.map((side) => {
          const selected =
            direction === side &&
            (filtered.length === 0 || (!about && filtered.includes(line.currency)));
          return (
            <SideCard
              key={side}
              side={side}
              line={line}
              gold={gold}
              selected={selected}
              dimmed={
                !selected &&
                direction !== "all" &&
                direction !== side &&
                (filtered.length === 0 || (!about && filtered.includes(line.currency)))
              }
              largeText={largeText}
              enabled={enabled}
              onPress={() => {
                setChosen(true);
                setKey(line.key);
                if (about) onDirectionChange?.(selected ? "all" : side);
                else onDirectionChange?.(side, line.currency);
              }}
            />
          );
        })}
      </View>
      <NetCard line={line} gold={gold} largeText={largeText} />
    </View>
  );
  return (
    <View testID="home-balance-summary" style={[styles.summary, small && styles.compactSummary]}>
      {many && (
        <View style={[styles.bar, rowDir(rtl)]}>
          <CurrencyRail
            testID="home-balance-currencies"
            lines={lines}
            shown={shown}
            playing={playing}
            onShow={show}
            onNext={() => {
              setTurns((count) => count + 1);
              turn(1);
            }}
          />
          <SheetToggle
            testID="home-balance-sheet-toggle"
            open={open}
            label={t("home.total.allCurrencies")}
            onToggle={() => setOpen(!open)}
          />
        </View>
      )}
      {many ? (
        <SwipeFigures
          rtl={rtl}
          onTurn={(by) => {
            setChosen(true);
            turn(by);
          }}
        >
          {figures}
        </SwipeFigures>
      ) : (
        figures
      )}
      {about && (
        <View style={styles.note}>
          <CombinedTotal balances={rows} inset={false} note />
        </View>
      )}
      {many && (
        <Unroll open={open}>
          <View style={styles.sheet}>
            {lines.map((row, index) => (
              <Rise key={row.key} order={index}>
                <CurrencyRow
                  line={row}
                  first={index === 0}
                  selected={index === shown}
                  rtl={rtl}
                  largeText={largeText}
                  onPress={() => show(index)}
                />
              </Rise>
            ))}
            {loaded?.can_manage && !combined && (
              <Pressable
                testID="home-balance-offer"
                accessibilityRole="button"
                onPress={() => router.push("/vault/rates")}
                style={({ pressed }) => [styles.offer, rowDir(rtl), pressed && styles.pressedRow]}
              >
                <Text style={[styles.offerText, textDir(rtl)]}>{r.total}</Text>
                <Ionicons
                  name={rtl ? "chevron-back" : "chevron-forward"}
                  size={14}
                  color={colors.textSubtle}
                />
              </Pressable>
            )}
          </View>
        </Unroll>
      )}
    </View>
  );
}

function SideCard({
  side,
  line,
  gold,
  selected,
  dimmed,
  largeText,
  enabled,
  onPress,
}: {
  side: "collect" | "pay";
  line: CurrencyLine;
  gold: boolean;
  selected: boolean;
  dimmed: boolean;
  largeText: boolean;
  enabled: boolean;
  onPress: () => void;
}) {
  const rtl = useIsRTL();
  const still = useSheetMotionPreference();
  const palette = paperPalette(side, gold ? "gold" : undefined);
  const title = t(`home.total.label.${side}`);
  const amount = lineAmount(line, line[side]);
  const count = line.pending ? "…" : line[side === "collect" ? "collectCount" : "payCount"];
  const spoken =
    count === undefined || count === "…"
      ? null
      : t(count === 1 ? "customers.filteredCount.one" : "customers.filteredCount.other", { count });
  const light = useSharedValue(dimmed ? 0.45 : 1);
  useEffect(() => {
    light.value = still ? (dimmed ? 0.45 : 1) : withTiming(dimmed ? 0.45 : 1, { duration: 220 });
  }, [dimmed, still, light]);
  const dim = useAnimatedStyle(() => ({ opacity: light.value }));
  return (
    <Animated.View style={[styles.side, largeText && styles.stackedSide, dim]}>
      <Pressable
        testID={`home-balance-${side}-${line.key}`}
        accessibilityRole="button"
        accessibilityState={{ selected, disabled: !enabled }}
        accessibilityLabel={[line.label, `${title}: ${ltrIsolate(amount)}`, spoken]
          .filter(Boolean)
          .join(", ")}
        accessibilityHint={selected ? t("customers.balanceFilter.clear") : undefined}
        disabled={!enabled}
        onPress={onPress}
        style={({ pressed }) => pressed && styles.pressed}
      >
        <MoneyPaper
          tone={side}
          look={gold ? "gold" : undefined}
          name={line.key}
          style={[styles.sidePaper, selected && { borderColor: palette.mark }]}
        >
          <View style={[styles.heading, rowDir(rtl)]}>
            <Ionicons
              name={side === "collect" ? "arrow-down" : "arrow-up"}
              size={15}
              color={palette.text}
            />
            <Text
              style={[styles.title, textDir(rtl), { color: palette.text }]}
              numberOfLines={largeText ? 2 : 1}
              adjustsFontSizeToFit={!largeText}
              minimumFontScale={0.75}
            >
              {title}
              {count === undefined ? "" : ` (${count})`}
            </Text>
          </View>
          <MoneyFigure
            testID={`home-balance-amount-${side}-${line.key}`}
            value={amount}
            unit={getCurrencyLabel(line.currency)}
            size={21}
            color={palette.ink}
            right={rtl}
          />
        </MoneyPaper>
      </Pressable>
    </Animated.View>
  );
}

function NetCard({
  line,
  gold,
  largeText,
}: {
  line: CurrencyLine;
  gold: boolean;
  largeText: boolean;
}) {
  const rtl = useIsRTL();
  const { net, side } = netOf(line);
  const look = gold ? "gold" : "light";
  const palette = paperPalette(side, look);
  const label = t(side === "neutral" ? "home.total.net" : `home.total.net.${side}`);
  const amount = lineAmount(line, net);
  return (
    <MoneyPaper
      testID={`home-balance-net-${line.key}`}
      tone={side}
      look={look}
      name={line.key}
      style={styles.net}
      accessible
      accessibilityLabel={
        line.pending
          ? `${line.label}, ${t("home.total.pending")}`
          : `${line.label}, ${label}: ${ltrIsolate(amount)}`
      }
    >
      <View style={[styles.netRow, rowDir(rtl), largeText && styles.stackedNet]}>
        <Appear key={label} style={[styles.netLabel, rowDir(rtl)]}>
          {side !== "neutral" && (
            <Ionicons
              name={side === "collect" ? "arrow-down" : "arrow-up"}
              size={15}
              color={palette.text}
            />
          )}
          <Text style={[styles.title, textDir(rtl), { color: palette.text }]} numberOfLines={2}>
            {label}
          </Text>
        </Appear>
        <View style={largeText ? styles.netFigureStacked : styles.netFigure}>
          <MoneyFigure
            testID={`home-balance-net-amount-${line.key}`}
            value={amount}
            unit={getCurrencyLabel(line.currency)}
            size={17}
            color={palette.ink}
            right={largeText ? rtl : !rtl}
          />
        </View>
      </View>
      <BalanceBar
        collect={line.pending ? 0n : line.collect}
        pay={line.pending ? 0n : line.pay}
        gap={palette.paper}
        tones={gold ? goldMoneyPaper : lightMoneyPaper}
      />
    </MoneyPaper>
  );
}

function CurrencyRow({
  line,
  first,
  selected,
  rtl,
  largeText,
  onPress,
}: {
  line: CurrencyLine;
  first: boolean;
  selected: boolean;
  rtl: boolean;
  largeText: boolean;
  onPress: () => void;
}) {
  const { net, side } = netOf(line);
  const label = t(side === "neutral" ? "home.total.net" : `home.total.net.${side}`);
  const amounts = SIDES.map((of) => lineAmount(line, line[of]));
  // Longer amounts leave no room between them, so the bar gets its own line.
  const long = largeText || amounts.join("").length > 20;
  const bar = (
    <View style={long ? styles.longBar : styles.rowBar}>
      <BalanceBar
        collect={line.pending ? 0n : line.collect}
        pay={line.pending ? 0n : line.pay}
        height={6}
      />
    </View>
  );
  const amount = (of: "collect" | "pay") => (
    <Text
      style={[
        styles.rowAmount,
        { color: line[of] && !line.pending ? sideText(of as MoneyPaperTone) : colors.textMuted },
      ]}
      numberOfLines={1}
      adjustsFontSizeToFit
      maxFontSizeMultiplier={1.4}
    >
      {ltrIsolate(amounts[of === "collect" ? 0 : 1])}
    </Text>
  );
  return (
    <Pressable
      testID={`home-balance-row-${line.key}`}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={
        line.pending
          ? `${line.name}, ${t("home.total.pending")}`
          : [
              line.name,
              `${t("home.total.label.collect")}: ${ltrIsolate(amounts[0])}`,
              `${t("home.total.label.pay")}: ${ltrIsolate(amounts[1])}`,
              `${label}: ${ltrIsolate(lineAmount(line, net))}`,
            ].join(", ")
      }
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        rowDir(rtl),
        !first && styles.rowLine,
        pressed && styles.pressedRow,
      ]}
    >
      <CurrencyBadge code={line.key} selected={selected} />
      <View style={styles.rowBody}>
        <View style={[styles.rowTop, rowDir(rtl)]}>
          <Text style={[styles.rowName, textDir(rtl)]} numberOfLines={1}>
            {line.label}
            {line.name !== line.label && <Text style={styles.rowFull}> {line.name}</Text>}
          </Text>
          <View style={styles.rowNet}>
            {side !== "neutral" && (
              <Ionicons
                name={side === "collect" ? "arrow-down" : "arrow-up"}
                size={13}
                color={sideText(side)}
              />
            )}
            <Text
              style={[styles.rowNetText, { color: sideText(side) }]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.4}
            >
              {ltrIsolate(lineAmount(line, net))}
            </Text>
          </View>
        </View>
        {/* Money received stays on the left in every language. */}
        {long && bar}
        <View style={[styles.rowSides, long && styles.longSides]}>
          {amount("collect")}
          {!long && bar}
          {amount("pay")}
        </View>
      </View>
    </Pressable>
  );
}

/** A sideways swipe over the figures turns to the next currency. */
function SwipeFigures({
  rtl,
  onTurn,
  children,
}: {
  rtl: boolean;
  onTurn: (by: 1 | -1) => void;
  children: ReactNode;
}) {
  const pull = useSharedValue(0);
  const latest = useRef(onTurn);
  latest.current = onTurn;
  const gesture = useMemo(() => {
    const turn = (by: 1 | -1) => latest.current(by);
    return Gesture.Pan()
      .activeOffsetX([-12, 12])
      .failOffsetY([-12, 12])
      .onUpdate(({ translationX }) => {
        "worklet";
        pull.value = Math.sign(translationX) * Math.min(28, Math.abs(translationX) * 0.32);
      })
      .onEnd(({ translationX }) => {
        "worklet";
        if (Math.abs(translationX) > 44) scheduleOnRN(turn, translationX > 0 === rtl ? 1 : -1);
      })
      .onFinalize(() => {
        "worklet";
        pull.value = withTiming(0, { duration: 420, easing: EASE });
      });
  }, [rtl, pull]);
  const pulled = useAnimatedStyle(() => ({ transform: [{ translateX: pull.value }] }));
  return (
    <GestureDetector gesture={gesture}>
      <Animated.View testID="home-balance-figures" style={pulled}>
        {children}
      </Animated.View>
    </GestureDetector>
  );
}

/** Its contents unroll from under the figures and roll up again. */
function Unroll({ open, children }: { open: boolean; children: ReactNode }) {
  const still = useSheetMotionPreference();
  const [mounted, setMounted] = useState(open);
  const [height, setHeight] = useState(0);
  const opened = useSharedValue(0);
  if (open && !mounted) setMounted(true);
  useEffect(() => {
    if (open) {
      if (height) opened.value = still ? 1 : withTiming(1, { duration: 380, easing: EASE });
      return;
    }
    if (still) {
      opened.value = 0;
      setMounted(false);
      return;
    }
    opened.value = withTiming(0, { duration: 300, easing: EASE }, (finished) => {
      if (finished) scheduleOnRN(setMounted, false);
    });
  }, [open, height, still, opened]);
  const roll = useAnimatedStyle(() => ({ height: opened.value * height }));
  if (!mounted) return null;
  return (
    <Animated.View
      testID="home-balance-sheet"
      style={[styles.unroll, roll]}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? "auto" : "no-hide-descendants"}
    >
      <View
        style={styles.unrolled}
        onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
      >
        {children}
      </View>
    </Animated.View>
  );
}

function Rise({ order, children }: { order: number; children: ReactNode }) {
  const still = useSheetMotionPreference();
  const up = useSharedValue(still ? 1 : 0);
  useEffect(() => {
    up.value = still
      ? 1
      : withDelay(60 + Math.min(order, 8) * 45, withTiming(1, { duration: 420, easing: EASE }));
    // Once, when its sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const style = useAnimatedStyle(() => ({
    opacity: up.value,
    transform: [{ translateY: (1 - up.value) * 10 }],
  }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

function Appear({ style, children }: { style: StyleProp<ViewStyle>; children: ReactNode }) {
  const still = useSheetMotionPreference();
  const seen = useSharedValue(still ? 1 : 0);
  useEffect(() => {
    seen.value = still ? 1 : withTiming(1, { duration: 420, easing: EASE });
  }, [still, seen]);
  const appear = useAnimatedStyle(() => ({
    opacity: seen.value,
    transform: [{ translateY: (1 - seen.value) * 5 }],
  }));
  return <Animated.View style={[style, appear]}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  summary: {
    marginHorizontal: 16,
    marginTop: 4,
    marginBottom: 16,
    direction: "ltr",
    flexShrink: 0,
  },
  compactSummary: { marginTop: 2, marginBottom: 8 },
  bar: { gap: 8, marginBottom: 8 },
  pair: { flexDirection: "row", gap: 8, direction: "ltr" },
  stacked: { flexDirection: "column" },
  side: { flex: 1, minWidth: 0 },
  stackedSide: { flex: 0 },
  sidePaper: { paddingHorizontal: 13, paddingTop: 10, paddingBottom: 11, gap: 3 },
  pressed: { opacity: 0.75 },
  heading: { alignItems: "center", gap: 5 },
  title: {
    flexShrink: 1,
    fontFamily: fonts.sansMedium,
    fontSize: 13,
    lineHeight: sansLineHeight(13, 20),
  },
  net: { marginTop: 8, paddingHorizontal: 13, paddingTop: 9, paddingBottom: 12, gap: 8 },
  netRow: { alignItems: "center", gap: 10 },
  stackedNet: { flexDirection: "column", alignItems: "stretch", gap: 2 },
  netLabel: { alignItems: "center", gap: 5, flexShrink: 1, maxWidth: "58%" },
  netFigure: { flex: 1, minWidth: 0 },
  netFigureStacked: { alignSelf: "stretch" },
  note: { marginTop: 4 },
  unroll: { overflow: "hidden" },
  unrolled: { position: "absolute", top: 0, left: 0, right: 0, paddingTop: 8 },
  sheet: {
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    backgroundColor: colors.bgDefault,
  },
  row: { alignItems: "flex-start", gap: 10, paddingHorizontal: 13, paddingVertical: 11 },
  rowLine: { borderTopWidth: 1, borderTopColor: colors.borderDefault },
  pressedRow: { backgroundColor: colors.bgMuted },
  rowBody: { flex: 1, minWidth: 0, gap: 3 },
  rowTop: { alignItems: "center", gap: 8 },
  rowName: {
    flex: 1,
    minWidth: 0,
    fontFamily: fonts.sansSemi,
    fontSize: 14,
    lineHeight: sansLineHeight(14, 21),
    color: colors.textEmphasis,
  },
  rowFull: { fontFamily: fonts.sansRegular, fontSize: 13, color: colors.textSubtle },
  rowNet: { direction: "ltr", flexDirection: "row", alignItems: "center", gap: 3 },
  rowNetText: {
    fontFamily: fonts.sansSemi,
    fontSize: 15,
    lineHeight: sansLineHeight(15, 22),
    writingDirection: "ltr",
  },
  rowSides: { direction: "ltr", flexDirection: "row", alignItems: "center", gap: 10 },
  longSides: { justifyContent: "space-between" },
  rowBar: { flex: 1, minWidth: 0 },
  longBar: { marginVertical: 4 },
  rowAmount: {
    flexShrink: 1,
    fontFamily: fonts.sansMedium,
    fontSize: 13,
    lineHeight: sansLineHeight(13, 19),
    writingDirection: "ltr",
  },
  offer: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    borderTopWidth: 1,
    borderTopColor: colors.borderDefault,
    backgroundColor: "#FAFAFA",
  },
  offerText: { ...typography.bodySm, fontFamily: fonts.sansMedium, color: colors.textDefault },
});
