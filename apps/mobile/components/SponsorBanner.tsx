import { Ionicons } from "@expo/vector-icons";
import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ScrollViewInstance, ViewInstance } from "react-native";
import {
  Animated,
  AppState,
  Easing,
  Image,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SUPPORT_WHATSAPP_E164 } from "../constants/env";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { goldCheckoutRoute } from "../lib/gold-checkout-intent";
import { t } from "../lib/i18n";
import { useReducedMotion } from "../lib/reduced-motion";
import { recordSponsorEvent } from "../lib/sponsor-analytics";
import { loadSponsorAnimation } from "../lib/sponsor-artwork-cache";
import { pictureDrawn, pictureFailed, useBrokenPictures } from "../lib/sponsor-pictures";
import type { SponsorConfirmation, SponsorSlide } from "../lib/sponsor-placement";
import { space, typography } from "../lib/tokens";
import { LoadingIndicator } from "./LoadingIndicator";
import { SponsorVideoPlayer } from "./SponsorVideoPlayer";
import { useToast } from "./Toast";

// The Gold campaign originally pointed straight at a purchase draft.
// Only these exact first-party links can start the Gold checkout flow. Leave
// all other destinations, including other chats with support, untouched.
const goldLinks = new Set([
  ...["en", "fa", "ps"].map((lang) => `https://kaata.af/?lang=${lang}#pricing`),
  ...[
    "Salaam alaikum, I want to get the kaata gold subscription!",
    "سلام! بسته کاتا گولد میخواهم",
    // The original Pashto campaign URL uses this exact spelling.
    "سلام! زه د کاتا ګولډ بسته غواړم.",
  ].map(
    (draft) => `https://wa.me/${SUPPORT_WHATSAPP_E164.slice(1)}?text=${encodeURIComponent(draft)}`,
  ),
]);

function isGoldBanner(slide: SponsorSlide) {
  return (
    slide.hide_ad_indicator === true && !slide.video_url && goldLinks.has(slide.destination_url)
  );
}

const needsHeader = (slide: SponsorSlide) =>
  slide.hide_ad_indicator !== true || !!slide.video_url || isGoldBanner(slide);

// A picture on this phone is there within a blink. One that takes longer counts
// as broken, so an ad that was withdrawn doesn't wait for it on screen.
const REPLACE_MS = 3_000;

// Reserve the tallest creative's height so the customer list never moves
// during rotation, or when one picture fails. Shorter images keep their
// proportions inside the frame.
const tallestRatio = (slides: readonly SponsorSlide[]) =>
  Math.min(...slides.map((slide) => slide.aspect_ratio));

/** Everything that decides the banner's height, for the slot around it. */
export const bannerShape = (slides: readonly SponsorSlide[]) => ({
  ratio: tallestRatio(slides),
  header: slides.some(needsHeader),
});

export function SponsorBannerSpace({
  shape,
  separated,
}: {
  shape: ReturnType<typeof bannerShape>;
  separated: boolean;
}) {
  return (
    <View style={separated ? styles.divider : styles.singleRowBorder}>
      {shape.header && (
        <View style={styles.disclosure}>
          <Text style={styles.disclosureText}> </Text>
        </View>
      )}
      <View style={[styles.frame, { aspectRatio: shape.ratio }]} />
    </View>
  );
}

const tapKey = (slide: SponsorSlide) =>
  JSON.stringify([slide.image_url, slide.destination_url, slide.video_url, slide.tracking_id]);

// The slide at this position, or the first one that can be shown.
function pickSlide(
  slides: readonly SponsorSlide[],
  index: number,
  failed: ReadonlySet<string>,
): SponsorSlide | undefined {
  const wanted = slides[index];
  return wanted && !failed.has(wanted.image_url)
    ? wanted
    : slides.find((slide) => !failed.has(slide.image_url));
}

// Leaving a phone idle through more rotation loops adds no impressions.
function recordImpression(seen: Set<string>, id: string) {
  if (seen.has(id)) return;
  seen.add(id);
  recordSponsorEvent(id, "impression");
}

function isHalfVisible(
  frame: ViewInstance | null,
  viewport: ScrollViewInstance | null,
  bottomClearance: number,
) {
  if (!frame || !viewport) return false;
  const ad = frame.getBoundingClientRect();
  const list = viewport.getBoundingClientRect();
  if (ad.width <= 0 || ad.height <= 0) return false;
  const width = Math.min(ad.right, list.right) - Math.max(ad.left, list.left);
  // A floating tab bar covers part of the measured scroll viewport.
  const height = Math.min(ad.bottom, list.bottom - bottomClearance) - Math.max(ad.top, list.top);
  return width > 0 && height > 0 && width * height >= ad.width * ad.height * 0.5;
}

