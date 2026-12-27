import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { colors } from "../../lib/colors";
import { bidiIsolate } from "../../lib/direction";
import { t } from "../../lib/i18n";
import {
  changeRole,
  giveOwnRole,
  takeAwayAccess,
  undoRole,
  type ActionFailure,
  type ActionResult,
  type ActionScope,
} from "../../lib/member-actions";
import { callName } from "../../lib/member-lines";
import { memberRoleName, membersText } from "../../lib/members-copy";
import type { MembersSnapshot, Person } from "../../lib/members-store";
import { icon as iconSize } from "../../lib/tokens";
import type { MemberAction, MembersView } from "../../lib/use-members";
import { useOwnershipTransfer } from "../../lib/use-ownership-transfer";
import type { CustomRolePreset, CustomVaultRole } from "../../lib/vault-custom-role-policy";
import { VAULT_ROLE_RANK } from "../../lib/vault-roles";
import type { VaultRole } from "../../lib/events";
import { ConfirmDialog } from "../ConfirmDialog";
import { NavRow, SectionGap } from "../SettingsScreen";
import { useToast } from "../Toast";
import { AccessSection, type AccessRowName } from "./AccessSection";
import { RoleBlock } from "./RoleBlock";
import { RoleChoices } from "./RoleChoices";

type Question = { kind: "admin" | "lower" | "takeAway"; role?: CustomRolePreset };

