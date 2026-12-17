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
import { getLocale } from "../lib/i18n";
import { inventoryHomeCopy } from "../lib/inventory-copy";
import { proCopy } from "../lib/pro-copy";
import { TOUCH_MIN } from "../lib/tokens";
import { HomeProfileButton } from "./HomeProfileButton";
import { KaataBookIcon } from "./KaataBookIcon";
import { useSheetMotionPreference, useSheetTransparencyPreference } from "./SheetBackdrop";

const tabs = ["home", "transactions", "inventory", "dashboard", "profile"] as const;
export type HomeTab = (typeof tabs)[number];

export const homeTabCopy = {
  en: {
    home: "Home",
    search: "Search",
    transactions: "Cash book",
    inventory: inventoryHomeCopy.en.title,
    dashboard: "Dashboard",
    profile: "Profile",
    notifications: "Notifications",
  },
  fa: {
    home: "خانه",
    search: "جستجو",
    transactions: "دفتر نقدی",
    inventory: inventoryHomeCopy.fa.title,
    dashboard: "داشبورد",
    profile: "پروفایل",
    notifications: "اعلان‌ها",
  },
  ps: {
    home: "کور",
    search: "لټون",
    transactions: "د نغدو کتاب",
    inventory: inventoryHomeCopy.ps.title,
    dashboard: "ډشبورډ",
    profile: "پروفایل",
    notifications: "خبرتیاوې",
  },
};

const glyphs = {
  transactions: ["wallet-outline", "wallet"],
  inventory: ["cube-outline", "cube"],
  dashboard: ["stats-chart-outline", "stats-chart"],
} as const;

type Props = {
  active: HomeTab;
  scope: number;
  onSelect: (tab: HomeTab) => void;
  showDashboard: boolean;
  showTransactions: boolean;
  picture?: string | null;
  profileName?: string | null;
  profileGold?: boolean;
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
  return pillHeight + Math.max(bottomInset, 14);
}

export function HomeNotificationButton({
  count,
  disabled,
  onPress,
}: {
  count: number;
  disabled: boolean;
  onPress: () => void;
}) {
  const rtl = useIsRTL();
  const label = homeTabCopy[getLocale()].notifications;
  const hasBadge = Number.isSafeInteger(count) && count > 0;
  return (
    <Pressable
      testID="home-notifications"
      accessibilityRole="button"
      accessibilityLabel={hasBadge ? label + (rtl ? "، " : ", ") + count : label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.bell, (pressed || disabled) && s.pressed]}
    >
      <Ionicons name="notifications-outline" size={24} color={colors.actionPrimary} />
      {hasBadge && (
        <View
          pointerEvents="none"
          testID="home-notifications-badge"
          style={[s.badge, rtl ? { left: 0 } : { right: 0 }]}
        >
          <Text accessible={false} style={s.badgeText} numberOfLines={1} allowFontScaling={false}>
            {count > 99 ? "99+" : count}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

function TabMaterial({ blurTarget }: Pick<Props, "blurTarget">) {
  const opaque = useSheetTransparencyPreference();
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

/** The glass stays in place while the selected capsule slides behind the icons. */
export function HomeTabBar({
  active,
  scope,
  onSelect,
  showDashboard,
  showTransactions,
  picture,
  profileName,
  profileGold,
  bottomInset = 0,
  blurTarget,
}: Props) {
  const rtl = useIsRTL();
  const { width } = useWindowDimensions();
  const labels = homeTabCopy[getLocale()];
  const reducedMotion = useSheetMotionPreference();
  const visible = tabs.filter(
    (tab) =>
      (showDashboard || (tab !== "dashboard" && tab !== "inventory")) &&
      (showTransactions || tab !== "transactions"),
  );
  // On narrow screens, inset the highlight to preserve the 44pt tap targets.
  const compact = width < TOUCH_MIN * visible.length + 2 * (gutter + inset);
  const highlightInset = compact ? 3 : 0;
  const activeIndex = visible.findIndex((tab) => tab === active);
  const index = activeIndex < 0 ? 0 : rtl ? visible.length - 1 - activeIndex : activeIndex;
  const [railWidth, setRailWidth] = useState(0);
  const itemWidth = railWidth / visible.length;
  const lastSlot = visible.length - 1;
  const position = useSharedValue(index);
  const tracking = useSharedValue(false);
  const layout = useMemo(
    () => ({ scope, rtl, showDashboard, showTransactions, railWidth, reducedMotion }),
    [scope, rtl, showDashboard, showTransactions, railWidth, reducedMotion],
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
    const tab = visible[rtl ? lastSlot - slot : slot];
    if (tab && tab !== active) onSelect(tab);
    // The screen may decline a switch. Settle on its actual controlled tab.
    setRelease((n) => n + 1);
  };
  // Coordinates are relative to the measured rail, including on wide screens.
  // Allow the finger to drift a little above/below the pill while scrubbing.
  const slotAt = (x: number, y: number) => {
    "worklet";
    if (!Number.isFinite(x) || !(y >= -dragSlop && y <= railHeight + dragSlop)) return -1;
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
      const destination = slot < 0 ? index : slot;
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
  return (
    <View
      testID="home-tab-bar"
      pointerEvents="box-none"
      accessibilityRole="tablist"
      style={[s.dock, compact && s.compactDock, { height: homeTabClearance(bottomInset) }]}
    >
      <View testID="home-tab-pill" style={[s.pill, compact && s.compactPill]}>
        <TabMaterial blurTarget={blurTarget} />
        <GestureDetector gesture={slide}>
          <View
            collapsable={false}
            style={[s.rail, rowDir(rtl)]}
            onLayout={(e) => setRailWidth(e.nativeEvent.layout.width)}
          >
            {railWidth > 0 && activeIndex >= 0 && (
              <Animated.View
                pointerEvents="none"
                testID="home-tab-selection"
                style={[
                  s.indicator,
                  s.selected,
                  {
                    left: highlightInset,
                    width: itemWidth - 2 * highlightInset,
                  },
                  indicator,
                ]}
              />
            )}
            {visible.map((tab) => {
              const selected = tab === active;
              const button = {
                testID: "home-tab-" + tab,
                accessibilityRole: "tab" as const,
                accessibilityLabel:
                  tab === "inventory" || (tab === "profile" && profileGold)
                    ? labels[tab] + " · " + proCopy().title
                    : labels[tab],
                "aria-selected": selected,
                onPress: () => onSelect(tab),
                style: ({ pressed }: PressableStateCallbackType) => [
                  s.item,
                  !railWidth && selected && s.selected,
                  pressed && s.pressed,
                ],
              };
              if (tab === "profile")
                return (
                  <HomeProfileButton
                    key={tab}
                    {...button}
                    picture={picture}
                    profileName={profileName}
                    gold={profileGold}
                  />
                );
              return (
                <Pressable key={tab} {...button}>
                  {tab === "home" ? (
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
      </View>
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
    maxWidth: 460,
    borderRadius: pillHeight / 2,
    padding: inset,
    boxShadow: "0 3px 14px rgba(0,0,0,0.11), 0 0 1px rgba(0,0,0,0.16)",
  },
  material: { ...StyleSheet.absoluteFill, borderRadius: pillHeight / 2, overflow: "hidden" },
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
  indicator: { position: "absolute", top: 0, bottom: 0 },
  selected: { borderRadius: (pillHeight - 2 * inset) / 2, backgroundColor: "rgba(0,0,0,0.065)" },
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
    backgroundColor: colors.actionPrimary,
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
