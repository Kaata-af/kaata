import { Ionicons } from "@expo/vector-icons";
import { useIsFocused } from "expo-router";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  AppState,
  Dimensions,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
} from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { colors } from "../lib/colors";
import {
  selectedCustomerCurrencyCodes,
  type CustomerBalanceFilter,
  type CustomerCurrencyFilter,
} from "../lib/customer-list";
import { getCurrentCurrencyCode, getCurrencyLabel, getCurrencySymbol } from "../lib/currency";
import { textDir, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { formatAmount } from "../lib/format";
import { getLocale, t, type LocaleCode } from "../lib/i18n";
import { formatMinorAmount, toMinorUnits } from "../lib/money";
import { currencyBalances } from "../lib/multi-currency-view";
import type { PersonWithBalance } from "../lib/types";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { BalanceCardGlass } from "./BalanceCardGlass";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const PAGE_GAP = 12;
// Android prefetch catch-up must settle before its page can be painted. Keep
// iOS's existing passive layout timing and presentation unchanged.
const useCardLayoutEffect = Platform.OS === "android" ? useLayoutEffect : useEffect;

// Use the same balance colors as the customer page for amounts and arrows.
const board = {
  surface: colors.bgBalanceGlass,
  rule: colors.borderBalanceGlass,
  text: colors.textEmphasis,
  muted: colors.textSubtle,
  collect: colors.collectStrong,
  pay: colors.payStrong,
} as const;

export type HomeCurrencyBalance = ReturnType<typeof currencyBalances>[number];

// Keep the difference in exact cents. Even when both totals fit in major
// units, converting their difference back to a number can lose a cent.
function netBalance(row: HomeCurrencyBalance) {
  const minor = row.pending ? 0 : toMinorUnits(row.collect) - toMinorUnits(row.pay);
  const side = minor > 0 ? "collect" : minor < 0 ? "pay" : null;
  const label = t(
    side === "collect"
      ? "home.total.net.collect"
      : side === "pay"
        ? "home.total.net.pay"
        : "home.total.net",
  );
  const amount = row.pending ? "…" : formatMinorAmount(minor);
  return {
    side,
    label,
    amount,
    spoken: row.pending ? t("home.total.pending") : `${label}: ${amount}`,
  } as const;
}

function customerCountLabel(row: HomeCurrencyBalance, side: "collect" | "pay") {
  const count = row.pending ? "…" : row[side === "collect" ? "collectCount" : "payCount"];
  return t(count === 1 ? "customers.filteredCount.one" : "customers.filteredCount.other", {
    count,
  });
}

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

/** One board per currency. Its two sides also control the list's
 * balance filter, while native horizontal scrolling moves between currencies. */
export function HomeBalanceSummary({
  people,
  balances,
  currency = getCurrentCurrencyCode(),
  searchOpen = false,
  active = true,
  direction: balanceDirection = "all",
  currencyFilter,
  onDirectionChange,
  interactionEnabled = true,
  renderFooter,
}: {
  people: readonly PersonWithBalance[];
  balances?: readonly HomeCurrencyBalance[];
  currency?: string;
  searchOpen?: boolean;
  active?: boolean;
  direction?: CustomerBalanceFilter;
  currencyFilter?: CustomerCurrencyFilter;
  onDirectionChange?: (side: "collect" | "pay", currency: string) => void;
  interactionEnabled?: boolean;
  renderFooter?: (currency: string) => React.ReactNode;
}) {
  const isRTL = useIsRTL();
  const locale = getLocale();
  const focused = useIsFocused();
  const { width, fontScale = 1 } = useWindowDimensions();
  // Android can resize the window for the IME. Only the physical screen size
  // selects the small-screen layout, so opening search never shrinks the cards.
  const small = Dimensions.get("screen").height < 500;
  const rows = visibleCurrencyBalances(balances ?? currencyBalances(people, currency), currency);
  const codes = JSON.stringify(rows.map((row) => row.currency));
  const scroll = useRef<ScrollViewInstance | null>(null);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const viewport = measuredWidth || Math.max(0, width - 32);
  const multiple = rows.length > 1;
  const pageWidth = Math.max(0, viewport);
  const step = pageWidth + PAGE_GAP;
  const largeText = fontScale > 1.3;
  // Like the customer balance carousel, large text uses the tallest page's
  // natural height. In regular text the net uses one row either way, in the
  // existing currency header or below the pair when the symbols are inline.
  const cardHeight = largeText ? undefined : (small ? 128 : 156) * Math.max(1, fontScale);
  const selectedCurrencies = selectedCustomerCurrencyCodes(currencyFilter);
  const [position, setPosition] = useState(0);
  const selectedCode = useRef(rows[0].currency);
  const offset = useRef(0);
  const stopped = useRef(false);
  const [manuallyStopped, setManuallyStopped] = useState(false);
  const [appState, setAppState] = useState(AppState.currentState);
  const [windowFocused, setWindowFocused] = useState(true);
  // Wait for both queries before starting motion. An initial async response
  // must not overwrite a preference changed while that query was in flight.
  const [screenReader, setScreenReader] = useState(true);
  const reducedMotion = useSheetMotionPreference();
  // Only two extra cards are needed for a seamless edge in either direction.
  // Assistive navigation uses the real cards and wraps through its controls.
  const loop = multiple && !screenReader;
  const geometry = useRef({ codes, step, loop, epoch: 0 });
  const previousGeometry = geometry.current;
  if (
    previousGeometry.codes !== codes ||
    previousGeometry.step !== step ||
    previousGeometry.loop !== loop
  )
    geometry.current = { codes, step, loop, epoch: previousGeometry.epoch + 1 };
  const epoch = geometry.current.epoch;
  const retainedIndex = rows.findIndex((row) => row.currency === selectedCode.current);
  const alignedIndex =
    retainedIndex < 0 ? Math.max(0, Math.min(rows.length - 1, position)) : retainedIndex;
  const initialOffset = useRef({ epoch: -1, x: 0 });
  if (initialOffset.current.epoch !== epoch) {
    initialOffset.current = { epoch, x: (alignedIndex + (loop ? 1 : 0)) * step };
    offset.current = initialOffset.current.x;
    selectedCode.current = rows[alignedIndex].currency;
  }
  // Native scroll commands store their destination before the first frame.
  // Track the observed viewport separately so Android only lays out the cards
  // actually on screen, including either physical copy at the loop boundary.
  const [motionPages, setMotionPages] = useState({ epoch: -1, first: 0, last: 0 });
  const initialPhysical = Math.round(initialOffset.current.x / step);
  const visibleMotionPages =
    motionPages.epoch === epoch ? motionPages : { first: initialPhysical, last: initialPhysical };
  const dragging = useRef(false);
  const touching = useRef(false);
  const nativeCommand = useRef<{ epoch: number; x: number; animated: boolean } | null>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleVersion = useRef(0);
  useEffect(() => {
    let alive = true;
    let readerChanged = false;
    const reader = AccessibilityInfo.addEventListener("screenReaderChanged", (value) => {
      readerChanged = true;
      if (alive) setScreenReader(value);
    });
    void AccessibilityInfo.isScreenReaderEnabled()
      .then((value) => {
        if (alive && !readerChanged) setScreenReader(value);
      })
      .catch(() => undefined);
    const app = AppState.addEventListener("change", (value) => {
      if (alive) setAppState(value);
    });
    const blur =
      Platform.OS === "android"
        ? AppState.addEventListener("blur", () => {
            if (alive) setWindowFocused(false);
          })
        : null;
    const focus =
      Platform.OS === "android"
        ? AppState.addEventListener("focus", () => {
            if (alive) setWindowFocused(true);
          })
        : null;
    return () => {
      alive = false;
      reader.remove();
      app.remove();
      blur?.remove();
      focus?.remove();
    };
  }, []);
  const autoAllowed =
    active &&
    focused &&
    appState === "active" &&
    windowFocused &&
    !small &&
    !searchOpen &&
    !screenReader &&
    !reducedMotion &&
    !manuallyStopped &&
    multiple &&
    measuredWidth > 0;
  const latest = useRef({ autoAllowed, epoch });
  latest.current = { autoAllowed, epoch };
  const mounted = useRef(true);
  const latestInteraction = useRef({
    onDirectionChange,
    currencies: rows.map((row) => row.currency),
    enabled: false,
  });
  latestInteraction.current = {
    onDirectionChange,
    currencies: rows.map((row) => row.currency),
    enabled: interactionEnabled && active && focused && appState === "active" && windowFocused,
  };
  const timerVersion = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      timerVersion.current++;
      settleVersion.current++;
      if (settleTimer.current !== null) clearTimeout(settleTimer.current);
      settleTimer.current = null;
    };
  }, []);
  const stopAutomaticScroll = useCallback(() => {
    if (!mounted.current) return;
    stopped.current = true;
    setManuallyStopped(true);
  }, []);
  const toggleDirection = useCallback(
    (side: "collect" | "pay", rowCurrency: string) => {
      const latest = latestInteraction.current;
      if (
        !mounted.current ||
        !latest.enabled ||
        !latest.onDirectionChange ||
        !latest.currencies.includes(rowCurrency)
      )
        return;
      stopAutomaticScroll();
      latest.onDirectionChange(side, rowCurrency);
    },
    [stopAutomaticScroll],
  );
  const currentGeometry = () => mounted.current && latest.current.epoch === epoch;
  const cancelSettle = () => {
    settleVersion.current++;
    if (settleTimer.current !== null) clearTimeout(settleTimer.current);
    settleTimer.current = null;
  };
  const physicalIndex = (x: number) =>
    Math.max(0, Math.min(rows.length - 1 + (loop ? 2 : 0), Math.round(x / step)));
  const logicalIndex = (physical: number) =>
    loop ? (physical - 1 + rows.length) % rows.length : physical;
  const observeMotionOffset = (x: number) => {
    if (Platform.OS !== "android") return;
    const lastPage = rows.length - 1 + (loop ? 2 : 0);
    // Card rectangles exclude the gap. Fractional native offsets near a snap
    // must not treat the empty gutter as a second visible page; genuine partial
    // card intersections still keep both pages current and animated.
    const first = Math.max(0, Math.min(lastPage, Math.floor((x + PAGE_GAP) / step)));
    const last = Math.max(first, Math.min(lastPage, Math.ceil((x + pageWidth) / step) - 1));
    setMotionPages((previous) =>
      previous.epoch === epoch && previous.first === first && previous.last === last
        ? previous
        : { epoch, first, last },
    );
  };
  const observeOffset = (x: number) => {
    if (!currentGeometry() || !Number.isFinite(x)) return false;
    offset.current = Math.max(0, Math.min((rows.length - 1 + (loop ? 2 : 0)) * step, x));
    observeMotionOffset(offset.current);
    const logical = logicalIndex(physicalIndex(offset.current));
    selectedCode.current = rows[logical].currency;
    setPosition(logical);
    return true;
  };
  const scrollToPhysical = (physical: number, animated: boolean) => {
    if (!currentGeometry()) return;
    cancelSettle();
    const next = physicalIndex(physical * step);
    const x = next * step;
    // Update before the native command: a nonanimated scroll can synchronously
    // finish on iOS, and an interrupted Android animation can emit an old end.
    nativeCommand.current = { epoch, x, animated };
    offset.current = x;
    if (!animated) {
      observeMotionOffset(x);
      const logical = logicalIndex(next);
      selectedCode.current = rows[logical].currency;
      setPosition(logical);
    }
    scroll.current?.scrollTo({ x, animated });
  };
  const boundaryPage = (x = offset.current) => {
    if (!loop || !Number.isFinite(x)) return null;
    const physical = physicalIndex(x);
    if (Math.abs(x - physical * step) > 1) return null;
    return physical === 0 ? rows.length : physical === rows.length + 1 ? 1 : null;
  };
  const settleBoundary = () => {
    if (!currentGeometry() || dragging.current || touching.current) return;
    const target = boundaryPage();
    if (target !== null) scrollToPhysical(target, false);
  };
  const queueBoundarySettle = (endX?: number) => {
    cancelSettle();
    if (
      !currentGeometry() ||
      dragging.current ||
      touching.current ||
      (endX === undefined ? boundaryPage() === null : !Number.isFinite(endX))
    )
      return;
    const version = settleVersion.current;
    // A slow drag may end without momentum. Only recycle after native scroll
    // events have been quiet, never underneath an active finger or glide.
    settleTimer.current = setTimeout(() => {
      if (!currentGeometry() || settleVersion.current !== version) return;
      settleTimer.current = null;
      if (dragging.current || touching.current) return;
      if (endX !== undefined) {
        // Momentum end can contain a newer final offset than the throttled
        // onScroll stream. Adopt it only after no newer motion has arrived.
        observeOffset(endX);
        nativeCommand.current = { epoch, x: offset.current, animated: false };
      }
      settleBoundary();
    }, 140);
  };
  const scrollToPosition = (index: number, animated: boolean) => {
    const next = ((index % rows.length) + rows.length) % rows.length;
    scrollToPhysical(next + (loop ? 1 : 0), animated);
  };
  // Retire old native callbacks with the old geometry. The new scroller starts
  // at the retained real currency before its first frame, not at a clone.
  useEffect(() => {
    dragging.current = false;
    touching.current = false;
    cancelSettle();
    scrollToPosition(alignedIndex, false);
    return cancelSettle;
    // Amount refreshes retain both the geometry and manual control.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch]);
  useEffect(() => {
    // Turning motion off also ends an autoplay glide already sent to native.
    // User-controlled dragging and its native scroll physics keep ownership.
    if (
      reducedMotion &&
      nativeCommand.current?.epoch === epoch &&
      nativeCommand.current.animated &&
      !dragging.current &&
      !touching.current
    )
      scrollToPosition(alignedIndex, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reducedMotion, epoch]);
  useEffect(() => {
    const version = ++timerVersion.current;
    if (!autoAllowed) return;
    let timer: ReturnType<typeof setTimeout>;
    const queue = () => {
      timer = setTimeout(() => {
        if (
          !mounted.current ||
          version !== timerVersion.current ||
          stopped.current ||
          !latest.current.autoAllowed ||
          latest.current.epoch !== epoch ||
          !scroll.current
        )
          return;
        // A missed native end cannot strand autoplay at a sentinel. Normalize
        // invisibly first, then always advance one adjacent card forward.
        settleBoundary();
        scrollToPhysical(physicalIndex(offset.current) + 1, true);
        queue();
      }, 5000);
    };
    queue();
    return () => {
      timerVersion.current++;
      clearTimeout(timer);
    };
    // The trailing first-currency copy makes the last-to-first turn adjacent.
    // A refresh does not restart the cadence or resume manual control.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoAllowed, epoch]);
  const shownPosition = Math.max(0, Math.min(position, rows.length - 1));
  const current = rows[shownPosition];
  const pages = [
    ...(loop ? [{ row: rows[rows.length - 1], kind: "leading" as const }] : []),
    ...rows.map((row) => ({ row, kind: "real" as const })),
    ...(loop ? [{ row: rows[0], kind: "trailing" as const }] : []),
  ];
  const prefetchedCurrencies = new Set(
    pages
      .filter(
        (_, physical) =>
          physical >= visibleMotionPages.first - 1 && physical <= visibleMotionPages.last + 1,
      )
      .map(({ row }) => row.currency),
  );
  const summaryLabel = current.pending
    ? `${getCurrencyLabel(current.currency)}, ${t("home.total.pending")}`
    : `${getCurrencyLabel(current.currency)}, ${t("home.total.label.collect")}: ${formatAmount(current.collect)}, ${customerCountLabel(current, "collect")}, ${t("home.total.label.pay")}: ${formatAmount(current.pay)}, ${customerCountLabel(current, "pay")}, ${netBalance(current).spoken}`;
  const thumbWidth = Math.min(viewport, Math.max(24, viewport / rows.length));
  return (
    <View
      style={[styles.summary, small && styles.compactSummary]}
      onTouchStart={() => {
        if (!currentGeometry()) return;
        touching.current = true;
        cancelSettle();
        stopAutomaticScroll();
      }}
      onTouchEnd={() => {
        if (!currentGeometry()) return;
        touching.current = false;
        queueBoundarySettle();
      }}
      onTouchCancel={() => {
        if (!currentGeometry()) return;
        touching.current = false;
        queueBoundarySettle();
      }}
      accessible={false}
    >
      <ScrollView
        key={epoch}
        ref={scroll}
        contentOffset={{ x: initialOffset.current.x, y: 0 }}
        horizontal
        accessible={false}
        style={{ height: cardHeight, flexGrow: 0, flexShrink: 0, direction: "ltr" }}
        contentContainerStyle={{
          gap: PAGE_GAP,
          direction: "ltr",
          alignItems: "stretch",
        }}
        scrollEnabled={multiple}
        showsHorizontalScrollIndicator={false}
        // Absolute targets avoid accumulated interval rounding on Android
        // phones whose density turns the inter-card gap into half a pixel.
        snapToOffsets={pages.map((_, index) => index * step)}
        decelerationRate="fast"
        bounces={multiple && !loop}
        overScrollMode={multiple && !loop ? "auto" : "never"}
        onLayout={(event) => {
          const next = event.nativeEvent.layout.width;
          if (currentGeometry() && Number.isFinite(next) && next > 0) setMeasuredWidth(next);
        }}
        onScrollBeginDrag={() => {
          if (!currentGeometry()) return;
          stopAutomaticScroll();
          dragging.current = true;
          nativeCommand.current = null;
          cancelSettle();
        }}
        onScroll={(event) => {
          const x = event.nativeEvent.contentOffset.x;
          if (observeOffset(x)) queueBoundarySettle();
        }}
        onScrollEndDrag={(event) => {
          if (!currentGeometry()) return;
          dragging.current = false;
          touching.current = false;
          if (observeOffset(event.nativeEvent.contentOffset.x)) {
            const velocity = event.nativeEvent.velocity?.x;
            const target = event.nativeEvent.targetContentOffset?.x;
            const stoppedAtEdge =
              Number.isFinite(velocity) &&
              Math.abs(velocity ?? 0) < 0.01 &&
              (!Number.isFinite(target) || Math.abs((target ?? 0) - offset.current) <= 1);
            if (stoppedAtEdge) settleBoundary();
            else queueBoundarySettle();
          }
        }}
        onMomentumScrollBegin={() => {
          if (currentGeometry()) cancelSettle();
        }}
        onMomentumScrollEnd={(event) => {
          if (!currentGeometry() || dragging.current || touching.current) return;
          const x = event.nativeEvent.contentOffset.x;
          // Ignore an older animation's end, including the sentinel end which
          // follows our own nonanimated recenter command.
          if (!Number.isFinite(x)) return;
          const command = nativeCommand.current;
          if (command?.epoch === epoch) {
            if (Math.abs(x - command.x) > 1) return;
          } else if (Math.abs(x - offset.current) > 1) {
            queueBoundarySettle(x);
            return;
          }
          cancelSettle();
          if (observeOffset(x)) {
            nativeCommand.current = { epoch, x, animated: false };
            settleBoundary();
          }
        }}
        scrollEventThrottle={64}
        keyboardShouldPersistTaps="always"
      >
        {pages.map(({ row, kind }, physical) => (
          <CurrencyBalanceCard
            key={`${row.currency}:${kind}`}
            idPrefix={kind === "real" ? "home-balance" : `home-balance-loop-${kind}`}
            row={row}
            multiple={multiple}
            pageWidth={pageWidth}
            cardHeight={cardHeight}
            small={small}
            fontScale={fontScale}
            isRTL={isRTL}
            locale={locale}
            reducedMotion={reducedMotion}
            prefetched={Platform.OS !== "android" || prefetchedCurrencies.has(row.currency)}
            animationEnabled={
              Platform.OS !== "android" ||
              (active &&
                focused &&
                appState === "active" &&
                windowFocused &&
                physical >= visibleMotionPages.first &&
                physical <= visibleMotionPages.last)
            }
            direction={
              selectedCurrencies.length === 0 || selectedCurrencies.includes(row.currency)
                ? balanceDirection
                : "all"
            }
            visible={kind === "real" && row.currency === current.currency}
            enabled={latestInteraction.current.enabled && !!onDirectionChange}
            onDirectionChange={toggleDirection}
          />
        ))}
      </ScrollView>
      {multiple ? (
        <View
          testID="home-balance-currency-navigation"
          style={styles.track}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={summaryLabel}
          accessibilityValue={{ min: 1, max: rows.length, now: shownPosition + 1 }}
          accessibilityActions={[
            { name: "increment", label: t("home.total.nextCurrency") },
            { name: "decrement", label: t("home.total.previousCurrency") },
          ]}
          onAccessibilityTap={stopAutomaticScroll}
          onAccessibilityAction={(event) => {
            stopAutomaticScroll();
            if (event.nativeEvent.actionName === "increment")
              scrollToPosition(shownPosition + 1, false);
            else if (event.nativeEvent.actionName === "decrement")
              scrollToPosition(shownPosition - 1, false);
          }}
        >
          <View
            style={[
              styles.thumb,
              {
                width: thumbWidth,
                transform: [
                  { translateX: ((viewport - thumbWidth) * shownPosition) / (rows.length - 1) },
                ],
              },
            ]}
          />
        </View>
      ) : null}
      {renderFooter?.(current.currency)}
    </View>
  );
}

type CurrencyBalanceCardProps = {
  idPrefix?: string;
  row: HomeCurrencyBalance;
  multiple: boolean;
  pageWidth: number;
  cardHeight: number | undefined;
  small: boolean;
  fontScale: number;
  isRTL: boolean;
  locale: LocaleCode;
  reducedMotion: boolean;
  prefetched: boolean;
  animationEnabled: boolean;
  direction: CustomerBalanceFilter;
  visible: boolean;
  enabled: boolean;
  onDirectionChange: (side: "collect" | "pay", currency: string) => void;
};

function sameAndroidCard(before: CurrencyBalanceCardProps, after: CurrencyBalanceCardProps) {
  if (Platform.OS !== "android") return false;
  // Data, language (including Dari → Pashto), dimensions, motion and access
  // changes always publish. Only a far page's direction may wait; entering the
  // viewport-plus-neighbors range forces a fresh render before it is needed.
  const keys = Object.keys(after) as (keyof CurrencyBalanceCardProps)[];
  if (Object.keys(before).length !== keys.length) return false;
  return keys.every((key) => {
    if (key === "direction" && !after.prefetched) return true;
    if (key === "row")
      return (
        before.row.currency === after.row.currency &&
        Object.is(before.row.collect, after.row.collect) &&
        Object.is(before.row.pay, after.row.pay) &&
        before.row.collectCount === after.row.collectCount &&
        before.row.payCount === after.row.payCount &&
        before.row.pending === after.row.pending
      );
    return Object.is(before[key], after[key]);
  });
}

/** Each denomination owns its animation so a currency-specific filter never
 * stretches another currency's collect/pay pair. Android defers far-page-only
 * direction changes instead of rebuilding their native text on every swipe. */
const CurrencyBalanceCard = memo(function CurrencyBalanceCard({
  idPrefix = "home-balance",
  row,
  multiple,
  pageWidth,
  cardHeight,
  small,
  fontScale,
  isRTL,
  reducedMotion,
  prefetched,
  animationEnabled,
  direction,
  visible,
  enabled,
  onDirectionChange,
}: CurrencyBalanceCardProps) {
  const largeText = fontScale > 1.3;
  const innerWidth = Math.max(0, pageWidth - 2);
  const compactWidth = Math.min(innerWidth / 2, fontScale > 1.3 ? 92 : 80);
  const targetCollectWidth =
    direction === "collect"
      ? innerWidth - compactWidth
      : direction === "pay"
        ? compactWidth
        : innerWidth / 2;
  const amountWidth = Math.max(
    1,
    (direction === "all" ? innerWidth / 2 : innerWidth - compactWidth) - (small ? 16 : 24) - 1,
  );
  const collectWidth = useSharedValue(targetCollectWidth);
  const collectStyle = useAnimatedStyle(() => ({
    width: largeText ? innerWidth : Math.max(0, Math.min(innerWidth, collectWidth.value)),
  }));
  const payStyle = useAnimatedStyle(() => ({
    width: largeText ? innerWidth : Math.max(0, innerWidth - collectWidth.value),
  }));
  const previousLayout = useRef({ pageWidth, targetCollectWidth, prefetched });
  useCardLayoutEffect(() => {
    // Resize immediately when rotating; only the user's filter change stretches
    // the pair. Amount refreshes and keyboard events never restart this motion.
    const resized = previousLayout.current.pageWidth !== pageWidth;
    const changed = previousLayout.current.targetCollectWidth !== targetCollectWidth;
    const entering = prefetched && !previousLayout.current.prefetched;
    previousLayout.current = { pageWidth, targetCollectWidth, prefetched };
    // Comparing requested targets avoids a synchronous UI-runtime read on JS.
    // Prefetched neighbors and pages arriving from farther away take their
    // final layout immediately; a carousel swipe never replays old filters.
    if (!resized && !changed && !entering && animationEnabled && !reducedMotion) return;
    collectWidth.value =
      reducedMotion || resized || entering || !animationEnabled
        ? targetCollectWidth
        : withTiming(targetCollectWidth, { duration: 200 });
  }, [targetCollectWidth, pageWidth, reducedMotion, prefetched, animationEnabled, collectWidth]);
  const net = netBalance(row);
  const netColor = net.side ? board[net.side] : board.muted;
  const symbol = multiple ? null : getCurrencySymbol(row.currency);
  const netLine = (
    <View
      testID={`${idPrefix}-net-${row.currency}`}
      accessible
      accessibilityLabel={`${getCurrencyLabel(row.currency)}, ${net.spoken}`}
      style={[
        styles.netLine,
        isRTL && styles.reverse,
        multiple ? styles.netInHeader : styles.netFooter,
        !multiple && small && styles.compactBar,
        largeText && styles.wrap,
      ]}
    >
      <View style={[styles.netHeading, isRTL && styles.reverse]}>
        {net.side && (
          <Ionicons
            name={net.side === "collect" ? "arrow-down-outline" : "arrow-up-outline"}
            size={14}
            color={netColor}
          />
        )}
        <Text
          accessible={false}
          style={[styles.netLabel, textDir(isRTL)]}
          numberOfLines={largeText ? undefined : 1}
          adjustsFontSizeToFit={!largeText}
          maxFontSizeMultiplier={0}
        >
          {net.label}
        </Text>
      </View>
      <View style={[styles.valueRow, styles.netValue, largeText && styles.largeValueRow]}>
        {symbol && (
          <Text accessible={false} style={[styles.amountSymbol, { color: netColor, fontSize: 13 }]}>
            {symbol}
          </Text>
        )}
        <Text
          testID={`${idPrefix}-net-amount-${row.currency}`}
          accessible={false}
          style={[styles.amount, { color: netColor, fontSize: 15 }]}
          numberOfLines={largeText ? undefined : 1}
          adjustsFontSizeToFit={!largeText}
          maxFontSizeMultiplier={0}
        >
          {net.amount}
        </Text>
      </View>
    </View>
  );
  return (
    <View
      testID={`${idPrefix}-${row.currency}`}
      style={[styles.page, { width: pageWidth, height: cardHeight }]}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
    >
      <BalanceCardGlass />
      {multiple ? (
        <View style={[styles.boardHeader, small && styles.compactBar, largeText && styles.wrap]}>
          <Text
            testID={`${idPrefix}-currency-${row.currency}`}
            accessible={false}
            style={styles.currency}
            maxFontSizeMultiplier={0}
            numberOfLines={largeText ? undefined : 1}
            adjustsFontSizeToFit={!largeText}
          >
            {getCurrencyLabel(row.currency)}
          </Text>
          {netLine}
        </View>
      ) : null}
      <View style={[styles.quoteRow, largeText && styles.largeQuoteRow]}>
        {(["collect", "pay"] as const).map((side) => {
          const collect = side === "collect";
          const selected = direction === side;
          const compact = !largeText && direction !== "all" && !selected;
          const title = t(collect ? "home.total.label.collect" : "home.total.label.pay");
          const tone = collect ? board.collect : board.pay;
          const amount = row.pending ? "…" : formatAmount(row[side]);
          const countLabel = customerCountLabel(row, side);
          const symbolSize = small ? 12 : 14;
          const symbolWidth = symbol
            ? symbol.length * symbolSize * 0.8 * Math.max(1, fontScale) + 6
            : 0;
          const baseAmountSize = small ? 20 : 30;
          const amountSize = !largeText && amount.length > 10 ? (small ? 16 : 18) : baseAmountSize;
          // Keep every digit even at the largest supported money values.
          // Mono glyphs use about 0.6em; leave headroom for scaled fonts.
          const minimumScale = Math.min(
            0.5,
            Math.max(
              0.01,
              Math.max(1, amountWidth - symbolWidth) /
                (amount.length * amountSize * 0.65 * Math.max(1, fontScale)),
            ),
          );
          return (
            <AnimatedPressable
              key={side}
              testID={`${idPrefix}-${side}-${row.currency}`}
              accessible
              accessibilityRole="button"
              accessibilityLabel={`${getCurrencyLabel(row.currency)}, ${title}: ${amount}, ${countLabel}`}
              accessibilityHint={selected ? t("customers.balanceFilter.clear") : undefined}
              accessibilityState={{
                selected,
                disabled: !enabled,
              }}
              disabled={!enabled}
              onPress={() => onDirectionChange(side, row.currency)}
              style={[
                styles.card,
                !collect && styles.payCard,
                small && styles.compactCard,
                compact && styles.collapsedCard,
                selected && {
                  backgroundColor: collect ? colors.collectBg : colors.payBg,
                },
                collect ? collectStyle : payStyle,
                largeText && styles.largeCard,
                largeText && !collect && styles.largePayCard,
              ]}
            >
              <View style={[styles.heading, compact && styles.collapsedHeading]}>
                <Ionicons
                  name={collect ? "arrow-down-outline" : "arrow-up-outline"}
                  size={compact ? 18 : 12}
                  color={tone}
                />
                <Text
                  accessible={false}
                  style={[
                    styles.label,
                    textDir(isRTL),
                    compact && styles.collapsedLabel,
                    selected && { color: tone },
                  ]}
                  numberOfLines={largeText ? undefined : compact ? 2 : 1}
                  adjustsFontSizeToFit={!largeText}
                  maxFontSizeMultiplier={largeText ? 0 : 1.3}
                >
                  {title}
                </Text>
              </View>
              {!compact ? (
                <View style={[styles.values, largeText && styles.largeValues]}>
                  <View style={[styles.valueRow, largeText && styles.largeValueRow]}>
                    {symbol ? (
                      <Text
                        testID={`${idPrefix}-symbol-${side}-${row.currency}`}
                        accessible={false}
                        style={[
                          styles.amountSymbol,
                          {
                            color: row.pending || row[side] === 0 ? board.muted : tone,
                            fontSize: symbolSize,
                          },
                        ]}
                        numberOfLines={1}
                        maxFontSizeMultiplier={0}
                      >
                        {symbol}
                      </Text>
                    ) : null}
                    <Text
                      testID={`${idPrefix}-amount-${side}-${row.currency}`}
                      accessible={false}
                      style={[
                        styles.amount,
                        {
                          color: row.pending || row[side] === 0 ? board.muted : tone,
                          fontSize: amountSize,
                        },
                      ]}
                      numberOfLines={largeText ? undefined : 1}
                      adjustsFontSizeToFit={!largeText}
                      minimumFontScale={largeText ? undefined : minimumScale}
                      maxFontSizeMultiplier={0}
                    >
                      {amount}
                    </Text>
                  </View>
                </View>
              ) : null}
              <Text
                testID={`${idPrefix}-count-${side}-${row.currency}`}
                accessible={false}
                style={[styles.customerCount, textDir(isRTL), compact && styles.collapsedCount]}
                numberOfLines={largeText ? undefined : compact ? 2 : 1}
                adjustsFontSizeToFit={!largeText}
              >
                {countLabel}
              </Text>
            </AnimatedPressable>
          );
        })}
      </View>
      {!multiple && netLine}
    </View>
  );
}, sameAndroidCard);

const styles = StyleSheet.create({
  summary: {
    marginHorizontal: 16,
    marginTop: 4,
    marginBottom: 16,
    direction: "ltr",
    flexShrink: 0,
  },
  compactSummary: { marginTop: 2, marginBottom: 8 },
  page: {
    direction: "ltr",
    backgroundColor: board.surface,
    borderWidth: 1,
    borderColor: board.rule,
    borderRadius: 12,
    overflow: "hidden",
  },
  boardHeader: {
    flexDirection: "row",
    direction: "ltr",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: board.rule,
  },
  compactBar: { paddingHorizontal: 8, paddingVertical: 4 },
  wrap: { flexWrap: "wrap" },
  reverse: { flexDirection: "row-reverse" },
  netLine: { flexDirection: "row", alignItems: "center", gap: 10, direction: "ltr" },
  netInHeader: { flexShrink: 1, maxWidth: "100%" },
  netFooter: {
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: board.rule,
  },
  netHeading: { flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 },
  netLabel: { fontSize: 12, fontFamily: fonts.sansSemi, color: board.text, flexShrink: 1 },
  netValue: { flexShrink: 1 },
  largeQuoteRow: { flex: 0, flexDirection: "column" },
  largeCard: { gap: 8 },
  largePayCard: { borderLeftWidth: 0, borderTopWidth: 1, borderTopColor: board.rule },
  largeValueRow: { flexWrap: "wrap" },
  largeValues: { flex: 0 },
  quoteRow: { flex: 1, minHeight: 0, flexDirection: "row", direction: "ltr" },
  card: { flexShrink: 0, minWidth: 0, paddingHorizontal: 12, paddingVertical: 10 },
  payCard: { borderLeftWidth: 1, borderLeftColor: board.rule },
  compactCard: { paddingHorizontal: 8, paddingVertical: 6 },
  collapsedCard: { justifyContent: "center", paddingHorizontal: 8 },
  heading: { flexDirection: "row", alignItems: "center", gap: 5, direction: "ltr" },
  collapsedHeading: { flexDirection: "column", gap: 6 },
  collapsedLabel: { flex: 0, textAlign: "center", color: board.text },
  customerCount: { fontSize: 12, fontFamily: fonts.sansMedium, color: board.muted, marginTop: 4 },
  collapsedCount: { textAlign: "center" },
  label: { flex: 1, fontSize: 11, fontFamily: fonts.sansMedium, color: board.muted },
  values: {
    flex: 1,
    justifyContent: "flex-end",
    alignItems: "flex-start",
    direction: "ltr",
  },
  valueRow: {
    maxWidth: "100%",
    flexDirection: "row",
    alignItems: "baseline",
    gap: 6,
    direction: "ltr",
  },
  amountSymbol: { flexShrink: 0, fontFamily: fonts.sansMedium, writingDirection: "ltr" },
  amount: {
    flexShrink: 1,
    maxWidth: "100%",
    fontFamily: fonts.monoBold,
    fontVariant: ["tabular-nums"],
    writingDirection: "ltr",
  },
  currency: {
    fontSize: 13,
    fontFamily: fonts.sansSemi,
    color: board.text,
    writingDirection: "ltr",
    flexShrink: 1,
  },
  track: { height: 2, marginTop: 8, backgroundColor: colors.borderDefault, borderRadius: 1 },
  thumb: { height: 2, backgroundColor: colors.textSubtle, borderRadius: 1 },
});
