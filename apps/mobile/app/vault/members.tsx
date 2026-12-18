// Vault members — Phase 8 (offline-first member management).
//
// Reads from vault_members_mirror (the local cache that sync keeps fresh via
// vault_member_added / role_changed / removed events). Pending invites
// come from pending_invitations (migration 009). Current names and emails
// refresh from the authorized vault listing on focus, resume and while visible;
// their separate, viewer-scoped cache leaves membership history unchanged.
//
// Owners can change membership offline. Admins manage lower-ranked staff
// through the server; individual credit permissions always save online.
//
// Membership actions:
//   - Add member         → routes to vault/invite (online invite link). The
//                          in-person QR pair (vault/pair) is PARKED with the
//                          rest of the offline mesh — see the parked row below;
//                          re-add it when mesh ships again.
//   - Send invite link   → routes to vault/invite (online-only; cross-acct)
//   - Change role        → appendVaultMemberRoleChanged event
//   - Remove member      → appendVaultMemberRemoved event
//   - Transfer ownership → atomic local transfer or server-authorized transfer
//
// Self-row is non-interactive; last-owner protection enforced at sheet build.

import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  AppState,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { BottomSheet, type SheetAction } from "../../components/BottomSheet";
import { OptionSheet } from "../../components/OptionSheet";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ScreenLoading } from "../../components/ScreenLoading";
import {
  EmptyHint,
  NavRow,
  ScreenHeader,
  SectionGap,
  SectionHeader,
} from "../../components/SettingsScreen";
import { queuePendingToast, useToast } from "../../components/Toast";
import {
  applyForCurrentSession,
  applyForUnchangedLocalSession,
  captureCurrentSession,
  type SessionSnapshot,
} from "../../lib/auth";
import { colors } from "../../lib/colors";
import { usePrimary } from "../../lib/primary-theme";
import { customRoleText } from "../../lib/custom-role-copy";
import { featureAccessCopy } from "../../lib/feature-access-copy";
import {
  inventoryAccessChoices,
  parseInventoryAccess,
  type InventoryAccess,
} from "../../lib/inventory-access";
import {
  getActiveVaultId,
  getActiveVaultIdSyncMaybe,
  getDb,
  getSessionAccountIdSync,
  onAccountIdentityChanged,
} from "../../lib/db-tx";
import { getAppMeta, getLocalSelf } from "../../lib/db";
import { rowDir, textDir, trackingSafe, useIsRTL } from "../../lib/direction";
import { fonts } from "../../lib/fonts";
import { getLocale, t } from "../../lib/i18n";
import { transactionCopy } from "../../lib/transaction-copy";
import {
  memberIdentityName,
  refreshMemberProfiles,
  type MemberRosterSnapshot,
} from "../../lib/member-profiles";
import {
  completeMemberReadmission,
  listMemberReadmissions,
  type MemberReadmission,
} from "../../lib/member-readmission";
import {
  MemberCreditPermissionError,
  readMemberCreditPermission,
  refreshMemberCreditPermissions,
  saveMemberCreditPermission,
  type MemberCreditPermission,
} from "../../lib/member-credit-permissions";
import { onLedgerApplied, useLedgerRefresh } from "../../lib/ledger-events";
import { radius } from "../../lib/tokens";
import { useVaultPermission, useVaultRole } from "../../lib/use-vault-role";
import { parseVaultRole, VAULT_ROLE_RANK } from "../../lib/vault-roles";
import { subscribePresence, isPeerOnline } from "../../lib/mesh/presence";
import {
  fetchPendingInvitations,
  listVaults,
  saveInventoryAccess,
  saveTransactionPermission,
} from "../../lib/vault-api";
import { appendVaultMemberRemoved, appendVaultMemberRoleChanged } from "../../lib/event-log";
import { transferVaultOwnership } from "../../lib/vault-router";
import type { VaultRole } from "../../lib/events";

type MemberRow = {
  account_id: string;
  role: VaultRole;
  accepted_at: number | null;
  revoked_at: number | null;
  display_name: string | null;
  profile_name: string | null;
  has_profile: number;
  email: string | null;
};

type ScopedMemberTarget = { member: MemberRow; vaultId: string; identity: string };

type PendingInviteRow = {
  invite_token: string;
  invite_email: string;
  role: VaultRole;
  expires_at: number;
};

type TransferRequest = {
  id: number;
  vaultId: string;
  accountId: string | null;
  target: MemberRow;
  session: Promise<SessionSnapshot | null>;
};

type ReadmissionView = {
  vaultId: string;
  identity: string;
  session: SessionSnapshot;
  rows: MemberReadmission[];
  failed: boolean;
};
type ReadmissionTarget = ReadmissionView & { request: MemberReadmission };

// ConfirmDialog fades out in 140 ms. Begin the transfer after its closed
// render has committed, with room for native Modal dismissal before any pop.
const TRANSFER_CONFIRM_EXIT_MS = 300;

/** Member avatar + the presence dot pinned to its corner. Both are circles,
 *  so their radii are size/2 rather than literals that can drift from the
 *  diameter (lib/tokens rule 3). */
const AVATAR_SIZE = 44;
const PRESENCE_DOT_SIZE = 12;

