import type { PropsWithChildren } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Stop } from "react-native-svg";
import { colors } from "../lib/colors";

export const goldHighlight = "#F5D677";

/** Compensate for the book's quarter turn so all of the gold catches the same light. */
export function GoldGradient({ id, rotated = false }: { id: string; rotated?: boolean }) {
  return (
    <Defs>
      <LinearGradient
        id={id}
        x1={rotated ? "100%" : "0%"}
        y1="0%"
        x2={rotated ? "0%" : "85%"}
        y2={rotated ? "85%" : "100%"}
      >
        <Stop offset="0%" stopColor={colors.gold} />
        <Stop offset="32%" stopColor="#E5AF38" />
        <Stop offset="48%" stopColor={goldHighlight} />
        <Stop offset="75%" stopColor="#BB8214" />
        <Stop offset="100%" stopColor={colors.gold} />
      </LinearGradient>
    </Defs>
  );
}

/** Keep the avatar at its usual size with a narrow gap inside the rim. */
export function ProfileGoldRing({
  size,
  children,
  backgroundColor = colors.bgDefault,
}: PropsWithChildren<{ size: number; backgroundColor?: string }>) {
  const diameter = size + 8;
  const center = diameter / 2;
  const stroke = size < 44 ? 2 : 2.5;
  const id = "profileGold" + size;
  return (
    <View
      testID="profile-gold-ring"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.frame,
        { width: diameter, height: diameter, borderRadius: center, backgroundColor },
      ]}
    >
      <Svg width={diameter} height={diameter} style={StyleSheet.absoluteFill}>
        <GoldGradient id={id} />
        <Circle
          cx={center}
          cy={center}
          r={center - stroke / 2}
          fill="none"
          stroke={`url(#${id})`}
          strokeWidth={stroke}
        />
      </Svg>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { alignItems: "center", justifyContent: "center" },
});
