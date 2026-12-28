// Matching an account stages an addressed invitation. The separate link
// path creates a bearer invite whose role is visible before it is created.

import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as Network from "expo-network";
import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  KeyboardAvoidingView,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { RoleChoices } from "../../components/members/RoleChoices";
import { PeopleSearchSection } from "../../components/PeopleSearchSection";
import { PublicPersonAvatar } from "../../components/PublicPersonAvatar";
import { OptionSheet, SHEET_EXIT_MS } from "../../components/OptionSheet";
import {
  EmptyHint,
  NavRow,
  ScreenHeader,
  SectionGap,
  SectionHeader,
} from "../../components/SettingsScreen";
import { useToast } from "../../components/Toast";
import { colors } from "../../lib/colors";
import { usePrimary } from "../../lib/primary-theme";
import {
  applyForCurrentSession,
  captureCurrentSession,
  SessionChangedError,
  type SessionSnapshot,
} from "../../lib/auth";
import {
  getSessionAccountIdSync,
  getActiveVaultId,
  getActiveVaultIdSyncMaybe,
  onAccountIdentityChanged,
} from "../../lib/db-tx";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../../lib/direction";
import { fonts, sansLineHeight } from "../../lib/fonts";
import { getBillLanguage } from "../../lib/bill-link-settings";
import { resolveShareLang, t, tIn, type LocaleCode } from "../../lib/i18n";
import { memberRoleName, membersText } from "../../lib/members-copy";
import { membersChanged, noteInvitations, peekMembers, refreshMembers } from "../../lib/members-store";
import { icon, radius } from "../../lib/tokens";
import { useVaultPermission, useVaultRole } from "../../lib/use-vault-role";
import { useLedgerRefresh } from "../../lib/ledger-events";
import { usePeopleSearch, type DiscoveredPerson } from "../../lib/people-search";
import {
  createVaultMemberRequest,
  type VaultMemberInviteRole,
} from "../../lib/vault-member-requests";
import { getPersonProfile } from "../../lib/friends-api";
import { ApiError, createVaultInvite, listVaults } from "../../lib/vault-api";
import { readCustomRoles, type CustomVaultRole } from "../../lib/vault-custom-roles";
import { customRoleText, visibilitySummary } from "../../lib/custom-role-copy";

type InviteResult = {
  customName?: string;
  invite_url: string;
  invite_email: string;
  expires_at: number;
  role: VaultMemberInviteRole;
};
type RecipientChoice = {
  custom?: CustomVaultRole;
  person: DiscoveredPerson;
  role: VaultMemberInviteRole;
  vaultId: string;
  accountId: string;
  identity: string;
  generation: number;
  vaultName?: string;
};
type Sent = {
  person: DiscoveredPerson;
  member_readmission: boolean;
};

/** Result-row avatar well. Named so its radius is size/2 rather than a
 *  literal 22 that can drift from the diameter (lib/tokens rule 3). */
const AVATAR_SIZE = 44;

/** The server lets an invitation carry only an own role that hides something. */
const canCarry = (role: CustomVaultRole) =>
  (role.base_role === "clerk" || role.base_role === "viewer") &&
  !!visibilitySummary(role.visibility);

