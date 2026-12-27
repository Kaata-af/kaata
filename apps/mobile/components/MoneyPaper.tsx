import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View, type ViewInstance, type ViewProps } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import { goldMoneyPaper, lightMoneyPaper, moneyPaper, type MoneyPaperTone } from "../lib/colors";
import { useIsRTL } from "../lib/direction";
import { radius } from "../lib/tokens";
import { useSheetMotionPreference } from "./SheetBackdrop";

const CELL = 12;
const TRAIL = 14;
const COLUMN_MS = 900;

export function paperPalette(tone: MoneyPaperTone, look?: "light" | "gold") {
  return (look === "gold" ? goldMoneyPaper : look === "light" ? lightMoneyPaper : moneyPaper)[tone];
}
type Palette = ReturnType<typeof paperPalette>;

// The same squares light up for the same currency every time, as on the web.
// Squares of about the same light share one path, so a whole sheet is a few shapes.
export function litSquares(name: string, columns: number, rows: number) {
  let seed =
    Array.from(name).reduce((sum, letter) => sum * 31 + letter.charCodeAt(0), 7) % 2147483647;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const glow = ["", "", "", ""];
  const rest = ["", "", ""];
  for (let index = 0; index < columns * rows; index++) {
    const column = index % columns;
    const square = `M${column * CELL} ${Math.floor(index / columns) * CELL}h11v11h-11z`;
    glow[Math.min(3, Math.floor(random() * 4))] += square;
    // A few stay lit near the far edge, away from the words.
    if (random() < Math.max(0, column / columns - 0.58) * 0.62)
      rest[Math.min(2, Math.floor(random() * 3))] += square;
  }
  return { glow, rest };
}

function gridPath(width: number, height: number) {
  let path = "";
  for (let x = CELL - 0.5; x < width; x += CELL) path += `M${x} 0V${height}`;
  for (let y = CELL - 0.5; y < height; y += CELL) path += `M0 ${y}H${width}`;
  return path;
}

