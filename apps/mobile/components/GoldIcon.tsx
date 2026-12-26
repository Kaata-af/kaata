import Svg, { Path } from "react-native-svg";

/** Kaata Gold is a small stack of gold bars, drawn as on the web (GoldIcon.tsx). */
export function GoldIcon({
  size,
  color,
  filled = false,
}: {
  size: number;
  color: string;
  filled?: boolean;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false} pointerEvents="none">
      <Path
        d="M7.6 11.1 9.2 5.4h5.6l1.6 5.7ZM1.9 19.3l1.6-5.7h5.6l1.6 5.7ZM13.3 19.3l1.6-5.7h5.6l1.6 5.7Z"
        fill={filled ? color : "none"}
        stroke={color}
        strokeWidth={filled ? 1 : 1.75}
        strokeLinejoin="round"
      />
    </Svg>
  );
}
