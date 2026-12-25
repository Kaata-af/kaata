import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from "expo-glass-effect";
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type PressableStateCallbackType,
  type ScrollViewProps,
  type ViewInstance,
} from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { SHEET_BLUR_METHOD } from "../lib/blur";
import { colors } from "../lib/colors";
import { rowDir, useIsRTL } from "../lib/direction";
import { fonts, monoLineHeight } from "../lib/fonts";
import { hawalaCopy } from "../lib/hawala-copy";
import { getLocale, tIn } from "../lib/i18n";
import { inventoryHomeCopy } from "../lib/inventory-copy";
import type { KaataUse } from "../lib/kaata-use";
import { usePrimary } from "../lib/primary-theme";
import { proCopy } from "../lib/pro-copy";
import { TOUCH_MIN } from "../lib/tokens";
import { GoldTabIcon } from "./GoldTabIcon";
import { HomeProfileButton } from "./HomeProfileButton";
import { KaataBookIcon } from "./KaataBookIcon";
import { useSheetMotionPreference, useSheetTransparencyPreference } from "./SheetBackdrop";

export type HomeTab = "home" | "transactions" | "inventory" | "hawala" | "dashboard" | "profile";

export const homeTabCopy = {
  en: {
    home: "Home",
    search: "Search",
    transactions: tIn("en", "books.title"),
    hawala: hawalaCopy.en.title,
    inventory: inventoryHomeCopy.en.title,
    dashboard: "Dashboard",
    profile: "Profile",
    notifications: "Notifications",
  },
  fa: {
    home: "خانه",
    search: "جستجو",
    transactions: tIn("fa", "books.title"),
    hawala: hawalaCopy.fa.title,
    inventory: inventoryHomeCopy.fa.title,
    dashboard: "داشبورد",
    profile: "پروفایل",
    notifications: "اعلان‌ها",
  },
  ps: {
    home: "کور",
    search: "لټون",
    transactions: tIn("ps", "books.title"),
    hawala: hawalaCopy.ps.title,
    inventory: inventoryHomeCopy.ps.title,
    dashboard: "ډشبورډ",
    profile: "پروفایل",
    notifications: "خبرتیاوې",
  },
};

const glyphs = {
  transactions: ["wallet-outline", "wallet"],
  hawala: ["swap-horizontal-outline", "swap-horizontal"],
  inventory: ["cube-outline", "cube"],
  dashboard: ["stats-chart-outline", "stats-chart"],
} as const;

type ScrollHandler = NonNullable<ScrollViewProps["onScroll"]>;
export type DockScroll = {
  onScroll: ScrollHandler;
  onScrollBeginDrag: ScrollHandler;
  onScrollEndDrag: ScrollHandler;
  scrollEventThrottle: number;
};

// Track travel from the most recent turning point, including slow drags.
// Clamp the iOS rubber band at both ends. Restores, keyboard adjustments and
// momentum after a tab press must not shrink the bar under the user's finger.
function offset({ nativeEvent: e }: Parameters<ScrollHandler>[0]) {
  const end = Math.max(0, e.contentSize.height - e.layoutMeasurement.height);
  return Math.max(0, Math.min(end, e.contentOffset.y));
}

export function useHomeTabMotion() {
  const minimized = useSharedValue(false);
  return useMemo(() => {
    let pivot: number | null = null;
    let small = false;
    const setSmall = (next: boolean) => {
      if (small === next) return;
      small = next;
      minimized.value = next;
    };
    const expand = () => {
      pivot = null;
      setSmall(false);
    };
    const onScroll: ScrollHandler = (event) => {
      if (pivot === null) return;
      const y = offset(event);
      pivot = small ? Math.max(pivot, y) : Math.min(pivot, y);
      if (small ? y <= 2 || pivot - y >= 5 : y - pivot >= 16) {
        setSmall(!small);
        pivot = y;
      }
    };
    const dockScroll: DockScroll = {
      scrollEventThrottle: 32,
      onScrollBeginDrag: (event) => {
        pivot = offset(event);
      },
      onScroll,
      onScrollEndDrag: (event) => {
        onScroll(event);
        pivot = null;
      },
    };
    return { minimized, expand, dockScroll };
  }, [minimized]);
}