// Light runs across the squares when the figures on them change. The squares
// are drawn once and a sheet with a fading window slides over them, so a slow
// phone only ever moves one view.
const Wave = memo(function Wave({
  palette,
  glow,
  width,
  height,
  onDone,
}: {
  palette: Palette;
  glow: readonly string[];
  width: number;
  height: number;
  onDone: () => void;
}) {
  const fade = TRAIL * CELL;
  const travel = width + fade;
  const front = useSharedValue(0);
  useEffect(() => {
    const columns = width / CELL;
    front.value = withTiming(
      travel,
      { duration: COLUMN_MS * ((columns + TRAIL) / (columns + 8)), easing: Easing.linear },
      (finished) => {
        if (finished) scheduleOnRN(onDone);
      },
    );
    // One run per mount. The parent gives every run its own key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const cover = useAnimatedStyle(() => ({ transform: [{ translateX: front.value }] }));
  const solid = { width, height, backgroundColor: palette.paper };
  return (
    <>
      <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
        {glow.map((d, index) => (
          <Path key={index} d={d} fill={palette.square} opacity={0.34 + index * 0.19} />
        ))}
      </Svg>
      <Animated.View style={[styles.cover, { left: -travel, height }, cover]}>
        <View style={solid} />
        <Svg width={fade} height={height}>
          <Defs>
            <LinearGradient id="trail" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor={palette.paper} stopOpacity="1" />
              <Stop offset="0.43" stopColor={palette.paper} stopOpacity="0.86" />
              <Stop offset="0.71" stopColor={palette.paper} stopOpacity="0.63" />
              <Stop offset="0.86" stopColor={palette.paper} stopOpacity="0.39" />
              <Stop offset="1" stopColor={palette.paper} stopOpacity="0" />
            </LinearGradient>
          </Defs>
          <Rect width={fade} height={height} fill="url(#trail)" />
        </Svg>
        <View style={solid} />
      </Animated.View>
    </>
  );
});

const Paper = memo(function Paper({
  palette,
  name,
  moving,
  mirrored,
}: {
  palette: Palette;
  name: string;
  moving: boolean;
  mirrored: boolean;
}) {
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const sheet = useRef<ViewInstance | null>(null);
  // The two ways of measuring round differently. Less than half a point is the same size.
  const measured = (width: number, height: number) =>
    setSize((size) =>
      Math.abs(size.width - width) < 0.5 && Math.abs(size.height - height) < 0.5
        ? size
        : { width, height },
    );
  // `onLayout` can come a moment late, and the card would start out blank.
  useLayoutEffect(() => {
    sheet.current?.measure?.((_x, _y, width, height) => {
      if (width > 0 && height > 0) measured(width, height);
    });
  }, []);
  const [done, setDone] = useState("");
  const [veil, setVeil] = useState<string | null>(null);
  const before = useRef(palette.paper);
  const veiled = useSharedValue(0);
  const lit = useSharedValue(moving ? 0 : 1);
  const squares = useMemo(
    () => litSquares(name, Math.ceil(width / CELL), Math.ceil(height / CELL)),
    [name, width, height],
  );
  const grid = useMemo(() => gridPath(width, height), [width, height]);
  const ready = width > 0 && height > 0;
  useLayoutEffect(() => {
    const from = before.current;
    before.current = palette.paper;
    if (from === palette.paper) return;
    if (!moving) return setVeil(null);
    // The sheet changes its colour under what was there.
    setVeil(from);
    veiled.value = 1;
    veiled.value = withTiming(0, { duration: 480 });
  }, [palette.paper, moving, veiled]);
  useEffect(() => {
    if (!moving) {
      lit.value = 1;
      return;
    }
    lit.value = 0;
    lit.value = withDelay(520, withTiming(1, { duration: 480 }));
  }, [name, moving, lit]);
  const veilStyle = useAnimatedStyle(() => ({ opacity: veiled.value }));
  const litStyle = useAnimatedStyle(() => ({ opacity: lit.value }));
  return (
    <View
      ref={sheet}
      style={[StyleSheet.absoluteFill, mirrored && styles.mirrored]}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={({ nativeEvent: { layout } }) => measured(layout.width, layout.height)}
    >
      {ready && moving && done !== name && (
        <Wave
          key={`${name}:${width}`}
          palette={palette}
          glow={squares.glow}
          width={width}
          height={height}
          onDone={() => setDone(name)}
        />
      )}
      {ready && (
        <>
          <Animated.View style={[StyleSheet.absoluteFill, litStyle]}>
            <Svg width={width} height={height}>
              {squares.rest.map((d, index) => (
                <Path key={index} d={d} fill={palette.square} opacity={0.38 + index * 0.17} />
              ))}
            </Svg>
          </Animated.View>
          <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
            <Defs>
              <LinearGradient id="clear" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={palette.paper} stopOpacity="1" />
                <Stop offset="0.12" stopColor={palette.paper} stopOpacity="0.86" />
                <Stop offset="0.6" stopColor={palette.paper} stopOpacity="0" />
              </LinearGradient>
            </Defs>
            <Path d={grid} stroke={palette.line} strokeWidth={1} />
            <Rect width={width} height={height} fill="url(#clear)" />
          </Svg>
        </>
      )}
      {veil !== null && (
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: veil }, veilStyle]} />
      )}
    </View>
  );
});

/** A card of faint graph paper, mint for money coming in and rose for money
 * going out. `name` says what is on it: light runs across when that changes. */
export function MoneyPaper({
  tone,
  look,
  name,
  moving = true,
  wordsOn,
  style,
  children,
  ...view
}: ViewProps & {
  tone: MoneyPaperTone;
  look?: "light" | "gold";
  name: string;
  /** Off for a copy that nobody can see. */
  moving?: boolean;
  /** The paper is clear on this side. Else on the side the language starts. */
  wordsOn?: "left";
}) {
  const rtl = useIsRTL();
  const still = useSheetMotionPreference();
  const palette = paperPalette(tone, look);
  return (
    <View
      {...view}
      style={[styles.card, { backgroundColor: palette.paper, borderColor: palette.edge }, style]}
    >
      <Paper
        palette={palette}
        name={`${tone}${name}`}
        moving={moving && !still}
        mirrored={rtl && !wordsOn}
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: radius.md, overflow: "hidden" },
  mirrored: { transform: [{ scaleX: -1 }] },
  cover: { position: "absolute", top: 0, flexDirection: "row", direction: "ltr" },
});
