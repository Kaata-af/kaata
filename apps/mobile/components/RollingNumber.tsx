import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { PixelRatio, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { ltrIsolate } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { useSheetMotionPreference } from "./SheetBackdrop";

// How wide Vazirmatn SemiBold sets each sign, in em. Its digits all share one
// width, so every wheel knows its place without being measured.
const DIGIT = 0.571;
const WIDTHS: Record<string, number> = {
  ",": 0.235,
  ".": 0.292,
  "+": 0.546,
  "−": 0.477,
  "≈": 0.83,
  "…": 0.724,
};
const ROLL = Easing.bezier(0.22, 1, 0.36, 1);
const NATURAL = 1.5625;
const LINE = 1.3;
const WHEEL = "0\n1\n2\n3\n4\n5\n6\n7\n8\n9";

type Mark = { mark: string; place: number };
// Each sign is known by its place from the decimal point, so units roll into
// units however long the number gets.
export function numberMarks(value: string): Mark[] {
  const about = value.startsWith("≈");
  const rest = about ? value.slice(1).trimStart() : value;
  const sign = /^[+−]/.test(rest) ? rest[0] : "";
  const [whole, fraction = ""] = rest.slice(sign.length).split(".");
  return [
    ...(about ? [{ mark: "≈", place: 100 }] : []),
    ...(sign ? [{ mark: sign, place: 99 }] : []),
    ...Array.from(whole, (mark, index) => ({ mark, place: whole.length - 1 - index })),
    ...(fraction ? [{ mark: ".", place: -1 }] : []),
    ...Array.from(fraction, (mark, index) => ({ mark, place: -2 - index })),
  ];
}
const markWidth = (mark: string) => WIDTHS[mark] ?? DIGIT;
/** The width of a formatted amount, in em. */
export const numberWidth = (value: string) =>
  numberMarks(value).reduce((sum, { mark }) => sum + markWidth(mark), 0);

const Wheel = memo(function Wheel({
  mark,
  size,
  color,
  x,
  from,
  right,
  order,
  still,
}: {
  mark: string;
  size: number;
  color: string;
  x: number;
  /** Where a wheel that joins later starts from. */
  from: number | null;
  right: boolean;
  order: number;
  still: boolean;
}) {
  const digit = /^\d$/.test(mark) ? Number(mark) : null;
  // A whole number of pixels, or ten lines of digits would drift apart.
  const ratio = PixelRatio.get();
  const line = Math.ceil(size * NATURAL * ratio) / ratio;
  const height = size * LINE;
  const at = useSharedValue(from ?? x);
  const turn = useSharedValue(digit ?? 0);
  const shown = useSharedValue(from === null || still ? 1 : 0);
  useEffect(() => {
    at.value = still ? x : withTiming(x, { duration: 620, easing: ROLL });
  }, [x, still, at]);
  useEffect(() => {
    if (digit === null) return;
    turn.value = still
      ? digit
      : withDelay(order * 28, withTiming(digit, { duration: 760, easing: ROLL }));
    // The order only sets how late a turn starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digit, still, turn]);
  useEffect(() => {
    shown.value = still ? 1 : withTiming(1, { duration: 280 });
  }, [still, shown]);
  const place = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ translateX: right ? -at.value : at.value }],
  }));
  const wheel = useAnimatedStyle(() => ({ transform: [{ translateY: -turn.value * line }] }));
  const width = markWidth(mark) * size;
  const text = [
    styles.mark,
    { color, fontSize: size, lineHeight: line - 0.01 / ratio, width: width + 8 },
    // The sign stands at the edge and leaves its space before the number.
    mark === "≈" && styles.about,
  ];
  return (
    <Animated.View
      style={[styles.window, right ? styles.right : styles.left, { width, height }, place]}
    >
      <Animated.View style={[styles.wheel, { top: (height - line) / 2 }, digit !== null && wheel]}>
        <Text allowFontScaling={false} style={text}>
          {digit === null ? mark : WHEEL}
        </Text>
      </Animated.View>
    </Animated.View>
  );
});

/** An amount whose digits turn like the wheels of a counter. Whoever shows it
 * also says it out loud: a screen reader skips the wheels. */
