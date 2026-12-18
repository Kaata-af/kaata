import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ScreenHeader } from "../components/SettingsScreen";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { t } from "../lib/i18n";
import { radius, space, typography } from "../lib/tokens";

// Same tutorial as apps/web/src/components/DownloadDemo.tsx.
const tutorialUrl = "https://www.youtube.com/watch?v=_QmnfAnOM4s";

const sections = [
  {
    title: "guide.gettingStarted",
    topics: [
      ["navigation", "compass-outline"],
      ["add", "person-add-outline"],
      ["entry", "swap-vertical-outline"],
      ["search", "search-outline"],
      ["switch", "albums-outline"],
    ],
  },
  {
    title: "guide.business",
    topics: [
      ["bill", "receipt-outline"],
      ["cash", "wallet-outline"],
      ["inventory", "cube-outline"],
      ["dashboard", "stats-chart-outline"],
    ],
  },
] as const;
type Topic = (typeof sections)[number]["topics"][number][0];

export default function GuideScreen() {
  const primary = usePrimary();
  const router = useRouter();
  const isRTL = useIsRTL();
  const row = rowDir(isRTL);
  const dir = textDir(isRTL);
  const [expanded, setExpanded] = useState<Topic | null>(null);
  const [videoError, setVideoError] = useState(false);
  const opening = useRef(false);

  async function watchVideo() {
    if (opening.current) return;
    opening.current = true;
    try {
      await Linking.openURL(tutorialUrl);
      setVideoError(false);
    } catch {
      setVideoError(true);
    } finally {
      opening.current = false;
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScreenHeader
        title={t("menu.help")}
        onBack={() => router.back()}
        isRTL={isRTL}
        backLabel={t("common.back")}
      />
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <Pressable
          testID="guide-video"
          accessibilityRole="link"
          accessibilityLabel={[t("guide.title"), t("guide.watch")].join(". ")}
          onPress={watchVideo}
          style={({ pressed }) => [styles.video, row, pressed && styles.pressed]}
        >
          <View style={[styles.play, primary.fill]}>
            <Ionicons name="play" color={colors.textInverted} size={22} />
          </View>
          <View style={styles.videoText}>
            <Text style={[styles.videoTitle, dir]}>{t("guide.title")}</Text>
            <Text style={[styles.body, dir]}>{t("guide.watch")}</Text>
          </View>
          <Ionicons name="open-outline" size={19} color={colors.textSubtle} />
        </Pressable>
        {videoError && (
          <View style={styles.error} accessibilityLiveRegion="polite">
            <Text style={[styles.body, dir]}>{t("guide.videoError")}</Text>
            <Text selectable testID="guide-video-url" style={styles.url}>
              {tutorialUrl}
            </Text>
          </View>
        )}
        {sections.map((section) => (
          <View key={section.title}>
            <Text accessibilityRole="header" style={[styles.heading, dir]}>
              {t(section.title)}
            </Text>
            <View style={styles.group}>
              {section.topics.map(([topic, icon], index) => {
                const open = expanded === topic;
                const title = t(`guide.${topic}.title`);
                return (
                  <View key={topic} style={index > 0 && styles.divider}>
                    <Pressable
                      testID={`guide-topic-${topic}`}
                      accessibilityRole="button"
                      accessibilityLabel={title}
                      accessibilityState={{ expanded: open }}
                      onPress={() => setExpanded((current) => (current === topic ? null : topic))}
                      style={({ pressed }) => [styles.topic, row, pressed && styles.pressed]}
                    >
                      <Ionicons name={icon} size={21} color={colors.textDefault} />
                      <Text style={[styles.topicTitle, dir]}>{title}</Text>
                      <Ionicons
                        name={open ? "chevron-up" : "chevron-down"}
                        size={17}
                        color={colors.textSubtle}
                      />
                    </Pressable>
                    {open && (
                      <Text style={[styles.body, styles.answer, dir]}>
                        {t(`guide.${topic}.body`)}
                      </Text>
                    )}
                  </View>
                );
              })}
            </View>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgDefault },
  scrollContent: {
    alignSelf: "center",
    width: "100%",
    maxWidth: 640,
    padding: space.lg,
    paddingBottom: space.xxxl,
  },
  video: {
    alignItems: "center",
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.bgMuted,
  },
  play: {
    width: 46,
    height: 46,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    paddingLeft: 2,
  },
  videoText: { flex: 1, gap: space.xs },
  videoTitle: { ...typography.title, color: colors.textEmphasis },
  body: { ...typography.body, color: colors.textSubtle },
  error: { marginTop: space.md, gap: space.xs },
  url: { ...typography.body, color: colors.textEmphasis, writingDirection: "ltr" },
  heading: {
    ...typography.title,
    color: colors.textEmphasis,
    marginTop: space.xxl,
    marginBottom: space.sm,
  },
  group: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    overflow: "hidden",
  },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderDefault },
  topic: { alignItems: "center", gap: space.md, padding: space.lg },
  topicTitle: { ...typography.label, flex: 1, color: colors.textDefault },
  answer: { paddingHorizontal: space.lg, paddingBottom: space.lg },
  pressed: { backgroundColor: colors.bgSubtle },
});
