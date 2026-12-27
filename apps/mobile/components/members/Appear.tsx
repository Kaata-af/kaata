import { useEffect, useRef, type ReactNode } from "react";
import { Animated } from "react-native";
import { useReducedMotion } from "../../lib/reduced-motion";

/** Opened rows take their place at once and fade in. Closing has no motion. */
export function Appear({
  children,
  distance = 4,
  duration = 160,
}: {
  children: ReactNode;
  distance?: number;
  duration?: number;
}) {
  const reduced = useReducedMotion();
  const shown = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) {
      shown.setValue(1);
      return;
    }
    const animation = Animated.timing(shown, { toValue: 1, duration, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [reduced, shown, duration]);
  return (
    <Animated.View
      style={{
        opacity: shown,
        transform: [
          { translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [-distance, 0] }) },
        ],
      }}
    >
      {children}
    </Animated.View>
  );
}
