import { Ionicons } from "@expo/vector-icons";
import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import {
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { GestureDetector, usePanGesture, type NativeGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { colors } from "../lib/colors";
import { useSheetMotionPreference } from "./SheetBackdrop";

type Props = {
  active: boolean;
  scrollGesture: NativeGesture;
  enabled: boolean;
  rtl: boolean;
  scope: string;
  onBack: () => void;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
};

// Home keeps its existing horizontal balance gestures. Search gets a fresh
// recognizer for each visit, above the text field and its selection handles.
export function SearchBackSwipe(props: Props) {
  if (!props.active) return <View style={props.style}>{props.children}</View>;
  return <SearchGesture {...props} />;
}

function SearchGesture({ enabled, rtl, scope, onBack, style, children, scrollGesture }: Props) {
  const { width } = useWindowDimensions();
  const reduced = useSheetMotionPreference();
  const sign = rtl ? -1 : 1;
  const threshold = Math.min(96, width * 0.24);
  const start = useSharedValue<{ x: number; y: number } | null>(null);
  const distance = useSharedValue(0);
  const session = useMemo(() => ({ enabled, rtl, scope, width }), [enabled, rtl, scope, width]);
  const live = useRef<typeof session | null>(null);
  useLayoutEffect(() => {
    live.current = session;
    start.value = null;
    distance.value = 0;
    return () => {
      live.current = null;
    };
  }, [session, start, distance]);
  const close = () => {
    if (live.current === session && enabled) onBack();
  };

  const pan = usePanGesture({
    enabled,
    // Let the native results list scroll as soon as vertical intent is clear.
    block: scrollGesture,
    maxPointers: 1,
    // Claim both horizontal directions so a swipe across a customer cannot
    // end as a tap on that same row. Only the back direction can dismiss.
    activeOffsetX: [-14, 14],
    failOffsetY: [-12, 12],
    cancelsJSResponder: true,
    cancelsTouchesInView: true,
    onBegin: ({ absoluteX, absoluteY }) => {
      "worklet";
      // Android can reset translation at activation. Measure from touch-down.
      start.value = { x: absoluteX, y: absoluteY };
    },
    onActivate: ({ absoluteX }) => {
      "worklet";
      if (start.value && sign * (absoluteX - start.value.x) <= 0) start.value = null;
    },
    onUpdate: ({ absoluteX, numberOfPointers }) => {
      "worklet";
      if (numberOfPointers > 1) start.value = null;
      distance.value = start.value ? Math.max(0, sign * (absoluteX - start.value.x)) : 0;
    },
    onDeactivate: ({ absoluteX, absoluteY, velocityX, numberOfPointers, canceled }) => {
      "worklet";
      if (!start.value || canceled || numberOfPointers > 1) return;
      const dx = sign * (absoluteX - start.value.x);
      const dy = Math.abs(absoluteY - start.value.y);
      const speed = sign * velocityX;
      if (dx > dy * 1.5 && speed > -450 && (dx >= threshold || (dx >= 36 && speed >= 600)))
        scheduleOnRN(close);
    },
    onFinalize: () => {
      "worklet";
      start.value = null;
      distance.value = reduced ? 0 : withTiming(0, { duration: 140 });
    },
  });
  const motion = useAnimatedStyle(() => ({
    // Reveal the back arrow with resistance instead of exposing a blank page.
    transform: [
      { translateX: reduced ? 0 : (sign * (96 * distance.value)) / (96 + distance.value) },
    ],
  }));

  return (
    <GestureDetector gesture={pan}>
      <View style={[style, s.clip]} collapsable={false}>
        <View pointerEvents="none" style={[s.hint, rtl ? { right: 0 } : { left: 0 }]}>
          <Ionicons
            name={rtl ? "arrow-forward" : "arrow-back"}
            size={22}
            color={colors.textDefault}
            accessible={false}
          />
        </View>
        <Animated.View style={[style, s.content, motion]}>{children}</Animated.View>
      </View>
    </GestureDetector>
  );
}

const s = StyleSheet.create({
  clip: { overflow: "hidden", backgroundColor: colors.bgSubtle },
  hint: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  content: { backgroundColor: colors.bgDefault },
});