/** Everything that can be changed about one member. Change first, take away last. */
export function MemberPerson(props: {
  members: MembersView;
  snapshot: MembersSnapshot;
  person: Person;
  roleTitle: string;
  roleLine: string;
  scope: (action: MemberAction) => ActionScope;
  /** Keeps this person on the page while their access is being taken away. */
  onLeaving: (leaving: boolean) => void;
  onDone: (message: string) => void;
  isRTL: boolean;
}) {
  const { members, snapshot, person, scope, isRTL } = props;
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState<"role" | AccessRowName | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [busy, setBusy] = useState<"role" | "takeAway" | null>(null);
  // The same button can fire twice before the page is drawn again.
  const writing = useRef(false);
  const [failure, setFailure] = useState<string | null>(null);
  const name = callName(person);
  const { may } = members;
  const transfer = useOwnershipTransfer({
    vaultId: snapshot.vaultId,
    accountId: snapshot.accountId,
    isOwner: may.own,
    reload: members.reload,
  });

  // Leaving the page closes what is open. A write under way finishes by itself.
  useFocusEffect(
    useCallback(
      () => () => {
        setOpen(null);
        setQuestion(null);
      },
      [],
    ),
  );

  // Asked about everybody else, so it stays right while this person is leaving.
  const lastOwner =
    person.role === "owner" &&
    !snapshot.people.some(
      (row) => row.id !== person.id && row.role === "owner" && row.state === "member",
    );
  const inReach = may.own
    ? !lastOwner
    : VAULT_ROLE_RANK[person.role] < VAULT_ROLE_RANK.manager;
  const mayChange = may.members && inReach;
  const reason = mayChange
    ? null
    : lastOwner && may.own
      ? membersText("needsOwner")
      : members.role === "manager"
        ? !may.members
          ? membersText("adminOff")
          : membersText(person.role === "manager" ? "ownerOnlyAdmin" : "ownerOnlyPerson")
        : membersText("staffOnly");
  const blocked = transfer.busy || busy !== null;

  const say = (why: ActionFailure) =>
    why === "offline"
      ? membersText("connectToChange")
      : why === "signed_out"
        ? membersText("signInToChange")
        : why === "owner_only"
          ? membersText("ownerOnlyPerson")
          : membersText("roleFailed");
  const present = snapshot.ownRoles?.find((role) => role.id === person.ownRole?.id) ?? null;

  /** Saved here first; the server can still say no. */
  const watch = (result: ActionResult) => {
    if (result.ok)
      void result.sent?.then((sent) => {
        if (sent === "refused" && members.current("members"))
          toast.push(membersText("notSavedFor", { name, what: membersText("role") }), "error");
      });
  };

  /** Runs a role change and says what happened, with a way back. */
  async function apply(
    title: string,
    work: () => ReturnType<typeof changeRole>,
    undo: (() => ReturnType<typeof undoRole>) | null,
  ) {
    if (writing.current) return;
    writing.current = true;
    setOpen(null);
    setFailure(null);
    setBusy("role");
    const result = await work();
    if (result.ok) await members.reload().catch(() => undefined);
    writing.current = false;
    setBusy(null);
    if (!members.current("members")) return;
    if (!result.ok) {
      if (result.reason === "changed") return;
      if (members.focused.current) setFailure(say(result.reason));
      else toast.push(say(result.reason), "error");
      return;
    }
    watch(result);
    toast.push(
      membersText("roleChanged", { role: title }),
      "success",
      undo
        ? {
            label: t("common.undo"),
            run: () =>
              void undo().then(async (back) => {
                await members.reload().catch(() => undefined);
                watch(back);
                if (!back.ok && back.reason !== "changed") toast.push(say(back.reason), "error");
                else if ("ownRoleLost" in back && back.ownRoleLost)
                  toast.push(
                    membersText("notSavedFor", { name, what: present?.name ?? membersText("role") }),
                    "error",
                  );
              }),
          }
        : undefined,
    );
  }

  function setRole(role: CustomRolePreset) {
    const before = person.role;
    void apply(
      memberRoleName(role),
      () => changeRole(scope("members"), person, role),
      before === "owner"
        ? null
        : () =>
            undoRole(scope("members"), { id: person.id, role }, { role: before, ownRole: present }),
    );
  }

  function setOwnRole(role: CustomVaultRole | null) {
    void apply(
      role?.name ?? memberRoleName(person.role),
      () => giveOwnRole(scope("custom"), person.id, role),
      () => giveOwnRole(scope("custom"), person.id, present),
    );
  }

  function onRole(role: CustomRolePreset) {
    if (blocked || !members.can("members")) return;
    if (role === person.role) {
      if (person.ownRole && members.can("custom")) setOwnRole(null);
      else setOpen(null);
    } else if (person.role === "owner") setQuestion({ kind: "lower", role });
    else if (role === "manager") setQuestion({ kind: "admin", role });
    else setRole(role);
  }

  async function takeAway() {
    setQuestion(null);
    if (blocked || writing.current || !members.can("members")) return;
    writing.current = true;
    setOpen(null);
    setBusy("takeAway");
    props.onLeaving(true);
    const result = await takeAwayAccess(scope("members"), person);
    writing.current = false;
    setBusy(null);
    if (!members.current("members")) return props.onLeaving(false);
    if (result.ok) {
      const message = result.delivered
        ? membersText("tookAway", { name })
        : membersText(members.signedIn ? "tookAwayLater" : "tookAwaySignIn");
      await members.reload().catch(() => undefined);
      if (members.focused.current) return props.onDone(message);
      props.onLeaving(false);
      toast.push(message, "success");
      return;
    }
    props.onLeaving(false);
    if (result.reason === "changed") return;
    toast.push(
      result.reason === "signed_out" || result.reason === "offline"
        ? say(result.reason)
        : membersText("takeAwayFailed", { name }),
      "error",
    );
    members.retry();
  }

  const reasons: Partial<Record<VaultRole, string>> = may.own
    ? {}
    : { manager: membersText("ownerPicksAdmin") };
  const hasAccount = !person.id.startsWith("local:");
  const ownRolesReady = members.signedIn && members.online;
  const answer = question;
  const close = () => setQuestion(null);
  return (
    <>
      <RoleBlock
        title={props.roleTitle}
        line={busy === "role" || transfer.busy ? membersText("saving") : props.roleLine}
        reason={reason}
        failure={failure}
        open={open === "role"}
        busy={busy === "role"}
        disabled={blocked && busy !== "role"}
        onChange={
          mayChange
            ? () => {
                if (blocked) return;
                setFailure(null);
                setOpen(open === "role" ? null : "role");
              }
            : undefined
        }
        isRTL={isRTL}
      >
        <RoleChoices
          value={person.role}
          ownRoleId={person.ownRole?.id ?? (person.ownRole ? "unknown" : null)}
          reasons={reasons}
          disabled={blocked}
          ownRoles={snapshot.ownRoles ?? []}
          ownRolesUnder={(role) => may.custom && hasAccount && role === person.role}
          ownRolesNote={
            snapshot.ownRoles || !(snapshot.ownRolesFailed || !ownRolesReady)
              ? null
              : membersText("ownRolesFailed")
          }
          ownRolesReason={
            !ownRolesReady
              ? membersText("connectToChange")
              : person.roleArrived
                ? null
                : membersText("ownRoleSoon")
          }
          onRole={onRole}
          onOwnRole={(role) => {
            if (blocked || !members.can("custom")) return;
            if (role.id === person.ownRole?.id) setOpen(null);
            else setOwnRole(role);
          }}
          onMakeOwnRole={() => {
            if (members.can("custom"))
              members.open(() =>
                router.push({
                  pathname: "/vault/custom-roles",
                  params: { vaultId: snapshot.vaultId, baseRole: person.role },
                }),
              );
          }}
          takeFocus
          isRTL={isRTL}
        />
        {may.own && person.role !== "owner" && person.accepted ? (
          <NavRow
            icon="key-outline"
            label={membersText("makeOwner", { name })}
            labelLines={2}
            hint={membersText("makeOwnerHint", { name })}
            hintLines={0}
            onPress={() => {
              if (blocked || !members.can("own")) return;
              setOpen(null);
              transfer.ask({ id: person.id, name });
            }}
            disabled={blocked}
            trailing={
              <Ionicons
                name={isRTL ? "chevron-back" : "chevron-forward"}
                size={iconSize.trailing}
                color={colors.textMuted}
              />
            }
            isRTL={isRTL}
            isLast
          />
        ) : null}
      </RoleBlock>

      <AccessSection
        members={members}
        person={person}
        name={name}
        scope={scope}
        open={open === "role" ? null : open}
        onOpen={setOpen}
        blocked={blocked}
        isRTL={isRTL}
      />

      {mayChange ? (
        <>
          <SectionGap />
          <NavRow
            icon="person-remove-outline"
            label={membersText("takeAway")}
            hint={membersText(busy === "takeAway" ? "saving" : "takeAwayHint")}
            hintLines={0}
            onPress={() => setQuestion({ kind: "takeAway" })}
            disabled={blocked}
            danger
            isRTL={isRTL}
            isLast
          />
        </>
      ) : null}

      <ConfirmDialog
        visible={answer?.kind === "admin" && mayChange}
        title={membersText("adminTitle", { name })}
        description={membersText("adminBody")}
        confirmLabel={membersText("adminCta")}
        onConfirm={() => {
          close();
          if (members.can("members") && may.own) setRole("manager");
        }}
        onCancel={close}
      />
      <ConfirmDialog
        visible={answer?.kind === "lower" && mayChange}
        title={membersText("lowerOwnerTitle", { name })}
        description={membersText("lowerOwnerBody", {
          role: memberRoleName(answer?.role ?? "editor"),
        })}
        confirmLabel={membersText("lowerOwnerCta")}
        destructive
        onConfirm={() => {
          const role = answer?.role;
          close();
          if (role && members.can("members") && may.own) setRole(role);
        }}
        onCancel={close}
      />
      <ConfirmDialog
        visible={answer?.kind === "takeAway" && mayChange}
        title={membersText("takeAwayTitle", { name })}
        description={membersText("takeAwayBody")}
        confirmLabel={membersText("takeAway")}
        destructive
        onConfirm={() => void takeAway()}
        onCancel={close}
      />
      <ConfirmDialog
        visible={transfer.target !== null}
        title={t("members.confirm.transfer.title", { name: bidiIsolate(name) })}
        description={membersText("makeOwnerBody", { name })}
        confirmLabel={t("members.confirm.transfer.cta", { name: bidiIsolate(name) })}
        destructive
        onConfirm={transfer.confirm}
        onCancel={transfer.cancel}
      />
    </>
  );
}
