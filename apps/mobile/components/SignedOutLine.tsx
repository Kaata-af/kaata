// A phone that lost its sign-in can't write in a shared account. This stands where
// the two money buttons are, instead of buttons that would only fail.
import { StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { fonts, sansLineHeight } from "../lib/fonts";
import { Button } from "./Button";

export function SignedOutLine({ onSignIn }: { onSignIn: () => void }) {
  const isRTL = useIsRTL();
  return (
    <View testID="signed-out-line" style={[styles.line, rowDir(isRTL)]}>
      <Text style={[styles.text, textDir(isRTL)]}>{editText("signedOut")}</Text>
      <Button size="pill" label={editText("signIn")} wrapLabel onPress={onSignIn} />
    </View>
  );
}

const styles = StyleSheet.create({
  // As high as the buttons it stands for, so nothing moves when they come back.
  line: { alignItems: "center", gap: 12, minHeight: 54 },
  text: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    lineHeight: sansLineHeight(13, 20),
    fontFamily: fonts.sansRegular,
    color: colors.textDefault,
  },
});
