import { useState } from "react";
import { Ionicons } from "@expo/vector-icons";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { rowDir, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { getLocale } from "../lib/i18n";
import { InitialAvatar } from "./InitialAvatar";

const tabs = ["home", "search", "add", "dashboard", "profile"] as const;
export type HomeTab = (typeof tabs)[number];

export const homeTabCopy = {
  en: { home: "Home", search: "Search", add: "Add", dashboard: "Dashboard", profile: "Profile" },
  fa: { home: "خانه", search: "جستجو", add: "افزودن", dashboard: "داشبورد", profile: "پروفایل" },
  ps: { home: "کور", search: "لټون", add: "زیاتول", dashboard: "ډشبورډ", profile: "پروفایل" },
};

const glyphs = {
  home: ["home-outline", "home"],
  search: ["search-outline", "search"],
  dashboard: ["stats-chart-outline", "stats-chart"],
  profile: ["person-circle-outline", "person-circle"],
} as const;

type Props = {
  active: HomeTab;
  onSelect: (tab: HomeTab) => void;
  showDashboard: boolean;
  picture?: string | null;
  profileName?: string | null;
  bottomInset?: number;
};

/** Lives below the scroll surface so it never covers the last customer. */
export function HomeTabBar({
  active,
  onSelect,
  showDashboard,
  picture,
  profileName,
  bottomInset = 0,
}: Props) {
  const rtl = useIsRTL();
  const labels = homeTabCopy[getLocale()];
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const photo = picture && /^https:\/\//i.test(picture) && picture !== failedPhoto ? picture : null;
  const initial = Array.from(profileName?.trim() || "")[0]?.toUpperCase();
  return (
    <View
      testID="home-tab-bar"
      accessibilityRole="tablist"
      style={[s.bar, { paddingBottom: Math.max(bottomInset, 6) }]}
    >
      <View style={[s.rail, rowDir(rtl)]}>
        {tabs.map((tab) => {
          if (tab === "dashboard" && !showDashboard) return null;
          const selected = tab === active;
          const ink = selected ? colors.actionPrimary : colors.textSubtle;
          return (
            <Pressable
              key={tab}
              testID={`home-tab-${tab}`}
              accessibilityRole="tab"
              accessibilityLabel={labels[tab]}
              accessibilityState={{ selected }}
              onPress={() => onSelect(tab)}
              style={({ pressed }) => [s.item, pressed && s.pressed]}
            >
              <View
                style={[
                  s.slot,
                  selected && tab !== "profile" && s.selected,
                  tab === "add" && s.add,
                  tab === "add" && selected && s.addSelected,
                ]}
              >
                {tab === "add" ? (
                  <Ionicons name="add" size={26} color={colors.textInverted} />
                ) : tab === "profile" && (photo || initial) ? (
                  <View style={[s.ring, selected && s.ringSelected]}>
                    {photo ? (
                      <Image
                        source={{ uri: photo }}
                        accessibilityIgnoresInvertColors
                        onError={() => setFailedPhoto(photo)}
                        style={s.photo}
                      />
                    ) : (
                      <InitialAvatar size={23} label={initial!} />
                    )}
                  </View>
                ) : (
                  <Ionicons name={glyphs[tab][selected ? 1 : 0]} size={23} color={ink} />
                )}
              </View>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                maxFontSizeMultiplier={1.25}
                style={[s.label, { color: ink }, selected && s.labelSelected]}
              >
                {labels[tab]}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  bar: {
    backgroundColor: colors.bgDefault,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderDefault,
    paddingHorizontal: 4,
  },
  rail: { alignSelf: "center", width: "100%", maxWidth: 600, alignItems: "stretch" },
  item: {
    flex: 1,
    minWidth: 0,
    minHeight: 60,
    paddingTop: 7,
    alignItems: "center",
    gap: 2,
    justifyContent: "center",
  },
  slot: { height: 32, width: 48, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  selected: { backgroundColor: colors.bgSubtle },
  add: { backgroundColor: colors.actionPrimary, borderRadius: 12, width: 42 },
  addSelected: { borderRadius: 16, width: 48 },
  pressed: { opacity: 0.6 },
  label: {
    fontFamily: fonts.sansMedium,
    fontSize: 11,
    textAlign: "center",
    width: "100%",
    includeFontPadding: false,
  },
  labelSelected: { fontFamily: fonts.sansBold },
  ring: {
    width: 30,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 15,
    borderWidth: 1.5,
    borderColor: "transparent",
  },
  ringSelected: { borderColor: colors.actionPrimary },
  photo: { width: 23, height: 23, borderRadius: 12, backgroundColor: colors.bgSubtle },
});
