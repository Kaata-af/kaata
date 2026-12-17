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
  View,
  type ViewInstance,
} from "react-native";
import { SHEET_BLUR_METHOD } from "../lib/blur";
import { colors } from "../lib/colors";
import { rowDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { InitialAvatar } from "./InitialAvatar";
import { useSheetMotionPreference, useSheetTransparencyPreference } from "./SheetBackdrop";

const tabs = ["home", "search", "add", "transactions", "dashboard", "profile"] as const;
export type HomeTab = (typeof tabs)[number];

export const homeTabCopy = {
  en: {
    home: "Home",
    search: "Search",
    add: "Add",
    transactions: "Income & expenses",
    dashboard: "Dashboard",
    profile: "Profile",
  },
  fa: {
    home: "خانه",
    search: "جستجو",
    add: "افزودن",
    transactions: "دخل و خرچ",
    dashboard: "داشبورد",
    profile: "پروفایل",
  },
  ps: {
    home: "کور",
    search: "لټون",
    add: "زیاتول",
    transactions: "عاید او لګښتونه",
    dashboard: "ډشبورډ",
    profile: "پروفایل",
  },
};

const glyphs = {
  home: ["home-outline", "home"],
  search: ["search-outline", "search"],
  add: ["add-circle-outline", "add-circle"],
  transactions: ["wallet-outline", "wallet"],
  dashboard: ["stats-chart-outline", "stats-chart"],
  profile: ["person-circle-outline", "person-circle"],
} as const;

type Props = {
  active: HomeTab;
  onSelect: (tab: HomeTab) => void;
  showDashboard: boolean;
  showTransactions: boolean;
  picture?: string | null;
  profileName?: string | null;
  bottomInset?: number;
  blurTarget?: RefObject<ViewInstance | null>;
};

const pillHeight = 60;
const inset = 5;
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
  picture,
  profileName,
  bottomInset = 0,
  blurTarget,
}: Props) {
  const rtl = useIsRTL();
  const labels = homeTabCopy[getLocale()];
  const reducedMotion = useSheetMotionPreference();
  const visible = tabs.filter(
    (tab) => (tab !== "dashboard" || showDashboard) && (tab !== "transactions" || showTransactions),
  );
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
      style={[s.dock, visible.length === 6 && s.sixTabs, { height: homeTabClearance(bottomInset) }]}
    >
      <View testID="home-tab-pill" style={s.pill}>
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
                  width: itemWidth,
                  transform: [{ translateX }],
                },
              ]}
            />
          )}
          {visible.map((tab) => {
            const selected = tab === active;
            return (
              <Pressable
                key={tab}
                testID={"home-tab-" + tab}
                accessibilityRole="tab"
                accessibilityLabel={labels[tab]}
                accessibilityState={{ selected }}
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
                ) : (
                  <Ionicons
                    name={glyphs[tab][selected ? 1 : 0]}
                    size={tab === "add" ? 30 : 26}
                    color={colors.actionPrimary}
                  />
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
  sixTabs: { paddingHorizontal: 12 },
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
  indicator: { position: "absolute", top: 0, bottom: 0, left: 0 },
  selected: { borderRadius: (pillHeight - 2 * inset) / 2, backgroundColor: "rgba(0,0,0,0.065)" },
  item: { flex: 1, minWidth: 44, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.55 },
  photo: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.bgSubtle },
});
