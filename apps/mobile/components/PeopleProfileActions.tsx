import { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect, useRouter } from "expo-router";
import { View } from "react-native";
import { applyForCurrentSession, SessionChangedError, type SessionSnapshot } from "../lib/auth";
import { getActiveVaultIdSyncMaybe, getDb } from "../lib/db-tx";
import { getPersonProfile, type PersonProfile } from "../lib/friends-api";
import {
  addPrivateDiscoveredContact,
  getDiscoveredPersonIds,
  discoveredPersonId,
} from "../lib/people-connections";
import type { DiscoveredPerson } from "../lib/people-search";
import { TabApiError } from "../lib/tabs/errors";
import { useActiveVaultWriteCaps, useVaultPermission } from "../lib/use-vault-role";
import { useLedgerRefresh } from "../lib/ledger-events";
import { t } from "../lib/i18n";
import { useIsRTL } from "../lib/direction";
import { DiscoveredPersonDialog } from "./DiscoveredPersonDialog";
import { EmptyHint, NavRow, SectionHeader } from "./SettingsScreen";

type Snapshot = {
  scope: string;
  person: DiscoveredPerson;
  activity: PersonProfile["activity"];
  vaultName: string;
  localPersonId?: string;
  knownRelationship: boolean;
  canReceiveRequests: boolean;
};

/** Friendship itself never grants access. These actions keep the existing,
 * separate tally and whole-Kaata consent screens and their permission checks. */