type Props = {
  active: HomeTab;
  useCase: KaataUse;
  scope: number;
  onSelect: (tab: HomeTab) => void;
  showDashboard: boolean;
  showTransactions: boolean;
  /** Keep previously granted tabs in place while transaction access is rechecked. */
  transactionsPending?: boolean;
  picture?: string | null;
  gravatar?: string | null;
  profileName?: string | null;
  profileGold?: boolean;
  motion: ReturnType<typeof useHomeTabMotion>;
  bottomInset?: number;
  blurTarget?: RefObject<ViewInstance | null>;
};

const pillHeight = 60;
const inset = 5;
const gutter = 20;
const badgeHeight = 17;
const badgeBorder = 1;
const railHeight = pillHeight - 2 * inset;
const dragSlop = 12;
const spring = { stiffness: 440, damping: 36, mass: 0.8, overshootClamping: true };
const useNativeGlass =
  Platform.OS === "ios" && isGlassEffectAPIAvailable() && isLiquidGlassAvailable();

export function homeTabClearance(bottomInset: number) {
  // Android's inset is occupied by the system navigation area. Keep the
  // floating gap above it for both gestures and three-button navigation.
  const gap = 14;
  return pillHeight + (Platform.OS === "android" ? bottomInset + gap : Math.max(bottomInset, gap));
}

