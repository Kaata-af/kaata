// The line under a customer's name: how to reach them, which groups they are in, and
// the way to edit them or take them off the list. It is always there and always 44
// high, so nothing below it ever moves.
import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ltrIsolate } from "../lib/bidi";
import { colors } from "../lib/colors";
import { numberText } from "../lib/customer-number-copy";
import { customerNumberLabel } from "../lib/customer-reference";
import { bidiIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { formatPhoneForDisplay } from "../lib/phone";
import { fonts, sansLineHeight } from "../lib/fonts";
import { icon, TOUCH_MIN } from "../lib/tokens";

export function CustomerLine({
  phone,
  number: ownNumber,
  groups,
  shared,
  onEdit,
}: {
  phone: string | null | undefined;
  /** The number this kaata gave them. */
  number?: string | null;
  groups: readonly string[];
  /** A shared customer can be hidden, not taken off the list. */
  shared: boolean;
  /** Left out for somebody who may not change customers. */
  onEdit?: () => void;
}) {
  const isRTL = useIsRTL();
  const number = phone?.trim();
  const known = [
    number ? ltrIsolate(formatPhoneForDisplay(number)) : editText("noPhoneInList"),
    ...groups.map(bidiIsolate),
  ];
  const about = [customerNumberLabel(ownNumber), ...known].filter(Boolean).join(" · ");
  const spoken = [ownNumber ? `${numberText("short")} ${ownNumber}` : "", ...known]
    .filter(Boolean)
    .join(" · ");
  const label = editText(shared ? "editOrHide" : "editOrRemove");
  return (
    <View testID="customer-line" style={[styles.line, rowDir(isRTL)]}>
      <Text style={[styles.about, textDir(isRTL)]} numberOfLines={1} accessibilityLabel={spoken}>
        {about}
      </Text>
      {onEdit ? (
        <Pressable
          testID="customer-edit"
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={onEdit}
          style={({ pressed }) => [styles.edit, rowDir(isRTL), pressed && styles.pressed]}
        >
          <Ionicons name="create-outline" size={icon.trailing} color={colors.textEmphasis} />
          <Text style={styles.editText}>{label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { alignItems: "center", gap: 12, minHeight: TOUCH_MIN, paddingHorizontal: 4 },
  about: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    lineHeight: sansLineHeight(13, 20),
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
  },
  edit: { alignItems: "center", gap: 6, minHeight: TOUCH_MIN, flexShrink: 0, maxWidth: "70%" },
  editText: {
    flexShrink: 1,
    fontSize: 13,
    lineHeight: sansLineHeight(13, 20),
    fontFamily: fonts.sansSemi,
    color: colors.textEmphasis,
  },
  pressed: { opacity: 0.6 },
});
