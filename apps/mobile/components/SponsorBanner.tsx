import { Ionicons } from "@expo/vector-icons";
import { useIsFocused } from "expo-router";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  AppState,
  Image,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { t } from "../lib/i18n";
import { useReducedMotion } from "../lib/reduced-motion";
import type { SponsorSlide } from "../lib/sponsor-placement";
import { space, typography } from "../lib/tokens";
import { useToast } from "./Toast";

export function SponsorBanner({
  slides,
  rotationSeconds,
  separated,
  interactive = true,
}: {
  slides: readonly SponsorSlide[];
  rotationSeconds: number;
  separated: boolean;
  interactive?: boolean;
}) {
  const [width, setWidth] = useState(0);
  const [{ index, slot }, setActive] = useState({ index: 0, slot: 0 });
  const nextSlot = 1 - slot;
  const [appState, setAppState] = useState(AppState.currentState);
  const [loaded, setLoaded] = useState<string[]>([]);
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  // Two permanent layers, measured in banner widths. The incoming image
  // stays at zero after the slide. Only the outgoing layer needs recycling.
  const [positions] = useState(() => [new Animated.Value(0), new Animated.Value(1)]);
  const offsets = useMemo(
    () =>
      positions.map((position) =>
        position.interpolate({ inputRange: [-1, 0, 1], outputRange: [-width, 0, width] }),
      ),
    [positions, width],
  );
  const transition = useRef<Animated.CompositeAnimation | null>(null);
  const opening = useRef(false);
  const isRTL = useIsRTL();
  const reducedMotion = useReducedMotion();
  const focused = useIsFocused();
  const canInteract = interactive && focused && appState === "active";
  const interaction = useRef(canInteract);
  interaction.current = canInteract;
  const toast = useToast();

  const available = slides.filter((slide) => !failed.has(slide.image_url));
  const currentPosition = Math.max(0, available.indexOf(slides[index]));
  const current = available[currentPosition];
  const next = available.length > 1 ? available[(currentPosition + 1) % available.length] : null;
  const nextIndex = next ? slides.indexOf(next) : -1;
  const ready = !!current && loaded[slot] === current.image_url;
  const nextReady = !!next && loaded[nextSlot] === next.image_url;

  useEffect(() => {
    const subscription = AppState.addEventListener("change", setAppState);
    return () => subscription.remove();
  }, []);

  useLayoutEffect(() => {
    positions[slot].setValue(0);
    positions[nextSlot].setValue(1);
    return () => {
      const animation = transition.current;
      transition.current = null;
      animation?.stop();
    };
  }, [current, next, positions, slot, nextSlot]);

  useLayoutEffect(() => {
    if (!canInteract || !ready || !nextReady || width <= 0) return;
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
    canInteract,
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

  if (!current) return null;
  const adLabel = t("sponsorBanner.sponsored");
  // Reserve the tallest creative's height so the customer list never moves
  // during rotation. Shorter images keep their proportions inside the frame.
  const aspectRatio = Math.min(...available.map((slide) => slide.aspect_ratio));
  const layers = slot === 0 ? [current, next] : [next, current];
  return (
    <View style={separated ? styles.divider : styles.singleRowBorder}>
      {/* The link announces the same disclosure. Keep the visible label
          outside the tappable artwork and the animated slide track. */}
      <View
        testID="home-sponsor-disclosure"
        style={[styles.disclosure, rowDir(isRTL)]}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Ionicons name="megaphone-outline" size={14} color={colors.textSubtle} />
        <Text style={[styles.disclosureText, textDir(isRTL)]}>{adLabel}</Text>
      </View>
      <View
        testID="home-sponsor-banner-frame"
        onLayout={({ nativeEvent }) => {
          if (width !== nativeEvent.layout.width) setWidth(nativeEvent.layout.width);
        }}
        style={[styles.frame, { aspectRatio }]}
      >
        <Pressable
          testID="home-sponsor-banner"
          accessible={ready}
          accessibilityRole="link"
          accessibilityLabel={adLabel}
          disabled={!ready || !canInteract}
          style={StyleSheet.absoluteFill}
          onPress={async () => {
            if (!interaction.current || transition.current || opening.current || !ready) return;
            opening.current = true;
            try {
              await Linking.openURL(current.destination_url);
            } catch {
              toast.push(t("sponsorBanner.openFailed"), "error");
            } finally {
              opening.current = false;
            }
          }}
        >
          {layers.map((slide, layer) =>
            slide ? (
              <Animated.View
                key={layer}
                style={[
                  StyleSheet.absoluteFill,
                  {
                    transform: [{ translateX: offsets[layer] }],
                    opacity: width > 0 || layer === slot ? 1 : 0,
                  },
                ]}
              >
                <Image
                  key={slide.image_url}
                  accessible={false}
                  source={{ uri: slide.image_url }}
                  style={StyleSheet.absoluteFill}
                  resizeMode="contain"
                  fadeDuration={0}
                  onLoad={() =>
                    setLoaded((prior) => {
                      if (prior[layer] === slide.image_url) return prior;
                      const updated = [...prior];
                      updated[layer] = slide.image_url;
                      return updated;
                    })
                  }
                  onError={() => setFailed((prior) => new Set(prior).add(slide.image_url))}
                />
              </Animated.View>
            ) : null,
          )}
        </Pressable>
      </View>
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
  frame: { width: "100%", direction: "ltr", overflow: "hidden" },
  divider: { borderBottomWidth: 1, borderColor: colors.borderDefault },
  singleRowBorder: {
    borderWidth: 1,
    borderRadius: 12,
    borderColor: colors.borderDefault,
    overflow: "hidden",
  },
});
