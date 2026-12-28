import { Ionicons } from "@expo/vector-icons";
import type { ReactNode } from "react";
import { Animated } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import type { PlaceMark } from "../lib/backup-places";
import { colors, moneyPaper } from "../lib/colors";

const DrawnPath = Animated.createAnimatedComponent(Path);
export const TICK_LENGTH = 13;
const ICONS = {
  up: "cloud-upload-outline",
  offline: "cloud-offline-outline",
  cloud: "cloud-outline",
  off: "remove-circle-outline",
} as const;
const WHITE_LINE = {
  fill: "none",
  stroke: colors.bgDefault,
  strokeWidth: 2.2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/** The sign for "is it saved?", on Home and on the Backups page. Each has its
 * own shape, so none of them needs its color to be told apart. */
export function SafetyMark({
  mark,
  size,
  tick = 0,
}: {
  mark: PlaceMark;
  size: number;
  /** How much of the tick is still to be drawn. */
  tick?: Animated.Value | number;
}) {
  if (mark === "up" || mark === "offline" || mark === "cloud" || mark === "off")
    return (
      <Ionicons
        name={ICONS[mark]}
        size={size}
        color={mark === "off" ? colors.textMuted : colors.textSubtle}
      />
    );
  let sign: ReactNode;
  if (mark === "tick")
    sign = (
      <DrawnPath
        d="M6.7 11.4l2.9 2.9 5.7-6.2"
        {...WHITE_LINE}
        strokeDasharray={[TICK_LENGTH, TICK_LENGTH]}
        strokeDashoffset={tick}
      />
    );
  else if (mark === "wait") sign = <Path d="M11 6.2V11l3.2 2" {...WHITE_LINE} />;
  else
    sign = (
      <>
        <Path d="M11 6.2v5.6" {...WHITE_LINE} />
        <Circle cx={11} cy={15.4} r={1.25} fill={colors.bgDefault} />
      </>
    );
  return (
    <Svg width={size} height={size} viewBox="0 0 22 22">
      <Circle
        cx={11}
        cy={11}
        r={10}
        fill={mark === "tick" ? moneyPaper.collect.mark : colors.needsYou}
      />
      {sign}
    </Svg>
  );
}

/** The words that go with a mark. Amber itself is too light for text. */
export const markInk = (mark: PlaceMark) =>
  mark === "tick"
    ? moneyPaper.collect.text
    : mark === "ask" || mark === "wait"
      ? colors.needsYouText
      : colors.textEmphasis;
