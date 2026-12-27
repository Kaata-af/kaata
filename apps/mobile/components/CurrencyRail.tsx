import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
} from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { colors, moneyPaper, type MoneyPaperTone } from "../lib/colors";
import { badgeText, netOf, signedAmount, type CurrencyLine } from "../lib/currency-lines";
import { ltrIsolate, useIsRTL } from "../lib/direction";
import { fonts, sansLineHeight } from "../lib/fonts";
import { t } from "../lib/i18n";
import { metalOf } from "../lib/metal-weight";
import { radius, TOUCH_MIN } from "../lib/tokens";
import { MetalMark } from "./MetalMark";
import { numberWidth } from "./RollingNumber";
import { useSheetMotionPreference } from "./SheetBackdrop";

export const RAIL_TURN_MS = 4600;
const GLIDE = { duration: 460, easing: Easing.bezier(0.32, 0.72, 0, 1) };
const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const PADDING = 3;
const GAP = 2;
const TAB_MIN = 108;

/** Money has its sign in a round badge. Gold and silver keep their own stamp,
 * also while they are selected, because its colors belong to the sign. */
export function CurrencyBadge({ code, selected }: { code: string; selected?: boolean }) {
  if (metalOf(code)) return <MetalMark code={code} size={32} />;
  const symbol = badgeText(code);
  return (
    <View style={[styles.badge, selected && styles.badgeOn]}>
      <Text
        allowFontScaling={false}
        numberOfLines={1}
        style={[styles.symbol, symbol.length > 2 && styles.longSymbol, selected && styles.symbolOn]}
      >
        {symbol}
      </Text>
    </View>
  );
}

/** The figures of a side in small print. Zero has no side, so it stays gray. */
export const sideText = (side: MoneyPaperTone) =>
  side === "neutral" ? colors.textSubtle : moneyPaper[side].text;

/** Every currency at a glance. The white tile slides to the one in full view. */
export function CurrencyRail({
  lines,
  shown,
  playing = false,
  onShow,
  onNext,
  testID = "currency-rail",
}: {
  lines: readonly CurrencyLine[];
  shown: number;
  /** The strip moves on by itself and shows how long it still waits. */
  playing?: boolean;
  onShow: (index: number) => void;
  onNext?: () => void;
  testID?: string;
}) {
  const rtl = useIsRTL();
  const still = useSheetMotionPreference();
  const { width: windowWidth, fontScale = 1 } = useWindowDimensions();
  const scale = Math.min(fontScale, 1.3);
  const scroll = useRef<ScrollViewInstance | null>(null);
  const [width, setWidth] = useState(Math.max(0, windowWidth - 32 - 54));
  const count = lines.length;
  const needed = Math.max(
    ...lines.map(
      (line) =>
        9 +
        32 +
        8 +
        12 +
        Math.max(
          numberWidth(signedAmount(line)) * 14 * scale,
          line.label.length * 12 * scale * 0.62,
        ),
    ),
  );
  const inner = width - 2 - PADDING * 2;
  // Always show whole amounts. Centering a wide tab left half the next
  // amount on screen, which could hide its sign and leading digits.
  const visible = Math.max(1, Math.min(count, Math.floor((inner + GAP) / (TAB_MIN + GAP))));
  const tab = Math.max(1, (inner + GAP) / visible - GAP);
  const compact = tab < needed;
  const content = PADDING * 2 + tab * count + GAP * (count - 1);
  const place = (index: number) => PADDING + (rtl ? count - 1 - index : index) * (tab + GAP);
  const left = place(shown);
  const thumb = useSharedValue(left);
  const time = useSharedValue(0);
  const rise = useSharedValue(still ? 1 : 0);
  const settled = useRef(false);
  const latest = useRef(onNext);
  latest.current = onNext;

  useEffect(() => {
    thumb.value = still || !settled.current ? left : withTiming(left, GLIDE);
    // Bring it into view inside the strip.
    scroll.current?.scrollTo({
      x: Math.max(
        0,
        Math.min(content - (width - 2), left - PADDING - Math.floor((visible - 1) / 2) * (tab + GAP)),
      ),
      animated: settled.current && !still,
    });
    settled.current = true;
  }, [left, content, width, tab, visible, still, thumb]);
  useEffect(() => {
    rise.value = still ? 1 : withTiming(1, { duration: 460 + 55 * 5, easing: Easing.linear });
  }, [still, rise]);
  useEffect(() => {
    cancelAnimation(time);
    time.value = 0;
    if (!playing) return;
    time.value = withDelay(
      200,
      withTiming(1, { duration: RAIL_TURN_MS - 200, easing: Easing.linear }),
    );
    const timer = setTimeout(() => latest.current?.(), RAIL_TURN_MS);
    return () => clearTimeout(timer);
  }, [playing, shown, time]);

  const thumbStyle = useAnimatedStyle(() => ({ transform: [{ translateX: thumb.value }] }));
  const timeStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: time.value }] }));
  const order = lines.map((_, index) => index);
  if (rtl) order.reverse();
  return (
    <View
      testID={testID}
      style={styles.rail}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
    >
      <ScrollView
        ref={scroll}
        horizontal
        snapToInterval={tab + GAP}
        decelerationRate="fast"
        showsHorizontalScrollIndicator={false}
        nestedScrollEnabled
        directionalLockEnabled
        scrollsToTop={false}
        overScrollMode="never"
        keyboardShouldPersistTaps="always"
        contentContainerStyle={[styles.tabs, { width: content }]}
        accessibilityRole="tablist"
      >
        <Animated.View
          pointerEvents="none"
          style={[styles.thumb, { width: tab, bottom: PADDING }, thumbStyle]}
        >
          {playing && (
            <Animated.View
              style={[styles.time, { transformOrigin: rtl ? "100% 50%" : "0% 50%" }, timeStyle]}
            />
          )}
        </Animated.View>
        {order.map((index) => (
          <Tab
            key={lines[index].key}
            line={lines[index]}
            width={tab}
            compact={compact}
            selected={index === shown}
            rtl={rtl}
            index={index}
            rise={rise}
            scale={scale}
            onPress={() => onShow(index)}
          />
        ))}
      </ScrollView>
    </View>
  );
}

