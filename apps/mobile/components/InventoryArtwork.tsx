import Svg, { Defs, Ellipse, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";

const packs: Record<string, { tint: string; ink: string; light: string }> = {
  "R-101": { tint: "#FFF1DC", ink: "#B45227", light: "#E59652" },
  "F-106": { tint: "#F0EDE4", ink: "#74613F", light: "#C7B47E" },
  "T-102": { tint: "#E6F3E7", ink: "#256346", light: "#71B78B" },
  "C-105": { tint: "#F4E9E2", ink: "#603D32", light: "#B9825F" },
  "O-104": { tint: "#FFF6D9", ink: "#BD731B", light: "#F8C23D" },
  "S-103": { tint: "#E6F2FA", ink: "#2B6D90", light: "#76BDDF" },
};

export function SamplePack({ sku }: { sku: string }) {
  const pack = packs[sku];
  if (!pack) return null;
  const { tint, ink, light } = pack;
  const bottle = sku === "O-104" || sku === "S-103";
  const box = sku === "T-102";
  return (
    <Svg width={44} height={44} viewBox="0 0 48 48" accessible={false}>
      <Defs>
        <LinearGradient id="pack" x1="0%" x2="100%">
          <Stop offset="0" stopColor={light} />
          <Stop offset="1" stopColor={ink} />
        </LinearGradient>
      </Defs>
      <Rect width={48} height={48} rx={13} fill={tint} />
      <Ellipse cx={24} cy={40} rx={12} ry={2} fill={ink} opacity={0.13} />
      {bottle ? (
        <G>
          <Path
            d="M20 11H28V15Q34 17 34 23V35Q34 40 30 40H18Q14 40 14 35V23Q14 17 20 15Z"
            fill="url(#pack)"
          />
          <Rect x={19} y={8} width={10} height={5} rx={1.5} fill={ink} />
          {sku === "S-103" && <Path d="M24 9V6H31V7" stroke={ink} strokeWidth={2.5} fill="none" />}
          <Rect x={15} y={22} width={18} height={12} rx={2} fill="#FFFCF4" />
          <Path d="M24 23Q18 32 24 32Q30 32 24 23" fill={light} />
          <Path
            d="M17 21Q17 18 21 17M17 35V37"
            stroke="#fff"
            strokeWidth={1.5}
            strokeLinecap="round"
            opacity={0.7}
          />
        </G>
      ) : box ? (
        <G>
          <Path d="M10 15 29 17V40L10 37Z" fill="url(#pack)" />
          <Path d="M29 17 38 12V35L29 40Z" fill={ink} />
          <Path d="M10 15 18 10 38 12 29 17Z" fill={light} />
          <Path d="M10 19 29 21M10 33 29 36" stroke="#FFDB87" strokeWidth={1.4} />
          <Path d="M18 30Q15 24 26 23Q25 32 18 30M17 28Q12 27 13 22Q17 22 17 28" fill="#F3F6CD" />
        </G>
      ) : (
        <G>
          <Path d="M13 9H35L33 14Q38 28 35 39Q24 41 13 39Q10 29 15 14Z" fill="url(#pack)" />
          <Path d="M14 12H34M14 37H34" stroke={ink} strokeWidth={2} />
          <Path d="M14 18Q24 20 34 18L35 32Q24 35 13 32Z" fill="#FFFAE9" />
          {sku === "C-105" ? (
            <G transform="rotate(30 24 26)">
              <Ellipse cx={24} cy={26} rx={4} ry={6} fill={ink} />
              <Path d="M24 20Q22 23 24 26T24 32" stroke={light} fill="none" />
            </G>
          ) : (
            <Path
              d="M24 32V23M24 29Q20 29 20 26L24 29M24 26Q20 26 20 23L24 26M24 29Q28 29 28 26L24 29M24 26Q28 26 28 23L24 26M24 24V21"
              fill="none"
              stroke={ink}
              strokeWidth={1.5}
              strokeLinecap="round"
            />
          )}
        </G>
      )}
    </Svg>
  );
}
