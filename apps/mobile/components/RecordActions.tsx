// The one bar for changing and deleting, on every screen: Edit at the start,
// Delete at the end, always at the bottom of what was opened.
//
// Start and end follow the reading direction, so Edit is left in English and
// right in Dari and Pashto. A button that stands alone keeps its side: Delete is
// never found where Edit was a moment ago.
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useLayoutEffect, useRef, type ComponentProps } from "react";
import {
  AccessibilityInfo,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewInstance,
} from "react-native";
import { colors } from "../lib/colors";
import { rowDir, useIsRTL } from "../lib/direction";
import { actionAbout, actionLabel, editText } from "../lib/edit-text";
import { isRedAction, type RecordAction, type RecordButton } from "../lib/record-view";
import { icon as iconSize, radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { LoadingIndicator } from "./LoadingIndicator";

/** How long the bar ignores presses after it appeared or changed. The second tap
 *  of a double tap on a row must never land on Delete or on an answer. */
export const RECORD_ARM_MS = 350;
/** From here on two halves are too narrow: the buttons stand under each other. */
const STACK_FONT_SCALE = 1.6;

type IconName = ComponentProps<typeof Ionicons>["name"];

export type BarButton = {
  label: string;
  icon: IconName;
  onPress: () => void;
  /** Said by a screen reader instead of the label: "Edit, I gave 5,000 AFN". */
  accessibilityLabel?: string;
  /** Red word and red sign. Only where something disappears. */
  red?: boolean;
  /** The sign becomes a spinner. Word and width stay. */
  busy?: boolean;
  disabled?: boolean;
  fullRow?: boolean;
};

const icons: Record<RecordAction, IconName> = {
  edit: "create-outline",
  delete: "trash-outline",
  undo: "arrow-undo-outline",
  askCorrect: "create-outline",
  askDelete: "trash-outline",
  takeBack: "arrow-undo-outline",
  recordCorrection: "git-compare-outline",
  recordAgain: "refresh-outline",
  goOn: "create-outline",
  accept: "checkmark-outline",
  reject: "close-outline",
  keepOld: "close-outline",
  useNew: "checkmark-outline",
  keep: "close-outline",
  yesDelete: "trash-outline",
  undoTransfer: "arrow-undo-outline",
  newTransfer: "swap-horizontal-outline",
  openBill: "receipt-outline",
  openHawala: "receipt-outline",
  openPerson: "person-outline",
  showNew: "eye-outline",
  showOld: "eye-outline",
  askAgain: "refresh-outline",
  bringBack: "arrow-undo-outline",
  signIn: "log-in-outline",
  close: "close-outline",
};

/** A button that recordView gave, with its word, sign and colour. */
export function recordBarButton(
  button: RecordButton,
  onPress: () => void,
  options: { about?: string; busy?: boolean; disabled?: boolean } = {},
): BarButton {
  const label = actionLabel(button);
  return {
    label,
    icon: icons[button.action],
    // The two request phrases need room for whole words, even at normal type.
    fullRow:
      button.action === "askAgain" ||
      button.action === "askCorrect" ||
      button.action === "askDelete",
    onPress,
    red: isRedAction(button.action),
    accessibilityLabel: options.about ? actionAbout(label, options.about) : undefined,
    busy: options.busy,
    disabled: options.disabled,
  };
}

/** Undo at the start and the word "Deleted" at the end, for what was just deleted.
 *  Without a way back only the word stands there, and the height stays. */
export type BarWord = { word: string };
export const deletedWord = (): BarWord => ({ word: editText("deletedHere") });

const isWord = (item: BarButton | BarWord | null | undefined): item is BarWord =>
  !!item && "word" in item;

export function RecordActions({
  start,
  end,
  place = "row",
  isScrolling,
  bottomInset = 0,
  testID,
}: {
  start?: BarButton | null;
  end?: BarButton | BarWord | null;
  /** "row": last line of an opened row. "footer": fixed at the bottom of a page or
   *  sheet. "form": the last thing before the Save area, over the full width.
   *  "inside": in a footer that has other buttons above it and its own edges. */
  place?: "row" | "footer" | "form" | "inside";
  /** True while the list around it moves. A press that begins then does nothing. */
  isScrolling?: () => boolean;
  /** The safe area under a footer. */
  bottomInset?: number;
  testID?: string;
}) {
  const isRTL = useIsRTL();
  const { fontScale } = useWindowDimensions();
  const word = isWord(end) ? end.word : null;
  const endButton = isWord(end) ? null : (end ?? null);
  const startButton = start ?? null;

  const shownAt = useRef(Date.now());
  // The start of the press decides. A slow second tap can begin inside the time
  // and lift after it. A screen reader's activation has no press-in.
  const pressedAt = useRef<number | null>(null);
  const dropPress = useRef(false);
  // A new button in the same place is as new as the whole bar.
  const signature = [startButton?.label, endButton?.label, word].join("|");
  const lastSignature = useRef(signature);
  useLayoutEffect(() => {
    if (lastSignature.current === signature) return;
    lastSignature.current = signature;
    shownAt.current = Date.now();
    // A finger that is still down meant the button from before.
    dropPress.current = pressedAt.current !== null;
    pressedAt.current = null;
  }, [signature]);

  // After a deletion the word is read out and Undo is the next thing to reach.
  const startRef = useRef<ViewInstance | null>(null);
  const lastWord = useRef(word);
  const hasStart = !!startButton;
  useEffect(() => {
    const before = lastWord.current;
    lastWord.current = word;
    if (!word || before === word) return;
    if (hasStart && startRef.current)
      AccessibilityInfo.sendAccessibilityEvent(startRef.current, "focus");
    AccessibilityInfo.announceForAccessibility(word);
  }, [word, hasStart]);

  if (!startButton && !endButton && !word) return null;

  const busy = !!startButton?.busy || !!endButton?.busy;
  const stacked =
    !!startButton &&
    !!(endButton || word) &&
    (fontScale > STACK_FONT_SCALE || startButton.fullRow || endButton?.fullRow);
  const wide = place === "form";
  const alone = !wide && !word && !(startButton && endButton);

  const pressIn = () => {
    pressedAt.current = Date.now();
    dropPress.current = isScrolling?.() ?? false;
  };
  const press = (item: BarButton) => {
    const began = pressedAt.current;
    const dropped = dropPress.current;
    pressedAt.current = null;
    dropPress.current = false;
    if (busy || item.disabled || dropped) return;
    // A clock that jumped back never leaves the bar dead.
    const age = (began ?? Date.now()) - shownAt.current;
    if (began !== null && age >= 0 && age < RECORD_ARM_MS) return;
    item.onPress();
  };

  const draw = (item: BarButton, side: "start" | "end") => {
    const ink = item.red ? colors.danger : colors.textEmphasis;
    const off = !!item.disabled && !item.busy;
    const control = (
      <Pressable
        ref={side === "start" ? startRef : undefined}
        testID={testID ? `${testID}-${side}` : undefined}
        accessibilityRole="button"
        accessibilityLabel={item.accessibilityLabel ?? item.label}
        accessibilityState={{ disabled: busy || !!item.disabled, busy: !!item.busy }}
        disabled={busy || item.disabled}
        onPressIn={pressIn}
        onPress={() => press(item)}
        style={({ pressed }) => [
          styles.button,
          rowDir(isRTL),
          pressed && styles.pressed,
          off && styles.off,
        ]}
      >
        <View style={styles.icon}>
          {item.busy ? (
            <LoadingIndicator size={iconSize.trailing} color={ink} decorative />
          ) : (
            <Ionicons name={item.icon} size={iconSize.trailing} color={ink} />
          )}
        </View>
        <Text style={[styles.label, { color: ink }]}>{item.label}</Text>
      </Pressable>
    );
    if (stacked) return control;
    // Half of the bar less half of the gap, and wider if its word needs it.
    if (alone)
      return (
        <View
          style={[styles.lone, atStart(side === "end", isRTL) ? styles.padStart : styles.padEnd]}
        >
          {control}
        </View>
      );
    return <View style={wide ? styles.full : styles.half}>{control}</View>;
  };

  return (
    <View
      testID={testID}
      style={[
        styles[place],
        place === "footer" && { paddingBottom: 10 + bottomInset },
        styles.bar,
        stacked || wide ? styles.stack : rowDir(isRTL),
        alone && !startButton && styles.atEnd,
      ]}
    >
      {startButton ? draw(startButton, "start") : word ? <View style={styles.half} /> : null}
      {endButton ? draw(endButton, "end") : null}
      {word ? (
        <View style={[stacked ? styles.wordRow : styles.half, styles.word]}>
          <Text style={styles.wordText}>{word}</Text>
        </View>
      ) : null}
    </View>
  );
}

// The app is locked to left-to-right, so the side of a gap is told by hand.
const atStart = (value: boolean, isRTL: boolean) => value !== isRTL;

const styles = StyleSheet.create({
  bar: { alignItems: "stretch", gap: space.sm },
  row: { paddingTop: 4, paddingHorizontal: 14, paddingBottom: 14 },
  footer: {
    paddingTop: 10,
    paddingHorizontal: 20,
    backgroundColor: colors.bgDefault,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  form: { paddingHorizontal: 0 },
  inside: { paddingHorizontal: 0 },
  stack: { flexDirection: "column" },
  atEnd: { justifyContent: "flex-end" },
  half: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  full: { alignSelf: "stretch" },
  lone: { minWidth: "50%", maxWidth: "100%", flexShrink: 1 },
  padStart: { paddingLeft: space.xs },
  padEnd: { paddingRight: space.xs },
  button: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    minHeight: TOUCH_MIN,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
  },
  pressed: { backgroundColor: colors.bgMuted },
  off: { opacity: 0.5 },
  icon: { width: iconSize.trailing, alignItems: "center", justifyContent: "center" },
  label: { ...typography.labelBold, flexShrink: 1, minWidth: 0, textAlign: "center" },
  word: { alignItems: "center", justifyContent: "center", minHeight: TOUCH_MIN },
  wordRow: { alignSelf: "stretch" },
  wordText: { ...typography.label, color: colors.textSubtle, textAlign: "center" },
});
