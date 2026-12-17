import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from "expo-glass-effect";
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  Animated,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewInstance,
} from "react-native";
import { SHEET_BLUR_METHOD } from "../lib/blur";
import { colors } from "../lib/colors";
import { rowDir, useIsRTL } from "../lib/direction";
import { fonts, monoLineHeight } from "../lib/fonts";
import { getLocale } from "../lib/i18n";
import { InitialAvatar } from "./InitialAvatar";
import { useSheetMotionPreference, useSheetTransparencyPreference } from "./SheetBackdrop";

const tabs = [
  "home",
  "search",
  "add",
  "transactions",
  "dashboard",
  "notifications",
  "profile",
] as const;
export type HomeTab = (typeof tabs)[number];

export const homeTabCopy = {
  en: {
    home: "Home",
    search: "Search",
    add: "Add",
    transactions: "Cash book",
    dashboard: "Dashboard",
    notifications: "Notifications",
    profile: "Profile",
  },
  fa: {
    home: "خانه",
    search: "جستجو",
    add: "افزودن",
    transactions: "دفتر نقدی",
    dashboard: "داشبورد",
    notifications: "اعلان‌ها",
    profile: "پروفایل",
  },
  ps: {
    home: "کور",
    search: "لټون",
    add: "زیاتول",
    transactions: "د نغدو کتاب",
    dashboard: "ډشبورډ",
    notifications: "خبرتیاوې",
    profile: "پروفایل",
  },
};

const glyphs = {
  home: ["home-outline", "home"],
  search: ["search-outline", "search"],
  add: ["add-circle-outline", "add-circle"],
  transactions: ["wallet-outline", "wallet"],
  dashboard: ["stats-chart-outline", "stats-chart"],
  notifications: ["notifications-outline", "notifications"],
  profile: ["person-circle-outline", "person-circle"],
} as const;

type Props = {
  active: HomeTab;
  onSelect: (tab: HomeTab) => void;
  showDashboard: boolean;
  showTransactions: boolean;
  notificationCount?: number;
  picture?: string | null;
  profileName?: string | null;
  bottomInset?: number;
  blurTarget?: RefObject<ViewInstance | null>;
};

const pillHeight = 60;
const inset = 5;
const minTabWidth = 44;
const wideGutter = 12;
const badgeHeight = 17;
const badgeBorder = 1;
const useNativeGlass =
  Platform.OS === "ios" && isGlassEffectAPIAvailable() && isLiquidGlassAvailable();

export function homeTabClearance(bottomInset: number) {
  return pillHeight + Math.max(bottomInset, 14);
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
  onSelect,
  showDashboard,
  showTransactions,
  notificationCount = 0,
  picture,
  profileName,
  bottomInset = 0,
  blurTarget,
}: Props) {
  const rtl = useIsRTL();
  const { width } = useWindowDimensions();
  const labels = homeTabCopy[getLocale()];
  const reducedMotion = useSheetMotionPreference();
  const visible = tabs.filter(
    (tab) => (tab !== "dashboard" || showDashboard) && (tab !== "transactions" || showTransactions),
  );
  // At 320pt, seven 44pt targets leave just 6pt on either side. Inset
  // the moving highlight instead of shrinking or overlapping hit areas.
  const compact = width < minTabWidth * visible.length + 2 * (wideGutter + inset);
  const highlightInset = compact ? 3 : 0;
  const count =
    Number.isSafeInteger(notificationCount) && notificationCount > 0 ? notificationCount : 0;
  const activeIndex = visible.findIndex((tab) => tab === active);
  const index = activeIndex < 0 ? 0 : rtl ? visible.length - 1 - activeIndex : activeIndex;
  const previous = useRef({ index, rtl, showDashboard, showTransactions });
  const [position] = useState(() => new Animated.Value(index));
  const [railWidth, setRailWidth] = useState(0);
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const photo = picture && /^https:\/\//i.test(picture) && picture !== failedPhoto ? picture : null;
  const initial = Array.from(profileName?.trim() || "")[0]?.toUpperCase();

  useLayoutEffect(() => {
    // Language and permission changes rearrange the rail under the current tab.
    // Animate only a selection change within an unchanged layout.
    const last = previous.current;
    previous.current = { index, rtl, showDashboard, showTransactions };
    if (
      reducedMotion ||
      last.index === index ||
      last.rtl !== rtl ||
      last.showDashboard !== showDashboard ||
      last.showTransactions !== showTransactions
    ) {
      position.setValue(index);
      return;
    }
    const movement = Animated.spring(position, {
      toValue: index,
      stiffness: 440,
      damping: 36,
      mass: 0.8,
      overshootClamping: true,
      useNativeDriver: Platform.OS !== "web",
    });
    movement.start();
    return () => movement.stop();
  }, [position, index, reducedMotion, rtl, showDashboard, showTransactions]);

  const itemWidth = railWidth / visible.length;
  const translateX = useMemo(() => Animated.multiply(position, itemWidth), [position, itemWidth]);
  return (
    <View
      testID="home-tab-bar"
      pointerEvents="box-none"
      accessibilityRole="tablist"
      style={[
        s.dock,
        visible.length >= 6 && s.moreTabs,
        compact && s.compactDock,
        { height: homeTabClearance(bottomInset) },
      ]}
    >
      <View testID="home-tab-pill" style={[s.pill, compact && s.compactPill]}>
        <TabMaterial blurTarget={blurTarget} />
        <View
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
                  transform: [{ translateX }],
                },
              ]}
            />
          )}
          {visible.map((tab) => {
            const selected = tab === active;
            const hasBadge = tab === "notifications" && count > 0;
            const icon = (
              <Ionicons
                name={glyphs[tab][selected ? 1 : 0]}
                size={tab === "add" ? 30 : 26}
                color={colors.actionPrimary}
              />
            );
            return (
              <Pressable
                key={tab}
                testID={"home-tab-" + tab}
                accessibilityRole="tab"
                accessibilityLabel={
                  hasBadge ? labels[tab] + (rtl ? "، " : ", ") + count : labels[tab]
                }
                aria-selected={selected}
                onPress={() => onSelect(tab)}
                style={({ pressed }) => [
                  s.item,
                  !railWidth && selected && s.selected,
                  pressed && s.pressed,
                ]}
              >
                {tab === "profile" && photo ? (
                  <Image
                    source={{ uri: photo }}
                    accessibilityIgnoresInvertColors
                    onError={() => setFailedPhoto(photo)}
                    style={s.photo}
                  />
                ) : tab === "profile" && initial ? (
                  <InitialAvatar size={28} label={initial} backgroundColor={colors.borderDefault} />
                ) : hasBadge ? (
                  <View pointerEvents="none" style={s.bell}>
                    {icon}
                    <View
                      testID="home-tab-notifications-badge"
                      style={[s.badge, rtl ? { left: 0 } : { right: 0 }]}
                    >
                      <Text
                        accessible={false}
                        style={s.badgeText}
                        numberOfLines={1}
                        allowFontScaling={false}
                      >
                        {count > 99 ? "99+" : count}
                      </Text>
                    </View>
                  </View>
                ) : (
                  icon
                )}
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  dock: { alignItems: "center", paddingHorizontal: 20 },
  moreTabs: { paddingHorizontal: wideGutter },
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
  item: { flex: 1, minWidth: minTabWidth, alignItems: "center", justifyContent: "center" },
  bell: {
    width: minTabWidth,
    height: pillHeight - 2 * inset,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    position: "absolute",
    top: -1,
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
  photo: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.bgSubtle },
});