export function HomeNotificationButton({
  count,
  disabled,
  expanded,
  onPress,
}: {
  count: number;
  disabled: boolean;
  expanded?: boolean;
  onPress: () => void;
}) {
  const rtl = useIsRTL();
  const primary = usePrimary();
  const label = homeTabCopy[getLocale()].notifications;
  const hasBadge = Number.isSafeInteger(count) && count > 0;
  return (
    <Pressable
      testID="home-notifications"
      accessibilityRole="button"
      accessibilityLabel={hasBadge ? label + (rtl ? "، " : ", ") + count : label}
      accessibilityState={{ disabled, expanded }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.bell, (pressed || disabled) && s.pressed]}
    >
      <Ionicons name="notifications-outline" size={24} color={primary.color} />
      {hasBadge && (
        <View
          pointerEvents="none"
          testID="home-notifications-badge"
          style={[s.badge, primary.fill, rtl ? { left: 0 } : { right: 0 }]}
        >
          <Text accessible={false} style={s.badgeText} numberOfLines={1} allowFontScaling={false}>
            {count > 99 ? "99+" : count}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

function TabMaterial({ blurTarget, profileGold }: Pick<Props, "blurTarget" | "profileGold">) {
  const opaque = useSheetTransparencyPreference();
  if (profileGold) return <View pointerEvents="none" style={[s.material, s.goldMaterial]} />;
  if (!opaque && useNativeGlass)
    return (
      <GlassView
        pointerEvents="none"
        glassEffectStyle="regular"
        colorScheme="light"
        style={s.material}
      />
    );
  if (
    opaque ||
    (Platform.OS === "android" && (Number(Platform.Version) < 31 || !blurTarget?.current))
  )
    return <View pointerEvents="none" style={[s.material, s.solid]} />;
  return (
    <BlurView
      pointerEvents="none"
      tint="light"
      intensity={80}
      style={s.material}
      blurTarget={blurTarget}
      blurMethod={SHEET_BLUR_METHOD}
    >
      <View style={s.frost} />
    </BlurView>
  );
}

/** Keep the layout footprint stable while the floating pill changes size. */
export function HomeTabBar({
  active,
  useCase,
  scope,
  onSelect,
  showDashboard,
  showTransactions,
  transactionsPending = false,
  picture,
  gravatar,
  profileName,
  profileGold,
  motion,
  bottomInset = 0,
  blurTarget,
}: Props) {
  const rtl = useIsRTL();
  const { width } = useWindowDimensions();
  const labels = homeTabCopy[getLocale()];
  const reducedMotion = useSheetMotionPreference();
  const transactionsVisible = showTransactions || transactionsPending;
  const visible = useMemo(() => {
    const tabs: HomeTab[] = ["home"];
    if (transactionsVisible) tabs.push("transactions");
    if (showDashboard) {
      if (useCase === "inventory" || (useCase === "hawala" && transactionsVisible)) {
        tabs.push(useCase);
      }
      tabs.push("dashboard");
    }
    tabs.push("profile");
    return tabs;
  }, [useCase, showDashboard, transactionsVisible]);
  // On narrow screens, inset the highlight to preserve the 44pt tap targets.
  const compact = width < TOUCH_MIN * visible.length + 2 * (gutter + inset);
  const highlightInset = compact ? 3 : 0;
  const activeIndex = visible.findIndex((tab) => tab === active);
  const index = activeIndex < 0 ? 0 : rtl ? visible.length - 1 - activeIndex : activeIndex;
  const [railWidth, setRailWidth] = useState(0);
  const itemWidth = railWidth / visible.length;
  const { expand, minimized } = motion;
  const smallScale = itemWidth ? Math.min(1, Math.max(0.9, TOUCH_MIN / itemWidth)) : 1;
  const pillStyle = useAnimatedStyle(() => {
    const scale = minimized.value ? smallScale : 1;
    return { transform: [{ scale: reducedMotion ? scale : withSpring(scale, spring) }] };
  });
  useLayoutEffect(expand, [expand, active, scope, visible]);
  const lastSlot = visible.length - 1;
  const isPending = (tab: HomeTab) => {
    "worklet";
    return !showTransactions && (tab === "transactions" || tab === "hawala");
  };
  const tabAt = (slot: number) => {
    "worklet";
    const tab = visible[rtl ? lastSlot - slot : slot];
    return isPending(tab) ? undefined : tab;
  };
  const position = useSharedValue(index);
  const tracking = useSharedValue(false);
  const layout = useMemo(
    () => ({ scope, rtl, visible, showTransactions, railWidth, reducedMotion }),
    [scope, rtl, visible, showTransactions, railWidth, reducedMotion],
  );
  const selection = useMemo(() => ({ layout, active }), [layout, active]);
  const live = useRef<typeof selection | null>(null);
  const [release, setRelease] = useState(0);

  useLayoutEffect(() => {
    // A resized or rearranged rail invalidates both the drag and its destination.
    const animate = live.current?.layout === layout && !reducedMotion;
    live.current = selection;
    tracking.value = false;
    position.value = animate ? withSpring(index, spring) : index;
  }, [position, tracking, layout, selection, index, reducedMotion, release]);
  useLayoutEffect(
    () => () => {
      live.current = null;
      cancelAnimation(position);
    },
    [position],
  );

  const commit = (slot: number) => {
    if (live.current !== selection) return;
    const tab = tabAt(slot);
    if (tab && tab !== active) onSelect(tab);
    // The screen may decline a switch. Settle on its actual controlled tab.
    setRelease((n) => n + 1);
  };
  // Coordinates are relative to the measured rail, including on wide screens.
  // Allow a little drift around the pill while scrubbing, but cancel when
  // the finger leaves it instead of choosing an end tab.
  const slotAt = (x: number, y: number) => {
    "worklet";
    if (
      !Number.isFinite(x) ||
      x < -dragSlop ||
      x > railWidth + dragSlop ||
      !(y >= -dragSlop && y <= railHeight + dragSlop)
    )
      return -1;
    return Math.max(0, Math.min(lastSlot, Math.floor(x / itemWidth)));
  };
  const follow = ({ x, y }: { x: number; y: number }) => {
    "worklet";
    if (!tracking.value) return;
    const slot = slotAt(x, y);
    if (slot < 0) {
      tracking.value = false;
      position.value = reducedMotion ? index : withSpring(index, spring);
      return;
    }
    position.value = reducedMotion ? slot : Math.max(0, Math.min(lastSlot, x / itemWidth - 0.5));
  };
  const slide = usePanGesture({
    enabled: itemWidth > 0 && activeIndex >= 0,
    activeOffsetX: [-8, 8],
    failOffsetY: [-10, 10],
    maxPointers: 1,
    cancelsTouchesInView: true,
    cancelsJSResponder: true,
    onBegin: () => {
      "worklet";
      tracking.value = true;
    },
    onActivate: follow,
    onUpdate: follow,
    onDeactivate: ({ x, y, canceled }) => {
      "worklet";
      if (!tracking.value) return;
      tracking.value = false;
      const slot = canceled ? -1 : slotAt(x, y);
      const destination = slot < 0 || !tabAt(slot) ? index : slot;
      position.value = reducedMotion ? destination : withSpring(destination, spring);
      if (destination !== index) scheduleOnRN(commit, destination);
    },
    onFinalize: () => {
      "worklet";
      tracking.value = false;
    },
  });
  const indicator = useAnimatedStyle(() => ({
    transform: [{ translateX: position.value * itemWidth }],
  }));
  const diameter = Math.min(itemWidth, railHeight);
  const circleInset = (itemWidth - diameter) / 2;
  const highlight = profileGold
    ? { left: circleInset, width: diameter, top: (railHeight - diameter) / 2, height: diameter }
    : { top: 0, bottom: 0, left: highlightInset, width: itemWidth - 2 * highlightInset };
  // Keep the dark glyphs aligned with the white ones beneath the moving circle.
  // Clipping the pair works even halfway through a drag, before a tab is chosen.
  const iconOffset = useAnimatedStyle(() => ({
    transform: [{ translateX: profileGold ? -position.value * itemWidth : 0 }],
  }));
  return (
    <View
      testID="home-tab-bar"
      pointerEvents="box-none"
      accessibilityRole="tablist"
      style={[s.dock, compact && s.compactDock, { height: homeTabClearance(bottomInset) }]}
    >
      <Animated.View
        testID="home-tab-pill"
        onTouchStart={expand}
        style={[s.pill, compact && s.compactPill, pillStyle]}
      >
        <TabMaterial blurTarget={blurTarget} profileGold={profileGold} />
        <GestureDetector gesture={slide}>
          <View
            collapsable={false}
            style={[s.rail, rowDir(rtl)]}
            onLayout={(e) => setRailWidth(e.nativeEvent.layout.width)}
          >
            {profileGold && (
              <View pointerEvents="none" style={s.slotBackgrounds}>
                {visible.map((tab) => (
                  <View key={tab} style={s.item}>
                    <View style={s.goldSlot} />
                  </View>
                ))}
              </View>
            )}
            {railWidth > 0 && activeIndex >= 0 && (
              <Animated.View
                pointerEvents="none"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                testID="home-tab-selection"
                style={[
                  s.indicator,
                  profileGold ? s.goldSelected : s.selected,
                  highlight,
                  indicator,
                ]}
              >
                {profileGold && (
                  <Animated.View
                    style={[
                      s.iconStrip,
                      rowDir(rtl),
                      { width: railWidth, left: -circleInset },
                      iconOffset,
                    ]}
                  >
                    {visible.map((tab) => (
                      <View key={tab} style={s.item}>
                        {tab !== "profile" && <GoldTabIcon tab={tab} color={colors.textEmphasis} />}
                      </View>
                    ))}
                  </Animated.View>
                )}
              </Animated.View>
            )}
            {visible.map((tab) => {
              const selected = tab === active;
              const disabled = isPending(tab);
              const button = {
                testID: "home-tab-" + tab,
                accessibilityRole: "tab" as const,
                accessibilityLabel:
                  tab === "inventory" || (tab === "profile" && profileGold)
                    ? labels[tab] + " · " + proCopy().title
                    : labels[tab],
                "aria-selected": selected,
                accessibilityState: { disabled },
                disabled,
                onPress: () => {
                  if (disabled || live.current !== selection) return;
                  expand();
                  onSelect(tab);
                },
                style: ({ pressed }: PressableStateCallbackType) => [
                  s.item,
                  profileGold && tab === "profile" && s.goldProfile,
                  !railWidth && selected && !profileGold && s.selected,
                  pressed && s.pressed,
                ],
              };
              if (tab === "profile")
                return (
                  <HomeProfileButton
                    key={tab}
                    {...button}
                    picture={picture}
                    gravatar={gravatar}
                    profileName={profileName}
                    gold={profileGold}
                  />
                );
              return (
                <Pressable key={tab} {...button}>
                  {profileGold ? (
                    <GoldTabIcon tab={tab} color={colors.textInverted} />
                  ) : tab === "home" ? (
                    <KaataBookIcon />
                  ) : (
                    <Ionicons
                      name={glyphs[tab][selected ? 1 : 0]}
                      size={26}
                      color={tab === "inventory" ? colors.gold : colors.actionPrimary}
                    />
                  )}
                </Pressable>
              );
            })}
          </View>
        </GestureDetector>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  dock: { alignItems: "center", paddingHorizontal: gutter },
  compactDock: { paddingHorizontal: 6 },
  compactPill: { paddingHorizontal: 0 },
  pill: {
    height: pillHeight,
    width: "100%",
    // Gold status can finish loading after the dock mounts. Keep both styles the same width.
    maxWidth: 460,
    transformOrigin: "center bottom",
    borderRadius: pillHeight / 2,
    padding: inset,
    boxShadow: "0 3px 14px rgba(0,0,0,0.11), 0 0 1px rgba(0,0,0,0.16)",
  },
  material: { ...StyleSheet.absoluteFill, borderRadius: pillHeight / 2, overflow: "hidden" },
  goldMaterial: { backgroundColor: "#212121" },
  slotBackgrounds: { ...StyleSheet.absoluteFill, flexDirection: "row" },
  goldSlot: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#303030" },
  goldSelected: {
    borderRadius: railHeight / 2,
    backgroundColor: colors.bgDefault,
    overflow: "hidden",
    zIndex: 1,
  },
  iconStrip: { position: "absolute", top: 0, bottom: 0 },
  goldProfile: { zIndex: 2 },
  solid: {
    backgroundColor: colors.bgDefault,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
  },
  frost: {
    flex: 1,
    borderRadius: pillHeight / 2,
    backgroundColor: "rgba(255,255,255,0.67)",
    borderColor: "rgba(255,255,255,0.9)",
    borderWidth: 1,
  },
  rail: { flex: 1, alignSelf: "stretch" },
  indicator: { position: "absolute" },
  selected: { borderRadius: railHeight / 2, backgroundColor: "rgba(0,0,0,0.065)" },
  item: { flex: 1, minWidth: TOUCH_MIN, alignItems: "center", justifyContent: "center" },
  bell: {
    width: TOUCH_MIN,
    height: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    position: "absolute",
    top: 0,
    minWidth: badgeHeight,
    height: badgeHeight,
    borderRadius: badgeHeight / 2,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: badgeBorder,
    borderColor: colors.bgDefault,
  },
  badgeText: {
    fontFamily: fonts.monoSemi,
    fontSize: 10,
    lineHeight: monoLineHeight(10, badgeHeight - 2 * badgeBorder),
    color: colors.textInverted,
    textAlign: "center",
    textAlignVertical: "center",
    includeFontPadding: false,
    writingDirection: "ltr",
  },
  pressed: { opacity: 0.55 },
});
