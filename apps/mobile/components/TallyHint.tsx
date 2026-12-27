// "Tap a tally to edit or delete it", right above the first one. Whether it is there
// is decided once, before the page is drawn (lib/tally-hint.ts).
import { Ionicons } from "@expo/vector-icons";
import { StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { fonts, sansLineHeight } from "../lib/fonts";
import { icon, TOUCH_MIN } from "../lib/tokens";

export function TallyHint() {
  const isRTL = useIsRTL();
  return (
    <View testID="tally-hint" style={[styles.hint, rowDir(isRTL)]}>
      <Ionicons
        name="create-outline"
        size={icon.trailing}
        color={colors.textSubtle}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
      <Text style={[styles.text, textDir(isRTL)]}>{editText("tapHint")}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  hint: { alignItems: "center", gap: 8, minHeight: TOUCH_MIN, paddingHorizontal: 20 },
  text: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    lineHeight: sansLineHeight(13, 20),
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
  },
});