export function RollingNumber({
  value,
  size,
  color,
  right = false,
  moving = true,
}: {
  value: string;
  size: number;
  color: string;
  /** The edge that stays put when the number gets longer. */
  right?: boolean;
  moving?: boolean;
}) {
  const reduced = useSheetMotionPreference();
  const still = reduced || !moving;
  const stood = useRef<{ units: number } | null>(null);
  const marks = numberMarks(value);
  const total = marks.reduce((sum, { mark }) => sum + markWidth(mark), 0) * size;
  let along = 0;
  const wheels = marks.map(({ mark, place }) => {
    const width = markWidth(mark) * size;
    const x = right ? total - along - width : along;
    along += width;
    return { mark, place, x };
  });
  const units = wheels.find(({ place }) => place === 0)?.x ?? 0;
  // The units are always there. A new wheel comes along with them.
  const shift = stood.current ? stood.current.units - units : null;
  useLayoutEffect(() => {
    stood.current = { units };
  }, [units]);
  return (
    <View
      style={{ width: total, height: size * LINE }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {wheels.map(({ mark, place, x }, index) => (
        <Wheel
          key={`${place}${/^\d$/.test(mark) ? "" : mark}`}
          mark={mark}
          size={size}
          color={color}
          x={x}
          from={shift === null ? null : x + shift}
          right={right}
          order={index}
          still={still}
        />
      ))}
    </View>
  );
}

/** An amount with its currency, as large as its place allows. */
export function MoneyFigure({
  value,
  unit,
  size,
  color,
  unitColor = color,
  unitSize: unitBase = 13,
  right = false,
  moving,
  testID,
  unitTestID,
}: {
  value: string;
  unit?: string;
  size: number;
  color: string;
  unitColor?: string;
  unitSize?: number;
  right?: boolean;
  moving?: boolean;
  testID?: string;
  unitTestID?: string;
}) {
  const { fontScale = 1 } = useWindowDimensions();
  const scale = Math.min(fontScale, 1.4);
  const reduced = useSheetMotionPreference();
  const still = reduced || moving === false;
  const [width, setWidth] = useState(0);
  const [unitWidth, setUnitWidth] = useState(0);
  const em = numberWidth(value);
  const unitSize = unitBase * Math.min(scale, 1.2);
  const room = width - (unit ? 5 + unitWidth : 0);
  const fitted = Math.min(size * scale, room / em);
  const measured = width > 0 && (!unit || unitWidth > 0) && fitted >= 9;
  // Half pixels would make every small change of width a new set of glyphs.
  const font = measured ? Math.floor(fitted * 2) / 2 : 9;
  const total = measured ? em * font : 0;
  const before = useRef(total);
  const slide = useSharedValue(0);
  useLayoutEffect(() => {
    const from = before.current;
    before.current = total;
    // On the right edge the unit never moves, so it has nothing to follow.
    if (!from || !total || right || still) {
      slide.value = 0;
      return;
    }
    if (Math.abs(from - total) < 1) return;
    slide.value = from - total;
    slide.value = withTiming(0, { duration: 620, easing: ROLL });
  }, [total, right, still, slide]);
  const follow = useAnimatedStyle(() => ({ transform: [{ translateX: slide.value }] }));
  return (
    <View
      testID={testID}
      style={[
        styles.figure,
        // Two cards side by side keep one height when only one amount shrinks.
        { minHeight: size * scale * LINE, justifyContent: right ? "flex-end" : "flex-start" },
      ]}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {measured ? (
        <RollingNumber
          key={font}
          value={value}
          size={font}
          color={color}
          right={right}
          moving={moving}
        />
      ) : (
        // Never paint wheels at guessed positions while the row or unit is
        // being measured, including the first frame in a new language.
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          allowFontScaling={false}
          style={[
            styles.mark,
            {
              flex: 1,
              height: size * scale * LINE,
              fontSize: size * scale,
              color,
              textAlign: right ? "right" : "left",
              textAlignVertical: "center",
            },
          ]}
        >
          {ltrIsolate(value)}
        </Text>
      )}
      {!!unit && (
        <Animated.View
          // Both stand on one line of writing, whatever their sizes.
          style={[{ marginBottom: 0.406 * font - 0.537 * unitSize }, follow]}
          onLayout={({ nativeEvent }) => setUnitWidth(nativeEvent.layout.width)}
        >
          <Text
            testID={unitTestID}
            allowFontScaling={false}
            numberOfLines={1}
            style={[
              styles.unit,
              { color: unitColor, fontSize: unitSize, lineHeight: unitSize * NATURAL },
            ]}
          >
            {ltrIsolate(unit)}
          </Text>
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  figure: { direction: "ltr", flexDirection: "row", alignItems: "flex-end", gap: 5 },
  window: { position: "absolute", top: 0, overflow: "hidden" },
  left: { left: 0 },
  right: { right: 0 },
  wheel: { position: "absolute", left: -4 },
  mark: {
    fontFamily: fonts.sansSemi,
    textAlign: "center",
    writingDirection: "ltr",
    includeFontPadding: false,
  },
  about: { textAlign: "left", paddingLeft: 4 },
  unit: { fontFamily: fonts.sansMedium, includeFontPadding: false, writingDirection: "ltr" },
});
