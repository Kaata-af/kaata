import { Ionicons } from "@expo/vector-icons";
import * as Network from "expo-network";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  AppState,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { askBackups } from "../lib/backup-request";
import { colors, moneyPaper } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts, sansLineHeight } from "../lib/fonts";
import {
  markShown,
  nextChange,
  nextRead,
  onSafetyDirty,
  onSafetyMayChange,
  QUIET_MS,
  recallSafety,
  refreshSafety,
  safetyView,
} from "../lib/home-safety";
import {
  placesWithTime,
  safetyWords,
  spokenSafety,
  type SafetyMark,
} from "../lib/home-safety-words";
import { t } from "../lib/i18n";
import { useLedgerRefresh } from "../lib/ledger-events";
import { useReducedMotion } from "../lib/reduced-motion";
import { gutter, icon, radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { startForegroundRefresh } from "../lib/use-vault-summary";

const MAX_FONT_SCALE = 1.4;
/** The mark stands under the arrows of the cards, the time under their amounts. */
const INSET = gutter.ledger + 14;
const GAP = 10;

/** The room follows from the phone and its text size, never from what the line
 * says, so nothing below it ever moves. */
function roomFor(width: number, fontScale: number) {
  const scale = Math.min(fontScale, MAX_FONT_SCALE);
  const words = (width - 2 * INSET - icon.row - GAP) / scale;
  // Large text on a small phone: the time and the button don't fit beside the answer.
  const tight = words < 220;
  // Two drives exist only on an iPhone, and need the second line on a narrow one.
  const lines = tight || (Platform.OS === "ios" && words < 276) ? 2 : 1;
  const answer = s.answer.lineHeight * scale;
  const place = typography.hint.lineHeight * scale;
  const height = Math.max(TOUCH_MIN, Math.ceil(answer + lines * place) + 3);
  return {
    tight,
    lines,
    answer,
    beside: answer + place,
    height,
    paddingTop: lines > 1 ? 1.5 : (height - answer - place) / 2,
  };
}

function look(vault: string, offline: boolean | null, now: number) {
  const note = recallSafety(vault);
  // The phone needs a moment to tell whether there is internet.
  const gone = offline ?? note?.offline ?? false;
  const view = safetyView(note, gone, now);
  const answer = note?.answer;
  const copies = (answer && "copies" in answer && answer.copies) || [];
  return { note, view, offline: gone, words: view && safetyWords(view, copies, gone, now) };
}

/** New words come up softly in the same place. Nothing around them moves. */
function useSoftChange(id: string, still: boolean) {
  const opacity = useRef(new Animated.Value(1)).current;
  const before = useRef(id);
  useLayoutEffect(() => {
    const same = before.current === id;
    before.current = id;
    if (same || still) {
      opacity.setValue(1);
      return;
    }
    opacity.setValue(0.25);
    const animation = Animated.timing(opacity, {
      toValue: 1,
      duration: 220,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [id, still, opacity]);
  return opacity;
}

const DrawnPath = Animated.createAnimatedComponent(Path);
const TICK_LENGTH = 13;

/** Draws the tick once when another mark was here before, else it is just there. */
function useTickDrawing(mark: SafetyMark | "", still: boolean) {
  const left = useRef(new Animated.Value(0)).current;
  const before = useRef(mark);
  useLayoutEffect(() => {
    const former = before.current;
    before.current = mark;
    if (mark !== "tick" || !former || former === "tick" || still) {
      left.setValue(0);
      return;
    }
    left.setValue(TICK_LENGTH);
    const animation = Animated.timing(left, {
      toValue: 0,
      duration: 220,
      delay: 180,
      easing: Easing.out(Easing.quad),
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [mark, still, left]);
  return left;
}

const CLOUDS = {
  up: "cloud-upload-outline",
  offline: "cloud-offline-outline",
  cloud: "cloud-outline",
} as const;
const WHITE_LINE = {
  fill: "none",
  stroke: colors.bgDefault,
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/** Each has its own shape, so none of them needs its color to be told apart. */
function Mark({ mark, tick }: { mark: SafetyMark; tick: Animated.Value }) {
  if (mark === "up" || mark === "offline" || mark === "cloud")
    return <Ionicons name={CLOUDS[mark]} size={icon.row} color={colors.textSubtle} />;
  let sign: ReactNode;
  if (mark === "tick")
    sign = (
      <DrawnPath
        d="M6.7 11.4l2.9 2.9 5.7-6.2"
        {...WHITE_LINE}
        strokeDasharray={[TICK_LENGTH, TICK_LENGTH]}
        strokeDashoffset={tick}
      />
    );
  else if (mark === "wait") sign = <Path d="M11 6.2V11l3.2 2" {...WHITE_LINE} />;
  else
    sign = (
      <>
        <Path d="M11 6.2v5.6" {...WHITE_LINE} />
        <Circle cx={11} cy={15.4} r={1.25} fill={colors.bgDefault} />
      </>
    );
  return (
    <Svg width={icon.row} height={icon.row} viewBox="0 0 22 22">
      <Circle
        cx={11}
        cy={11}
        r={10}
        fill={mark === "tick" ? moneyPaper.collect.mark : colors.needsYou}
      />
      {sign}
    </Svg>
  );
}

/** Answers "are my accounts safe?" on Home, and leads to what is left to do. */
export function HomeSafetyLine({ vault }: { vault: string }) {
  const rtl = useIsRTL();
  const router = useRouter();
  const still = useReducedMotion();
  const { width, fontScale = 1 } = useWindowDimensions();
  const network = Network.useNetworkState();
  const [, redraw] = useState(0);

  const offline =
    network.isConnected === undefined && network.isInternetReachable === undefined
      ? null
      : network.isConnected === false || network.isInternetReachable === false;
  const { view, words } = look(vault, offline, Date.now());

  const live = useRef({ vault, offline, drawn: "" });
  useLayoutEffect(() => {
    live.current = { vault, offline, drawn: JSON.stringify(words) };
  });
  const focused = useRef(false);
  const closed = useRef(false);
  const timers = useRef<{
    change?: ReturnType<typeof setTimeout>;
    read?: ReturnType<typeof setTimeout>;
  }>({});

  /** Draws again only when the words differ, then waits for the next moment. */
  const draw = useCallback(() => {
    if (closed.current) return;
    const { vault, offline, drawn } = live.current;
    const now = Date.now();
    const seen = look(vault, offline, now);
    if (JSON.stringify(seen.words) !== drawn) redraw((n) => n + 1);
    clearTimeout(timers.current.change);
    const change = nextChange(seen.note, seen.offline, now);
    timers.current.change = change === null ? undefined : setTimeout(draw, change);
  }, []);

  const read = useCallback(async () => {
    const { vault, offline } = live.current;
    clearTimeout(timers.current.read);
    draw();
    await refreshSafety(vault, offline ?? undefined);
    if (closed.current || live.current.vault !== vault) return;
    draw();
    clearTimeout(timers.current.read);
    if (!focused.current || AppState.currentState !== "active") return;
    const now = Date.now();
    const seen = look(vault, live.current.offline, now);
    const next = nextRead(seen.note, seen.offline, now);
    if (next !== null) timers.current.read = setTimeout(() => void read(), next);
  }, [draw]);

  useEffect(() => {
    markShown(vault, view, Date.now());
    draw();
  });
  useEffect(() => {
    if (offline !== null) void read();
  }, [offline, read]);
  useEffect(() => {
    const pending = timers.current;
    closed.current = false;
    const stopDirty = onSafetyDirty((id) => {
      if (id !== live.current.vault) return;
      draw();
      if (!focused.current || AppState.currentState !== "active") return;
      clearTimeout(timers.current.read);
      timers.current.read = setTimeout(() => void read(), 200);
    });
    const stop = onSafetyMayChange(() => {
      draw();
      void read();
    });
    return () => {
      closed.current = true;
      stopDirty();
      stop();
      clearTimeout(pending.change);
      clearTimeout(pending.read);
    };
  }, [draw, read]);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      draw();
      const stop = startForegroundRefresh(read, QUIET_MS);
      return () => {
        focused.current = false;
        clearTimeout(timers.current.read);
        stop();
      };
    }, [vault, draw, read]),
  );
  useLedgerRefresh(vault, () => void read());

  const room = roomFor(width, fontScale);
  const places = words && (room.tight ? placesWithTime(words) : words.places);
  const markOpacity = useSoftChange(words?.mark ?? "", still);
  const answerOpacity = useSoftChange(words?.answer.id ?? "", still);
  const placesOpacity = useSoftChange(places?.id ?? "", still);
  const endOpacity = useSoftChange(words?.button?.id ?? (words?.time ? "time" : ""), still);
  const tick = useTickDrawing(words?.mark ?? "", still);
  const box = { height: room.height, paddingTop: room.paddingTop };
  if (!words || !places) return <View testID="home-safety-space" style={[s.row, box]} />;
  const { mark, answer, time, button, tap } = words;
  const open = () => {
    if (tap.to === "signIn") return router.push("/sign-in");
    if (tap.to === "drive") askBackups({ drive: tap.drive, connect: tap.connect });
    router.push("/backups");
  };
  return (
    <Pressable
      testID="home-safety"
      accessibilityRole="button"
      accessibilityLabel={spokenSafety(words)}
      accessibilityHint={button?.text ?? t("home.safety.opens")}
      onPress={open}
      style={({ pressed }) => [s.row, box, rowDir(rtl), pressed && s.pressed]}
    >
      <Animated.View style={[s.beside, { height: room.beside, opacity: markOpacity }]}>
        <Mark mark={mark} tick={tick} />
      </Animated.View>
      <View style={s.words}>
        <View style={[s.first, { height: room.answer }, rowDir(rtl)]}>
          <Animated.Text
            style={[s.answer, textDir(rtl), { opacity: answerOpacity }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.85}
            maxFontSizeMultiplier={MAX_FONT_SCALE}
          >
            {answer.text}
          </Animated.Text>
          {time && !button && !room.tight ? (
            <Animated.Text
              style={[s.place, textDir(rtl), { opacity: endOpacity }]}
              numberOfLines={1}
              maxFontSizeMultiplier={MAX_FONT_SCALE}
            >
              {time}
            </Animated.Text>
          ) : null}
        </View>
        <Animated.Text
          style={[s.place, textDir(rtl), { opacity: placesOpacity }]}
          numberOfLines={button ? 1 : room.lines}
          adjustsFontSizeToFit
          minimumFontScale={0.9}
          maxFontSizeMultiplier={MAX_FONT_SCALE}
        >
          {places.text}
        </Animated.Text>
        {button && room.tight ? (
          <Animated.Text
            style={[s.link, textDir(rtl), { opacity: endOpacity }]}
            numberOfLines={1}
            maxFontSizeMultiplier={MAX_FONT_SCALE}
          >
            {button.text}
          </Animated.Text>
        ) : null}
      </View>
      {button && !room.tight ? (
        <Animated.View style={[s.beside, { height: room.beside, opacity: endOpacity }]}>
          <View style={s.pill}>
            <Text style={s.pillText} numberOfLines={1} maxFontSizeMultiplier={1.15}>
              {button.text}
            </Text>
          </View>
        </Animated.View>
      ) : null}
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: {
    alignItems: "flex-start",
    gap: GAP,
    paddingHorizontal: INSET,
    marginTop: -space.sm,
    marginBottom: space.sm,
  },
  pressed: { opacity: 0.6 },
  beside: { justifyContent: "center" },
  words: { flex: 1, minWidth: 0 },
  first: { alignItems: "baseline", gap: space.sm },
  // Takes all the room there is, so the time stands at the far edge.
  answer: {
    flex: 1,
    fontFamily: fonts.sansSemi,
    fontSize: 14,
    lineHeight: sansLineHeight(14, 20),
    color: colors.textEmphasis,
  },
  place: { ...typography.hint, color: colors.textSubtle },
  link: {
    ...typography.hint,
    fontFamily: fonts.sansSemi,
    color: colors.textEmphasis,
    textDecorationLine: "underline",
  },
  pill: {
    paddingVertical: 5,
    paddingHorizontal: space.md,
    borderWidth: 1,
    borderColor: colors.borderEmphasis,
    borderRadius: radius.pill,
    backgroundColor: colors.bgDefault,
  },
  pillText: {
    fontFamily: fonts.sansSemi,
    fontSize: 13,
    lineHeight: sansLineHeight(13, 20),
    color: colors.textEmphasis,
  },
});