export default function VaultMembersScreen() {
  const router = useRouter();
  const isRTL = useIsRTL();
  const toast = useToast();
  const params = useLocalSearchParams<{ action?: string }>();
  const identityRevision = useRef(0);
  const subscribeIdentity = useCallback(
    (notify: () => void) =>
      onAccountIdentityChanged(() => {
        identityRevision.current++;
        notify();
      }),
    [],
  );
  const readIdentity = useCallback(
    () => `${identityRevision.current}:${getSessionAccountIdSync() ?? ""}`,
    [],
  );
  const identity = useSyncExternalStore(subscribeIdentity, readIdentity, readIdentity);

  const [vaultId, setVaultId] = useState<string>("");
  const [accountId, setAccountId] = useState<string | null>(null);
  // Local-self display name. For local-CA mode the `users` table doesn't
  // have a row matching the synthesized account_id (`local:R%...`), so the
  // existing LEFT JOIN returns NULL display_name and the UI fell back to
  // the raw account_id. Use this self-name for the self row regardless.
  const [selfName, setSelfName] = useState<string | null>(null);
  // Local-CA self account id. In local-only mode getAppMeta("account_id")
  // is null, so the standard `m.account_id === accountId` self-detection
  // never matches — every row falls into the "unknown peer" branch and
  // the user's own row shows the generic role label instead of their
  // name. Computing buildLocalAccountId(devicePubkey) lets us match the
  // mirror row that's actually self. A LIST because a device whose signing
  // key was rotated (lib/mesh/device-key.ts) still owns the row keyed by its
  // retired key's sentinel.
  const [localSelfAccountIds, setLocalSelfAccountIds] = useState<string[]>([]);
  const [members, setMembers] = useState<MemberRow[]>([]);
  // A REST acceptance may reach the host before its witnessed admission.
  // Keep that evidence in memory only; it must never grant local authority.
  const [serverRoster, setServerRoster] = useState<
    (MemberRosterSnapshot & { identity: string }) | null
  >(null);
  const [rosterExclusions, setRosterExclusions] = useState<{
    vaultId: string;
    identity: string;
    accountIds: string[];
  } | null>(null);
  // account_ids whose device is reachable over the mesh right now (presence).
  const [onlineAccounts, setOnlineAccounts] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<PendingInviteRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [storedSheetTarget, setSheetTarget] = useState<ScopedMemberTarget | null>(null);
  const [storedRevokeTarget, setRevokeTarget] = useState<ScopedMemberTarget | null>(null);
  const sheetTarget =
    storedSheetTarget?.vaultId === vaultId && storedSheetTarget.identity === identity
      ? storedSheetTarget.member
      : null;
  const revokeTarget =
    storedRevokeTarget?.vaultId === vaultId && storedRevokeTarget.identity === identity
      ? storedRevokeTarget.member
      : null;
  const [transferTarget, setTransferTarget] = useState<MemberRow | null>(null);
  const [transferRequest, setTransferRequest] = useState<TransferRequest | null>(null);
  const transferPending = useRef(false);
  const transferRequestRef = useRef(0);
  const transferScopeRef = useRef({ vaultId, accountId });
  transferScopeRef.current = { vaultId, accountId };
  const [creditEditor, setCreditEditor] = useState<{
    member: MemberRow;
    vaultId: string;
    session: SessionSnapshot;
    value: MemberCreditPermission;
  } | null>(null);
  const [creditPermissionBusy, setCreditPermissionBusy] = useState(false);
  const creditPermissionPending = useRef(false);
  const creditEditRequest = useRef(0);
  const trans = transactionCopy[getLocale()];
  const access = featureAccessCopy[getLocale()];
  const [transactionEditor, setTransactionEditor] = useState<{
    member: MemberRow;
    session: SessionSnapshot;
    vaultId: string;
    allowed: boolean;
  } | null>(null);
  const transactionPending = useRef(false);
  const [transactionBusy, setTransactionBusy] = useState(false);
  const transactionRequest = useRef(0);
  const [inventoryEditor, setInventoryEditor] = useState<{
    member: MemberRow;
    role: VaultRole;
    session: SessionSnapshot;
    vaultId: string;
    mode: InventoryAccess;
  } | null>(null);
  const inventoryPending = useRef(false);
  const [inventoryBusy, setInventoryBusy] = useState(false);
  const inventoryRequest = useRef(0);
  const focusedRef = useRef(false);
  const loadRequestRef = useRef(0);
  const authorizationRequestRef = useRef(0);
  const rosterRequestRef = useRef(0);
  const [readmissions, setReadmissions] = useState<ReadmissionView | null>(null);
  const [readmissionTarget, setReadmissionTarget] = useState<ReadmissionTarget | null>(null);
  const [readmissionBusy, setReadmissionBusy] = useState(false);
  const readmissionRequestRef = useRef(0);
  const readmissionPending = useRef(false);
  const readmissionViewRef = useRef(readmissions);
  readmissionViewRef.current = readmissions;
  const readmissionTargetRef = useRef(readmissionTarget);
  readmissionTargetRef.current = readmissionTarget;

  const role: VaultRole = useVaultRole(vaultId, accountId);
  const isOwner = role === "owner";
  // Roles v2 Phase B: managers manage members too, strictly below manager
  // rank — and their mutations go through REST (server-arbitrated), not
  // offline chain events, per docs/roles-v2-design.md's Phase B blocker:
  // an offline manager acting on a stale view of the target's role would
  // author events the server refuses (permanent local divergence). Owners
  // keep the offline event path unchanged.
  const isManager = role === "manager";
  const invitePermission = useVaultPermission(vaultId, accountId, "vault.invite_member");
  const memberPermission = useVaultPermission(vaultId, accountId, "vault.change_member_role");
  const creditPermission = useVaultPermission(vaultId, accountId, "credit.configure");
  const canInvite = (isOwner || isManager) && invitePermission;
  const canManageMembers = (isOwner || isManager) && memberPermission;
  const canManageCredit = (isOwner || isManager) && creditPermission;
  const canCustomizeRoles = isOwner && !!getSessionAccountIdSync();
  const memberActionScope = {
    vaultId,
    identity,
    members: canManageMembers,
    invites: canInvite,
    credit: canManageCredit,
    custom: canCustomizeRoles,
  };
  const memberActionScopeRef = useRef(memberActionScope);
  memberActionScopeRef.current = memberActionScope;
  const ownerScopeRef = useRef({ vaultId, accountId, isOwner });
  ownerScopeRef.current = { vaultId, accountId, isOwner };
  const readmissionCurrent = useCallback(
    (scope: { vaultId: string; identity: string; session: SessionSnapshot }) =>
      focusedRef.current &&
      AppState.currentState === "active" &&
      ownerScopeRef.current.isOwner &&
      ownerScopeRef.current.vaultId === scope.vaultId &&
      ownerScopeRef.current.accountId === scope.session.accountId &&
      !!scope.session.accountId &&
      getSessionAccountIdSync() === scope.session.accountId &&
      getActiveVaultIdSyncMaybe() === scope.vaultId &&
      readIdentity() === scope.identity,
    [],
  );

  const refreshReadmissions = useCallback(async (scope: string) => {
    const owner = ownerScopeRef.current;
    if (
      readmissionPending.current ||
      !owner.isOwner ||
      owner.vaultId !== scope ||
      !owner.accountId ||
      getSessionAccountIdSync() !== owner.accountId ||
      !focusedRef.current ||
      AppState.currentState !== "active"
    )
      return;
    const startIdentity = readIdentity();
    const request = ++readmissionRequestRef.current;
    let view: ReadmissionView | null = null;
    try {
      const session = await captureCurrentSession();
      view = { vaultId: scope, identity: startIdentity, session, rows: [], failed: false };
      if (!session.jwt || !readmissionCurrent(view) || request !== readmissionRequestRef.current)
        return;
      const rows = await listMemberReadmissions(scope, session);
      const loaded = { ...view, rows };
      await applyForCurrentSession(session, async () => {
        if (readmissionCurrent(loaded) && request === readmissionRequestRef.current) {
          setReadmissions(loaded);
          // A changed grant must be reviewed again, but an unchanged poll must
          // not dismiss a confirmation the owner is reading.
          setReadmissionTarget((target) => {
            if (!target) return null;
            const next = rows.find((row) => row.invite_id === target.request.invite_id);
            return next &&
              next.account_id === target.request.account_id &&
              next.role === target.request.role &&
              next.device_id === target.request.device_id &&
              next.device_pubkey === target.request.device_pubkey
              ? { ...loaded, request: next }
              : null;
          });
        }
      });
    } catch {
      if (view) {
        const failed = { ...view, failed: true };
        await applyForCurrentSession(view.session, async () => {
          if (readmissionCurrent(failed) && request === readmissionRequestRef.current) {
            setReadmissions(failed);
            setReadmissionTarget(null);
          }
        }).catch(() => undefined);
      }
    }
  }, []);

  useEffect(() => {
    ++readmissionRequestRef.current;
    setReadmissions(null);
    setReadmissionTarget(null);
    if (isOwner && vaultId) void refreshReadmissions(vaultId);
  }, [vaultId, accountId, identity, isOwner, refreshReadmissions]);

  // Whose list is on screen: a return to this screen keeps it while it
  // refreshes, unless the kaata changed meanwhile.
  const listedScope = useRef<string | null>(null);
  const loadAll = useCallback(async () => {
    const request = ++loadRequestRef.current;
    const startIdentity = readIdentity();
    const activeVaultId = await getActiveVaultId();
    if (!activeVaultId) {
      if (!focusedRef.current || request !== loadRequestRef.current) return;
      toast.push(t("members.toast.noActive"), "error");
      router.back();
      return;
    }
    const accId = await getAppMeta("account_id");
    let ownName: string | null = null;
    let ownLocalIds: string[] = [];

    // Lookup self's display name + local-CA self account id (see state
    // comments above for why both are needed).
    try {
      // Mythos Issue 1 Fix 3: WARM the device-key cache before reading the
      // pubkey. getDevicePubkey() returns only the in-memory cache; on a
      // cold mount it's null, so localSelfAccountId stayed null, the self
      // row failed its isSelf match, and the owner's own row rendered the
      // "Owner" role label instead of their name. ensureDeviceKey()
      // populates the cache (idempotent, cheap on the warm path).
      const deviceKeyMod = await import("../../lib/mesh/device-key");
      // Best-effort warm-up only: readOwnDevicePubkeys below answers from the
      // app_meta mirror even when the key cannot be made ready right now, so
      // a keychain hiccup must not drop the self match.
      await deviceKeyMod.ensureDeviceKey().catch(() => undefined);
      const [self, accountIdMod] = await Promise.all([
        getLocalSelf(),
        import("../../lib/trust/account-id"),
      ]);
      ownName = self?.name ?? null;
      const { current, retired } = await deviceKeyMod.readOwnDevicePubkeys();
      const ids: string[] = [];
      for (const pub of [current, ...retired]) {
        if (!pub) continue;
        try {
          ids.push(accountIdMod.buildLocalAccountId(pub));
        } catch {
          /* skip an unusable entry */
        }
      }
      ownLocalIds = ids;
    } catch {
      ownName = null;
    }

    const db = await getDb();
    // The caller's account plus its pre-sign-in local ids, as one JSON array.
    const callerIds = [accId, ...ownLocalIds].filter((id): id is string => !!id);
    const rows = await db.getAllAsync<MemberRow>(
      // Current authorized profiles override admission-time identity, including
      // an explicit empty name. Local-only peers keep their signed fallback.
      // Recheck both memberships before exposing any cached profile email.
      `SELECT vmm.account_id   AS account_id,
              vmm.role         AS role,
              vmm.accepted_at  AS accepted_at,
              vmm.revoked_at   AS revoked_at,
              CASE WHEN p.account_id IS NOT NULL THEN p.display_name
                   ELSE COALESCE(vmm.display_name, u.display_name) END AS display_name,
              p.display_name   AS profile_name,
              CASE WHEN p.account_id IS NULL THEN 0 ELSE 1 END AS has_profile,
              p.email          AS email
         FROM vault_members_mirror vmm
         LEFT JOIN users u ON u.account_id = vmm.account_id
         LEFT JOIN vault_member_profiles p
           ON p.vault_id = vmm.vault_id AND p.account_id = vmm.account_id
          AND p.viewer_account_id = ?
          AND vmm.accepted_at IS NOT NULL
          -- The caller's own row may still carry a pre-sign-in local: id.
          AND EXISTS (
            SELECT 1 FROM vault_members_mirror caller
             WHERE caller.vault_id = vmm.vault_id
               AND caller.account_id IN (SELECT value FROM json_each(?))
               AND caller.accepted_at IS NOT NULL AND caller.revoked_at IS NULL
          )
        WHERE vmm.vault_id = ?
          AND vmm.revoked_at IS NULL
        ORDER BY
          CASE vmm.role
            WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 WHEN 'editor' THEN 2
            WHEN 'clerk' THEN 3 ELSE 4 END,
          vmm.accepted_at ASC`,
      accId,
      JSON.stringify(callerIds),
      activeVaultId,
    );

    const inv = await db.getAllAsync<PendingInviteRow>(
      `SELECT token            AS invite_token,
              invited_by_email AS invite_email,
              role,
              expires_at
         FROM pending_invitations
        WHERE vault_id = ? AND declined_at IS NULL
        ORDER BY invited_at DESC`,
      activeVaultId,
    );
    const revoked = await db.getAllAsync<{ account_id: string }>(
      "SELECT account_id FROM vault_members_mirror WHERE vault_id = ? AND revoked_at IS NOT NULL",
      activeVaultId,
    );
    // An old load must not repaint a new account/vault, or a covered screen.
    const [currentVault, currentAccount] = await Promise.all([
      getActiveVaultId(),
      getAppMeta("account_id"),
    ]);
    if (
      !focusedRef.current ||
      request !== loadRequestRef.current ||
      currentVault !== activeVaultId ||
      currentAccount !== accId ||
      readIdentity() !== startIdentity
    )
      return;
    setVaultId(activeVaultId);
    setAccountId(accId);
    setSelfName(ownName);
    setLocalSelfAccountIds(ownLocalIds);
    listedScope.current = activeVaultId;
    setMembers(rows);
    setRosterExclusions({
      vaultId: activeVaultId,
      identity: startIdentity,
      accountIds: revoked.map((row) => row.account_id),
    });
    setPending(inv);
  }, [router, toast, identity]);

  const refreshProfiles = useCallback(async (scope: string) => {
    const startIdentity = readIdentity();
    const request = ++rosterRequestRef.current;
    await refreshMemberProfiles(scope, (snapshot) => {
      if (
        !snapshot.viewerAccountId ||
        !focusedRef.current ||
        readIdentity() !== startIdentity ||
        getSessionAccountIdSync() !== snapshot.viewerAccountId ||
        getActiveVaultIdSyncMaybe() !== scope ||
        request !== rosterRequestRef.current
      )
        return;
      setServerRoster({ ...snapshot, identity: startIdentity });
    });
  }, []);

  // Invalidate pending reads synchronously at commit, before an older query can
  // repaint cached emails after membership changed. A small membership-only
  // read removes unauthorized overlays promptly; ordinary tallies leave current
  // names/emails in place while the coalesced full reload catches up.
  useEffect(() => {
    let cancelled = false;
    let running = false;
    let queued = false;
    const checkAuthorization = async () => {
      if (running) {
        queued = true;
        return;
      }
      running = true;
      const request = authorizationRequestRef.current;
      const scope = vaultId;
      try {
        const session = await captureCurrentSession();
        if (!scope || !session.jwt || session.accountId !== accountId) return;
        await applyForCurrentSession(session, async () => {
          const current = () =>
            !cancelled &&
            focusedRef.current &&
            request === authorizationRequestRef.current &&
            getActiveVaultIdSyncMaybe() === scope;
          if (!current()) return;
          const db = await getDb();
          const authority = await db.getAllAsync<{
            account_id: string;
            accepted_at: number | null;
            revoked_at: number | null;
          }>(
            `SELECT account_id, accepted_at, revoked_at FROM vault_members_mirror WHERE vault_id = ?`,
            scope,
          );
          if (!current()) return;
          setRosterExclusions({
            vaultId: scope,
            identity: readIdentity(),
            accountIds: authority
              .filter((member) => member.revoked_at != null)
              .map((member) => member.account_id),
          });
          const accepted = new Set(
            authority
              .filter((member) => member.accepted_at != null && member.revoked_at == null)
              .map((member) => member.account_id),
          );
          const callerAccepted = accepted.has(session.accountId!);
          const sanitize = (member: MemberRow | null): MemberRow | null => {
            if (
              !member ||
              (callerAccepted && accepted.has(member.account_id)) ||
              (!member.email && !member.has_profile)
            )
              return member;
            return { ...member, email: null, has_profile: 0, profile_name: null };
          };
          setMembers((members) => {
            const next = members.map((member) => sanitize(member)!);
            return next.some((member, index) => member !== members[index]) ? next : members;
          });
          const sanitizeTarget = (target: ScopedMemberTarget | null): ScopedMemberTarget | null => {
            if (!target) return null;
            const member = sanitize(target.member)!;
            return member === target.member ? target : { ...target, member };
          };
          setSheetTarget(sanitizeTarget);
          setRevokeTarget(sanitizeTarget);
          setTransferTarget(sanitize);
        });
      } catch (err) {
        if (__DEV__) console.warn("[vault/members] authorization refresh failed", err);
      } finally {
        running = false;
        if (queued && !cancelled && focusedRef.current) {
          queued = false;
          void checkAuthorization();
        }
      }
    };
    const unsub = onLedgerApplied((changedVault) => {
      if (!focusedRef.current || (vaultId && changedVault !== vaultId)) return;
      loadRequestRef.current++;
      authorizationRequestRef.current++;
      void checkAuthorization();
    });
    return () => {
      cancelled = true;
      authorizationRequestRef.current++;
      unsub();
    };
  }, [vaultId, accountId]);

  // Identity queries recheck both current memberships on every load.
  useLedgerRefresh(vaultId || null, () => {
    if (!focusedRef.current) return;
    void loadAll().catch((err) => console.warn("[vault/members] member reload failed", err));
  });

  // Presence: map online device_ids → account_ids via the device registry so the
  // members list can show a "reachable now" dot. Recomputed on every mesh sync
  // (subscribePresence) and on an interval (to age peers OUT of the window).
  const refreshPresence = useCallback(async () => {
    try {
      const activeVaultId = await getActiveVaultId();
      if (!activeVaultId) {
        setOnlineAccounts(new Set());
        return;
      }
      const db = await getDb();
      const devices = await db.getAllAsync<{ account_id: string; device_id: string }>(
        `SELECT account_id, device_id FROM vault_device_registry
          WHERE vault_id = ? AND removed_at_ms IS NULL`,
        activeVaultId,
      );
      const now = Date.now();
      const online = new Set<string>();
      for (const d of devices) {
        if (d.account_id && d.device_id && isPeerOnline(d.device_id, now)) {
          online.add(d.account_id);
        }
      }
      setOnlineAccounts(online);
    } catch (err) {
      if (__DEV__) console.warn("[vault/members] presence refresh failed", err);
    }
  }, []);

  useEffect(() => {
    void refreshPresence();
    const unsub = subscribePresence(() => void refreshPresence());
    const interval = setInterval(() => void refreshPresence(), 15_000);
    return () => {
      unsub();
      clearInterval(interval);
    };
  }, [refreshPresence]);

  // Re-runs on every focus, not just mount: a member added via vault/pair
  // or an invite sent via vault/invite lands in the mirror while this
  // screen sits beneath them on the stack — popping back must re-query.
  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      if (!readmissionPending.current) setReadmissionBusy(false);
      // Returning used to blank the list to a full-screen spinner and could
      // flash "No members" (audit #19). Only another kaata's list is cleared.
      if (listedScope.current !== getActiveVaultIdSyncMaybe()) {
        listedScope.current = null;
        setMembers([]);
        setLoaded(false);
      }
      let running = false;
      let queued = false;
      let cancelled = false;
      const refresh = async () => {
        if (cancelled || !focusedRef.current || AppState.currentState !== "active") return;
        if (running) {
          queued = true;
          return;
        }
        running = true;
        try {
          await loadAll();
          if (!cancelled && focusedRef.current) setLoaded(true);
          const activeVaultId = await getActiveVaultId();
          if (!activeVaultId || cancelled || !focusedRef.current) return;
          try {
            await refreshProfiles(activeVaultId);
          } catch (err) {
            if (__DEV__) console.warn("[vault/members] profile refresh failed", err);
          }
          await refreshMemberCreditPermissions(activeVaultId).catch(() => undefined);
          await refreshReadmissions(activeVaultId);
          // Also reload after a refusal: that clears cached profile email.
          if (!cancelled && focusedRef.current) await loadAll();
        } catch (err) {
          if (cancelled || !focusedRef.current) return;
          console.warn("[vault/members] load failed", err);
          toast.push(t("members.toast.loadFailed"), "error");
        } finally {
          if (!cancelled && focusedRef.current) setLoaded(true);
          running = false;
          if (queued) {
            queued = false;
            void refresh();
          }
        }
      };
      void refresh();
      const app = AppState.addEventListener("change", (state) => {
        if (state === "active") void refresh();
      });
      const timer = setInterval(() => void refresh(), 30_000);
      return () => {
        cancelled = true;
        focusedRef.current = false;
        ++loadRequestRef.current;
        ++authorizationRequestRef.current;
        ++rosterRequestRef.current;
        ++readmissionRequestRef.current;
        ++creditEditRequest.current;
        ++transactionRequest.current;
        setTransactionEditor(null);
        setTransactionBusy(false);
        ++inventoryRequest.current;
        setInventoryEditor(null);
        setInventoryBusy(false);
        ++transferRequestRef.current;
        transferPending.current = false;
        setTransferTarget(null);
        setTransferRequest(null);
        setCreditEditor(null);
        readmissionTargetRef.current = null;
        setReadmissionTarget(null);
        app.remove();
        clearInterval(timer);
      };
    }, [loadAll, toast]),
  );

  const transferModeHint = params.action === "transfer";

  async function onRefresh() {
    setRefreshing(true);
    let failed = false;
    try {
      // The network fetch gets its own guard: it throws for offline AND
      // local-CA (no JWT) users, and an unguarded throw here used to skip
      // loadAll entirely — pull-to-refresh spun and changed nothing even
      // when the local mirror had new rows.
      try {
        await fetchPendingInvitations();
      } catch (err) {
        failed = true;
        console.warn("[vault/members] invite fetch failed", err);
      }
      // Mutable profiles ride the vault listing into a separate cache; signed
      // membership names and role history remain unchanged. A network failure
      // keeps the last authorized data; refused access clears it.
      try {
        const activeVaultId = await getActiveVaultId();
        if (activeVaultId) {
          await refreshProfiles(activeVaultId);
          await refreshMemberCreditPermissions(activeVaultId);
          await refreshReadmissions(activeVaultId);
        }
      } catch (err) {
        console.warn("[vault/members] profile refresh failed", err);
      }
      await loadAll();
    } catch (err) {
      failed = true;
      console.warn("[vault/members] refresh failed", err);
    } finally {
      setRefreshing(false);
    }
    // Silent refresh failures are indistinguishable from "nothing new".
    if (failed) toast.push(t("common.refreshFailed"), "info");
  }

  function currentMemberAction(action: "members" | "invites" | "credit" | "custom") {
    const latest = memberActionScopeRef.current;
    return (
      focusedRef.current &&
      latest[action] &&
      latest.identity === identity &&
      latest.vaultId === vaultId &&
      getActiveVaultIdSyncMaybe() === vaultId
    );
  }

  function openCustomRoles(memberId?: string) {
    if (!currentMemberAction("custom")) return;
    router.push({
      pathname: "/vault/custom-roles",
      params: { vaultId, ...(memberId ? { memberId } : {}) },
    });
  }

  function canOpenMemberSheet(m: MemberRow) {
    if (transferPending.current || transferRequest !== null) return false;
    if (!isOwner && !canManageMembers && !canManageCredit) return false;
    if (m.account_id === accountId || localSelfAccountIds.includes(m.account_id)) return false;
    // Manager cap: owners and peer managers are out of a manager's reach.
    return isOwner || (isManager && VAULT_ROLE_RANK[m.role] < VAULT_ROLE_RANK.manager);
  }

  function openMemberSheet(m: MemberRow) {
    if (canOpenMemberSheet(m)) setSheetTarget({ member: m, vaultId, identity });
  }

  function openReadmission(request: MemberReadmission) {
    const view = readmissionViewRef.current;
    if (
      !view ||
      view.failed ||
      readmissionPending.current ||
      transferPending.current ||
      !readmissionCurrent(view) ||
      !view.rows.includes(request)
    )
      return;
    const target = { ...view, request };
    readmissionTargetRef.current = target;
    setReadmissionTarget(target);
  }

  async function restoreMember(target: ReadmissionTarget | null) {
    if (
      !target ||
      readmissionTargetRef.current !== target ||
      readmissionPending.current ||
      !readmissionCurrent(target)
    )
      return;
    readmissionPending.current = true;
    setReadmissionBusy(true);
    ++readmissionRequestRef.current;
    readmissionTargetRef.current = null;
    setReadmissionTarget(null);
    const beforeDispatch = () => {
      if (!readmissionCurrent(target)) throw new Error("Member readmission screen changed");
    };
    try {
      await completeMemberReadmission(
        target.vaultId,
        target.request,
        target.session,
        beforeDispatch,
      );
      await applyForCurrentSession(target.session, async () => {
        if (readmissionCurrent(target)) {
          setReadmissions(null);
          toast.push(
            t("members.rejoin.saved", {
              name: target.request.name || t("members.nameUnavailable"),
            }),
            "success",
          );
        }
      });
    } catch {
      await applyForCurrentSession(target.session, async () => {
        if (readmissionCurrent(target)) {
          // Reconcile before exposing another confirmation. A lost response
          // cannot safely be treated as a refusal or blindly resubmitted.
          setReadmissions(null);
          toast.push(t("members.rejoin.failed"), "error");
        }
      }).catch(() => undefined);
    } finally {
      readmissionPending.current = false;
      if (focusedRef.current) setReadmissionBusy(false);
      if (readmissionCurrent(target)) {
        await loadAll().catch(() => undefined);
        await refreshReadmissions(target.vaultId);
      }
    }
  }

  async function transactionPermission(member: MemberRow, allowed?: boolean) {
    if (
      transactionPending.current ||
      inventoryPending.current ||
      !currentMemberAction("custom") ||
      member.role === "owner"
    )
      return;
    const editor = transactionEditor;
    if (allowed !== undefined) {
      setTransactionEditor(null);
      if (
        !editor ||
        editor.vaultId !== vaultId ||
        editor.member !== member ||
        editor.allowed === allowed
      )
        return;
    }
    const request = ++transactionRequest.current;
    const current = () => currentMemberAction("custom") && request === transactionRequest.current;
    transactionPending.current = true;
    setTransactionBusy(true);
    try {
      if (allowed === undefined) {
        const session = await captureCurrentSession();
        if (!current() || session.accountId !== accountId) return;
        if (!session.jwt) throw new Error("Sign in required");
        const book = (await listVaults(session)).find((v) => v.vault_id === vaultId);
        const seat = book?.members?.find((m) => m.account_id === member.account_id);
        if (
          book?.role !== "owner" ||
          !seat ||
          seat.role === "owner" ||
          typeof seat.can_access_transactions !== "boolean"
        )
          throw new Error("Unavailable");
        if (current())
          setTransactionEditor({ member, session, vaultId, allowed: seat.can_access_transactions });
      } else if (editor) {
        await saveTransactionPermission(vaultId, member.account_id, allowed, editor.session);
        if (current()) toast.push(access.booksSaved, "success");
      }
    } catch {
      if (current()) toast.push(trans.accessFailed, "error");
    } finally {
      transactionPending.current = false;
      if (focusedRef.current) setTransactionBusy(false);
    }
  }

  async function inventoryPermission(member: MemberRow, mode?: Exclude<InventoryAccess, "legacy">) {
    if (
      inventoryPending.current ||
      transactionPending.current ||
      !currentMemberAction("custom") ||
      member.role === "owner"
    )
      return;
    const editor = inventoryEditor;
    if (mode !== undefined) {
      setInventoryEditor(null);
      if (
        !editor ||
        editor.vaultId !== vaultId ||
        editor.member !== member ||
        editor.mode === mode ||
        !inventoryAccessChoices(editor.role).includes(mode)
      )
        return;
    }
    const request = ++inventoryRequest.current;
    const current = () => currentMemberAction("custom") && request === inventoryRequest.current;
    inventoryPending.current = true;
    setInventoryBusy(true);
    try {
      if (mode === undefined) {
        const session = await captureCurrentSession();
        if (!current() || session.accountId !== accountId) return;
        if (!session.jwt) throw new Error("Sign in required");
        const book = (await listVaults(session)).find((v) => v.vault_id === vaultId);
        const seat = book?.members?.find((m) => m.account_id === member.account_id);
        const role = parseVaultRole(seat?.role);
        const saved = parseInventoryAccess(seat?.inventory_access);
        if (book?.role !== "owner" || !role || role === "owner" || saved === undefined)
          throw new Error("Inventory access unavailable");
        if (current()) setInventoryEditor({ member, role, session, vaultId, mode: saved });
      } else if (editor) {
        await saveInventoryAccess(vaultId, member.account_id, mode, editor.session);
        if (current()) toast.push(access.inventorySaved, "success");
      }
    } catch {
      if (current()) toast.push(trans.accessFailed, "error");
    } finally {
      inventoryPending.current = false;
      if (focusedRef.current) setInventoryBusy(false);
    }
  }

  async function openCreditPermission(member: MemberRow) {
    if (creditPermissionPending.current || !currentMemberAction("credit")) return;
    if (VAULT_ROLE_RANK[member.role] >= VAULT_ROLE_RANK.manager) return;
    const scope = vaultId;
    const request = ++creditEditRequest.current;
    const current = () =>
      currentMemberAction("credit") &&
      request === creditEditRequest.current &&
      getActiveVaultIdSyncMaybe() === scope;
    creditPermissionPending.current = true;
    setCreditPermissionBusy(true);
    let session: SessionSnapshot | null = null;
    try {
      session = await captureCurrentSession();
      if (!session.jwt || !session.accountId) {
        if (current()) toast.push(t("members.credit.onlineRequired"), "info");
        return;
      }
      // Re-read online before presenting the picker. A cached exception from
      // another admin's last edit is useful for admission, not for this form.
      await refreshMemberCreditPermissions(scope, session);
      const value = await readMemberCreditPermission(scope, member.account_id);
      const editorSession = session;
      await applyForCurrentSession(editorSession, async () => {
        if (current()) setCreditEditor({ member, vaultId: scope, session: editorSession, value });
      });
    } catch {
      if (session)
        await applyForCurrentSession(session, async () => {
          if (current()) toast.push(t("members.credit.loadFailed"), "error");
        }).catch(() => undefined);
    } finally {
      creditPermissionPending.current = false;
      if (focusedRef.current) setCreditPermissionBusy(false);
    }
  }

  async function onCreditPermission(value: string) {
    const editor = creditEditor;
    if (!editor || creditPermissionPending.current || !currentMemberAction("credit")) return;
    if (value !== "inherit" && value !== "enforce" && value !== "bypass") return;
    setCreditEditor(null);
    if (value === editor.value) return;
    const request = ++creditEditRequest.current;
    const current = () =>
      currentMemberAction("credit") &&
      request === creditEditRequest.current &&
      getActiveVaultIdSyncMaybe() === editor.vaultId;
    creditPermissionPending.current = true;
    setCreditPermissionBusy(true);
    try {
      await applyForCurrentSession(editor.session, async () => {
        if (!current()) throw new Error("Member permission screen changed");
      });
      await saveMemberCreditPermission(
        editor.vaultId,
        editor.member.account_id,
        value,
        editor.session,
      );
      await applyForCurrentSession(editor.session, async () => {
        if (current()) toast.push(t("members.credit.saved"), "success");
      });
    } catch (error) {
      await applyForCurrentSession(editor.session, async () => {
        if (current())
          toast.push(
            t(
              error instanceof MemberCreditPermissionError &&
                error.reason === "member_cloud_enrollment_required"
                ? "members.credit.memberNeedsSignIn"
                : "members.credit.saveFailed",
            ),
            "error",
          );
      }).catch(() => undefined);
    } finally {
      creditPermissionPending.current = false;
      if (focusedRef.current) setCreditPermissionBusy(false);
    }
  }

  // Last-owner guard: derived once per render. Cheap O(n) scan over the
  // members array, no memo needed (render frequency is bounded by row taps).
  const ownerCount = members.filter((m) => m.role === "owner").length;

  // OFFLINE-FIRST mutations: emit the event, optimistically reload the
  // mirror (the projection applier runs synchronously inside applyEvent's
  // transaction so the mirror row is already current by the time
  // loadAll() runs). Sync propagates to peers/server via the existing
  // push/pull infra (Phase 4 Part G).
  //
  // We intentionally DO NOT show a busy overlay on the local-only paths
  // — they're SQLite writes that complete in microseconds. The legacy
  // spinner existed only because the action awaited a network round-trip.

  async function onChangeRole(targetRole: VaultRole) {
    if (!sheetTarget || !currentMemberAction("members")) return;
    const target = sheetTarget;
    setSheetTarget(null);
    // Refuse self-demotion: the role picker is hidden for self (openMemberSheet
    // returns early when target === self), but we double-gate in case a
    // future affordance routes through this function directly.
    if (target.account_id === accountId) {
      toast.push(t("members.toast.cannotChangeSelf"), "error");
      return;
    }
    try {
      if (isManager) {
        // Manager path: REST-first so the SERVER arbitrates the cap against
        // its live state (no stale-view offline events). The local mirror is
        // then stamped for immediate visibility (non-chain-writer precedent:
        // healSelfMembershipFromListing); the target's own device re-heals
        // its role from the vaults listing.
        const { setMemberRole } = await import("../../lib/vault-api");
        await setMemberRole(vaultId, target.account_id, targetRole);
        const db = await getDb();
        await db.runAsync(
          `UPDATE vault_members_mirror SET role = ? WHERE vault_id = ? AND account_id = ?`,
          targetRole,
          vaultId,
          target.account_id,
        );
        const { invalidateVaultRoleCache } = await import("../../lib/use-vault-role");
        invalidateVaultRoleCache(vaultId);
      } else {
        await appendVaultMemberRoleChanged({
          targetVaultId: vaultId,
          accountId: target.account_id,
          role: targetRole,
        });
      }
      toast.push(t("members.toast.roleUpdated"), "success");
      await loadAll();
    } catch (err) {
      console.warn("[vault/members] change role failed", err);
      // Localized copy only — err.message is HTTP/internal jargon.
      toast.push(t("members.toast.roleFailed"), "error");
    }
  }

  async function onRevoke() {
    if (!revokeTarget) return;
    const target = revokeTarget;
    setRevokeTarget(null);
    if (!currentMemberAction("members")) return;
    try {
      if (isManager) {
        // Manager path: REST-first (see onChangeRole).
        const { revokeMember } = await import("../../lib/vault-api");
        await revokeMember(vaultId, target.account_id);
        const db = await getDb();
        await db.runAsync(
          `UPDATE vault_members_mirror SET revoked_at = ? WHERE vault_id = ? AND account_id = ?`,
          Date.now(),
          vaultId,
          target.account_id,
        );
        const { invalidateVaultRoleCache } = await import("../../lib/use-vault-role");
        invalidateVaultRoleCache(vaultId);
      } else {
        await appendVaultMemberRemoved({
          targetVaultId: vaultId,
          accountId: target.account_id,
        });
      }
      toast.push(t("members.toast.removed"), "success");
      await loadAll();
    } catch (err) {
      console.warn("[vault/members] revoke failed", err);
      toast.push(t("members.toast.removeFailed"), "error");
    }
  }

  function onTransfer() {
    if (
      !transferTarget ||
      transferPending.current ||
      !focusedRef.current ||
      !isOwner ||
      getActiveVaultIdSyncMaybe() !== vaultId
    )
      return;
    // The same callback can fire twice before React closes the dialog.
    // Claim the operation synchronously, rather than relying on its rerender.
    transferPending.current = true;
    setTransferTarget(null);
    setTransferRequest({
      id: ++transferRequestRef.current,
      vaultId,
      accountId,
      target: transferTarget,
      session: captureCurrentSession().catch((err) => {
        console.warn("[vault/members] transfer session failed", err);
        return null;
      }),
    });
  }

  useEffect(() => {
    if (!transferRequest) return;
    const request = transferRequest;
    let cancelled = false;
    const current = () =>
      !cancelled &&
      focusedRef.current &&
      request.id === transferRequestRef.current &&
      getActiveVaultIdSyncMaybe() === request.vaultId &&
      transferScopeRef.current.vaultId === request.vaultId &&
      transferScopeRef.current.accountId === request.accountId;
    const applyCurrent = <T,>(session: SessionSnapshot, work: () => Promise<T>) =>
      applyForUnchangedLocalSession(session, async () => {
        if (!current()) return;
        // Signing out keeps the account binding in app_meta, while the live
        // session's account becomes null. Local transfers still use that
        // persisted binding, and must reject an older account's open dialog.
        const currentAccount = await getAppMeta("account_id");
        if (
          !current() ||
          currentAccount !== request.accountId ||
          (session.accountId !== null && session.accountId !== request.accountId)
        )
          return;
        return work();
      });
    const run = async () => {
      const session = await request.session;
      let transferred = false;
      const displayName =
        request.target.display_name ??
        request.target.email ??
        t("members.confirm.transfer.fallback");
      try {
        if (!current()) return;
        if (!session) {
          const currentAccount = await getAppMeta("account_id");
          if (current() && currentAccount === request.accountId)
            toast.push(t("members.toast.transferFailed"), "error");
          return;
        }
        const ready = await applyCurrent(session, async () => true);
        if (!ready || !current()) return;
        const res = await transferVaultOwnership(
          request.vaultId,
          request.target.account_id,
          request.accountId,
          "editor",
          { expectedSession: session, shouldContinue: current },
        );
        transferred = res.ok;
        const handled = await applyCurrent(session, async () => {
          if (!res.ok) {
            console.warn("[vault/members] transfer rejected:", res.error.kind);
            const message =
              res.error.kind === "not_member"
                ? t("members.toast.transferNotMember", { name: displayName })
                : res.error.kind === "sync_required"
                  ? t("members.toast.transferSyncRequired")
                  : t("members.toast.transferFailed");
            toast.push(message, "error");
            return true;
          }
          // Returning does not depend on another database read. A failed
          // cosmetic reload must never turn a completed transfer into failure.
          queuePendingToast(t("members.toast.transferred", { name: displayName }), "success");
          router.back();
          return true;
        });
        if (!res.ok && handled && current())
          await loadAll().catch((err) =>
            console.warn("[vault/members] transfer member reload failed", err),
          );
      } catch (err) {
        if (transferred) {
          if (__DEV__) console.warn("[vault/members] transfer completion skipped", err);
          return;
        }
        if (session)
          await applyCurrent(session, async () => {
            console.warn("[vault/members] transfer failed", err);
            toast.push(t("members.toast.transferFailed"), "error");
          }).catch(() => undefined);
      } finally {
        if (!cancelled && request.id === transferRequestRef.current) {
          transferPending.current = false;
          if (focusedRef.current) setTransferRequest(null);
        }
      }
    };
    const timer = setTimeout(() => void run(), TRANSFER_CONFIRM_EXIT_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [transferRequest, loadAll, router, toast]);

  const canConfigureSeat =
    canCustomizeRoles &&
    sheetTarget &&
    sheetTarget.role !== "owner" &&
    sheetTarget.accepted_at != null &&
    sheetTarget.revoked_at == null &&
    !sheetTarget.account_id.startsWith("local:");
  const sheetActions: SheetAction[] =
    sheetTarget && canOpenMemberSheet(sheetTarget)
      ? buildSheetActions(sheetTarget, ownerCount, isOwner ? "owner" : "manager", {
          onChangeRole,
          onRevoke: () => {
            if (currentMemberAction("members"))
              setRevokeTarget({ member: sheetTarget, vaultId, identity });
          },
          onTransfer: () => {
            if (currentMemberAction("members") && ownerScopeRef.current.isOwner)
              setTransferTarget(sheetTarget);
          },
          onCreditPermission: () => void openCreditPermission(sheetTarget),
          onCustomRole: canConfigureSeat
            ? () => openCustomRoles(sheetTarget.account_id)
            : undefined,
          onTransactionPermission: canConfigureSeat
            ? () => void transactionPermission(sheetTarget)
            : undefined,
          onInventoryPermission: canConfigureSeat
            ? () => void inventoryPermission(sheetTarget)
            : undefined,
          accessBusy: transactionBusy || inventoryBusy,
          canManageMembers,
          canManageCredit,
          creditPermissionBusy,
        })
      : [];

  const excluded =
    rosterExclusions?.vaultId === vaultId && rosterExclusions.identity === identity
      ? new Set(rosterExclusions.accountIds)
      : null;
  const localSelfRevoked =
    !!excluded &&
    localSelfAccountIds.some((id) => excluded.has(id)) &&
    !members.some(
      (member) =>
        localSelfAccountIds.includes(member.account_id) &&
        member.accepted_at != null &&
        !excluded.has(member.account_id),
    );
  const roster =
    !!getSessionAccountIdSync() &&
    serverRoster?.vaultId === vaultId &&
    serverRoster.identity === identity &&
    serverRoster.viewerAccountId === getSessionAccountIdSync() &&
    getActiveVaultIdSyncMaybe() === vaultId &&
    focusedRef.current &&
    excluded &&
    !excluded.has(serverRoster.viewerAccountId) &&
    !localSelfRevoked
      ? serverRoster.members
      : [];
  const localOwners = members.filter(
    (member) => member.role === "owner" && member.account_id.startsWith("local:"),
  );
  const listedOwners = roster.filter((member) => member.role === "owner");
  // Match the existing profile-cache alias for both hosts and guests: one
  // local owner and one listed owner can represent the same pre-sign-in owner.
  // This only removes a duplicate display row; it never rewrites either ID,
  // transfers a role, or changes the verified members used by actions.
  const ownerAlias =
    localOwners.length === 1 && listedOwners.length === 1 ? listedOwners[0].account_id : null;
  const knownIds = new Set(members.map((member) => member.account_id));
  const finishingMembers = roster.filter(
    (member) =>
      !knownIds.has(member.account_id) &&
      !excluded?.has(member.account_id) &&
      member.account_id !== ownerAlias,
  );
  const readmissionView = readmissions && readmissionCurrent(readmissions) ? readmissions : null;
  const readyToRejoin =
    readmissionView?.rows.filter((request) => !knownIds.has(request.account_id)) ?? [];
  const visibleReadmissionTarget =
    readmissionTarget && readmissionCurrent(readmissionTarget) ? readmissionTarget : null;

  if (!loaded) {
    // Same title / onBack / edges as the loaded branch, so the header is
    // painted (and escapable) before the mirror query resolves and nothing
    // shifts when it does.
    return (
      <ScreenLoading
        title={t("members.title")}
        onBack={() => router.back()}
        isRTL={isRTL}
        edges={["top", "bottom"]}
      />
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={["top", "bottom"]}>
      <ScreenHeader
        title={t("members.title")}
        onBack={() => router.back()}
        isRTL={isRTL}
        backLabel={t("common.back")}
      />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {canManageMembers ? <EmptyHint label={t("members.rolesHelp")} isRTL={isRTL} /> : null}
        {canCustomizeRoles ? (
          <>
            <SectionHeader label={access.title} isRTL={isRTL} />
            <NavRow
              icon="shield-outline"
              label={customRoleText("title")}
              hint={access.roleHint}
              hintLines={0}
              onPress={() => openCustomRoles()}
              isRTL={isRTL}
              isLast
            />
          </>
        ) : null}
        {(transactionBusy || inventoryBusy) && <EmptyHint label={trans.accessBusy} isRTL={isRTL} />}
        {creditPermissionBusy ? (
          <EmptyHint label={t("members.credit.working")} isRTL={isRTL} />
        ) : null}
        {transferModeHint && isOwner ? (
          <View style={styles.banner}>
            <Text style={[styles.bannerText, textDir(isRTL)]}>{t("members.transferBanner")}</Text>
          </View>
        ) : null}

        <SectionHeader
          label={t("members.section.members", { count: members.length + finishingMembers.length })}
          isRTL={isRTL}
        />
        {members.length === 0 && finishingMembers.length === 0 ? (
          <EmptyHint label={t("members.empty")} isRTL={isRTL} />
        ) : (
          members.map((m, i) => {
            // Self detection: match the signed-in account_id (server-anchored
            // path) OR the local-CA self id derived from the device pubkey
            // (local-only path). Without the second branch, local-only
            // users' own row loses its self identity instead of showing their
            // name.
            const isSelf = m.account_id === accountId || localSelfAccountIds.includes(m.account_id);
            const last = i === members.length - 1 && finishingMembers.length === 0;
            // Names and roles remain separate. Prefer the current profile;
            // without one, use the local self or admission name. Unknown peers
            // show "Name unavailable" and an unknown self shows "You" once.
            const displayName = memberIdentityName(m, isSelf, selfName);
            return (
              <MemberIdentityRow
                key={m.account_id}
                name={displayName}
                sub={visibleMemberEmail(m.email)}
                role={m.role}
                isRTL={isRTL}
                online={!isSelf && onlineAccounts.has(m.account_id)}
                onPress={() => openMemberSheet(m)}
                disabled={!canOpenMemberSheet(m)}
                isLast={last}
              />
            );
          })
        )}
        {finishingMembers.map((member, index) => (
          <MemberIdentityRow
            key={`accepted-${member.account_id}`}
            name={memberIdentityName(
              { ...member, has_profile: 1, profile_name: member.display_name },
              member.account_id === accountId,
              selfName,
            )}
            sub={t("members.finishingSetup")}
            messageSub
            role={member.role}
            isRTL={isRTL}
            disabled
            isLast={index === finishingMembers.length - 1}
          />
        ))}
        {finishingMembers.length > 0 ? (
          <EmptyHint label={t("members.finishingSetupHint")} isRTL={isRTL} />
        ) : null}

        {readmissionView && (readyToRejoin.length > 0 || readmissionView.failed) ? (
          <>
            <SectionGap />
            <SectionHeader label={t("members.rejoin.section")} isRTL={isRTL} />
            <EmptyHint label={t("members.rejoin.hint")} isRTL={isRTL} />
            {readyToRejoin.map((request, index) => (
              <MemberIdentityRow
                key={`rejoin-${request.invite_id}`}
                name={request.name || t("members.nameUnavailable")}
                sub={t(readmissionBusy ? "members.rejoin.restoring" : "members.rejoin.restore")}
                messageSub
                role={request.role}
                isRTL={isRTL}
                onPress={() => openReadmission(request)}
                disabled={readmissionBusy || transferRequest !== null}
                isLast={index === readyToRejoin.length - 1}
              />
            ))}
            {readmissionView.failed ? (
              <NavRow
                icon="refresh-outline"
                label={t("members.rejoin.retry")}
                hint={t("members.rejoin.loadFailed")}
                onPress={() => void refreshReadmissions(readmissionView.vaultId)}
                isRTL={isRTL}
                isLast
              />
            ) : null}
            <SectionGap />
          </>
        ) : null}

        {canInvite || isOwner ? (
          <>
            {/* PARKED (mesh): the in-person QR pair flow (vault/pair) is parked
                with the rest of the offline mesh. The online invite link is the
                supported way to add a member, so it is now the single primary
                action below. Re-add this row when mesh ships again.
            <NavRow
              icon="qr-code-outline"
              label={t("members.row.addMember")}
              hint={t("members.row.addMember.hint")}
              onPress={() => router.push("/vault/pair")}
              isRTL={isRTL}
              emphasis
            />
            */}
            {/* Online invite link. Requires sign-in + internet; the destination
                screen renders a disabled state when offline so users get clear
                feedback rather than an opaque API error. */}
            {canInvite ? (
              <NavRow
                icon="person-add-outline"
                label={t("members.row.sendInvite")}
                hint={t("members.row.sendInvite.hint")}
                onPress={() => {
                  if (currentMemberAction("invites")) router.push("/vault/invite");
                }}
                isRTL={isRTL}
                emphasis
                isLast={!isOwner}
              />
            ) : null}
            {isOwner ? (
              <NavRow
                icon="key-outline"
                label={t("vaultSettings.row.transfer")}
                onPress={() => router.push("/vault/transfer")}
                isRTL={isRTL}
                isLast
              />
            ) : null}
          </>
        ) : null}

        {pending.length > 0 ? (
          <>
            <SectionGap />
            <SectionHeader
              label={t("members.section.pending", { count: pending.length })}
              isRTL={isRTL}
            />
            {pending.map((p, i) => (
              <MemberIdentityRow
                key={p.invite_token}
                name={p.invite_email}
                sub={t("members.expiresLabel", {
                  when: formatRelative(p.expires_at),
                })}
                role={p.role}
                isRTL={isRTL}
                disabled
                pending
                isLast={i === pending.length - 1}
              />
            ))}
          </>
        ) : null}
      </ScrollView>

      <BottomSheet
        visible={sheetTarget !== null && sheetActions.length > 0}
        title={
          sheetTarget
            ? t("members.sheet.title", {
                name:
                  sheetTarget.display_name ??
                  sheetTarget.email ??
                  t("members.confirm.transfer.fallback"),
              })
            : ""
        }
        actions={sheetActions}
        onDismiss={() => setSheetTarget(null)}
      />

      <ConfirmDialog
        visible={visibleReadmissionTarget !== null}
        title={t("members.rejoin.confirmTitle")}
        description={
          visibleReadmissionTarget
            ? t("members.rejoin.confirmBody", {
                name: visibleReadmissionTarget.request.name || t("members.nameUnavailable"),
                role: humanizeRole(visibleReadmissionTarget.request.role),
              })
            : ""
        }
        confirmLabel={t("members.rejoin.restore")}
        onConfirm={() => void restoreMember(visibleReadmissionTarget)}
        onCancel={() => {
          readmissionTargetRef.current = null;
          setReadmissionTarget(null);
        }}
      />
      <ConfirmDialog
        visible={revokeTarget !== null && canManageMembers}
        title={t("members.confirm.remove.title")}
        description={t("members.confirm.remove.body")}
        confirmLabel={t("members.confirm.remove.cta")}
        destructive
        onConfirm={onRevoke}
        onCancel={() => setRevokeTarget(null)}
      />
      <ConfirmDialog
        visible={transferTarget !== null}
        title={
          transferTarget
            ? t("members.confirm.transfer.title", {
                name:
                  transferTarget.display_name ??
                  transferTarget.email ??
                  t("members.confirm.transfer.fallback"),
              })
            : ""
        }
        description={
          transferTarget
            ? t("members.confirm.transfer.body", {
                name:
                  transferTarget.display_name ??
                  transferTarget.email ??
                  t("members.confirm.transfer.fallback"),
              })
            : ""
        }
        // UX critique #1: ownership transfer is irreversible from the
        // demoted side — only the new owner can transfer it back. Mark
        // destructive so the CTA gets the same visual weight as Remove.
        confirmLabel={
          transferTarget
            ? t("members.confirm.transfer.cta", {
                name:
                  transferTarget.display_name ??
                  transferTarget.email ??
                  t("members.confirm.transfer.fallback"),
              })
            : t("members.confirm.transfer.cta.fallback")
        }
        destructive
        onConfirm={onTransfer}
        onCancel={() => setTransferTarget(null)}
      />
      <OptionSheet
        visible={creditEditor !== null && canManageCredit}
        title={t("members.credit.title", { name: creditEditor?.member.display_name ?? "" })}
        options={[
          {
            key: "inherit",
            label: t("members.credit.inherit"),
            hint: t("members.credit.inheritHint"),
          },
          {
            key: "enforce",
            label: t("members.credit.enforce"),
            hint: t("members.credit.enforceHint"),
          },
          {
            key: "bypass",
            label: t("members.credit.bypass"),
            hint: t("members.credit.bypassHint"),
          },
        ]}
        selected={creditEditor?.value ?? "inherit"}
        onSelect={(value) => void onCreditPermission(value)}
        onDismiss={() => setCreditEditor(null)}
        isRTL={isRTL}
      />
      <OptionSheet
        visible={
          !!transactionEditor &&
          canCustomizeRoles &&
          transactionEditor.vaultId === vaultId &&
          transactionEditor.session.accountId === accountId
        }
        title={[access.books, transactionEditor?.member.display_name].filter(Boolean).join(" · ")}
        description={access.booksHint}
        options={[
          { key: "hide", label: trans.hidden, hint: trans.hiddenHint },
          { key: "allow", label: trans.allowed, hint: trans.allowedHint },
        ]}
        selected={transactionEditor?.allowed ? "allow" : "hide"}
        onSelect={(value) => {
          if (transactionEditor && (value === "allow" || value === "hide"))
            void transactionPermission(transactionEditor.member, value === "allow");
        }}
        onDismiss={() => setTransactionEditor(null)}
        isRTL={isRTL}
      />
      <OptionSheet
        visible={
          !!inventoryEditor &&
          canCustomizeRoles &&
          inventoryEditor.vaultId === vaultId &&
          inventoryEditor.session.accountId === accountId
        }
        title={[access.inventory, inventoryEditor?.member.display_name].filter(Boolean).join(" · ")}
        description={
          inventoryEditor?.mode === "legacy"
            ? access.inventoryHint + "\n\n" + access.legacyHint
            : access.inventoryHint
        }
        options={
          inventoryEditor
            ? inventoryAccessChoices(inventoryEditor.role).map((mode) => ({
                key: mode,
                label: access[mode],
                hint: access[`${mode}Hint`],
              }))
            : []
        }
        selected={inventoryEditor?.mode ?? "hidden"}
        onSelect={(value) => {
          const mode = parseInventoryAccess(value);
          if (inventoryEditor && mode && mode !== "legacy")
            void inventoryPermission(inventoryEditor.member, mode);
        }}
        onDismiss={() => setInventoryEditor(null)}
        isRTL={isRTL}
      />
    </SafeAreaView>
  );
}

// IdentityRow-style member entry: avatar (initial) + name + email/sub +
// role pill. Matches ProfileSettingsSheet's identity-row proportions.
function MemberIdentityRow(props: {
  name: string;
  sub: string | null;
  role: VaultRole;
  isRTL: boolean;
  online?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  pending?: boolean;
  messageSub?: boolean;
  isLast?: boolean;
}) {
  const primary = usePrimary();
  const initial = (props.name.trim()[0] ?? "?").toUpperCase();
  const body = (
    <View
      style={[styles.identityRow, rowDir(props.isRTL), !props.isLast && styles.identityRowDivider]}
    >
      <View
        style={[
          styles.identityAvatar,
          props.pending && { opacity: 0.55 },
          props.isRTL ? { marginLeft: 14 } : { marginRight: 14 },
        ]}
      >
        <Text style={styles.identityAvatarLetter}>{initial}</Text>
        {/* Presence dot — this member's device synced over the mesh recently. */}
        {props.online ? (
          <View style={[styles.presenceDot, props.isRTL ? { left: -1 } : { right: -1 }]} />
        ) : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.identityName, textDir(props.isRTL)]} numberOfLines={1}>
          {props.name}
        </Text>
        {props.sub ? (
          <Text
            style={[
              styles.identitySub,
              props.pending || props.messageSub
                ? textDir(props.isRTL)
                : {
                    writingDirection: "ltr",
                    textAlign: props.isRTL ? "right" : "left",
                  },
            ]}
            numberOfLines={1}
          >
            {props.sub}
          </Text>
        ) : null}
      </View>
      <View style={[styles.rolePill, props.role === "owner" && primary.fill]}>
        <Text
          style={[styles.rolePillText, rolePillTextStyle(props.role), trackingSafe(props.isRTL)]}
        >
          {humanizeRole(props.role)}
        </Text>
      </View>
    </View>
  );
  if (!props.onPress || props.disabled) return body;
  return (
    <Pressable
      onPress={props.onPress}
      style={({ pressed }) => (pressed ? { backgroundColor: colors.bgMuted } : null)}
    >
      {body}
    </Pressable>
  );
}

// Apple's "Hide My Email" relay address identifies nobody a shopkeeper knows,
// so it reads as an Apple account with a hidden email (audit #19).
function visibleMemberEmail(email: string | null): string | null {
  if (!email) return null;
  return /@privaterelay\.appleid\.com$/i.test(email) ? t("members.appleHiddenEmail") : email;
}

function buildSheetActions(
  member: MemberRow,
  ownerCount: number,
  actorRole: "owner" | "manager",
  handlers: {
    onChangeRole: (r: VaultRole) => void;
    onRevoke: () => void;
    onTransfer: () => void;
    onCreditPermission: () => void;
    onCustomRole?: () => void;
    onTransactionPermission?: () => void;
    onInventoryPermission?: () => void;
    accessBusy: boolean;
    canManageMembers: boolean;
    canManageCredit: boolean;
    creditPermissionBusy: boolean;
  },
): SheetAction[] {
  const actions: SheetAction[] = [];

  // Last-owner protection. If the target IS the last owner, hide every
  // action that would demote them or remove them — leaving the vault
  // ownerless is unrecoverable without server intervention. The sheet
  // still opens (controlled by the caller) but the action list is empty.
  const isLastOwner = member.role === "owner" && ownerCount <= 1;
  if (isLastOwner) return actions;

  if (handlers.onCustomRole) {
    actions.push({
      label: customRoleText("current"),
      icon: "shield-outline",
      onPress: handlers.onCustomRole,
    });
  }
  if (handlers.onTransactionPermission) {
    actions.push({
      label: featureAccessCopy[getLocale()].books,
      icon: "receipt-outline",
      onPress: handlers.onTransactionPermission,
      disabled: handlers.accessBusy,
    });
  }
  if (handlers.onInventoryPermission) {
    actions.push({
      label: featureAccessCopy[getLocale()].inventory,
      icon: "cube-outline",
      onPress: handlers.onInventoryPermission,
      disabled: handlers.accessBusy,
    });
  }

  if (handlers.canManageCredit && VAULT_ROLE_RANK[member.role] < VAULT_ROLE_RANK.manager) {
    actions.push({
      label: t("members.credit.action"),
      icon: "shield-checkmark-outline",
      onPress: handlers.onCreditPermission,
      disabled: handlers.creditPermissionBusy,
    });
  }

  if (!handlers.canManageMembers) return actions;

  // Roles v2 Phase B: managers grant strictly below manager (openMemberSheet
  // already caps their TARGETS below manager); only owners mint managers,
  // and only owners transfer ownership.
  if (actorRole === "owner" && member.role !== "manager") {
    actions.push({
      label: t("members.sheet.makeManager"),
      icon: "briefcase-outline",
      onPress: () => handlers.onChangeRole("manager"),
    });
  }
  if (member.role !== "editor") {
    actions.push({
      label: t("members.sheet.makeEditor"),
      icon: "create-outline",
      onPress: () => handlers.onChangeRole("editor"),
    });
  }
  if (member.role !== "clerk") {
    actions.push({
      label: t("members.sheet.makeClerk"),
      icon: "pencil-outline",
      onPress: () => handlers.onChangeRole("clerk"),
    });
  }
  if (member.role !== "viewer") {
    actions.push({
      label: t("members.sheet.makeViewer"),
      icon: "eye-outline",
      onPress: () => handlers.onChangeRole("viewer"),
    });
  }
  if (actorRole === "owner" && member.role !== "owner") {
    actions.push({
      label: t("members.sheet.transfer"),
      icon: "key-outline",
      onPress: handlers.onTransfer,
    });
  }
  actions.push({
    label: t("members.sheet.remove"),
    icon: "person-remove-outline",
    destructive: true,
    onPress: handlers.onRevoke,
  });
  return actions;
}

// UX critique #12: `id.slice(0, 8)` reads like a complete value. Suffix an
// ellipsis so users see it as a truncated identifier.
function shortAccount(id: string): string {
  if (id.length <= 8) return id;
  return `${id.slice(0, 8)}…`;
}

function formatRelative(epochMs: number): string {
  const diff = epochMs - Date.now();
  if (diff <= 0) return t("members.expiresIn.soon");
  const hours = Math.floor(diff / 3600_000);
  if (hours < 24) return t("members.expiresIn.hours", { hours });
  const days = Math.floor(hours / 24);
  return t("members.expiresIn.days", { days });
}

function humanizeRole(role: VaultRole): string {
  if (role === "owner") return t("vaultSettings.role.owner");
  if (role === "manager") return t("vaultSettings.role.manager");
  if (role === "editor") return t("vaultSettings.role.editor");
  if (role === "clerk") return t("vaultSettings.role.clerk");
  return t("vaultSettings.role.viewer");
}

// Subtle pill style — much lighter than the previous high-contrast
// badges to match the flat ProfileSettingsSheet language.
function rolePillTextStyle(role: VaultRole) {
  if (role === "owner") return { color: colors.textInverted };
  return { color: colors.textSubtle };
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgDefault },
  scrollContent: { paddingBottom: 48 },

  banner: {
    paddingHorizontal: 20,
    paddingVertical: 14,
    backgroundColor: colors.payBg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  bannerText: {
    fontSize: 13,
    fontFamily: fonts.sansMedium,
    color: colors.payText,
  },

  // IdentityRow-style member row ------------------------------------------
  identityRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 12,
    minHeight: 64,
  },
  identityRowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  identityAvatar: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: AVATAR_SIZE / 2,
    backgroundColor: colors.bgMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  presenceDot: {
    position: "absolute",
    bottom: -1,
    width: PRESENCE_DOT_SIZE,
    height: PRESENCE_DOT_SIZE,
    borderRadius: PRESENCE_DOT_SIZE / 2,
    // Kept as a literal: lib/colors has no bright-green token, and the
    // nearest (collectStrong #0C745A) is a deep emerald that reads as a
    // balance color, not a live-presence indicator. Don't "tokenize" this
    // by swapping the hue.
    backgroundColor: "#22c55e", // green — reachable over the mesh right now
    borderWidth: 2,
    borderColor: colors.bgDefault,
  },
  identityAvatarLetter: {
    fontSize: 20,
    fontFamily: fonts.sansBold,
    color: colors.textEmphasis,
  },
  identityName: {
    fontSize: 16,
    fontFamily: fonts.sansSemi,
    color: colors.textEmphasis,
  },
  identitySub: {
    fontSize: 13,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    marginTop: 1,
  },

  // Role pill -------------------------------------------------------------
  rolePill: {
    backgroundColor: colors.bgMuted,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    marginLeft: 8,
  },
  rolePillText: {
    fontSize: 11,
    fontFamily: fonts.sansSemi,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
});
