import Svg, { Path } from "react-native-svg";
import type { HomeTab } from "./HomeTabBar";
import { bookPath, bookViewBox } from "./KaataBookIcon";

const paths: Record<Exclude<HomeTab, "home">, string> = {
  transactions:
    "M2 10V8Q2 5.5 4.5 5L16.5 2.7Q19 2.2 19 5V7M5 7H19Q22 7 22 10V18Q22 21 19 21H5Q2 21 2 18V10Q2 7 5 7ZM17.5 14H18",
  inventory: "M12 1.6 21.5 6.8V17.2L12 22.4 2.5 17.2V6.8ZM2.5 6.8 12 12 21.5 6.8M12 12V22.4",
  hawala: "M3 7.5H21M16.5 3L21 7.5 16.5 12M21 16.5H3M7.5 12L3 16.5 7.5 21",
  dashboard:
    "M2.5 12.5Q2.5 11 4 11H5Q6.5 11 6.5 12.5V21.5H2.5ZM10 4Q10 2.5 11.5 2.5H12.5Q14 2.5 14 4V21.5H10ZM17.5 9Q17.5 7.5 19 7.5H20Q21.5 7.5 21.5 9V21.5H17.5Z",
  profile: "M12 3a4 4 0 1 0 0 8a4 4 0 1 0 0-8ZM4 20Q4 14 12 14T20 20Z",
};

export function GoldTabIcon({ tab, color }: { tab: HomeTab; color: string }) {
  const path = tab === "home" ? null : paths[tab];
  return (
    <Svg
      width={24}
      height={24}
      viewBox={path ? "0 0 24 24" : bookViewBox}
      accessible={false}
      pointerEvents="none"
    >
      {!path ? (
        <Path {...bookPath} fill={color} />
      ) : (
        <Path
          d={path}
          fill="none"
          stroke={color}
          strokeWidth={1.85}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </Svg>
  );
}
