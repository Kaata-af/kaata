import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../../lib/colors";
import { textDir } from "../../lib/direction";
import { faDigits } from "../../lib/jalali";
import { getLocale } from "../../lib/i18n";
import { membersText } from "../../lib/members-copy";
import { usePrimary } from "../../lib/primary-theme";
import { lift, radius, TOUCH_MIN, typography } from "../../lib/tokens";
import { Appear } from "./Appear";

/** Somebody turned up after the list was on screen. It lies over the list, so
 *  nothing under a finger moves; a tap brings the person in. */
export function LatePill(props: { names: string[]; onPress: () => void; isRTL: boolean }) {
  const primary = usePrimary();
  if (!props.names.length) return null;
  const count = String(props.names.length);
  const label =
    props.names.length === 1
      ? membersText("latePillOne", { name: props.names[0] })
      : membersText("latePillMany", { count: getLocale() === "en" ? count : faDigits(count) });
  return (
    <View style={styles.place} pointerEvents="box-none">
      <Appear distance={8} duration={180}>
        <Pressable
          onPress={props.onPress}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityLiveRegion="polite"
          style={({ pressed }) => [styles.pill, primary.fill, pressed && { opacity: 0.85 }]}
        >
          <Text style={[styles.label, textDir(props.isRTL)]} numberOfLines={1}>
            {label}
          </Text>
        </Pressable>
      </Appear>
    </View>
  );
}

const styles = StyleSheet.create({
  place: { position: "absolute", top: 8, left: 20, right: 20, alignItems: "center", zIndex: 1 },
  pill: {
    minHeight: TOUCH_MIN,
    justifyContent: "center",
    paddingHorizontal: 20,
    borderRadius: radius.pill,
    ...lift,
  },
  label: { ...typography.labelBold, color: colors.textInverted },
});
