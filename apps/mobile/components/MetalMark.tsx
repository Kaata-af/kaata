import Svg, { Path } from "react-native-svg";
import { METAL_MARK_LINE, metalMarkColors, metalMarks, metalOf } from "../lib/metal-weight";

// Rows of figures line up on their baseline, which a drawing doesn't have.
const middle = { alignSelf: "center" } as const;

/** Gold or silver by weight, and nothing for money. The words beside it say
 * the same, so a screen reader skips it. Keep it at 16 points or more. */
export function MetalMark({ code, size = 16 }: { code: string | null | undefined; size?: number }) {
  const metal = metalOf(code);
  if (!metal) return null;
  const { tile, word } = metalMarks[metal];
  const { fill, line, ink } = metalMarkColors[metal];
  return (
    <Svg
      testID={`metal-${metal}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      style={middle}
      accessible={false}
      pointerEvents="none"
    >
      <Path
        d={tile}
        fill={fill}
        stroke={line}
        strokeWidth={METAL_MARK_LINE}
        strokeLinejoin="round"
      />
      <Path d={word} fill={ink} />
    </Svg>
  );
}