function Tab({
  line,
  width,
  compact,
  selected,
  rtl,
  index,
  rise,
  scale,
  onPress,
}: {
  line: CurrencyLine;
  width: number;
  compact: boolean;
  selected: boolean;
  rtl: boolean;
  index: number;
  rise: { value: number };
  scale: number;
  onPress: () => void;
}) {
  const { side } = netOf(line);
  // The tabs come up one after the other the first time they are seen.
  const start = (Math.min(index, 5) * 55) / 735;
  const enter = useAnimatedStyle(() => {
    const passed = Math.max(0, Math.min(1, (rise.value - start) / (460 / 735)));
    const eased = 1 - (1 - passed) * (1 - passed) * (1 - passed);
    return { opacity: eased, transform: [{ translateY: (1 - eased) * 8 }] };
  });
  const label = side === "neutral" ? "" : t(`home.total.net.${side}`);
  const align = { textAlign: rtl ? "right" : "left" } as const;
  return (
    <Animated.View style={enter}>
      <Pressable
        testID={`currency-tab-${line.key}`}
        accessibilityRole="tab"
        accessibilityState={{ selected }}
        accessibilityLabel={[
          line.name,
          line.pending ? t("home.total.pending") : `${label} ${ltrIsolate(signedAmount(line))}`,
        ].join(", ")}
        onPress={onPress}
        style={({ pressed }) => [
          styles.tab,
          compact && styles.compact,
          { width, flexDirection: rtl ? "row-reverse" : "row" },
          pressed && styles.pressed,
        ]}
      >
        {!compact && <CurrencyBadge code={line.key} selected={selected} />}
        <View style={styles.words}>
          <View style={{ flexDirection: rtl ? "row-reverse" : "row", alignItems: "center", gap: 4 }}>
            {compact && metalOf(line.key) && <MetalMark code={line.key} size={16} />}
            <Text
              allowFontScaling={false}
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[
                styles.code,
                align,
                { fontSize: 12 * scale, lineHeight: sansLineHeight(12 * scale, 16 * scale) },
                selected && styles.codeOn,
              ]}
            >
              {line.label}
            </Text>
          </View>
          <Text
            allowFontScaling={false}
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[
              styles.net,
              align,
              { fontSize: 14 * scale, lineHeight: sansLineHeight(14 * scale, 20 * scale) },
              { color: sideText(side) },
            ]}
          >
            {ltrIsolate(signedAmount(line))}
          </Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}