export default function VaultInviteScreen() {
  const primary = usePrimary();
  const router = useRouter();
  const params = useLocalSearchParams<{ profileAccountId?: string; from?: string }>();
  const profileAccountId =
    typeof params.profileAccountId === "string" ? params.profileAccountId : "";
  // Opened from their page in Members, which is right behind this one.
  const fromMember = params.from === "member";
  const isRTL = useIsRTL();
  const toast = useToast();

  const focused = useIsFocused();
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const mountedRef = useRef(true);
  const scopeGeneration = useRef(0);
  const screenSession = useRef<SessionSnapshot | null>(null);
  const [vaultId, setVaultId] = useState<string>(getActiveVaultIdSyncMaybe() ?? "");
  // Signing out retains the local ledger's account ID. Use the live signed-in
  // identity and count notifications so a batched A -> out -> A also resets.
  const identityRevision = useRef(0);
  const subscribeIdentity = useCallback(
    (notify: () => void) =>
      onAccountIdentityChanged(() => {
        identityRevision.current++;
        notify();
      }),
    [],
  );
  const identitySnapshot = useCallback(
    () => `${identityRevision.current}:${getSessionAccountIdSync() ?? ""}`,
    [],
  );
  const identity = useSyncExternalStore(subscribeIdentity, identitySnapshot, identitySnapshot);
  const accountId = getSessionAccountIdSync();
  const [attempt, setAttempt] = useState(0);
  const viewIdentity = JSON.stringify([vaultId, identity, focused, attempt, profileAccountId]);
  const latestViewIdentity = useRef(viewIdentity);
  latestViewIdentity.current = viewIdentity;
  const [loadedViewIdentity, setLoadedViewIdentity] = useState<string | null>(null);
  const viewCurrent = loadedViewIdentity === viewIdentity;
  // The actual "can call the API" gate: do we hold a valid JWT? Cached
  // app_meta.account_id can be stale (e.g. legacy install written it but
  // never bound, or a sign-in race where vault loaded before account_id
  // landed in app_meta). The JWT is the only thing httpThrowing actually
  // checks via requireJwt(), so we mirror that contract in the UI gate.
  // `null` = unknown until the effect resolves.
  const [hasJwt, setHasJwt] = useState<boolean | null>(null);
  const [role, setRole] = useState<VaultMemberInviteRole>("clerk");
  const [storedLinkMode, setLinkMode] = useState(false);
  const [confirmedRoles, setConfirmedRoles] = useState<CustomVaultRole[] | null>(null);
  // Members has read them already, so the list doesn't grow under the finger.
  // Only a role that the server has just confirmed can be sent.
  const ownRoles = confirmedRoles ?? peekMembers()?.ownRoles ?? [];
  const limitedRoles = ownRoles.filter(canCarry);
  // Changing an open invitation starts from the own role it carries.
  const carried = profileAccountId
    ? peekMembers()?.invited.find((item) => item.id === profileAccountId)?.roleName
    : null;
  const roleTouched = useRef(false);
  // Making an own role leaves this page; whom it was for is still here after.
  const makingRole = useRef<{ scope: string; person: DiscoveredPerson | null } | null>(null);
  const [custom, setCustom] = useState<CustomVaultRole | null>(null);
  const [busy, setBusy] = useState(false);
  const [storedResult, setResult] = useState<InviteResult | null>(null);
  const [storedQuery, setQuery] = useState("");
  const [storedRecipient, setRecipient] = useState<DiscoveredPerson | null>(null);
  const [storedConfirmation, setConfirmation] = useState<RecipientChoice | null>(null);
  const [storedSent, setSent] = useState<Sent | null>(null);
  // Hide old account/vault content during render, before effect cleanup runs.
  const result = viewCurrent ? storedResult : null;
  const query = viewCurrent ? storedQuery : "";
  const recipient = viewCurrent ? storedRecipient : null;
  const linkMode = viewCurrent && storedLinkMode && !profileAccountId;
  const confirmation = viewCurrent ? storedConfirmation : null;
  const sent = viewCurrent ? storedSent : null;
  const [sendError, setSendError] = useState<string | null>(null);
  const [vaultName, setVaultName] = useState<string | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileFailed, setProfileFailed] = useState(false);
  const [profileAttempt, setProfileAttempt] = useState(0);
  // Message-language picker for the invite share, when bill language is 'ask'.
  const [askLangVisible, setAskLangVisible] = useState(false);
  // Re-entry guard: the ask-sheet rows stay tappable through the 220ms exit
  // animation, so a double-tap would otherwise fire Share.share twice.
  const shareBusyRef = useRef(false);
  // Live connectivity keeps both invitation actions disabled while offline.
  // Unknown connectivity waits for the first network result.
  const network = Network.useNetworkState();
  const online =
    network.isConnected === undefined || network.isInternetReachable === undefined
      ? null
      : !!network.isConnected && !!network.isInternetReachable;
  // Pre-flight: is this kaata registered on the server yet? A local-CA kaata
  // that hasn't synced can't be shared (the API 404s). null = checking/unknown
  // (optimistic — allow, the 404 toast is the backstop); false = confirmed not
  // synced → disable Create + show a banner instead of a post-tap error.
  const [vaultOnServer, setVaultOnServer] = useState<boolean | null>(null);
  // Synchronous re-entry guard — `busy` state can't stop a same-frame
  // double-tap (setState is async); see entry/new.tsx. Double-submit
  // here mints duplicate server links.
  const submittingRef = useRef(false);

  const canInvite = useVaultPermission(vaultId, accountId, "vault.invite_member");
  const actorRole = useVaultRole(vaultId, accountId);
  const canInviteAdmin = canInvite && actorRole === "owner";
  const canInviteAdminRef = useRef(canInviteAdmin);
  canInviteAdminRef.current = canInviteAdmin;
  const canInviteRef = useRef(canInvite);
  canInviteRef.current = canInvite;
  const currentScope = !!vaultId && getActiveVaultIdSyncMaybe() === vaultId;
  const canSend =
    canInvite &&
    // Without this, a fast tap would send the plain role, which allows more.
    !(carried && !custom && !confirmedRoles && !roleTouched.current && canInviteAdmin) &&
    (!custom ||
      (canInviteAdmin &&
        role === custom.base_role &&
        (confirmedRoles ?? []).some(
          (item) =>
            canCarry(item) &&
            item.id === custom.id &&
            item.name === custom.name &&
            visibilitySummary(item.visibility) === visibilitySummary(custom.visibility),
        ))) &&
    viewCurrent &&
    focused &&
    !!accountId &&
    currentScope &&
    hasJwt === true &&
    online === true &&
    vaultOnServer !== false &&
    (!profileAccountId || (!!vaultName && !profileLoading && !profileFailed));
  const canSendRef = useRef(canSend);
  canSendRef.current = canSend;
  const peopleSearch = usePeopleSearch(
    query,
    canSend && !busy && !linkMode && !profileAccountId && !recipient && !result && !sent,
  );
  const viewSession = screenSession.current;
  const currentView = () =>
    mountedRef.current &&
    focusedRef.current &&
    latestViewIdentity.current === viewIdentity &&
    getActiveVaultIdSyncMaybe() === vaultId &&
    identitySnapshot() === identity;

  const scopeCurrent = (target: {
    vaultId: string;
    accountId: string;
    identity: string;
    generation: number;
  }) =>
    mountedRef.current &&
    focusedRef.current &&
    canInviteRef.current &&
    target.generation === scopeGeneration.current &&
    getActiveVaultIdSyncMaybe() === target.vaultId &&
    getSessionAccountIdSync() === target.accountId &&
    identitySnapshot() === target.identity;
  const refreshVault = useCallback(() => {
    setVaultId(getActiveVaultIdSyncMaybe() ?? "");
  }, []);
  useFocusEffect(refreshVault);
  useLedgerRefresh(null, refreshVault);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      scopeGeneration.current++;
    };
  }, []);

  // What (if anything) stops a link from being created right now. Checked in
  // the order the user can act on: sign in, then get online, then wait for the
  // kaata to reach the server. null while the probes are still resolving, and
  // when everything is fine — the screen shows no banner at all then.
  const blocker: "signedOut" | "offline" | "notSynced" | null =
    hasJwt === false
      ? "signedOut"
      : online === false
        ? "offline"
        : vaultOnServer === false
          ? "notSynced"
          : null;

  useEffect(() => {
    const generation = ++scopeGeneration.current;
    let alive = true;
    screenSession.current = null;
    setConfirmedRoles(null);
    const kept =
      focused && makingRole.current?.scope === `${vaultId}\0${identity}` ? makingRole.current : null;
    if (focused) makingRole.current = null;
    // Keep a limited choice across focus changes. The refreshed list must
    // confirm it before sending. Never fall back to the unrestricted preset.
    setLoadedViewIdentity(viewIdentity);
    setQuery("");
    setRecipient(kept?.person ?? null);
    setLinkMode(!!kept && !kept.person);
    setConfirmation(null);
    setSent(null);
    setSendError(null);
    setVaultName(null);
    setProfileLoading(false);
    setProfileFailed(false);
    setResult(null);
    setAskLangVisible(false);
    setHasJwt(null);
    setVaultOnServer(null);
    if (!focused)
      return () => {
        alive = false;
      };
    (async () => {
      const vid = await getActiveVaultId();
      if (!alive || generation !== scopeGeneration.current) return;
      if (!vid) {
        toast.push(t("invite.toast.noActive"), "error");
        router.back();
        return;
      }
      setVaultId(vid);
      const session = await captureCurrentSession();
      if (
        alive &&
        generation === scopeGeneration.current &&
        getActiveVaultIdSyncMaybe() === vid &&
        getSessionAccountIdSync() === accountId &&
        identitySnapshot() === identity
      ) {
        screenSession.current = session;
        setHasJwt(!!session.jwt && session.accountId === accountId);
      }
    })().catch(() => {
      if (alive && generation === scopeGeneration.current) setHasJwt(false);
    });
    return () => {
      alive = false;
    };
  }, [viewIdentity, router, toast]);

  useEffect(() => {
    if (!canInvite) {
      setRecipient(null);
      setConfirmation(null);
    }
  }, [canInvite]);

  useEffect(() => {
    if (!canInviteAdmin) {
      setRole((current) => (current === "manager" ? "clerk" : current));
      setConfirmation((current) => (current?.role === "manager" ? null : current));
    }
  }, [canInviteAdmin]);

  // Pre-flight vault-on-server check: once we have a vault + JWT + connectivity,
  // confirm the kaata is registered server-side so we can disable Create + warn
  // BEFORE the owner picks a role and taps (instead of a post-submit 404 toast).
  // Best-effort — on any error we leave it null (optimistic, 404 is the backstop).
  useEffect(() => {
    if (!vaultId || !hasJwt || online === false || !focused) return;
    let alive = true;
    const generation = scopeGeneration.current;
    (async () => {
      try {
        const vaults = await listVaults();
        if (
          alive &&
          generation === scopeGeneration.current &&
          getActiveVaultIdSyncMaybe() === vaultId
        ) {
          const book = vaults.find((v) => v.vault_id === vaultId);
          setVaultOnServer(!!book);
          setVaultName(book?.name ?? null);
          if (book?.role === "owner" && screenSession.current) {
            const choices = await readCustomRoles(vaultId, screenSession.current).catch(() => null);
            if (alive && generation === scopeGeneration.current)
              setConfirmedRoles(choices?.roles ?? []);
          }
        }
      } catch {
        if (alive && generation === scopeGeneration.current) setVaultOnServer(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [vaultId, accountId, hasJwt, online, focused]);

  // Only an explicit profile entry supplies an account selector. Never trust
  // names/roles from navigation, and never turn a failed private lookup into
  // a shareable wildcard link. Ordinary Add member search remains unchanged.
  useEffect(() => {
    if (!profileAccountId || !viewCurrent || !hasJwt || online !== true || !focused || !canInvite)
      return;
    const session = screenSession.current;
    if (!session) return;
    let alive = true;
    const generation = scopeGeneration.current;
    const current = () => alive && generation === scopeGeneration.current && currentView();
    setProfileLoading(true);
    setProfileFailed(false);
    setRecipient(null);
    setConfirmation(null);
    void getPersonProfile(profileAccountId, session, vaultId, () => {
      if (!current()) throw new SessionChangedError();
    })
      .then(async (profile) => {
        if (profile.can_receive_requests !== true)
          throw new ApiError(
            404,
            "recipient_unavailable",
            "This person cannot receive a new request",
          );
        await applyForCurrentSession(session, async () => {
          if (!current()) return;
          setRecipient(profile.person);
          const invitedRole = profile.activity?.kaata_invitation_role ?? "clerk";
          if (!roleTouched.current)
            setRole(
              invitedRole === "manager" && !canInviteAdminRef.current ? "clerk" : invitedRole,
            );
          setProfileLoading(false);
        });
      })
      .catch(() => {
        if (current()) {
          setProfileLoading(false);
          setProfileFailed(true);
        }
      });
    return () => {
      alive = false;
    };
  }, [
    profileAccountId,
    viewIdentity,
    viewCurrent,
    hasJwt,
    online,
    focused,
    canInvite,
    profileAttempt,
  ]);

  const carriedRole =
    carried && !custom && !roleTouched.current && canInviteAdmin && recipient
      ? limitedRoles.find((item) => item.name === carried && item.base_role === role)
      : undefined;
  useEffect(() => {
    if (carriedRole) setCustom(carriedRole);
  }, [carriedRole]);

  function changeQuery(value: string) {
    if (submittingRef.current) return;
    setQuery(value);
    setRecipient(null);
    setConfirmation(null);
    setSent(null);
    setSendError(null);
  }

  function selectRecipient(person: DiscoveredPerson) {
    if (!canSendRef.current || linkMode || submittingRef.current || !currentView()) return;
    Keyboard.dismiss();
    setRecipient(person);
    setConfirmation(null);
    setSendError(null);
  }

  function selectRole(value: VaultMemberInviteRole, selected?: CustomVaultRole) {
    if (
      submittingRef.current ||
      !currentView() ||
      (value === "manager" && (!canInviteAdminRef.current || linkMode))
    )
      return;
    roleTouched.current = true;
    setRole(value);
    setCustom(selected ?? null);
    setConfirmation(null);
    setSendError(null);
  }

  function makeOwnRole() {
    if (submittingRef.current || !canInviteAdminRef.current || !currentView()) return;
    makingRole.current = { scope: `${vaultId}\0${identity}`, person: recipient };
    setCustom(null);
    router.push({
      pathname: "/vault/custom-roles",
      params: { vaultId, baseRole: role === "viewer" ? "viewer" : "clerk" },
    });
  }

  function confirmRecipient() {
    if (!recipient || !accountId || !canSendRef.current || submittingRef.current || !currentView())
      return;
    if (role === "manager" && !canInviteAdminRef.current) return;
    setConfirmation({
      person: recipient,
      custom: custom ?? undefined,
      role,
      vaultId,
      accountId,
      identity,
      generation: scopeGeneration.current,
      vaultName: vaultName ?? undefined,
    });
  }

  async function sendToRecipient() {
    const choice = confirmation;
    const session = screenSession.current;
    if (
      !choice ||
      !session ||
      submittingRef.current ||
      !canSendRef.current ||
      (choice.role === "manager" && !canInviteAdminRef.current) ||
      !scopeCurrent(choice)
    )
      return;
    submittingRef.current = true;
    setConfirmation(null);
    setBusy(true);
    setSendError(null);
    try {
      await applyForCurrentSession(session, async () => {});
      if (
        !scopeCurrent(choice) ||
        !canSendRef.current ||
        (choice.role === "manager" && !canInviteAdminRef.current)
      )
        return;
      const response = await createVaultMemberRequest(
        choice.vaultId,
        {
          recipientAccountId: choice.person.account_id,
          role: choice.role,
          ...(choice.custom ? { customRoleId: choice.custom.id } : {}),
        },
        session,
      );
      // Members has the invited person on its next first frame.
      await noteInvitations(choice.vaultId, session, (invited) => [
        {
          id: choice.person.account_id,
          inviteId: response.invite_id,
          kind: "account",
          name: choice.person.name,
          picture: choice.person.picture_url ?? null,
          role: choice.role,
          roleName: choice.custom?.name ?? null,
          endsAt: response.expires_at,
          canTakeBack: true,
        },
        ...invited.filter((item) => item.id !== choice.person.account_id),
      ]);
      membersChanged();
      await applyForCurrentSession(session, async () => {
        if (!scopeCurrent(choice)) return;
        setSent({
          person: choice.person,
          member_readmission: response.member_readmission === true,
        });
        setRecipient(null);
        setQuery("");
      });
    } catch (error) {
      if (!scopeCurrent(choice)) return;
      if (error instanceof SessionChangedError) {
        setAttempt((value) => value + 1);
        return;
      }
      // Keep the chosen account and role available for an explicit retry.
      // A transient response failure must never create or share a wildcard link.
      const code = error instanceof ApiError ? error.code : "";
      const status = error instanceof ApiError ? error.status : 0;
      const key =
        code === "already_member"
          ? "invite.people.alreadyMember"
          : choice.role === "manager" && code === "owner_only"
            ? "invite.adminOwnerOnly"
            : code === "recipient_unavailable"
              ? "invite.people.unavailable"
              : code === "member_readmission_required" || code === "owner_only"
                ? "invite.people.readmission"
                : code === "invite_role_conflict"
                  ? "invite.people.roleConflict"
                  : code === "rate_limited" || code === "too_many_invites" || status === 429
                    ? "invite.tooMany"
                    : "invite.people.failed";
      setSendError(t(key));
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  async function onSubmit() {
    const session = screenSession.current;
    if (
      !session ||
      !accountId ||
      !linkMode ||
      !canSendRef.current ||
      busy ||
      submittingRef.current ||
      recipient ||
      role === "manager"
    )
      return;
    const target = { vaultId, accountId, identity, generation: scopeGeneration.current };
    submittingRef.current = true;
    setBusy(true);
    try {
      await applyForCurrentSession(session, async () => {});
      if (!scopeCurrent(target) || !canSendRef.current) return;
      // Empty email mints a LINK invite: the token is the secret, and whoever
      // opens the link + signs in (with any Google account) claims this role.
      const r = await createVaultInvite(
        vaultId,
        { email: "", role, ...(custom ? { customRoleId: custom.id } : {}) },
        session,
      );
      membersChanged();
      // Back can put Members in front before this reply. Only the roster
      // supplies the invitation id. Never cache the secret URL in its place.
      if (!scopeCurrent(target)) {
        void refreshMembers(vaultId, false).catch(() => membersChanged());
        return;
      }
      await applyForCurrentSession(session, async () => {
        if (!scopeCurrent(target)) return;
        setResult({ ...r, role, customName: custom?.name });
        toast.push(t("invite.created"), "success");
      });
    } catch (e) {
      if (!scopeCurrent(target)) return;
      if (e instanceof SessionChangedError) {
        setAttempt((value) => value + 1);
        return;
      }
      // Branch on the backend's structured error_code / status, not prose.
      const code = e instanceof ApiError ? e.code : "";
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 401 || (e instanceof Error && e.message.includes("not signed in"))) {
        toast.push(t("invite.signInRequired"), "error");
      } else if (code === "too_many_invites" || code === "rate_limited" || status === 429) {
        toast.push(t("invite.tooMany"), "error");
      } else if (
        code === "vault_not_found" ||
        code === "not_member" ||
        code === "owner_only" ||
        status === 404 ||
        status === 403
      ) {
        // local-CA vault not yet registered server-side — must sync first.
        // Same message as the not-synced banner (the old separate key said the
        // same thing and then pointed at the parked in-person flow).
        toast.push(t("invite.link.notOnServer"), "error");
      } else {
        toast.push(t("invite.failed"), "error");
        if (__DEV__) console.warn("[vault/invite] create link failed:", e);
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  async function onCopy() {
    if (!result || !viewSession || !currentView()) return;
    try {
      await applyForCurrentSession(viewSession, async () => {
        if (!currentView()) return;
        await Clipboard.setStringAsync(result.invite_url);
        if (currentView()) toast.push(t("invite.copy.done"), "success");
      });
    } catch {
      if (currentView()) toast.push(t("invite.copy.unavailable"), "error");
    }
  }

  async function shareInvite(lang: LocaleCode) {
    if (!result || !viewSession || !currentView() || shareBusyRef.current) return;
    shareBusyRef.current = true;
    try {
      await applyForCurrentSession(viewSession, async () => {});
      if (!currentView()) return;
      await Share.share({
        message: tIn(lang, "invite.shareMessage", { url: result.invite_url }),
      });
    } catch (e) {
      console.warn("[vault/invite] share failed", e);
    } finally {
      shareBusyRef.current = false;
    }
  }

  async function onShare() {
    if (!result || !viewSession || !currentView()) return;
    try {
      const pref = await getBillLanguage(vaultId);
      await applyForCurrentSession(viewSession, async () => {
        if (currentView() && pref === "ask") setAskLangVisible(true);
      });
      if (!currentView() || pref === "ask") return;
      await shareInvite(resolveShareLang(pref));
    } catch (error) {
      if (!(error instanceof SessionChangedError) && currentView())
        toast.push(t("invite.failed"), "error");
    }
  }

  function goBack() {
    if (linkMode) {
      if (submittingRef.current) return;
      setLinkMode(false);
      setResult(null);
      setRole("clerk");
      setCustom(null);
      return;
    }
    if (!profileAccountId || fromMember || !viewSession || !currentView()) {
      router.back();
      return;
    }
    // The full-page profile may have been replaced to leave a native modal.
    // Return by account selector and let that page fetch its current identity;
    // never carry a cached name, friendship state, or invitation grant back.
    void applyForCurrentSession(viewSession, async () => {
      if (currentView())
        router.dismissTo({
          pathname: "/people/[accountId]",
          params: { accountId: profileAccountId },
        });
    }).catch(() => {
      if (mountedRef.current && focusedRef.current) router.back();
    });
  }

  const showRole = canInvite && (recipient !== null || linkMode) && !sent && !result;
  // What the chosen role means for somebody who can't be asked first.
  const roleNote = custom
    ? customRoleText("limitedHelp")
    : linkMode
      ? roleDisclosure(role)
      : null;

  return (
    <SafeAreaView style={styles.container} edges={["top", "bottom"]}>
      <ScreenHeader
        title={linkMode ? t("invite.link.title") : membersText("add")}
        onBack={goBack}
        backDisabled={linkMode && busy}
        isRTL={isRTL}
        backLabel={t("common.back")}
      />

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.scrollContent}
        >
          {!canInvite ? (
            <EmptyHint
              label={membersText(actorRole === "manager" ? "adminOff" : "cantAdd")}
              isRTL={isRTL}
            />
          ) : null}
          {viewCurrent && vaultName ? (
            <EmptyHint
              label={t("peopleProfile.currentKaata", { kaata: vaultName })}
              isRTL={isRTL}
            />
          ) : null}
          {viewCurrent && profileLoading ? (
            <EmptyHint label={t("peopleSearch.loading")} isRTL={isRTL} />
          ) : null}
          {viewCurrent && profileFailed ? (
            <NavRow
              icon="refresh-outline"
              label={t("invite.people.unavailable")}
              hint={t("inbox.retry")}
              onPress={() => setProfileAttempt((value) => value + 1)}
              isRTL={isRTL}
            />
          ) : null}

          {!result && !sent && blocker ? (
            <View style={[styles.disclosure, rowDir(isRTL)]}>
              <Ionicons
                name={
                  blocker === "signedOut"
                    ? "person-circle-outline"
                    : blocker === "offline"
                      ? "cloud-offline-outline"
                      : "sync-outline"
                }
                size={icon.row}
                color={colors.danger}
                style={isRTL ? { marginLeft: 10 } : { marginRight: 10 }}
              />
              <Text style={[styles.disclosureText, textDir(isRTL)]}>
                {blocker === "signedOut"
                  ? t("invite.signInRequired")
                  : blocker === "offline"
                    ? t("invite.offline.banner")
                    : t("invite.link.notOnServer")}
              </Text>
            </View>
          ) : null}

          {sent ? (
            <>
              <View style={[styles.identityRow, rowDir(isRTL)]}>
                <View
                  style={[styles.identityAvatar, isRTL ? { marginLeft: 14 } : { marginRight: 14 }]}
                >
                  <Ionicons name="checkmark" size={icon.row} color={colors.textEmphasis} />
                </View>
                <View style={{ flex: 1 }} accessibilityLiveRegion="polite">
                  <Text style={[styles.identityName, textDir(isRTL)]}>
                    {t("invite.people.sent")}
                  </Text>
                  <Text style={[styles.identitySub, textDir(isRTL)]}>
                    {membersText("sentHint", { name: sent.person.name })}
                  </Text>
                  {sent.member_readmission ? (
                    <Text style={[styles.identitySub, textDir(isRTL)]}>
                      {t("invite.people.readmissionSent")}
                    </Text>
                  ) : null}
                </View>
              </View>
              <View style={[styles.formInset, styles.actionInset]}>
                <Button
                  label={t(
                    profileAccountId && !fromMember ? "peopleProfile.backToProfile" : "common.done",
                  )}
                  onPress={goBack}
                />
                {!profileAccountId ? (
                  <Button
                    label={membersText("addAnother")}
                    variant="secondary"
                    onPress={() => {
                      setSent(null);
                      setRole("clerk");
                      setCustom(null);
                      changeQuery("");
                    }}
                  />
                ) : null}
              </View>
            </>
          ) : !result ? (
            <>
              {canInvite && !linkMode && !profileAccountId && !recipient ? (
                <>
                  <View style={styles.formInset}>
                    <View style={[styles.searchField, rowDir(isRTL)]}>
                      <Ionicons name="search" size={icon.row} color={colors.textMuted} />
                      <TextInput
                        testID="member-invite-search"
                        value={query}
                        onChangeText={changeQuery}
                        placeholder={t("peopleSearch.placeholder")}
                        placeholderTextColor={colors.textMuted}
                        accessibilityLabel={t("invite.people.searchLabel")}
                        style={[styles.searchInput, textDir(isRTL)]}
                        maxLength={80}
                        autoCapitalize="none"
                        autoCorrect={false}
                        returnKeyType="search"
                        onSubmitEditing={() => Keyboard.dismiss()}
                        editable={canSend && !busy}
                      />
                    </View>
                  </View>
                  <PeopleSearchSection
                    search={peopleSearch}
                    onSelect={selectRecipient}
                    disabled={!canSend || busy}
                    actionLabel={t("invite.people.action")}
                    localPeople={[]}
                    visiblePeople={[]}
                  />
                  <NavRow
                    icon="link-outline"
                    label={t("invite.link.title")}
                    disabled={!canSend || busy}
                    onPress={() => {
                      if (!canSendRef.current || !currentView() || submittingRef.current) return;
                      Keyboard.dismiss();
                      setRole("clerk");
                      setCustom(null);
                      setLinkMode(true);
                    }}
                    isRTL={isRTL}
                    isLast
                  />
                </>
              ) : null}

              {recipient ? (
                <View style={styles.formInset}>
                  <View style={[styles.recipient, rowDir(isRTL)]} testID="member-invite-recipient">
                    <PublicPersonAvatar person={recipient} size={44} />
                    <View style={styles.identityDetails}>
                      <Text
                        style={[styles.identityName, textDir(isRTL)]}
                        numberOfLines={2}
                        accessibilityLabel={
                          recipient.is_gold
                            ? recipient.name + ", " + t("peopleProfile.gold")
                            : undefined
                        }
                      >
                        {recipient.name}
                      </Text>
                      {recipient.username ? (
                        <Text style={[styles.identitySub, textDir(isRTL)]}>
                          {ltrIsolate("@" + recipient.username)}
                        </Text>
                      ) : null}
                    </View>
                    {!profileAccountId ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t("invite.people.change")}
                        disabled={busy}
                        onPress={() => changeQuery(query)}
                        style={styles.changeButton}
                      >
                        <Text style={[styles.changeLabel, primary.text]}>
                          {t("invite.people.changeShort")}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {linkMode ? (
                <View style={styles.formInset}>
                  <Text style={[styles.intro, textDir(isRTL)]}>{t("invite.link.intro")}</Text>
                </View>
              ) : null}

              {showRole ? (
                <>
                  <SectionHeader label={t("invite.section.role")} isRTL={isRTL} />
                  <RoleChoices
                    value={role}
                    ownRoleId={custom?.id ?? null}
                    reasons={
                      linkMode
                        ? { manager: membersText("linkNoAdmin") }
                        : canInviteAdmin
                          ? undefined
                          : { manager: membersText("ownerPicksAdmin") }
                    }
                    disabled={!viewCurrent || busy}
                    ownRoles={ownRoles}
                    ownRolesUnder={() => canInviteAdmin}
                    ownRolesReason={(item) =>
                      limitedRoles.includes(item) ? null : membersText("ownRoleLater")
                    }
                    onRole={(value) => selectRole(value)}
                    onOwnRole={(item) => {
                      if (item.base_role === "clerk" || item.base_role === "viewer")
                        selectRole(item.base_role, item);
                    }}
                    onMakeOwnRole={canInviteAdmin ? makeOwnRole : undefined}
                    makeOwnRoleUnder="clerk"
                    isRTL={isRTL}
                  />
                  {roleNote ? (
                    <View style={styles.formInset}>
                      <Text style={[styles.identitySub, textDir(isRTL)]}>{roleNote}</Text>
                    </View>
                  ) : null}
                  <View style={[styles.formInset, styles.actionInset]}>
                    {sendError ? (
                      <Text accessibilityRole="alert" style={[styles.sendError, textDir(isRTL)]}>
                        {sendError}
                      </Text>
                    ) : null}
                    <Button
                      label={t(linkMode ? "invite.link.create" : "invite.people.send")}
                      onPress={linkMode ? onSubmit : confirmRecipient}
                      loading={busy}
                      disabled={!canSend || busy}
                    />
                  </View>
                </>
              ) : null}
            </>
          ) : (
            <>
              {/* Result: the shareable link is ready. */}
              <View style={[styles.identityRow, rowDir(isRTL)]}>
                <View
                  style={[styles.identityAvatar, isRTL ? { marginLeft: 14 } : { marginRight: 14 }]}
                >
                  <Ionicons name="link" size={icon.row} color={colors.textEmphasis} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.identityName, textDir(isRTL)]} numberOfLines={1}>
                    {t("invite.link.ready")}
                  </Text>
                  <Text style={[styles.identitySub, textDir(isRTL)]} numberOfLines={2}>
                    {t("invite.link.readySub", {
                      role: result.customName ?? memberRoleName(result.role),
                      when: formatExpires(result.expires_at),
                    })}
                  </Text>
                </View>
              </View>

              <SectionGap />
              <SectionHeader label={t("invite.section.shareLink")} isRTL={isRTL} />
              <View style={styles.formInset}>
                <View style={styles.urlBox}>
                  <Text style={styles.urlText} numberOfLines={3}>
                    {result.invite_url}
                  </Text>
                </View>
              </View>
              <NavRow
                icon="logo-whatsapp"
                label={t("invite.shareWhatsapp")}
                onPress={onShare}
                isRTL={isRTL}
                emphasis
              />
              <NavRow
                icon="copy-outline"
                label={t("invite.copy")}
                onPress={onCopy}
                isRTL={isRTL}
                isLast
              />

              <SectionGap />
              <View style={styles.formInset}>
                <Button
                  label={t("invite.link.createAnother")}
                  variant="secondary"
                  onPress={() => {
                    setResult(null);
                    setRole("clerk");
                    setCustom(null);
                  }}
                />
              </View>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      <ConfirmDialog
        visible={confirmation !== null}
        title={t("invite.people.confirmTitle")}
        description={
          confirmation
            ? t("invite.people.confirmBody", {
                name: confirmation.person.name,
                role: confirmation.custom?.name ?? memberRoleName(confirmation.role),
              }) +
              (confirmation.vaultName
                ? `\n\n${t("peopleProfile.currentKaata", { kaata: confirmation.vaultName })}`
                : "")
            : undefined
        }
        confirmLabel={t("invite.people.send")}
        onConfirm={sendToRecipient}
        onCancel={() => setConfirmation(null)}
      />

      {/* Per-send message-language picker (bill language is 'ask'). */}
      <OptionSheet
        visible={viewCurrent && askLangVisible}
        title={t("share.askLang.title")}
        options={[
          { key: "fa", label: t("settings.language.option.fa") },
          { key: "ps", label: t("settings.language.option.ps") },
          { key: "en", label: t("settings.language.option.en") },
        ]}
        selected=""
        onSelect={(k) => {
          setAskLangVisible(false);
          // Defer past the sheet's exit animation: Share.share on iOS presents
          // on the topmost VC — the still-mounted sheet Modal — and would be
          // torn down when it unmounts. +80ms covers the unmount commit.
          setTimeout(() => void shareInvite(k as LocaleCode), SHEET_EXIT_MS + 80);
        }}
        onDismiss={() => setAskLangVisible(false)}
        isRTL={isRTL}
      />
    </SafeAreaView>
  );
}

function roleDisclosure(role: VaultMemberInviteRole): string {
  return t(`invite.link.${role}Disclosure`);
}

function formatExpires(epochMs: number): string {
  const diff = epochMs - Date.now();
  if (diff <= 0) return t("invite.expiresIn.soon");
  const hours = Math.floor(diff / 3600_000);
  if (hours < 24) return t("invite.expiresIn.hours", { hours: Math.max(1, hours) });
  return t("invite.expiresIn.days", { days: Math.floor(hours / 24) });
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgDefault },

  scrollContent: { paddingBottom: 48 },
  formInset: { paddingHorizontal: 20, paddingTop: 4 },
  actionInset: { paddingTop: 16, gap: 10 },
  searchField: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 16,
    paddingHorizontal: 12,
    minHeight: 48,
    backgroundColor: colors.bgMuted,
    borderRadius: radius.sm,
  },
  searchInput: {
    flex: 1,
    minHeight: 48,
    fontSize: 15,
    fontFamily: fonts.sansRegular,
    color: colors.textDefault,
  },
  changeButton: { minHeight: 44, paddingHorizontal: 4, justifyContent: "center" },
  changeLabel: { fontFamily: fonts.sansMedium, fontSize: 14 },
  sendError: { color: colors.danger, fontFamily: fonts.sansRegular, fontSize: 13 },

  intro: {
    fontSize: 14,
    fontFamily: fonts.sansRegular,
    color: colors.textDefault,
    lineHeight: sansLineHeight(14, 20),
  },

  recipient: {
    alignItems: "center",
    gap: 10,
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
  },
  identityDetails: { flex: 1, minWidth: 0 },

  // IdentityRow-style invitation result -----------------------------------
  identityRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 12,
    minHeight: 64,
  },
  identityAvatar: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: AVATAR_SIZE / 2,
    backgroundColor: colors.bgMuted,
    alignItems: "center",
    justifyContent: "center",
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

  urlBox: {
    padding: 14,
    backgroundColor: colors.bgMuted,
    borderRadius: radius.sm,
  },
  urlText: {
    fontSize: 13,
    fontFamily: fonts.monoRegular,
    color: colors.textEmphasis,
  },

  // Blocker banner — only rendered when a link genuinely can't be created.
  disclosure: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 12,
    backgroundColor: colors.bgMuted,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  disclosureText: {
    fontSize: 13,
    fontFamily: fonts.sansMedium,
    color: colors.textDefault,
    flex: 1,
  },
});
