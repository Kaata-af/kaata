import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors } from "../../lib/colors";
import { customRoleText } from "../../lib/custom-role-copy";
import { rowDir, textDir } from "../../lib/direction";
import { membersText } from "../../lib/members-copy";
import type { MembersSnapshot, Person } from "../../lib/members-store";
import { icon as iconSize, typography } from "../../lib/tokens";
import { useLeaveKaata } from "../../lib/use-leave-kaata";
import {
  customRoleAllowsAction,
  type CustomRolePermission,
} from "../../lib/vault-custom-role-policy";
import { canPerformAction, type VaultAction } from "../../lib/vault-roles";
import { LoadingIndicator } from "../LoadingIndicator";
import { EmptyHint, NavRow, SectionGap, SectionHeader } from "../SettingsScreen";
import { RoleBlock } from "./RoleBlock";

const ABILITIES: [CustomRolePermission, VaultAction][] = [
  ["entry.create", "entry.create"],
  ["entry.amend", "entry.amend"],
  ["entry.delete", "entry.delete"],
  ["person.add", "person.add"],
  ["person.edit", "person.rename"],
  ["vault.members", "vault.invite_member"],
  ["vault.settings", "vault.rename"],
];

/** The same page, opened on myself: what I may do here, and how I leave. */
export function SelfAccess(props: {
  snapshot: MembersSnapshot;
  person: Person;
  roleTitle: string;
  roleLine: string;
  /** Another page, once per tap. */
  open: (go: () => void) => void;
  isRTL: boolean;
}) {
  const { snapshot, person, isRTL } = props;
  const { daybook, inventory } = snapshot.myAccess;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const owner = person.role === "owner";
  const leave = useLeaveKaata({
    vaultId: snapshot.vaultId,
    accountId: snapshot.accountId,
    role: person.role,
    onBusy: setBusy,
    onDelete: () => router.push("/vault/settings"),
    onTransfer: () => router.push("/vault/transfer"),
  });
  const can: string[] = [];
  const cannot: string[] = [];
  if (!owner) {
    for (const [permission, action] of ABILITIES)
      (canPerformAction(person.role, action) && customRoleAllowsAction(snapshot.myOwnRole, action)
        ? can
        : cannot
      ).push(customRoleText(permission));
    if (daybook !== undefined) (daybook ? can : cannot).push(membersText("canDaybook"));
    if (inventory === "hidden") cannot.push(membersText("canInvView"));
    else if (inventory === "view") can.push(membersText("canInvView"));
    else if (inventory === "use") can.push(membersText("canInvUse"));
    else if (inventory === "manage") can.push(membersText("canInvManage"));
  }
  return (
    <>
      <RoleBlock
        title={props.roleTitle}
        line={props.roleLine}
        reason={owner ? null : membersText("onlyOwner")}
        isRTL={isRTL}
      />
      {owner ? (
        <>
          <SectionGap />
          <NavRow
            icon="key-outline"
            label={membersText("handOver")}
            onPress={() => props.open(() => router.push("/vault/transfer"))}
            isRTL={isRTL}
            isLast
          />
          <EmptyHint label={membersText("ownerLeaves")} isRTL={isRTL} />
        </>
      ) : (
        <>
          <Abilities label={membersText("youCan")} items={can} mark="checkmark" isRTL={isRTL} />
          <Abilities label={membersText("youCant")} items={cannot} mark="remove" isRTL={isRTL} />
          <SectionGap />
          <NavRow
            icon="exit-outline"
            label={membersText("leave")}
            hint={membersText("leaveHint")}
            hintLines={0}
            onPress={leave.ask}
            disabled={busy}
            trailing={busy ? <LoadingIndicator size="small" /> : undefined}
            danger
            isRTL={isRTL}
            isLast
          />
        </>
      )}
      {leave.dialogs}
    </>
  );
}

// Neutral marks: green and red mean money in this app.
function Abilities(props: {
  label: string;
  items: string[];
  mark: "checkmark" | "remove";
  isRTL: boolean;
}) {
  if (!props.items.length) return null;
  return (
    <>
      <SectionHeader label={props.label} isRTL={props.isRTL} />
      {props.items.map((item) => (
        <View key={item} style={[styles.item, rowDir(props.isRTL)]}>
          <Ionicons name={props.mark} size={iconSize.trailing} color={colors.textSubtle} />
          <Text style={[styles.text, textDir(props.isRTL)]}>{item}</Text>
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  item: { alignItems: "center", gap: 12, paddingHorizontal: 20, paddingVertical: 6 },
  text: { ...typography.body, flex: 1, color: colors.textDefault },
});
