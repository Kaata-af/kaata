import type { PropsWithChildren } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Stop } from "react-native-svg";
import { colors } from "../lib/colors";

/** Keep the avatar at its usual size with a narrow white gap inside the rim. */
export function ProfileGoldRing({ size, children }: PropsWithChildren<{ size: number }>) {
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
      style={[styles.frame, { width: diameter, height: diameter }]}
    >
      <Svg width={diameter} height={diameter} style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={id} x1="0%" y1="0%" x2="85%" y2="100%">
            <Stop offset="0%" stopColor={colors.gold} />
            <Stop offset="32%" stopColor="#E5AF38" />
            <Stop offset="48%" stopColor="#F5D677" />
            <Stop offset="75%" stopColor="#BB8214" />
            <Stop offset="100%" stopColor={colors.gold} />
          </LinearGradient>
        </Defs>
        <Circle
          cx={center}
          cy={center}
          r={center - stroke / 2}
          fill={colors.bgDefault}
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