/** Opens and closes the sheet with every currency side by side. */
export function SheetToggle({
  open,
  label,
  onToggle,
  testID,
}: {
  open: boolean;
  label: string;
  onToggle: () => void;
  testID?: string;
}) {
  const still = useSheetMotionPreference();
  const turn = useSharedValue(open ? 1 : 0);
  useEffect(() => {
    turn.value = still ? Number(open) : withTiming(Number(open), { duration: 320, easing: EASE });
  }, [open, still, turn]);
  const chevron = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value * 180}deg` }] }));
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: open }}
      onPress={onToggle}
      style={({ pressed }) => [styles.toggle, (open || pressed) && styles.toggleOn]}
    >
      <Animated.View style={chevron}>
        <Ionicons name="chevron-down" size={16} color={colors.textSubtle} />
      </Animated.View>
    </Pressable>
  );
}

/** How the two sides weigh against each other. Receiving stays on the left. */
export function BalanceBar({
  collect,
  pay,
  height = 6,
  gap = "#FFFFFF",
  tones = moneyPaper,
}: {
  collect: bigint;
  pay: bigint;
  height?: number;
  /** The colour of the paper, which shows between the two pieces. */
  gap?: string;
  tones?: Record<MoneyPaperTone, { mark: string }>;
}) {
  const still = useSheetMotionPreference();
  const [width, setWidth] = useState(0);
  const whole = collect + pay;
  const share = whole > 0n ? Number((collect * 1000n) / whole) / 1000 : 0;
  // A side that has anything never disappears completely.
  const edge =
    collect === 0n
      ? 0
      : pay === 0n
        ? width + 4
        : Math.max(5, Math.min(width - 3, share * width + 1));
  const at = useSharedValue(edge);
  const measured = useRef(false);
  useEffect(() => {
    at.value =
      still || !measured.current ? edge : withTiming(edge, { duration: 760, easing: EASE });
    measured.current = width > 0;
  }, [edge, still, width, at]);
  const piece = useAnimatedStyle(() => ({ transform: [{ translateX: at.value - width - 4 }] }));
  return (
    <View
      style={[
        styles.bar,
        { height, borderRadius: height / 2 },
        { backgroundColor: whole > 0n ? tones.pay.mark : colors.borderEmphasis },
      ]}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {whole > 0n && width > 0 && (
        <Animated.View
          style={[
            styles.piece,
            { width: width + 4, backgroundColor: tones.collect.mark, borderRightColor: gap },
            piece,
          ]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  rail: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    backgroundColor: "#F5F5F5",
  },
  tabs: { direction: "ltr", flexDirection: "row", gap: GAP, padding: PADDING },
  tab: {
    minHeight: TOUCH_MIN + 4,
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 9,
  },
  pressed: { opacity: 0.6 },
  compact: { paddingHorizontal: 5 },
  words: { flex: 1, minWidth: 0 },
  code: { flexShrink: 1, fontFamily: fonts.sansMedium, color: colors.textSubtle, includeFontPadding: false },
  codeOn: { color: colors.textEmphasis },
  net: { fontFamily: fonts.sansSemi, includeFontPadding: false },
  thumb: {
    position: "absolute",
    top: PADDING,
    left: 0,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
    boxShadow: "0px 1px 3px rgba(0, 0, 0, 0.08)",
  },
  time: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 2,
    height: 2,
    borderRadius: 2,
    backgroundColor: colors.textEmphasis,
  },
  badge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#DEDEDE",
    backgroundColor: colors.bgDefault,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeOn: { borderColor: colors.textEmphasis, backgroundColor: colors.textEmphasis },
  symbol: {
    fontFamily: fonts.sansSemi,
    fontSize: 14,
    lineHeight: sansLineHeight(14, 20),
    includeFontPadding: false,
    color: "#525252",
  },
  longSymbol: { fontSize: 10, lineHeight: sansLineHeight(10, 14) },
  symbolOn: { color: colors.textInverted },
  toggle: {
    width: 46,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    backgroundColor: colors.bgDefault,
  },
  toggleOn: { backgroundColor: "#F5F5F5" },
  bar: { width: "100%", overflow: "hidden", direction: "ltr" },
  piece: { position: "absolute", top: 0, bottom: 0, left: 0, borderRightWidth: 2 },
});
