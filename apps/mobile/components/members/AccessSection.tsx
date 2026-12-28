import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors } from "../../lib/colors";
import { rowDir, textDir } from "../../lib/direction";
import { t } from "../../lib/i18n";
import { inventoryAccessChoices, type InventoryAccess } from "../../lib/inventory-access";
import {
  saveCredit,
  saveDaybook,
  saveInventory,
  saveVisibility,
  type ActionScope,
} from "../../lib/member-actions";
import type { MemberCreditPermission } from "../../lib/member-credit-permissions";
import {
  isLimitedVisibility,
  limitLine,
  SEES_EVERYTHING,
  switchesFit,
} from "../../lib/member-lines";
import { membersText, type MembersKey } from "../../lib/members-copy";
import type { Person } from "../../lib/members-store";
import { typography } from "../../lib/tokens";
import type { MembersView } from "../../lib/use-members";
import { useSaving } from "../../lib/use-saving";
import type { VaultVisibility } from "../../lib/vault-api";
import { VAULT_ROLE_RANK } from "../../lib/vault-roles";
import { Button } from "../Button";
import { ConfirmDialog } from "../ConfirmDialog";
import { SectionHeader } from "../SettingsScreen";
import { ChoiceRow, SwitchRow, WORDS_AT } from "./AccessRow";
import { ChoiceMark } from "./ChoiceMark";
import { HiddenThings } from "./HiddenThings";
import { sentence } from "./RoleChoices";

const INVENTORY: Record<Exclude<InventoryAccess, "legacy">, MembersKey> = {
  hidden: "invHidden",
  view: "invView",
  use: "invUse",
  manage: "invManage",
};
const CREDIT: Record<MemberCreditPermission, [MembersKey, MembersKey]> = {
  inherit: ["creditInherit", "creditInheritHint"],
  enforce: ["creditNever", "creditNeverHint"],
  bypass: ["creditAllowed", "creditAllowedHint"],
};
export type AccessRowName = "tallies" | "inventory" | "credit";

