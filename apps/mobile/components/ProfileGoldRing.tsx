import type { PropsWithChildren } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Stop } from "react-native-svg";
import { colors } from "../lib/colors";

function GoldGradient({ id }: { id: string }) {
  return (
    <Defs>
      <LinearGradient id={id} x1="0%" y1="0%" x2="85%" y2="100%">
        <Stop offset="0%" stopColor={colors.gold} />
        <Stop offset="32%" stopColor="#E5AF38" />
        <Stop offset="48%" stopColor="#F5D677" />
        <Stop offset="75%" stopColor="#BB8214" />
        <Stop offset="100%" stopColor={colors.gold} />
      </LinearGradient>
    </Defs>
  );
}

/** Keep the avatar at its usual size with a narrow gap inside the rim. Without
 * Gold the frame stays, so the avatar isn't drawn again when the rim changes. */
export function ProfileGoldRing({
  size,
  gold = true,
  children,
  backgroundColor = colors.bgDefault,
}: PropsWithChildren<{ size: number; gold?: boolean; backgroundColor?: string }>) {
  const diameter = size + 8;
  const center = diameter / 2;
  const stroke = size < 44 ? 2 : 2.5;
  const id = "profileGold" + size;
  return (
    <View
      testID={gold ? "profile-gold-ring" : undefined}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.frame,
        { width: diameter, height: diameter, borderRadius: center, backgroundColor },
      ]}
    >
      {gold ? (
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
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { alignItems: "center", justifyContent: "center" },
});