function useBannerAnimation(animation: SponsorSlide["animation"]) {
  const backend = animation?.backend;
  const path = animation?.path;
  // An unchanged GIF keeps playing when the server repeats its answer.
  const source = useMemo(
    () => (backend !== undefined && path !== undefined ? { backend, path } : undefined),
    [backend, path],
  );
  const [playback, setPlayback] = useState<{
    source: SponsorSlide["animation"];
    uri: string;
    decoded: boolean;
  } | null>(null);

  useEffect(() => {
    setPlayback(null);
    if (!source) return;
    let current = true;
    void loadSponsorAnimation(source).then(
      (uri) => {
        if (current) setPlayback({ source, uri, decoded: false });
      },
      () => {}, // Stay on the poster while offline.
    );
    return () => {
      current = false;
    };
  }, [source]);

  if (!playback || playback.source !== source) return null;
  return {
    uri: playback.uri,
    decoded: playback.decoded,
    onLoad: () =>
      setPlayback((current) => (current === playback ? { ...current, decoded: true } : current)),
    onError: () => setPlayback((current) => (current?.source === source ? null : current)),
  };
}

export function SponsorBanner({
  slides,
  rotationSeconds,
  separated,
  interactive = true,
  canPress,
  confirmed,
  confirm,
  bottomClearance = 0,
  seen,
  viewport,
  checkVisibility,
}: {
  slides: readonly SponsorSlide[];
  rotationSeconds: number;
  separated: boolean;
  interactive?: boolean;
  canPress?: () => boolean;
  /** The server stands behind these slides in this visit. Until then nothing
   * rotates, plays, counts or opens. */
  confirmed: boolean;
  confirm: () => Promise<SponsorConfirmation>;
  bottomClearance?: number;
  seen: React.RefObject<Set<string>>;
  viewport: React.RefObject<ScrollViewInstance | null>;
  checkVisibility: React.RefObject<(() => void) | null>;
}) {
  const [width, setWidth] = useState(0);
  const [{ index, slot }, setActive] = useState({ index: 0, slot: 0 });
  const nextSlot = 1 - slot;
  const [list, setList] = useState(slides);
  // A withdrawn slide stays in its layer until its replacement is decoded.
  const [outgoing, setOutgoing] = useState<SponsorSlide | null>(null);
  const [appState, setAppState] = useState(AppState.currentState);
  const [video, setVideo] = useState<(SponsorSlide & { video_url: string }) | null>(null);
  const [loaded, setLoaded] = useState<string[]>([]);
  const failed = useBrokenPictures();
  // Two permanent layers, measured in banner widths. The incoming image
  // stays at zero after the slide. Only the outgoing layer needs recycling.
  const [positions] = useState(() => [new Animated.Value(0), new Animated.Value(1)]);
  const [fades] = useState(() => [new Animated.Value(1), new Animated.Value(1)]);
  const offsets = useMemo(
    () =>
      positions.map((position) =>
        position.interpolate({ inputRange: [-1, 0, 1], outputRange: [-width, 0, width] }),
      ),
    [positions, width],
  );
  const transition = useRef<Animated.CompositeAnimation | null>(null);
  const opening = useRef(false);
  const frame = useRef<ViewInstance>(null);
  const isRTL = useIsRTL();
  const reducedMotion = useReducedMotion();
  const focused = useIsFocused();
  const router = useRouter();
  const canInteract = interactive && focused && appState === "active" && !video;
  const live = canInteract && confirmed;
  const interaction = useRef(canInteract);
  interaction.current = canInteract;
  const toast = useToast();
  // A tap that came before the server's answer waits for it, in plain sight.
  const [tapped, setTapped] = useState<string | null>(null);
  const waitingTap = useRef<object | null>(null);

  if (slides !== list) {
    // Keep showing the same ad when the new answer still has it.
    const showing = pickSlide(list, index, failed);
    const same = showing ? slides.indexOf(showing) : -1;
    const kept =
      same >= 0 ? same : slides.findIndex((slide) => slide.image_url === showing?.image_url);
    setList(slides);
    setActive({ index: Math.max(0, kept), slot });
    if (kept < 0 && showing && !outgoing && loaded[slot] === showing.image_url)
      setOutgoing(showing);
  }
  const available = slides.filter((slide) => !failed.has(slide.image_url));
  const current = pickSlide(slides, index, failed);
  const next =
    current && available.length > 1
      ? available[(available.indexOf(current) + 1) % available.length]
      : null;
  const nextIndex = next ? slides.indexOf(next) : -1;
  const ready = !outgoing && !!current && loaded[slot] === current.image_url;
  const nextReady = !outgoing && !!next && loaded[nextSlot] === next.image_url;
  const incomingReady = !!outgoing && !!current && loaded[nextSlot] === current.image_url;
  const trackingId = current?.tracking_id;
  const [inView, setInView] = useState(false);
  const animation = !reducedMotion && live && ready ? current?.animation : undefined;
  const playback = useBannerAnimation(inView ? animation : undefined);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", setAppState);
    return () => subscription.remove();
  }, []);

  const approved = useRef<string | null>(null);
  const approvedKey = confirmed && focused && interactive && appState === "active" && current
    ? tapKey(current) : null;
  const canShowVideo = video && approvedKey === tapKey(video);
  const isApproved = useCallback(() => !!video && approved.current === tapKey(video), [video]);
  useEffect(() => {
    if (video && !canShowVideo) setVideo(null);
  }, [video, canShowVideo]);
  useLayoutEffect(() => {
    approved.current = approvedKey;
    return () => { approved.current = null; };
  }, [approvedKey]);

  useLayoutEffect(() => {
    positions[slot].setValue(0);
    fades[slot].setValue(1);
    if (outgoing) {
      fades[nextSlot].setValue(0);
      positions[nextSlot].setValue(0);
    } else {
      positions[nextSlot].setValue(1);
      fades[nextSlot].setValue(1);
    }
    return () => {
      const animation = transition.current;
      transition.current = null;
      animation?.stop();
    };
  }, [current, next, outgoing, positions, fades, slot, nextSlot]);

  const awaited =
    outgoing && current && !incomingReady && appState === "active" ? current.image_url : null;
  useEffect(() => {
    if (!awaited) return;
    const timer = setTimeout(() => pictureFailed(awaited), REPLACE_MS);
    return () => clearTimeout(timer);
  }, [awaited]);

  useLayoutEffect(() => {
    if (!incomingReady) return;
    const finish = () => {
      setActive((active) => ({ index: active.index, slot: nextSlot }));
      setOutgoing(null);
    };
    if (reducedMotion) {
      finish();
      return;
    }
    const timing = {
      duration: 240,
      easing: Easing.inOut(Easing.quad),
      useNativeDriver: Platform.OS !== "web",
      isInteraction: false,
    };
    const crossfade = Animated.parallel([
      Animated.timing(fades[slot], { ...timing, toValue: 0 }),
      Animated.timing(fades[nextSlot], { ...timing, toValue: 1 }),
    ]);
    crossfade.start(({ finished }) => {
      if (finished) finish();
    });
    return () => crossfade.stop();
  }, [incomingReady, current, fades, slot, nextSlot, reducedMotion]);

  useLayoutEffect(() => {
    const visit = seen.current;
    const track = trackingId && !visit.has(trackingId);
    if (!live || !ready || width <= 0 || (!animation && !track)) {
      setInView(false);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const visible = () =>
      approved.current !== null && visit === seen.current &&
      !transition.current &&
      interaction.current &&
      isHalfVisible(frame.current, viewport.current, bottomClearance);
    const check = () => {
      if (!animation && trackingId && visit.has(trackingId)) return;
      const shown = visible();
      if (animation) setInView(shown);
      if (!trackingId || visit.has(trackingId)) return;
      if (!shown) {
        clearTimeout(timer);
        timer = undefined;
      } else if (timer === undefined) {
        timer = setTimeout(() => {
          timer = undefined;
          if (visible()) recordImpression(visit, trackingId);
        }, 1_000);
      }
    };
    // Respond to Home scroll and layout events without rerendering the list.
    checkVisibility.current = check;
    check();
    return () => {
      clearTimeout(timer);
      if (checkVisibility.current === check) checkVisibility.current = null;
    };
  }, [animation, bottomClearance, live, checkVisibility, ready, seen, trackingId, viewport, width]);

  useLayoutEffect(() => {
    if (!live || !ready || !nextReady || width <= 0) return;
    const timer = setInterval(() => {
      if (!interaction.current || opening.current || transition.current) return;
      if (reducedMotion) {
        setActive({ index: nextIndex, slot: nextSlot });
        return;
      }
      const timing = {
        duration: 300,
        useNativeDriver: Platform.OS !== "web",
        isInteraction: false,
      };
      const animation = Animated.parallel([
        Animated.timing(positions[slot], { ...timing, toValue: -1 }),
        Animated.timing(positions[nextSlot], { ...timing, toValue: 0 }),
      ]);
      transition.current = animation;
      animation.start(({ finished }) => {
        if (transition.current !== animation) return;
        if (finished) {
          setActive({ index: nextIndex, slot: nextSlot });
        } else {
          transition.current = null;
          positions[slot].setValue(0);
          positions[nextSlot].setValue(1);
        }
      });
    }, rotationSeconds * 1_000);
    // Opening a sheet pauses rotation without resetting a slide in flight.
    return () => clearInterval(timer);
  }, [
    live,
    current,
    next,
    nextIndex,
    nextReady,
    positions,
    slot,
    nextSlot,
    ready,
    reducedMotion,
    rotationSeconds,
    width,
  ]);

  const openAd = async () => {
    if (
      (canPress && !canPress()) ||
      !current ||
      !confirmed || approved.current !== tapKey(current) ||
      !interaction.current ||
      transition.current ||
      opening.current ||
      !ready
    )
      return;
    const visit = seen.current;
    if (current.video_url) {
      interaction.current = false;
      if (trackingId) recordImpression(visit, trackingId);
      setVideo({ ...current, video_url: current.video_url });
      return;
    }
    // Opening the browser can background the app before openURL resolves.
    opening.current = true;
    try {
      if (isGoldBanner(current)) router.navigate(goldCheckoutRoute());
      else await Linking.openURL(current.destination_url);
    } catch {
      toast.push(t("sponsorBanner.openFailed"), "error");
      return;
    } finally {
      opening.current = false;
    }
    if (trackingId) {
      recordImpression(visit, trackingId);
      recordSponsorEvent(trackingId, "click");
    }
  };
  useEffect(() => {
    if (tapped === null) return;
    if (!canInteract) {
      // Never open an ad after the person moved on.
      waitingTap.current = null;
      setTapped(null);
    } else if (confirmed && ready) {
      waitingTap.current = null;
      setTapped(null);
      if (current && tapKey(current) === tapped) void openAd();
    }
  });

  // The template reserves the height even if the last picture fails.
  const face = current ?? slides[0];
  if (!face) return null;
  const adLabel = t("sponsorBanner.sponsored");
  const watchLabel = t("sponsorBanner.watch");
  const showAdIndicator = face.hide_ad_indicator !== true;
  const gold = isGoldBanner(face);
  const showHeader = needsHeader(face);
  // A mixed rotation reserves the header's height so the list stays still.
  const reserveHeader = slides.some(needsHeader);
  const host = /^https?:\/\/([^/?#]+)/i.exec(face.destination_url)?.[1] ?? "";
  const whatsapp = /^(?:wa\.me|(?:api\.|www\.)?whatsapp\.com)$/i.test(host);
  const accessibilityLabel = gold
    ? t("sponsorBanner.gold")
    : face.video_url
      ? showAdIndicator
        ? `${adLabel}. ${watchLabel}`
        : watchLabel
      : showAdIndicator
        ? adLabel
        : t(whatsapp ? "sponsorBanner.chat" : "sponsorBanner.visit");
  const press = () => {
    if (canPress && !canPress()) return;
    if (confirmed) return openAd();
    if (!interaction.current || !ready || waitingTap.current) return;
    const tap = {};
    waitingTap.current = tap;
    setTapped(tapKey(face));
    void confirm().then((result) => {
      if (result === "confirmed" || waitingTap.current !== tap) return;
      waitingTap.current = null;
      setTapped(null);
      if (result === "failed") toast.push(t("sponsorBanner.openFailed"), "error");
    });
  };
  const aspectRatio = tallestRatio(slides);
  const visible = outgoing ?? current;
  const hidden = outgoing ? current : next;
  const layers = slot === 0 ? [visible, hidden] : [hidden, visible];
  return (
    <View style={separated ? styles.divider : styles.singleRowBorder}>
      {/* Keep the disclosure outside the animated track. Announce one
          accessible action for both the play label and the cover. */}
      {showHeader ? (
        <Pressable
          testID={
            gold
              ? "home-gold-compare"
              : showAdIndicator
                ? "home-sponsor-disclosure"
                : "home-sponsor-watch-header"
          }
          style={[styles.disclosure, rowDir(isRTL)]}
          pointerEvents={face.video_url || gold ? "auto" : "none"}
          disabled={!ready || !canInteract || !(face.video_url || gold)}
          onPress={face.video_url || gold ? press : undefined}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {gold && (
            <Text numberOfLines={1} style={[styles.disclosureText, textDir(isRTL)]}>{t("sponsorBanner.gold")}</Text>
          )}
          {showAdIndicator && (
            <>
              <Ionicons
                name="megaphone-outline"
                size={14}
                color={colors.textSubtle}
                style={isRTL ? { transform: [{ scaleX: -1 }] } : undefined}
              />
              <Text numberOfLines={1} style={[styles.disclosureText, textDir(isRTL)]}>{adLabel}</Text>
            </>
          )}
          {face.video_url && (
            <View testID="home-sponsor-watch" style={[styles.watch, rowDir(isRTL)]}>
              <Ionicons name="play-circle" size={16} color={colors.textEmphasis} />
              <Text numberOfLines={1} style={[styles.disclosureText, textDir(isRTL)]}>
                {watchLabel}
              </Text>
            </View>
          )}
        </Pressable>
      ) : reserveHeader ? (
        <View
          testID="home-sponsor-header-spacer"
          style={[styles.disclosure, styles.hidden]}
          pointerEvents="none"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Text style={styles.disclosureText}> </Text>
        </View>
      ) : null}
      <View
        ref={frame}
        testID="home-sponsor-banner-frame"
        onLayout={({ nativeEvent }) => {
          if (width !== nativeEvent.layout.width) setWidth(nativeEvent.layout.width);
        }}
        style={[styles.frame, { aspectRatio }]}
      >
        <Pressable
          testID="home-sponsor-banner"
          accessible={ready}
          accessibilityRole={face.video_url || gold ? "button" : "link"}
          accessibilityLabel={accessibilityLabel}
          disabled={!ready || !canInteract}
          accessibilityState={tapped !== null ? { busy: true } : undefined}
          style={({ pressed }) => [
            StyleSheet.absoluteFill,
            (pressed || tapped !== null) && styles.pressed,
          ]}
          onPress={press}
        >
          {layers.map((slide, layer) =>
            slide ? (
              <Animated.View
                key={layer}
                style={[
                  StyleSheet.absoluteFill,
                  {
                    transform: [{ translateX: offsets[layer] }],
                    opacity: width > 0 || layer === slot ? fades[layer] : 0,
                  },
                ]}
              >
                <Image
                  key={slide.image_url}
                  accessible={false}
                  source={{ uri: slide.image_url }}
                  style={[
                    StyleSheet.absoluteFill,
                    layer === slot && playback?.decoded && styles.hidden,
                  ]}
                  resizeMode="contain"
                  fadeDuration={0}
                  onLoad={() => {
                    pictureDrawn(slide.image_url);
                    setLoaded((prior) => {
                      if (prior[layer] === slide.image_url) return prior;
                      const updated = [...prior];
                      updated[layer] = slide.image_url;
                      return updated;
                    });
                  }}
                  onError={() => pictureFailed(slide.image_url)}
                />
                {layer === slot && playback && (
                  <Image
                    testID="home-sponsor-animation"
                    key={playback.uri}
                    accessible={false}
                    source={{ uri: playback.uri }}
                    style={StyleSheet.absoluteFill}
                    resizeMode="contain"
                    fadeDuration={0}
                    onLoad={playback.onLoad}
                    onError={playback.onError}
                  />
                )}
              </Animated.View>
            ) : null,
          )}
        </Pressable>
        {tapped !== null && (
          <View style={styles.waiting} pointerEvents="none">
            <LoadingIndicator size={28} style={styles.waitingMark} />
          </View>
        )}
      </View>
      {canShowVideo && video && <SponsorVideoPlayer slide={video} isApproved={isApproved} onClose={() => setVideo(null)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  disclosure: {
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    paddingVertical: space.xs,
    paddingHorizontal: space.md,
    backgroundColor: colors.bgMuted,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
  },
  disclosureText: {
    ...typography.hint,
    fontFamily: fonts.sansSemi,
    color: colors.textDefault,
    flexShrink: 1,
  },
  watch: { alignItems: "center", gap: space.xs, marginHorizontal: space.xs, flexShrink: 1 },
  frame: { width: "100%", direction: "ltr", overflow: "hidden" },
  hidden: { opacity: 0 },
  pressed: { opacity: 0.6 },
  waiting: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  waitingMark: {
    paddingHorizontal: space.md,
    borderRadius: 999,
    backgroundColor: colors.bgDefault,
  },
  divider: { borderBottomWidth: 1, borderColor: colors.borderDefault },
  singleRowBorder: {
    borderWidth: 1,
    borderRadius: 12,
    borderColor: colors.borderDefault,
    overflow: "hidden",
  },
});
