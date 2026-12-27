// One offer above the money buttons: a line, a button, and a way to wave it off. It
// comes a moment after something was saved, so it stands in the dock, where no tally
// moves because of it.
import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts, sansLineHeight } from "../lib/fonts";
import { t } from "../lib/i18n";
import { icon, TOUCH_MIN } from "../lib/tokens";
import { Button } from "./Button";

// Up and down only, or it would reach under the cross beside it.
const ACTION_SLOP = { top: 6, bottom: 6, left: 0, right: 0 } as const;

export function DockNudge({
  testID,
  icon: name,
  text,
  action,
  onAction,
  onClose,
}: {
  testID: string;
  icon: ComponentProps<typeof Ionicons>["name"];
  text: string;
  action: string;
  onAction: () => void;
  onClose: () => void;
}) {
  const isRTL = useIsRTL();
  return (
    <View testID={testID} style={[styles.line, rowDir(isRTL)]}>
      <Ionicons name={name} size={icon.trailing} color={colors.textEmphasis} />
      <Text style={[styles.text, textDir(isRTL)]}>{text}</Text>
      <Button size="pill" label={action} wrapLabel hitSlop={ACTION_SLOP} onPress={onAction} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("common.notNow")}
        onPress={onClose}
        style={({ pressed }) => [styles.close, pressed && { opacity: 0.5 }]}
      >
        <Ionicons name="close" size={icon.trailing} color={colors.textSubtle} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { alignItems: "center", gap: 10, minHeight: TOUCH_MIN },
  text: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    lineHeight: sansLineHeight(13, 20),
    fontFamily: fonts.sansRegular,
    color: colors.textDefault,
  },
  close: {
    width: TOUCH_MIN,
    height: TOUCH_MIN,
    marginHorizontal: -8,
    alignItems: "center",
    justifyContent: "center",
  },
});
