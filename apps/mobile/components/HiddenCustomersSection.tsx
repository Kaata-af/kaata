// Customers with a shared account can't be removed, only hidden. They wait here, at the
// very end of the list, each with the one button that brings them back.
import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { t } from "../lib/i18n";
import { icon, radius, ROW_MIN, space, TOUCH_MIN, typography } from "../lib/tokens";
import { belongsToOpenKaata, type CustomerScope } from "../lib/home-scope";
import type { PersonWithBalance } from "../lib/types";
import { LoadingIndicator } from "./LoadingIndicator";

export function HiddenCustomersSection({
  scope,
  people,
  isShared,
  expanded,
  onToggle,
  onOpen,
  onShow,
  busyId = null,
  disabled = false,
}: {
  scope?: CustomerScope | null;
  people: readonly PersonWithBalance[];
  /** Says why somebody is here: shared, or settled and put away. */
  isShared: (person: PersonWithBalance) => boolean;
  expanded: boolean;
  onToggle: () => void;
  onOpen: (person: PersonWithBalance) => void;
  /** Left out for somebody who may not change this. */
  onShow: (person: PersonWithBalance) => void;
  busyId?: string | null;
  disabled?: boolean;
}) {
  const isRTL = useIsRTL();
  const current = () => scope === undefined || belongsToOpenKaata(scope);
  if (!current() || !people.length) return null;
  const label = editText("hiddenList");
  return (
    <View style={styles.section} testID="hidden-customers">
      <Pressable
        testID="hidden-customers-toggle"
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityValue={{ text: String(people.length) }}
        accessibilityState={{ expanded, disabled }}
        disabled={disabled}
        onPress={onToggle}
        style={({ pressed }) => [
          styles.toggle,
          rowDir(isRTL),
          disabled && styles.disabled,
          pressed && styles.togglePressed,
        ]}
      >
        <Ionicons
          accessible={false}
          name="eye-off-outline"
          size={icon.row}
          color={colors.textSubtle}
        />
        <Text accessible={false} style={[styles.label, textDir(isRTL)]}>
          {label}
        </Text>
        <View accessible={false} style={styles.badge}>
          <Text accessible={false} style={styles.count}>
            {people.length}
          </Text>
        </View>
        <Ionicons
          accessible={false}
          name={expanded ? "chevron-up" : "chevron-down"}
          size={icon.trailing}
          color={colors.textSubtle}
        />
      </Pressable>
      {expanded ? (
        <View style={styles.card}>
          {people.map((person, index) => {
            const busy = busyId === person.id;
            return (
              <View
                key={person.id}
                testID={`hidden-customer-${person.id}`}
                style={[styles.row, rowDir(isRTL), index > 0 && styles.divided]}
              >
                <Pressable
                  accessibilityRole="button"
                  disabled={disabled}
                  onPress={() => current() && onOpen(person)}
                  style={({ pressed }) => [styles.person, pressed && styles.pressed]}
                >
                  <Text style={[styles.name, textDir(isRTL)]}>{person.name}</Text>
                  <Text style={[styles.why, textDir(isRTL)]}>
                    {isShared(person) ? t("tab.join.title") : t("entry.left.settled")}
                  </Text>
                </Pressable>
                <Pressable
                  testID={`show-customer-${person.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${editText("showAgain")}, ${person.name}`}
                  accessibilityState={{ disabled: disabled || busyId !== null, busy }}
                  disabled={disabled || busyId !== null}
                  onPress={() => current() && onShow(person)}
                  style={({ pressed }) => [
                    styles.show,
                    rowDir(isRTL),
                    pressed && styles.pressed,
                    disabled && styles.disabled,
                  ]}
                >
                  <View style={styles.sign}>
                    {busy ? (
                      <LoadingIndicator
                        size={icon.trailing}
                        color={colors.textEmphasis}
                        decorative
                      />
                    ) : (
                      <Ionicons
                        name="eye-outline"
                        size={icon.trailing}
                        color={colors.textEmphasis}
                      />
                    )}
                  </View>
                  <Text style={styles.showLabel}>{editText("showAgain")}</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginHorizontal: space.lg },
  toggle: {
    minHeight: ROW_MIN,
    marginTop: space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgMuted,
    alignItems: "center",
    gap: space.md,
  },
  togglePressed: { backgroundColor: colors.bgSubtle },
  label: { ...typography.label, color: colors.textDefault, flex: 1, minWidth: 0 },
  badge: {
    minWidth: 28,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.sm,
    backgroundColor: colors.bgDefault,
    alignItems: "center",
  },
  count: { ...typography.numMeta, color: colors.textSubtle, writingDirection: "ltr" },
  card: {
    marginTop: space.md,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    backgroundColor: colors.bgDefault,
    overflow: "hidden",
  },
  // The button goes under the name when both don't fit: 320 pt, large text.
  row: {
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "flex-end",
    columnGap: space.md,
    rowGap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: 10,
  },
  divided: { borderTopWidth: 1, borderTopColor: colors.borderSubtle },
  person: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 110,
    minHeight: TOUCH_MIN,
    justifyContent: "center",
  },
  name: { ...typography.body, color: colors.textEmphasis },
  why: { ...typography.bodySm, color: colors.textSubtle },
  show: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
    flexShrink: 1,
  },
  sign: { width: icon.trailing, alignItems: "center" },
  showLabel: { ...typography.labelBold, color: colors.textEmphasis, flexShrink: 1 },
  pressed: { backgroundColor: colors.bgMuted },
  disabled: { opacity: 0.4 },
});