export function PeopleProfileActions(props: {
  person: DiscoveredPerson;
  session: SessionSnapshot;
  isCurrent: () => boolean;
  onChanged?: () => void;
  disabled?: boolean;
  onOpenLedger?: (personId: string) => void;
}) {
  const router = useRouter();
  const rtl = useIsRTL();
  const [vaultId, setVaultId] = useState(getActiveVaultIdSyncMaybe);
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [customerError, setCustomerError] = useState<
    "peopleProfile.addPrivateFailed" | "peopleSearch.archived" | null
  >(null);
  const [dialog, setDialog] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const busy = useRef(false);
  const firstFocus = useRef(true);
  const mounted = useRef(true);
  const generation = useRef(0);
  const latestProps = useRef(props);
  latestProps.current = props;
  const scope = JSON.stringify([
    props.session.accountId,
    props.session.bindingVersion,
    props.person.account_id,
    vaultId,
  ]);
  const latestScope = useRef(scope);
  latestScope.current = scope;
  const latestVault = useRef(vaultId);
  latestVault.current = vaultId;
  const current = () =>
    mounted.current &&
    latestScope.current === scope &&
    getActiveVaultIdSyncMaybe() === vaultId &&
    latestProps.current.isCurrent() &&
    !latestProps.current.disabled;
  const caps = useActiveVaultWriteCaps(vaultId);
  const canInvite = useVaultPermission(
    vaultId ?? "",
    props.session.accountId,
    "vault.invite_member",
  );
  const permissions = useRef({ add: false, share: false, invite: false });
  permissions.current = {
    add: caps.resolved && caps.canAddPerson,
    share: caps.resolved && caps.canCreate && caps.canAmend,
    invite: caps.resolved && canInvite,
  };
  const refresh = useCallback(() => {
    setVaultId(getActiveVaultIdSyncMaybe());
    setRevision((value) => value + 1);
  }, []);
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) firstFocus.current = false;
      else refresh();
    }, [refresh]),
  );
  useLedgerRefresh(null, () => {
    // Preparing the explicitly confirmed contact emits ledger changes. Do not
    // tear down its consent dialog halfway through sending the invitation.
    if (!busy.current || getActiveVaultIdSyncMaybe() !== latestVault.current) refresh();
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, []);
  useEffect(() => {
    let alive = true;
    const run = ++generation.current;
    const valid = () => alive && run === generation.current && current();
    setSnapshot(null);
    setFailed(null);
    setCustomerError(null);
    setDialog(null);
    setActing(false);
    busy.current = false;
    if (!vaultId || !current()) return;
    void (async () => {
      const check = () => {
        if (!valid()) throw new Error("profile_scope_changed");
      };
      const profile = await getPersonProfile(
        props.person.account_id,
        props.session,
        vaultId,
        check,
      );
      check();
      const db = await getDb();
      const book = await db.getFirstAsync<{ name: string }>(
        "SELECT name FROM vaults WHERE id=? AND archived_at IS NULL",
        vaultId,
      );
      check();
      if (!book) throw new Error("no_active_vault");
      const identities = await getDiscoveredPersonIds(vaultId);
      check();
      const relationshipId =
        profile.person.existing_relationship_id ?? profile.activity?.existing_relationship_id;
      const localId =
        identities[profile.person.account_id] ??
        discoveredPersonId(vaultId, profile.person.account_id);
      const contact = await db.getFirstAsync<{ user_b_id: string }>(
        `SELECT user_b_id FROM relationships WHERE vault_id=? AND archived_at IS NULL
         AND ${relationshipId ? "id" : "user_b_id"}=?`,
        vaultId,
        relationshipId ?? localId,
      );
      await applyForCurrentSession(props.session, async () => {
        if (valid())
          setSnapshot({
            scope,
            person: profile.person,
            activity: profile.activity,
            vaultName: book.name,
            localPersonId: contact?.user_b_id,
            knownRelationship: !!relationshipId,
            canReceiveRequests: profile.can_receive_requests === true,
          });
      });
    })().catch((error) => {
      if (valid()) {
        setFailed(scope);
        if (error instanceof SessionChangedError) props.onChanged?.();
      }
    });
    return () => {
      alive = false;
    };
  }, [scope, revision, props.disabled]);

  const shown = snapshot?.scope === scope && current() ? snapshot : null;
  const active = shown?.activity?.shared_tally === "active";
  const pending = shown?.activity?.shared_tally === "pending";
  const declined = shown?.activity?.shared_tally === "declined";
  const shared = active || declined || pending;
  const opensLedger = !!shown?.localPersonId;
  const waitingForCustomer = !opensLedger && (shared || shown?.knownRelationship);
  const memberRole = shown?.activity?.kaata_invitation_role;
  const activeMemberRole = shown?.activity?.kaata_member_role;
  const ready = !!shown && !!vaultId && current() && !acting && dialog !== scope;
  const canOpenCustomer =
    ready && (opensLedger || (!waitingForCustomer && permissions.current.add));
  const canShare =
    ready &&
    !shared &&
    !waitingForCustomer &&
    permissions.current.share &&
    shown.canReceiveRequests;
  const canAddMember =
    ready && !activeMemberRole && permissions.current.invite && shown.canReceiveRequests;

  function openCustomer(id: string) {
    if (props.onOpenLedger) props.onOpenLedger(id);
    else router.push({ pathname: "/person/[id]", params: { id } });
  }

  async function act(kind: "customer" | "share" | "member") {
    const allowed =
      kind === "customer" ? canOpenCustomer : kind === "share" ? canShare : canAddMember;
    if (busy.current || !current() || !shown || !vaultId || !allowed) return;
    const run = generation.current;
    let opened = false;
    busy.current = true;
    setActing(true);
    setCustomerError(null);
    try {
      await applyForCurrentSession(props.session, async () => {});
      const activeAttempt = () => current() && generation.current === run;
      if (!activeAttempt()) return;
      if (kind === "member") {
        if (!permissions.current.invite) return;
        router.dismissTo({
          pathname: "/vault/invite",
          params: { profileAccountId: props.person.account_id },
        });
      } else if (kind === "share") {
        if (!permissions.current.share) return;
        setDialog(scope);
      } else {
        const canSave = () => activeAttempt() && permissions.current.add;
        if (!shown.localPersonId && !canSave()) return;
        const id =
          shown.localPersonId ??
          (await addPrivateDiscoveredContact(shown.person, props.session, vaultId, canSave));
        if (!activeAttempt()) return;
        if (!shown.localPersonId) setSnapshot({ ...shown, localPersonId: id });
        openCustomer(id);
      }
      opened = true;
    } catch (error) {
      if (current() && generation.current === run) {
        if (kind === "customer") {
          setCustomerError(
            error instanceof TabApiError && error.code === "contact_archived"
              ? "peopleSearch.archived"
              : "peopleProfile.addPrivateFailed",
          );
        } else setFailed(scope);
        if (error instanceof SessionChangedError) props.onChanged?.();
      }
    } finally {
      // Keep same-frame navigation/dialog taps serialized until close/refocus.
      if (!opened && generation.current === run) busy.current = false;
      if (mounted.current && generation.current === run) setActing(false);
    }
  }

  return (
    <View>
      <SectionHeader label={t("peopleProfile.actions")} trailing={shown?.vaultName} isRTL={rtl} />
      {!vaultId ? <EmptyHint label={t("peopleProfile.noKaata")} isRTL={rtl} /> : null}
      {failed === scope ? (
        <NavRow
          icon="refresh-outline"
          label={t("peopleProfile.actionsFailed")}
          onPress={refresh}
          isRTL={rtl}
        />
      ) : null}
      <NavRow
        icon="book-outline"
        label={t(
          pending && waitingForCustomer
            ? "peopleProfile.tallyPending"
            : opensLedger
              ? "peopleProfile.openTally"
              : "peopleProfile.addPrivateCustomer",
        )}
        hint={
          customerError
            ? t(customerError)
            : pending
              ? t(
                  opensLedger && permissions.current.share
                    ? "peopleProfile.managePendingHint"
                    : "peopleProfile.tallyPendingHint",
                )
              : waitingForCustomer
                ? t("peopleProfile.tallySyncHint")
                : declined
                  ? t("peopleProfile.tallyDeclinedHint")
                  : shown
                    ? t(
                        opensLedger
                          ? "peopleProfile.openTallyHint"
                          : permissions.current.add
                            ? "peopleProfile.addPrivateHint"
                            : "peopleProfile.actionUnavailable",
                        { kaata: shown.vaultName },
                      )
                    : undefined
        }
        onPress={() => void act("customer")}
        labelLines={2}
        emphasis={canOpenCustomer}
        hintLines={0}
        disabled={!canOpenCustomer}
        isRTL={rtl}
      />
      {!shared && !waitingForCustomer ? (
        <NavRow
          icon="link-outline"
          label={t("peopleProfile.shareTally")}
          hint={
            shown
              ? !shown.canReceiveRequests
                ? t("peopleProfile.friendRequired")
                : t(
                    permissions.current.share
                      ? "peopleProfile.shareTallyHint"
                      : "peopleProfile.actionUnavailable",
                    { kaata: shown.vaultName },
                  )
              : undefined
          }
          onPress={() => void act("share")}
          labelLines={2}
          hintLines={0}
          disabled={!canShare}
          isRTL={rtl}
        />
      ) : null}
      <NavRow
        icon="person-add-outline"
        label={t(
          activeMemberRole
            ? "invite.people.alreadyMember"
            : memberRole
              ? "peopleProfile.memberPending"
              : "peopleProfile.inviteMember",
        )}
        hint={
          shown
            ? activeMemberRole
              ? t("peopleProfile.memberActiveHint", {
                  role: t(`vaultSettings.role.${activeMemberRole}`),
                  kaata: shown.vaultName,
                })
              : memberRole
                ? t(
                    canAddMember
                      ? "peopleProfile.memberManageHint"
                      : "peopleProfile.memberPendingHint",
                    {
                      role: t(`invite.role.${memberRole}`),
                      kaata: shown.vaultName,
                    },
                  )
                : !shown.canReceiveRequests
                  ? t("peopleProfile.friendRequired")
                  : t(
                      permissions.current.invite
                        ? "peopleProfile.inviteMemberHint"
                        : "peopleProfile.actionUnavailable",
                      { kaata: shown.vaultName },
                    )
            : undefined
        }
        onPress={() => void act("member")}
        labelLines={2}
        emphasis={canAddMember}
        hintLines={0}
        disabled={!canAddMember}
        isRTL={rtl}
        isLast
      />
      {dialog === scope && shown && current() ? (
        <DiscoveredPersonDialog
          person={shown.person}
          expectedSession={props.session}
          expectedVaultId={vaultId!}
          isCurrent={() => current() && permissions.current.share}
          onDismiss={() => {
            if (current()) {
              setDialog(null);
              busy.current = false;
            }
          }}
          onUnavailable={() => {
            if (current()) setFailed(scope);
          }}
          onAdded={(id) => {
            if (current()) openCustomer(id);
          }}
          onDelivered={(id) => {
            if (!current()) return;
            setSnapshot({
              ...shown,
              localPersonId: id,
              activity: { ...shown.activity, shared_tally: "pending" },
            });
            props.onChanged?.();
          }}
        />
      ) : null}
    </View>
  );
}
