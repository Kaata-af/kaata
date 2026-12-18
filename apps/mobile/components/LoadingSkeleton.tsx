import { useEffect, useRef } from "react";
import {
  Animated,
  Easing,
  StyleSheet,
  View,
  type DimensionValue,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { colors } from "../lib/colors";
import { rowDir, useIsRTL } from "../lib/direction";
import { t } from "../lib/i18n";
import { useReducedMotion } from "../lib/reduced-motion";
import { radius, space } from "../lib/tokens";

type Variant = "list" | "ledger" | "books" | "dashboard";

function Bar({ width, height = 10 }: { width: DimensionValue; height?: number }) {
  return <View style={[styles.bar, { width, height }]} />;
}

export function LoadingSkeleton({
  variant = "list",
  style,
  testID,
}: {
  variant?: Variant;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const row = rowDir(useIsRTL());
  const reducedMotion = useReducedMotion();
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reducedMotion) return;
    phase.setValue(0);
    const loop = Animated.loop(
      Animated.timing(phase, {
        toValue: 1,
        duration: 1480,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [phase, reducedMotion]);

  const opacity = reducedMotion
    ? 1
    : phase.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.66, 1, 0.66] });
  const dashboard = variant === "dashboard";
  const widths = dashboard || variant === "books" ? [58, 42, 69] : [58, 42, 69, 51];
  return (
    <View
      testID={testID}
      pointerEvents="none"
      accessibilityRole="progressbar"
      accessibilityLabel={t("common.loading")}
      accessibilityState={{ busy: true }}
      accessible
      style={[styles.root, style]}
    >
      <Animated.View style={[styles.content, { opacity }]}>
        {variant !== "list" && (
          <View style={styles.card}>
            <Bar width={96} />
            {dashboard ? (
              <View style={[styles.chart, row]}>
                {[31, 53, 40, 68, 49, 77, 61, 88].map((height) => (
                  <View key={height} style={[styles.chartBar, { height }]} />
                ))}
              </View>
            ) : (
              <Bar width="38%" height={28} />
            )}
            <View style={[styles.metrics, row]}>
              {[0, 1].map((key) => (
                <View key={key} style={styles.metric}>
                  <Bar width="62%" height={8} />
                  <Bar width="80%" height={14} />
                </View>
              ))}
            </View>
          </View>
        )}
        <View style={styles.list}>
          {widths.map((width, index) => (
            <View key={width} style={[styles.listRow, row, index > 0 && styles.divider]}>
              <View style={styles.avatar} />
              <View style={styles.labels}>
                <Bar width={`${width}%`} height={12} />
                <Bar width={`${Math.round(width * 0.67)}%`} height={8} />
              </View>
              <Bar width={42} height={10} />
            </View>
          ))}
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: "hidden" },
  content: {
    width: "100%",
    maxWidth: 640,
    alignSelf: "center",
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    gap: space.md,
  },
  card: {
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgMuted,
  },
  bar: { backgroundColor: colors.borderDefault, borderRadius: radius.pill },
  chart: { height: 96, gap: space.xs, alignItems: "flex-end" },
  chartBar: { flex: 1, backgroundColor: colors.borderDefault, borderRadius: radius.sm },
  metrics: {
    gap: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
    paddingTop: space.md,
  },
  metric: { flex: 1, gap: space.sm },
  list: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
    overflow: "hidden",
  },
  listRow: {
    alignItems: "center",
    minHeight: 62,
    paddingHorizontal: space.md,
    gap: space.md,
  },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.borderSubtle },
  avatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.bgSubtle },
  labels: { flex: 1, gap: space.sm },
});
