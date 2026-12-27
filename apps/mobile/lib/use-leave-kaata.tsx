// Leaving a kaata: the question, what isn't sent yet, the last-owner question,
// and where to go next. Every place that leaves a kaata uses this: Kaata
// settings, "Your access" in Members, and a kaata of which part is hidden.
import * as Network from "expo-network";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { queuePendingToast, useToast } from "../components/Toast";
import { listActiveVaults, listRestorableVaults } from "./db";
import {
  clearActiveVaultId,
  getActiveVaultIdSyncMaybe,
  getDb,
  getSessionAccountIdSync,
  setActiveVaultId,
} from "./db-tx";
import { resolveAccountIdCandidates } from "./effective-account";
import { t } from "./i18n";
import { leaveText } from "./leave-copy";
import { leaveLimitedKaata } from "./leave-limited";
import { membersText } from "./members-copy";
import { leaveVaultRouted } from "./vault-router";
import type { VaultRole } from "./events";

// D-LAST-OWNER: true when nobody ELSE owns this kaata. "Me" is ANY of my ids
// (the account and this phone's device-key ids), so an owner who is listed
// twice is not mistaken for two owners. No owner at all counts as last owner:
// a kaata without one can't be repaired.
async function isLastOwner(vaultId: string, accountId: string | null): Promise<boolean> {
  const candidates = await resolveAccountIdCandidates(accountId);
  if (candidates.length === 0) return true; // no identity → lone local owner
  const db = await getDb();
  const placeholders = candidates.map(() => "?").join(",");
  const otherOwners = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM vault_members_mirror
      WHERE vault_id = ? AND role = 'owner' AND revoked_at IS NULL
        AND account_id NOT IN (${placeholders})`,
    vaultId,
    ...candidates,
  );
  return (otherOwners?.n ?? 0) === 0;
}

/** What a question was asked about. An answer never counts for anything else. */
type Subject = {
  vaultId: string;
  accountId: string | null;
  /** The kaata that was open, which for a hidden one is never itself. */
  open: string | null;
};
type Question = Subject &
  (
    | { step: "leave" }
    // A kaata can't be left ownerless.
    | { step: "lastOwner" }
    | {
        step: "notSent";
        count: number;
        /** More than the person was told a moment ago. */
        more: boolean;
        why: "tried" | "offline" | "signedOut";
      }
  );

// The kaatas that are being left right now, and the pages that show it. Not part
// of one page: somebody who goes back and opens it again, or leaves from the
// other place, finds the same button still working.
const leavingNow = new Set<string>();
const pages = new Set<(vaultId: string, busy: boolean) => void>();

export function useLeaveKaata(props: {
  vaultId: string | null;
  accountId: string | null;
  role: VaultRole;
  /** Part of it is hidden from me, so only the server can let me go. */
  limited?: boolean;
  onBusy: (busy: boolean) => void;
  /** The last owner deletes the kaata, or hands it over, instead of leaving. */
  onDelete?: () => void;
  onTransfer?: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const network = Network.useNetworkState();
  // One window for all questions, so that one never opens while another closes.
  // Its words stay while it fades away.
  const [question, setQuestion] = useState<Question | null>(null);
  const [visible, setVisible] = useState(false);
  /** The question on the screen, until its first answer. */
  const waiting = useRef<Question | null>(null);
  const inFront = useRef(false);
  const latest = useRef({ props, offline: false });
  latest.current = {
    props,
    offline: network.isConnected === false || network.isInternetReachable === false,
  };

  const showBusy = useRef((vaultId: string, busy: boolean) => {
    if (latest.current.props.vaultId === vaultId) latest.current.props.onBusy(busy);
  }).current;
  useEffect(() => {
    pages.add(showBusy);
    if (props.vaultId && leavingNow.has(props.vaultId)) showBusy(props.vaultId, true);
    return () => {
      pages.delete(showBusy);
    };
  }, [props.vaultId, showBusy]);

  function close() {
    waiting.current = null;
    setVisible(false);
  }
  useFocusEffect(
    useCallback(() => {
      inFront.current = true;
      return () => {
        // A question is a window of its own and would stay above the next page.
        inFront.current = false;
        waiting.current = null;
        setVisible(false);
      };
    }, []),
  );

  function show(next: Question) {
    waiting.current = next;
    setQuestion(next);
    setVisible(true);
  }
  /** Runs once per question, whatever else is tapped while it closes. */
  const answer = (asked: Question, act?: () => void) => () => {
    if (waiting.current !== asked) return;
    close();
    if (!act) return;
    const changed = otherAccount(asked);
    if (changed || !sameKaata(asked)) {
      toast.push(changed ? leaveText("otherAccount") : t("vaultSettings.toast.leaveFailed"), "error");
      return;
    }
    act();
  };

  const sameKaata = (asked: Subject) =>
    latest.current.props.vaultId === asked.vaultId && getActiveVaultIdSyncMaybe() === asked.open;
  // Losing the sign-in is not another account.
  const otherAccount = (asked: Subject) => {
    const now = getSessionAccountIdSync() ?? latest.current.props.accountId;
    return !!now && now !== asked.accountId;
  };

  /** `losing`: how many unsent changes the person agreed to lose. */
  async function leave(asked: Question, losing?: number) {
    const { vaultId, accountId } = asked;
    if (leavingNow.has(vaultId)) return;
    leavingNow.add(vaultId);
    const { role, limited } = latest.current.props;
    const subject: Subject = { vaultId, accountId, open: asked.open };
    const refuse = () => {
      const { offline } = latest.current;
      toast.push(
        otherAccount(asked)
          ? leaveText("otherAccount")
          : offline
            ? membersText("leaveOffline")
            : t("vaultSettings.toast.leaveFailed"),
        "error",
      );
    };
    pages.forEach((page) => page(vaultId, true));
    let moving = false;
    try {
      // Offline nobody can leave a hidden one, so nothing is asked about losing.
      if (limited && latest.current.offline) return refuse();
      // Runs first on local and on server-anchored kaatas: a helpful dialog
      // instead of a generic failure from the server.
      if (role === "owner") {
        const last = await isLastOwner(vaultId, accountId).catch((err) => {
          console.warn("[leave] last-owner check failed", err);
          // Let the leave attempt fail loudly rather than skip the check.
          return false;
        });
        if (!sameKaata(asked) || otherAccount(asked)) return refuse();
        if (last) {
          if (inFront.current && sameKaata(asked)) show({ ...subject, step: "lastOwner" });
          return;
        }
      }
      const result = await (limited ? leaveLimitedKaata : leaveVaultRouted)(
        vaultId,
        accountId,
        losing === undefined ? undefined : { confirmedPendingCount: losing },
      );
      if (!result.ok) {
        const { error } = result;
        const stillHere = inFront.current && sameKaata(asked);
        if (otherAccount(asked)) refuse();
        else if (error.kind === "pending_entries") {
          const { count } = error;
          if (!stillHere) return toast.push(leaveText("notLeft", count), "error");
          show({
            ...subject,
            step: "notSent",
            count,
            more: asked.step === "notSent" && count > asked.count,
            why: latest.current.offline
              ? "offline"
              : getSessionAccountIdSync()
                ? "tried"
                : "signedOut",
          });
        } else if (error.kind === "last_owner") {
          // Race: another change landed between the two checks.
          if (stillHere) show({ ...subject, step: "lastOwner" });
        } else refuse();
        return;
      }
      const onlyHere = "result" in result && result.result.kind === "local";
      const done =
        onlyHere && accountId && !getSessionAccountIdSync()
          ? leaveText("leftSignedOut")
          : onlyHere && latest.current.offline
            ? leaveText("leftOffline")
            : t("vaultSettings.toast.left");
      // Somebody who already went on to another kaata is not taken away from it.
      moving = (inFront.current && sameKaata(asked)) || getActiveVaultIdSyncMaybe() === vaultId;
      if (!moving) return toast.push(done, "success");
      // For the next page: toast.push would not survive router.replace.
      queuePendingToast(done, "success");
      await openAnotherKaata(vaultId, router).catch((err) => {
        // It is left all the same. The next start opens another one by itself.
        console.warn("[leave] next kaata failed", err);
        router.replace("/");
      });
    } catch (err) {
      console.warn("[leave] leave failed", err);
      refuse();
    } finally {
      leavingNow.delete(vaultId);
      // The page goes away: its button stays as it is until then.
      if (!moving) props.onBusy(false);
      pages.forEach((page) => page !== showBusy && page(vaultId, false));
    }
  }

  function wordsAndActions(asked: Question) {
    const cancel = answer(asked);
    if (asked.step === "lastOwner")
      return {
        title: t("vaultSettings.leave.lastOwner.title"),
        description: t("vaultSettings.leave.lastOwner.body"),
        // The middle action doesn't end the kaata's life: most last owners
        // want somebody else to own it, then leave.
        confirmLabel: t("vaultSettings.leave.lastOwner.archive"),
        cancelLabel: t("vaultSettings.leave.lastOwner.cancel"),
        tertiaryLabel: t("vaultSettings.leave.lastOwner.transfer"),
        onTertiary: answer(asked, () => props.onTransfer?.()),
        destructive: true,
        onConfirm: answer(asked, () => props.onDelete?.()),
        onCancel: cancel,
      };
    if (asked.step === "leave")
      return {
        title: t("vaultSettings.confirm.leave.title"),
        description:
          props.role === "owner"
            ? t("vaultSettings.confirm.leave.body.owner")
            : t("vaultSettings.confirm.leave.body.member"),
        confirmLabel: t("vaultSettings.confirm.leave.cta"),
        destructive: true,
        onConfirm: answer(asked, () => void leave(asked)),
        onCancel: cancel,
      };
    const { count, why } = asked;
    return {
      title: leaveText(asked.more ? "moreNotSent" : "notSent", count),
      description: leaveText(why, count),
      // Nothing is lost with the one that stands out.
      confirmLabel:
        why === "signedOut"
          ? t("home.safety.signIn")
          : why === "offline"
            ? t("common.retry")
            : leaveText("sendFirst"),
      guarded: true,
      onConfirm: answer(asked, () => {
        if (why === "signedOut") router.push("/sign-in");
        else void leave(asked);
      }),
      tertiaryLabel: leaveText("lose", count),
      tertiaryDestructive: true,
      onTertiary: answer(asked, () => void leave(asked, count)),
      onCancel: cancel,
    };
  }

  return {
    ask: () => {
      if (!props.vaultId || leavingNow.has(props.vaultId)) return;
      show({
        step: "leave",
        vaultId: props.vaultId,
        accountId: props.accountId,
        open: getActiveVaultIdSyncMaybe(),
      });
    },
    dialogs: question ? <ConfirmDialog visible={visible} {...wordsAndActions(question)} /> : null,
  };
}

// D-POST-LEAVE-SWITCH: the kaata I just left must stop being the open one. Go to
// another one I'm still in; with none left, to the restorable ones or home.
export async function openAnotherKaata(
  vaultId: string,
  router: { replace: (route: "/" | "/vault/archived") => void },
): Promise<void> {
  if (getActiveVaultIdSyncMaybe() !== vaultId) {
    router.replace("/");
    return;
  }
  // Server-anchored leaves don't update the local mirror at once.
  const remaining = (await listActiveVaults("recent")).filter((v) => v.id !== vaultId);
  if (remaining.length > 0) {
    await setActiveVaultId(remaining[0].id);
    router.replace("/");
    return;
  }
  await clearActiveVaultId();
  router.replace((await listRestorableVaults()).length > 0 ? "/vault/archived" : "/");
}
