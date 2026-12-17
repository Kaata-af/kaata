import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";

// Isometric cartons share one light direction. The artwork is decorative,
// so the amounts and controls remain native text with independent scaling.
function Parcel({ x, y, light = false }: { x: number; y: number; light?: boolean }) {
  return (
    <G transform={`translate(${x} ${y})`}>
      <Path d="M0 12 24 0 48 12 24 24Z" fill={light ? "#FFF3C6" : "#F9CD78"} />
      <Path d="M0 12 24 24V50L0 38Z" fill={light ? "#F2CA77" : "#DDA24B"} />
      <Path d="M48 12 24 24V50L48 38Z" fill={light ? "#D89B45" : "#99642C"} />
      <Path d="M10 7 15 4.5 39 16.5V26.5L34 29V19Z" fill="#FFEDC1" opacity={0.82} />
      <Path d="M4 31 12 35V37L4 33ZM4 34 9 36.5V38L4 35.5Z" fill="#76501F" opacity={0.74} />
      <Path d="M1 12.6 24 24 47 12.5M24 24V49" stroke="#FFF1B6" strokeWidth={0.8} opacity={0.55} />
    </G>
  );
}

export function StockArtwork() {
  return (
    <Svg width={114} height={100} viewBox="0 0 130 114" accessible={false}>
      <Path
        d="M1 76 65 44 129 76 65 109ZM13 76 65 50 117 76 65 102Z"
        fill="none"
        stroke="#FFC45F"
        opacity={0.25}
      />
      <Ellipse cx={65} cy={83} rx={39} ry={11} fill="#000" opacity={0.35} />
      <Parcel x={40} y={31} />
      <Parcel x={14} y={44} />
      <Parcel x={66} y={44} light />
      <Parcel x={40} y={5} light />
      <Path
        d="M107 14Q108 22 115 23Q108 24 107 32Q106 24 99 23Q106 22 107 14ZM19 23Q20 28 25 29Q20 30 19 35Q18 30 13 29Q18 28 19 23Z"
        fill="#FFE9AC"
      />
      <Circle cx={117} cy={14} r={1.6} fill="#DEAF69" />
    </Svg>
  );
}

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
