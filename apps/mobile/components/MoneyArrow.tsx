// The direction of money, the same everywhere: red and up went out, green and down came in.
import { Ionicons } from "@expo/vector-icons";
import { colors } from "../lib/colors";
import { icon } from "../lib/tokens";

export type MoneyWay = "in" | "out";

export function MoneyArrow({
  way,
  size = icon.trailing,
  color = way === "in" ? colors.collectStrong : colors.payStrong,
}: {
  way: MoneyWay;
  size?: number;
  /** Only where the ground has a color of its own, or the amount doesn't count. */
  color?: string;
}) {
  return (
    <Ionicons
      name={way === "in" ? "arrow-down" : "arrow-up"}
      size={size}
      color={color}
      accessible={false}
    />
  );
}
