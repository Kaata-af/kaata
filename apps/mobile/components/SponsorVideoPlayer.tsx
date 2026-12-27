import { Ionicons } from "@expo/vector-icons";
import { useVideoPlayer, VideoView } from "expo-video";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { getAppLockPrivacy, useAppLockPrivacy } from "../lib/app-lock-privacy";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { t } from "../lib/i18n";
import { useReducedMotion } from "../lib/reduced-motion";
import { recordSponsorEvent } from "../lib/sponsor-analytics";
import type { SponsorSlide } from "../lib/sponsor-placement";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { ProtectedModal } from "./ProtectedModal";
import { LoadingIndicator } from "./LoadingIndicator";

/** Only mounted after a tap. Keep the destination available throughout playback,
 * including buffering, connection errors and the end of the clip. */
export function SponsorVideoPlayer({
  slide,
  isApproved,
  onClose,
}: {
  slide: SponsorSlide & { video_url: string };
  isApproved: () => boolean;
  onClose: () => void;
}) {
  const primary = usePrimary();
  const rtl = useIsRTL();
  const reducedMotion = useReducedMotion();
  const blocked = useAppLockPrivacy();
  const { tracking_id: tracking, destination_url: destination, video_url: video } = slide;
  const host = /^https?:\/\/([^/?#]+)/i.exec(destination)?.[1] ?? "";
  const whatsapp = /^(?:wa\.me|(?:api\.|www\.)?whatsapp\.com)$/i.test(host);
  const action = t(whatsapp ? "sponsorBanner.chat" : "sponsorBanner.visit");
  const player = useVideoPlayer(video, (instance) => {
    instance.muted = false;
    instance.loop = false;
    instance.staysActiveInBackground = false;
    instance.allowsExternalPlayback = false;
  });
  const [status, setStatus] = useState(player.status);
  const [muted, setMuted] = useState(player.muted);
  const [linkFailed, setLinkFailed] = useState(false);
  const mounted = useRef(true);
  const approval = useRef(isApproved);
  approval.current = isApproved;
  const canPlay = useCallback(() => mounted.current && approval.current() &&
    AppState.currentState === "active" && !getAppLockPrivacy(), []);
  const opening = useRef(false);
  const request = useRef(0);
  const started = useRef(false);
  const completed = useRef(false);

  const pause = useCallback(() => {
    // A pending retry must not restart sound after a close, lock or app switch.
    request.current++;
    player.pause();
  }, [player]);

  useEffect(() => {
    mounted.current = true;
    const listeners = [
      AppState.addEventListener("change", (state) => {
        if (state !== "active") pause();
      }),
      player.addListener("statusChange", (event) => {
        if (event.status === "error") pause();
        setStatus(event.status);
      }),
      player.addListener("mutedChange", (event) => setMuted(event.muted)),
      player.addListener("playingChange", ({ isPlaying }) => {
        if (!isPlaying || !mounted.current) return;
        if (!canPlay()) return pause();
        if (!started.current && tracking) {
          started.current = true;
          recordSponsorEvent(tracking, "video_play");
        }
      }),
      player.addListener("playToEnd", () => {
        if (canPlay() && started.current && !completed.current && tracking) {
          completed.current = true;
          recordSponsorEvent(tracking, "video_complete");
        }
      }),
    ];
    setStatus(player.status);
    if (player.status !== "error" && canPlay()) player.play();
    return () => {
      mounted.current = false;
      listeners.forEach((listener) => listener.remove());
      pause();
    };
  }, [pause, player, tracking, canPlay]);

  useEffect(() => {
    if (blocked) pause();
  }, [blocked, pause]);

  async function retry() {
    if (!canPlay()) return;
    const id = ++request.current;
    setStatus("loading");
    try {
      await player.replaceAsync(video);
      if (request.current === id && canPlay()) player.play();
    } catch {
      if (mounted.current) setStatus("error");
    }
  }

  function close() {
    pause();
    onClose();
  }

  async function openDestination() {
    if (opening.current || !canPlay()) return;
    opening.current = true;
    pause();
    setLinkFailed(false);
    try {
      await Linking.openURL(destination);
      if (tracking && mounted.current && isApproved()) recordSponsorEvent(tracking, "click");
    } catch {
      if (mounted.current) setLinkFailed(true);
    } finally {
      opening.current = false;
    }
  }

  return (
    <ProtectedModal
      testID="sponsor-video-player"
      visible
      animationType={reducedMotion ? "none" : "fade"}
      presentationStyle="fullScreen"
      onRequestClose={close}
      statusBarTranslucent
    >
      <SafeAreaView style={styles.screen} accessibilityViewIsModal onAccessibilityEscape={close}>
        <View style={[styles.header, rowDir(rtl)]}>
          {slide.hide_ad_indicator === true ? (
            <View style={styles.titleSpacer} />
          ) : (
            <>
              <Ionicons
                name="megaphone-outline"
                size={18}
                color={colors.textSubtle}
                style={rtl ? { transform: [{ scaleX: -1 }] } : undefined}
              />
              <Text accessibilityRole="header" style={[styles.title, textDir(rtl)]}>
                {t("sponsorBanner.sponsored")}
              </Text>
            </>
          )}
          <Pressable
            testID="sponsor-video-mute"
            accessibilityRole="button"
            accessibilityLabel={t(muted ? "sponsorBanner.unmute" : "sponsorBanner.mute")}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
            onPress={() => {
              if (!canPlay()) return;
              player.muted = !player.muted;
            }}
          >
            <Ionicons
              name={muted ? "volume-mute-outline" : "volume-high-outline"}
              size={22}
              color={colors.textEmphasis}
            />
          </Pressable>
          <Pressable
            testID="sponsor-video-close"
            accessibilityRole="button"
            accessibilityLabel={t("common.close")}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
            onPress={close}
          >
            <Ionicons name="close" size={26} color={colors.textEmphasis} />
          </Pressable>
        </View>
        <View style={styles.stage}>
          {status === "error" ? (
            <View style={styles.failure}>
              <Text accessibilityRole="alert" style={styles.errorText}>
                {t("sponsorBanner.videoFailed")}
              </Text>
              <Pressable
                testID="sponsor-video-retry"
                accessibilityRole="button"
                style={({ pressed }) => [styles.retry, rowDir(rtl), pressed && styles.pressed]}
                onPress={retry}
              >
                <Ionicons name="refresh" size={18} color={colors.textDefault} />
                <Text style={styles.retryText}>{t("common.retry")}</Text>
              </Pressable>
            </View>
          ) : (
            <VideoView
              testID="sponsor-video-view"
              style={StyleSheet.absoluteFill}
              player={player}
              nativeControls
              contentFit="contain"
              fullscreenOptions={{ enable: false }}
              allowsPictureInPicture={false}
              playsInline
            />
          )}
          {(status === "loading" || status === "idle") && (
            <LoadingIndicator
              style={StyleSheet.absoluteFill}
              color={colors.textInverted}
              accessibilityLabel={t("common.loading")}
            />
          )}
        </View>
        <View style={styles.footer}>
          {linkFailed && (
            <Text accessibilityRole="alert" style={styles.linkError}>
              {t("sponsorBanner.openFailed")}
            </Text>
          )}
          {!whatsapp && !!host && (
            <Text numberOfLines={1} ellipsizeMode="middle" style={styles.host}>
              {host}
            </Text>
          )}
          <Pressable
            testID="sponsor-video-link"
            accessibilityRole="link"
            accessibilityLabel={action}
            style={({ pressed }) => [
              styles.action,
              primary.fill,
              rowDir(rtl),
              pressed && styles.pressed,
            ]}
            onPress={openDestination}
          >
            <Ionicons
              name={whatsapp ? "logo-whatsapp" : "open-outline"}
              size={20}
              color={colors.textInverted}
            />
            <Text style={styles.actionText}>{action}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </ProtectedModal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bgDefault },
  header: {
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    alignItems: "center",
    gap: space.sm,
  },
  title: { ...typography.labelBold, flex: 1, color: colors.textEmphasis },
  titleSpacer: { flex: 1 },
  iconButton: {
    width: TOUCH_MIN,
    height: TOUCH_MIN,
    borderRadius: TOUCH_MIN / 2,
    backgroundColor: colors.bgMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.65 },
  stage: { flex: 1, backgroundColor: colors.bgInverted, justifyContent: "center" },
  failure: { padding: space.lg, alignItems: "center", gap: space.md },
  errorText: { ...typography.label, color: colors.textInverted, textAlign: "center" },
  retry: {
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    backgroundColor: colors.bgDefault,
    alignItems: "center",
    gap: space.sm,
  },
  retryText: { ...typography.labelBold, color: colors.textDefault },
  footer: { padding: space.lg, gap: space.sm },
  linkError: { ...typography.body, color: colors.payText, textAlign: "center" },
  host: {
    ...typography.bodySm,
    color: colors.textSubtle,
    textAlign: "center",
    writingDirection: "ltr",
  },
  action: {
    minHeight: TOUCH_MIN,
    padding: space.md,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
  },
  actionText: {
    ...typography.title,
    flexShrink: 1,
    textAlign: "center",
    color: colors.textInverted,
  },
});
