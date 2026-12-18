import Svg, { Path } from "react-native-svg";
import type { HomeTab } from "./HomeTabBar";
import { bookPath, bookViewBox } from "./KaataBookIcon";
import { GoldGradient } from "./ProfileGoldRing";

// One compound path per icon keeps a continuous gradient across all its parts.
// Gaps in the filled shapes let the selected tab background show through.
const paths: Record<Exclude<HomeTab, "home">, { outline: string; filled?: string }> = {
  transactions: {
    outline:
      "M2 10V8Q2 5.5 4.5 5L16.5 2.7Q19 2.2 19 5V7M5 7H19Q22 7 22 10V18Q22 21 19 21H5Q2 21 2 18V10Q2 7 5 7ZM17.5 14H18",
    filled:
      "M2 6Q2.5 4.5 5 4L16.5 1.8Q20 1.2 20 4.6V5.5H5Q3 5.5 2 6ZM5 7H19Q23 7 23 11V18Q23 22 19 22H5Q1 22 1 18V11Q1 7 5 7ZM16.5 14.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0Z",
  },
  inventory: {
    outline: "M12 1.6 21.5 6.8V17.2L12 22.4 2.5 17.2V6.8ZM2.5 6.8 12 12 21.5 6.8M12 12V22.4",
    filled:
      "M12 1 21.5 6.2 12 11.4 2.5 6.2ZM1.7 7.5 11.2 12.7V23L1.7 17.8ZM22.3 7.5 12.8 12.7V23L22.3 17.8Z",
  },
  dashboard: {
    outline:
      "M2.5 12.5Q2.5 11 4 11H5Q6.5 11 6.5 12.5V21.5H2.5ZM10 4Q10 2.5 11.5 2.5H12.5Q14 2.5 14 4V21.5H10ZM17.5 9Q17.5 7.5 19 7.5H20Q21.5 7.5 21.5 9V21.5H17.5Z",
  },
  profile: {
    outline: "M12 3a4 4 0 1 0 0 8a4 4 0 1 0 0-8ZM4 20Q4 14 12 14T20 20Z",
  },
};

export function GoldTabIcon({ tab, selected }: { tab: HomeTab; selected: boolean }) {
  const id = "goldTab" + tab;
  const gold = `url(#${id})`;
  const path = tab === "home" ? null : paths[tab];
  return (
    <Svg
      width={24}
      height={24}
      viewBox={path ? "0 0 24 24" : bookViewBox}
      accessible={false}
      pointerEvents="none"
    >
      <GoldGradient id={id} rotated={!path} />
      {!path ? (
        <Path {...bookPath} fill={gold} />
      ) : selected && path.filled ? (
        <Path d={path.filled} fill={gold} fillRule="evenodd" />
      ) : (
        <Path
          d={path.outline}
          fill={selected ? gold : "none"}
          stroke={gold}
          strokeWidth={1.85}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </Svg>
  );
}
