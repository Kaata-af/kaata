import { useEffect, useState } from "react";
import {
  Animated,
  Easing,
  StyleSheet,
  View,
  type ColorValue,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { colors } from "../lib/colors";
import { t } from "../lib/i18n";
import { useReducedMotion } from "../lib/reduced-motion";

const phases = [0.05, 0.23, 0.41];
const restingOpacity = 0.4;

export function LoadingIndicator({
  size = "small",
  color = colors.textEmphasis,
  style,
  accessibilityLabel,
  testID,
  decorative = false,
}: {
  size?: "small" | "large" | number;
  color?: ColorValue;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  testID?: string;
  decorative?: boolean;
}) {
  const reduced = useReducedMotion();
  const [clock] = useState(() => new Animated.Value(0));
  const height = typeof size === "number" ? size : size === "large" ? 32 : 20;
  const diameter = height * 0.23;

  useEffect(() => {
    if (reduced) return;
    clock.setValue(0);
    const loop = Animated.loop(
      Animated.timing(clock, {
        toValue: 1,
        duration: 1080,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [clock, reduced]);

  return (
    <View
      style={[styles.indicator, { minHeight: height }, style]}
      pointerEvents="none"
      accessible={!decorative}
      accessibilityRole={decorative ? undefined : "progressbar"}
      accessibilityLabel={decorative ? undefined : (accessibilityLabel ?? t("common.loading"))}
      accessibilityState={decorative ? undefined : { busy: true }}
      accessibilityElementsHidden={decorative}
      importantForAccessibility={decorative ? "no-hide-descendants" : "yes"}
      testID={testID}
    >
      <View style={[styles.dots, { gap: height * 0.2 }]}>
        {phases.map((start) => {
          const inputRange = [0, start, start + 0.23, start + 0.46, 1];
          return (
            <Animated.View
              key={start}
              style={{
                width: diameter,
                height: diameter,
                borderRadius: diameter / 2,
                backgroundColor: color,
                opacity: reduced
                  ? 0.75
                  : clock.interpolate({
                      inputRange,
                      outputRange: [
                        restingOpacity,
                        restingOpacity,
                        1,
                        restingOpacity,
                        restingOpacity,
                      ],
                    }),
                transform: reduced
                  ? undefined
                  : [
                      {
                        translateY: clock.interpolate({
                          inputRange,
                          outputRange: [0, 0, -height * 0.08, 0, 0],
                        }),
                      },
                    ],
              }}
            />
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  indicator: { alignItems: "center", justifyContent: "center" },
  dots: { flexDirection: "row", alignItems: "center" },
});
