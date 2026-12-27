// One hook for the Members list and a person's page: the shared snapshot, what I
// may do here, and everything that keeps it current while the page has the focus.
import * as Network from "expo-network";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useToast } from "../components/Toast";
import { getActiveVaultId, getActiveVaultIdSyncMaybe, getSessionAccountIdSync } from "./db-tx";
import { t } from "./i18n";
import { useLedgerRefresh } from "./ledger-events";
import { isPeerOnline, subscribePresence } from "./mesh/presence";
import {
  loadMembers,
  membersFresh,
  membersIdentity,
  peekMembers,
  refreshMembers,
  refreshNearby,
  subscribeMembers,
  watchMembers,
} from "./members-store";
import { useVaultPermission, useVaultRole } from "./use-vault-role";
import { customRoleAllowsAction } from "./vault-custom-role-policy";
import { fetchPendingInvitations } from "./vault-api";
import { VAULT_ROLE_RANK, type VaultAction } from "./vault-roles";

const POLL_MS = 30_000;
const NEARBY_MS = 15_000;
/** The page before this one has just asked the server. */
const FRESH_MS = 10_000;
/** Longer than a second tap takes, and never in the way on return. */
const OPENING_MS = 700;

export type MemberAction = "members" | "invites" | "credit" | "custom" | "own";
export type MembersView = ReturnType<typeof useMembers>;

export function useMembers() {
  const router = useRouter();
  const toast = useToast();
  const identity = useSyncExternalStore(subscribeMembers, membersIdentity, membersIdentity);
  const snapshot = useSyncExternalStore(subscribeMembers, peekMembers, peekMembers);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const network = Network.useNetworkState();
  const online = network.isConnected !== false && network.isInternetReachable !== false;
  const focused = useRef(false);
  const refresh = useRef<(poll?: boolean) => void>(() => {});
  const opened = useRef(0);

  const vaultId = snapshot?.vaultId ?? "";
  const accountId = snapshot?.accountId ?? null;
  const roleNow = useVaultRole(vaultId, accountId);
  const mayInvite = useVaultPermission(vaultId, accountId, "vault.invite_member");
  const mayChange = useVaultPermission(vaultId, accountId, "vault.change_member_role");
  const mayCredit = useVaultPermission(vaultId, accountId, "credit.configure");
  // useVaultRole says "owner" until it has read the phone. The snapshot read the
  // same thing before the first frame, so the stricter of the two is right.
  const stored = snapshot?.myRole ?? "viewer";
  const role = VAULT_ROLE_RANK[roleNow] < VAULT_ROLE_RANK[stored] ? roleNow : stored;
  const staff = role === "owner" || role === "manager";
  const allowed = (action: VaultAction) =>
    customRoleAllowsAction(snapshot?.myOwnRole ?? null, action);
  const signedIn = !!getSessionAccountIdSync();
  const may: Record<MemberAction, boolean> = {
    members: !!snapshot && staff && mayChange && allowed("vault.change_member_role"),
    invites: !!snapshot && staff && mayInvite && allowed("vault.invite_member"),
    credit: !!snapshot && staff && mayCredit && allowed("credit.configure"),
    // Own roles, Daybook, inventory and people who come back: a signed-in owner.
    custom: !!snapshot && role === "owner" && signedIn,
    own: !!snapshot && role === "owner",
  };
  const scope = { vaultId, accountId, identity, may };
  const latest = useRef(scope);
  latest.current = scope;

  /** Same kaata, same account, still allowed. The page may have been left. */
  const current = (action: MemberAction) =>
    !!vaultId &&
    latest.current.may[action] &&
    latest.current.vaultId === vaultId &&
    latest.current.identity === identity &&
    membersIdentity() === identity &&
    getActiveVaultIdSyncMaybe() === vaultId;
  /** Before every action: all that, and the page still has the focus. */
  const can = (action: MemberAction) => focused.current && current(action);

  /** Goes to another page once, also when the finger taps twice. */
  const open = (go: () => void) => {
    if (!focused.current || Date.now() - opened.current < OPENING_MS) return;
    opened.current = Date.now();
    go();
  };

  const reload = useCallback(() => loadMembers(), []);
  useLedgerRefresh(vaultId || null, () => {
    if (focused.current)
      void loadMembers().catch((err) => console.warn("[members] reload failed", err));
  });

  // Runs on every focus: somebody added in another page must be here on return.
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      opened.current = 0;
      const unwatch = watchMembers();
      let running = false;
      let queued: boolean | null = null;
      let cancelled = false;
      const work = async (poll = false, asked = true) => {
        if (cancelled || AppState.currentState !== "active") return;
        if (running) {
          queued = poll && queued !== false;
          return;
        }
        running = true;
        try {
          let read = await loadMembers();
          // A sync landed in the middle: don't wait for the server to show people.
          if (read === "old" && !peekMembers() && !cancelled) read = await loadMembers();
          if (read === "none") {
            if (cancelled) return;
            toast.push(t("members.toast.noActive"), "error");
            router.back();
            return;
          }
          setFailed(false);
          const kaata = await getActiveVaultId();
          if (kaata && !cancelled && (asked || !membersFresh(FRESH_MS)))
            await refreshMembers(kaata, !poll);
        } catch (err) {
          if (cancelled) return;
          console.warn("[members] load failed", err);
          setFailed(true);
          toast.push(t("members.toast.loadFailed"), "error");
        } finally {
          running = false;
          if (queued !== null) {
            const next = queued;
            queued = null;
            void work(next);
          }
        }
      };
      refresh.current = (poll) => void work(poll);
      void work(false, false);
      const app = AppState.addEventListener("change", (state) => {
        if (state === "active") void work();
      });
      const timer = setInterval(() => void work(true), POLL_MS);
      const nearby = () => void refreshNearby(isPeerOnline);
      nearby();
      const unsubscribe = subscribePresence(nearby);
      const nearbyTimer = setInterval(nearby, NEARBY_MS);
      return () => {
        cancelled = true;
        focused.current = false;
        refresh.current = () => {};
        unwatch();
        app.remove();
        unsubscribe();
        clearInterval(timer);
        clearInterval(nearbyTimer);
      };
    }, [router, toast]),
  );

  // Back online: what waited can go, and what was unknown can be read. Signed
  // in or out while the page is open: it starts from nothing again.
  const before = useRef({ online, identity });
  useEffect(() => {
    const was = before.current;
    before.current = { online, identity };
    if ((online && !was.online) || was.identity !== identity) refresh.current();
  }, [online, identity]);

  async function pull() {
    setRefreshing(true);
    let missed = false;
    try {
      // Its own guard: it throws offline and without an account, and that must
      // not stop the rest. It also fills pending_invitations for other screens.
      try {
        await fetchPendingInvitations();
      } catch (err) {
        missed = true;
        console.warn("[members] invite fetch failed", err);
      }
      const kaata = await getActiveVaultId();
      if (kaata) await refreshMembers(kaata, true);
    } catch (err) {
      missed = true;
      console.warn("[members] refresh failed", err);
    } finally {
      setRefreshing(false);
    }
    // A silent failure can't be told apart from "nothing new".
    if (missed && focused.current) toast.push(t("common.refreshFailed"), "info");
  }

  return {
    snapshot,
    identity,
    role,
    may,
    can,
    current,
    open,
    signedIn,
    online,
    failed: failed && !snapshot,
    refreshing,
    pull,
    reload,
    retry: () => refresh.current(),
    focused,
  };
}
