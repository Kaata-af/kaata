// One line of the stock history or the cash book. A tap opens it in place: where
// it came from, then its buttons as the last line. Another tap closes it.
import { Ionicons } from "@expo/vector-icons";
import { useRef, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type ViewInstance } from "react-native";
import { colors } from "../lib/colors";
import { rowDir, useIsRTL } from "../lib/direction";
import { radius, space, TOUCH_MIN } from "../lib/tokens";

/** The side space of an opened line. RecordActions and TallyReasons have the same. */
const EDGE = 14;

export function BookLine({
  opens,
  open = false,
  onPress,
  onShown,
  testID,
  children,
  details,
}: {
  /** "here": the line opens in place. "form": the tap leads somewhere else. */
  opens: "here" | "form" | null;
  open?: boolean;
  onPress?: () => void;
  /** After the line was laid out, so the list can bring its buttons into view. */
  onShown?: (line: ViewInstance) => void;
  testID?: string;
  children: ReactNode;
  /** Drawn while it is open, and always under a line that can't be opened. */
  details?: ReactNode;
}) {
  const isRTL = useIsRTL();
  const line = useRef<ViewInstance | null>(null);
  return (
    <View
      ref={line}
      testID={testID}
      onLayout={onShown ? () => line.current && onShown(line.current) : undefined}
      style={[styles.line, open && styles.open]}
    >
      <Pressable
        disabled={!opens}
        accessibilityRole={opens ? "button" : "text"}
        accessibilityState={opens === "here" ? { expanded: open } : undefined}
        onPress={onPress}
        style={({ pressed }) => [styles.head, rowDir(isRTL), pressed && styles.pressed]}
      >
        {children}
        {opens ? (
          <Ionicons
            name={
              opens === "here"
                ? open
                  ? "chevron-up"
                  : "chevron-down"
                : isRTL
                  ? "chevron-back"
                  : "chevron-forward"
            }
            size={16}
            color={colors.textMuted}
          />
        ) : null}
      </Pressable>
      {open || !opens ? details : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Wider than the list's own space, so the words of open and closed lines stand
  // on one edge and nothing moves sideways.
  line: {
    marginHorizontal: -EDGE,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
  },
  open: { backgroundColor: colors.bgMuted, borderRadius: radius.md },
  head: {
    alignItems: "center",
    gap: space.sm,
    minHeight: Math.max(62, TOUCH_MIN),
    paddingVertical: space.sm,
    paddingHorizontal: EDGE,
  },
  pressed: { opacity: 0.62 },
});
