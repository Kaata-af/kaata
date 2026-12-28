// One line in the form of a customer, on the add page, on the edit page and where a bill
// adds somebody: the number they have in the shop's paper book. A number that is in use
// is said here and can be used anyway.
import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { colors } from "../lib/colors";
import { numberText } from "../lib/customer-number-copy";
import { membersText } from "../lib/members-copy";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { icon, radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import type { CustomerNumberState } from "../lib/use-customer-number";

/** More than these under one number: how many there are is enough. */
const NAMED = 3;

export function CustomerNumberField({
  number,
  editable,
  readOnly,
  onSubmit,
}: {
  number: CustomerNumberState;
  editable: boolean;
  /** For somebody who may change the customer, but not the numbers. */
  readOnly?: boolean;
  onSubmit?: () => void;
}) {
  const isRTL = useIsRTL();
  const dir = textDir(isRTL);
  const largeText = useWindowDimensions().fontScale > 1.3;
  const { holders, before } = number;
  if (!number.active) return null;
  return (
    <View testID="customer-number" style={styles.field}>
      <View style={[styles.line, largeText ? styles.stacked : rowDir(isRTL)]}>
        <View style={largeText ? undefined : styles.words}>
          <Text style={[styles.label, dir]}>{numberText(readOnly ? "short" : "label")}</Text>
          <Text style={[styles.hint, dir]}>
            {readOnly ? membersText("staffOnly") : numberText(number.full ? "full" : "hint")}
          </Text>
        </View>
        <TextInput
          testID="customer-number-input"
          value={number.text}
          editable={editable && !readOnly}
          accessibilityState={{ disabled: !editable || !!readOnly }}
          onChangeText={number.set}
          accessibilityLabel={numberText("short")}
          keyboardType="number-pad"
          autoCorrect={false}
          selectTextOnFocus
          // A phone number that was pasted here must be seen as wrong, not cut to six digits.
          maxLength={20}
          returnKeyType="done"
          onSubmitEditing={onSubmit}
          style={[
            styles.input,
            !largeText && styles.narrow,
            number.invalid && styles.wrong,
            (!editable || readOnly) && styles.off,
          ]}
        />
      </View>
      {number.invalid ? (
        <View style={[styles.problem, rowDir(isRTL)]}>
          <Text style={[styles.error, dir]} accessibilityLiveRegion="polite">
            {numberText("invalid")}
          </Text>
          <Pressable
            testID="customer-number-without"
            accessibilityRole="button"
            disabled={!editable}
            onPress={() => number.set(before)}
            style={({ pressed }) => [styles.without, pressed && styles.pressed]}
          >
            <Text style={styles.withoutText}>
              {before ? numberText("keep", before) : numberText("without")}
            </Text>
          </Pressable>
        </View>
      ) : holders.length > 0 ? (
        <View
          testID="customer-number-taken"
          style={[styles.box, rowDir(isRTL)]}
          accessibilityLiveRegion="polite"
        >
          <Ionicons
            name="people-outline"
            size={icon.trailing}
            color={colors.textSubtle}
            accessible={false}
            style={styles.boxIcon}
          />
          <View style={styles.words}>
            <Text style={[styles.text, dir]}>{numberText("taken", number.number!)}</Text>
            {holders.slice(0, NAMED).map((holder) => (
              <Text key={holder.id} style={[styles.holder, dir]}>
                {[
                  bidiIsolate(holder.name),
                  holder.phone ? ltrIsolate(holder.phone) : "",
                  holder.archived_at == null ? "" : numberText("removed"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            ))}
            {holders.length > NAMED ? (
              <Text style={[styles.holder, dir]}>{ltrIsolate(`+${holders.length - NAMED}`)}</Text>
            ) : null}
            {readOnly ? null : <Text style={[styles.text, dir]}>{numberText("takenHow")}</Text>}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: space.sm },
  line: { alignItems: "center", gap: space.md },
  stacked: { flexDirection: "column", alignItems: "stretch" },
  words: { flex: 1, minWidth: 0 },
  label: { ...typography.body, fontFamily: typography.label.fontFamily, color: colors.textDefault },
  hint: { ...typography.hint, color: colors.textSubtle },
  input: {
    minHeight: TOUCH_MIN,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    fontSize: 15,
    fontFamily: typography.body.fontFamily,
    color: colors.textEmphasis,
    backgroundColor: colors.bgDefault,
    // A number starts at the left in every language.
    writingDirection: "ltr",
    textAlign: "left",
  },
  narrow: { width: 104 },
  wrong: { borderColor: colors.danger, backgroundColor: "rgba(220, 38, 38, 0.04)" },
  off: {
    backgroundColor: colors.bgMuted,
    borderColor: colors.borderSubtle,
    color: colors.textMuted,
  },
  problem: { alignItems: "center", flexWrap: "wrap", columnGap: space.md },
  error: { ...typography.hint, flex: 1, minWidth: 140, color: colors.danger },
  without: { minHeight: TOUCH_MIN, justifyContent: "center" },
  withoutText: { ...typography.labelBold, fontSize: 14, color: colors.textEmphasis },
  pressed: { opacity: 0.6 },
  box: {
    alignItems: "flex-start",
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
  boxIcon: { marginTop: 1 },
  text: { ...typography.bodySm, color: colors.textDefault },
  holder: { ...typography.bodySm, fontFamily: typography.labelBold.fontFamily, color: colors.textEmphasis },
});
