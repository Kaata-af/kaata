import type { CSSProperties } from "react";
import {
  METAL_MARK_LINE,
  metalMarkColors,
  metalMarks,
  metalOf,
} from "../../../mobile/lib/metal-weight";

/** Gold or silver by weight, and nothing for money: the drawing of the app.
 * The words beside it say the same. Keep it at 16 pixels or more. A page that
 * sizes or mirrors its icons leaves this alone, because it has letters in it. */
export function MetalMark({ code, size = 16 }: { code: string; size?: number }) {
  const metal = metalOf(code);
  if (!metal) return null;
  const { fill, line, ink } = metalMarkColors[metal];
  const own: CSSProperties = {
    width: size,
    height: size,
    flex: "none",
    verticalAlign: "-0.2em",
    scale: "none",
    transform: "none",
  };
  return (
    <svg
      className="metal-mark"
      data-metal={metal}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      style={own}
    >
      <path
        d={metalMarks[metal].tile}
        fill={fill}
        stroke={line}
        strokeWidth={METAL_MARK_LINE}
        strokeLinejoin="round"
      />
      <path d={metalMarks[metal].word} fill={ink} />
    </svg>
  );
}