/** Four rows about one person: what they see, and what they may go over. */
export function AccessSection(props: {
  members: MembersView;
  person: Person;
  /** Without "(You)", and good in a sentence. */
  name: string;
  scope: (action: "custom" | "credit") => ActionScope;
  open: AccessRowName | null;
  onOpen: (row: AccessRowName | null) => void;
  blocked: boolean;
  isRTL: boolean;
}) {
  const { members, person, name, scope, open, onOpen, isRTL } = props;
  const router = useRouter();
  const { snapshot, may, signedIn, online } = members;
  const [hiding, setHiding] = useState<VaultVisibility | null>(null);
  const saving = useSaving(name, () => members.current("own") || members.current("credit"));
  // Leaving the page closes the question, like the others on it.
  useFocusEffect(useCallback(() => () => setHiding(null), []));
  if (!snapshot || person.state !== "member" || person.self || person.role === "owner") return null;

  const owner = may.own;
  const belowAdmin = VAULT_ROLE_RANK[person.role] < VAULT_ROLE_RANK.manager;
  const creditSaved = snapshot.credit[person.id] ?? "inherit";
  // A viewer writes no tallies, so the row matters only when somebody set it.
  const showCredit =
    belowAdmin && (may.credit || may.own) && (person.role !== "viewer" || creditSaved !== "inherit");
  if (!owner && !showCredit) return null;

  const why = !owner
    ? membersText("ownerChooses")
    : !signedIn
      ? membersText("signedOut")
      : !online
        ? membersText("offline")
        : null;
  const reachable = signedIn && online && !props.blocked;
  const hasAccount = !person.id.startsWith("local:") && person.accepted;
  const canSet = owner && may.custom && reachable && hasAccount;
  const canCredit = may.credit && reachable;
  const access = snapshot.access[person.id] ?? {};
  const unknown = signedIn && online ? null : membersText("connectToSee");
  const toggle = (row: AccessRowName) => onOpen(open === row ? null : row);

  // 1. What is hidden. An own role underneath, or none at all.
  const role = snapshot.ownRoles?.find((item) => item.id === person.ownRole?.id) ?? null;
  const savedVisibility = person.ownRole?.visibility ?? SEES_EVERYTHING;
  const visibility = saving.value("tallies", savedVisibility);
  const limited = isLimitedVisibility(visibility);
  const canHide = person.role === "clerk" || person.role === "viewer";
  const byHand = !!role && !switchesFit(role);
  const rolesKnown = !!snapshot.ownRoles;
  const saveHidden = (next: VaultVisibility) => {
    if (members.can("custom"))
      void saving.save("tallies", membersText("tallies"), next, () =>
        saveVisibility(scope("custom"), person, next),
      );
  };

  // 2 and 3. Closed by the server for anybody from whom something is hidden.
  const daybook = saving.value("daybook", access.daybook);
  const inventory = saving.value("inventory", access.inventory);
  const usual = (key: AccessRowName | "daybook", value: unknown, line: string | null) =>
    saving.line(key) ?? (value === undefined ? (unknown ?? line) : line);
  const usesStock = (mode?: InventoryAccess) => mode === "use" || mode === "manage";
  const needsGold = (mode?: InventoryAccess) => (usesStock(mode) ? membersText("invGold") : null);
  // Every sale is written in the Daybook, so Inventory alone doesn't let anybody sell.
  const noSelling = usesStock(inventory) && daybook === false;

  const credit = saving.value("credit", creditSaved);
  const creditKnown = creditSaved !== "inherit" || snapshot.checkedAt !== null || reachable;

  return (
    <>
      <SectionHeader label={membersText("access")} isRTL={isRTL} />
      {why ? (
        <View style={[styles.why, rowDir(isRTL)]}>
          <Text style={[styles.whyText, textDir(isRTL)]}>{why}</Text>
          {owner && !signedIn ? (
            <Button
              size="pill"
              label={t("peopleProfile.signInAction")}
              onPress={() => members.open(() => router.push("/sign-in"))}
            />
          ) : null}
        </View>
      ) : null}
      {owner ? (
        <>
          <ChoiceRow
            icon="eye-outline"
            label={membersText("tallies")}
            value={
              rolesKnown || person.ownRole
                ? limited
                  ? sentence(limitLine(visibility) ?? "").replace(/\.$/, "")
                  : membersText("seesAll")
                : null
            }
            line={
              saving.line("tallies") ??
              (!rolesKnown && hasAccount
                ? unknown ?? (snapshot.ownRolesFailed ? membersText("ownRolesFailed") : null)
                : canHide || !hasAccount
                  ? null
                  : membersText("clerkFirst"))
            }
            disabled={!canSet}
            open={open === "tallies"}
            onToggle={canHide && rolesKnown ? () => toggle("tallies") : undefined}
            isRTL={isRTL}
          >
            {byHand && role ? (
              <View style={[styles.byHand, rowDir(isRTL)]}>
                <Text style={[styles.whyText, textDir(isRTL)]}>
                  {membersText("fromRole", { role: role.name })}
                </Text>
                <Button
                  size="pill"
                  variant="muted"
                  icon="create-outline"
                  label={membersText("editRole")}
                  onPress={() => {
                    if (members.can("custom"))
                      members.open(() =>
                        router.push({
                          pathname: "/vault/custom-roles",
                          params: { vaultId: snapshot.vaultId, roleId: role.id },
                        }),
                      );
                  }}
                />
              </View>
            ) : (
              <HiddenThings
                viewer={person.role === "viewer"}
                visibility={visibility}
                disabled={!person.roleArrived || saving.busy("tallies")}
                onChange={(next) => {
                  // The first thing hidden changes how they work: ask once.
                  if (!limited && isLimitedVisibility(next)) setHiding(next);
                  else saveHidden(next);
                }}
                isRTL={isRTL}
              />
            )}
          </ChoiceRow>
          {open === "tallies" && canSet && !byHand && !person.roleArrived ? (
            <Text style={[styles.note, textDir(isRTL)]}>{membersText("ownRoleSoon")}</Text>
          ) : null}
          <SwitchRow
            icon="receipt-outline"
            label={membersText("daybook")}
            line={usual(
              "daybook",
              access.daybook,
              membersText(limited ? "closedLimited" : "daybookHint"),
            )}
            on={!limited && daybook === true}
            disabled={!canSet || limited || access.daybook === undefined}
            onChange={(on) => {
              if (members.can("custom"))
                void saving.save("daybook", membersText("daybook"), on, () =>
                  saveDaybook(scope("custom"), person.id, on),
                );
            }}
            isRTL={isRTL}
          />
          <ChoiceRow
            icon="cube-outline"
            label={membersText("inventory")}
            value={
              limited
                ? membersText("invHidden")
                : inventory && inventory !== "legacy"
                  ? membersText(INVENTORY[inventory])
                  : null
            }
            line={usual(
              "inventory",
              access.inventory,
              limited
                ? membersText("closedLimited")
                : inventory === "legacy"
                  ? membersText("invLegacy")
                  : [needsGold(inventory), noSelling && membersText("invDaybook")]
                      .filter(Boolean)
                      .join(" ") || null,
            )}
            disabled={!canSet || limited || access.inventory === undefined}
            open={open === "inventory"}
            onToggle={() => toggle("inventory")}
            isRTL={isRTL}
            isLast={!showCredit}
          >
            <View accessibilityRole="radiogroup" accessibilityLabel={membersText("inventory")}>
              {inventoryAccessChoices(person.role).map((mode) => (
                <ChoiceMark
                  key={mode}
                  compact
                  indent={WORDS_AT}
                  label={membersText(INVENTORY[mode])}
                  hint={needsGold(mode)}
                  checked={inventory === mode}
                  onPress={() => {
                    onOpen(null);
                    if (mode !== access.inventory && members.can("custom"))
                      void saving.save("inventory", membersText("inventory"), mode, () =>
                        saveInventory(scope("custom"), person.id, mode),
                      );
                  }}
                  isRTL={isRTL}
                />
              ))}
            </View>
          </ChoiceRow>
        </>
      ) : null}
      {showCredit ? (
        <ChoiceRow
          icon="speedometer-outline"
          label={membersText("credit")}
          value={creditKnown ? membersText(CREDIT[credit][0]) : null}
          line={saving.line("credit") ?? (creditKnown ? null : membersText("connectToSee"))}
          disabled={!canCredit}
          open={open === "credit"}
          onToggle={() => toggle("credit")}
          isRTL={isRTL}
          isLast
        >
          <View accessibilityRole="radiogroup" accessibilityLabel={membersText("credit")}>
            {(["inherit", "enforce", "bypass"] as const).map((value) => (
              <ChoiceMark
                key={value}
                compact
                indent={WORDS_AT}
                label={membersText(CREDIT[value][0])}
                hint={membersText(CREDIT[value][1])}
                checked={credit === value}
                onPress={() => {
                  onOpen(null);
                  if (value !== creditSaved && members.can("credit"))
                    void saving.save("credit", membersText("credit"), value, () =>
                      saveCredit(scope("credit"), person, value),
                    );
                }}
                isRTL={isRTL}
              />
            ))}
          </View>
        </ChoiceRow>
      ) : null}
      <ConfirmDialog
        visible={!!hiding && canSet}
        title={membersText("hideTitle", { name })}
        description={membersText("hideBody", { name })}
        confirmLabel={membersText("hide")}
        onConfirm={() => {
          const next = hiding;
          setHiding(null);
          if (next) saveHidden(next);
        }}
        onCancel={() => setHiding(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  why: {
    flexWrap: "wrap",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 20,
    paddingBottom: 8,
  },
  whyText: {
    ...typography.bodySm,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 180,
    color: colors.textSubtle,
  },
  byHand: {
    flexWrap: "wrap",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 20 + WORDS_AT,
    paddingVertical: 10,
  },
  note: {
    ...typography.bodySm,
    color: colors.textSubtle,
    paddingHorizontal: 20 + WORDS_AT,
    paddingVertical: 8,
  },
});
