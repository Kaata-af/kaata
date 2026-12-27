import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../../lib/colors";
import { rowDir, textDir } from "../../lib/direction";
import { memberRoleName, membersText } from "../../lib/members-copy";
import { limitLine } from "../../lib/member-lines";
import { icon as iconSize, TOUCH_MIN, typography } from "../../lib/tokens";
import type { CustomRolePreset, CustomVaultRole } from "../../lib/vault-custom-role-policy";
import type { VaultRole } from "../../lib/events";
import { ChoiceMark } from "./ChoiceMark";

/** From least to most, so reading down explains the difference. */
const ORDER: CustomRolePreset[] = ["viewer", "clerk", "editor", "manager"];

/** "sees only their own tallies" as a sentence of its own. */
export function sentence(text: string): string {
  const [first = "", ...rest] = Array.from(text);
  return `${first.toLocaleUpperCase("en")}${rest.join("")}.`;
}

export function ownRoleLine(role: { base_role: VaultRole } & Pick<CustomVaultRole, "visibility">) {
  return sentence(
    limitLine(role.visibility) ??
      membersText("lineLess", { role: memberRoleName(role.base_role) }),
  );
}

/** The four roles with what each may do. Own roles stand under the role they
 *  are made from. */
export function RoleChoices(props: {
  value: VaultRole;
  ownRoleId: string | null;
  /** Roles that are shown but can't be chosen, with the reason. */
  reasons?: Partial<Record<VaultRole, string>>;
  disabled?: boolean;
  ownRoles: readonly CustomVaultRole[];
  /** Under which roles the own ones are offered. */
  ownRolesUnder: (role: CustomRolePreset) => boolean;
  /** One line in the own roles' place, or the reason they wait. */
  ownRolesNote?: string | null;
  ownRolesReason?: string | null | ((role: CustomVaultRole) => string | null);
  onRole: (role: CustomRolePreset) => void;
  onOwnRole: (role: CustomVaultRole) => void;
  onMakeOwnRole?: () => void;
  /** Where that row always stands. Else it follows the chosen role. */
  makeOwnRoleUnder?: CustomRolePreset;
  takeFocus?: boolean;
  isRTL: boolean;
}) {
  const { isRTL, disabled } = props;
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={membersText("role")}>
      {ORDER.map((role) => {
        const under = props.ownRolesUnder(role);
        const own = under ? props.ownRoles.filter((item) => item.base_role === role) : [];
        return (
          <View key={role}>
            <ChoiceMark
              label={memberRoleName(role)}
              hint={membersText(role)}
              reason={props.reasons?.[role]}
              checked={props.value === role && !props.ownRoleId}
              takeFocus={props.takeFocus && props.value === role && !props.ownRoleId}
              disabled={disabled}
              onPress={() => props.onRole(role)}
              isRTL={isRTL}
            />
            {own.map((item) => (
              <ChoiceMark
                key={item.id}
                compact
                indent={20}
                label={item.name}
                hint={ownRoleLine(item)}
                reason={
                  typeof props.ownRolesReason === "function"
                    ? props.ownRolesReason(item)
                    : props.ownRolesReason
                }
                checked={props.ownRoleId === item.id}
                takeFocus={props.takeFocus && props.ownRoleId === item.id}
                disabled={disabled}
                onPress={() => props.onOwnRole(item)}
                isRTL={isRTL}
              />
            ))}
            {under && props.value === role && props.ownRolesNote ? (
              <Text style={[styles.note, textDir(isRTL)]}>{props.ownRolesNote}</Text>
            ) : null}
            {under && role === (props.makeOwnRoleUnder ?? props.value) && props.onMakeOwnRole ? (
              <Pressable
                onPress={props.onMakeOwnRole}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel={membersText("ownRoles")}
                style={({ pressed }) => [
                  styles.make,
                  rowDir(isRTL),
                  pressed && { backgroundColor: colors.bgMuted },
                ]}
              >
                <Text style={[styles.makeLabel, textDir(isRTL)]}>{membersText("ownRoles")}</Text>
                <Ionicons name="add-outline" size={iconSize.row} color={colors.textDefault} />
              </Pressable>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  note: {
    ...typography.bodySm,
    color: colors.textSubtle,
    paddingHorizontal: 40,
    paddingVertical: 8,
  },
  make: {
    minHeight: TOUCH_MIN + 4,
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  makeLabel: { ...typography.label, flex: 1, color: colors.textDefault, paddingHorizontal: 20 },
});
