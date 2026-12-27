// Handing a kaata over to a member. Moved from app/vault/members.tsx as it was:
// one activation, the dialog gone before anything starts, the same account and
// kaata checked before and after, and a finished transfer never reported as failed.
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { queuePendingToast, useToast } from "../components/Toast";
import {
  applyForUnchangedLocalSession,
  captureCurrentSession,
  type SessionSnapshot,
} from "./auth";
import { getAppMeta } from "./db";
import { getActiveVaultIdSyncMaybe } from "./db-tx";
import { t } from "./i18n";
import { transferVaultOwnership } from "./vault-router";

export type TransferTarget = { id: string; name: string };
type TransferRequest = {
  id: number;
  vaultId: string;
  accountId: string | null;
  target: TransferTarget;
  session: Promise<SessionSnapshot | null>;
};

// ConfirmDialog fades out in 140 ms. Begin the transfer after its closed
// render has committed, with room for native Modal dismissal before any pop.
const TRANSFER_CONFIRM_EXIT_MS = 300;

export function useOwnershipTransfer(props: {
  vaultId: string;
  accountId: string | null;
  isOwner: boolean;
  reload: () => Promise<unknown>;
}) {
  const { vaultId, accountId, isOwner, reload } = props;
  const router = useRouter();
  const toast = useToast();
  const [target, setTarget] = useState<TransferTarget | null>(null);
  const [request, setRequest] = useState<TransferRequest | null>(null);
  const focused = useRef(false);
  const pending = useRef(false);
  const latest = useRef(0);
  const scope = useRef({ vaultId, accountId });
  scope.current = { vaultId, accountId };

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      return () => {
        focused.current = false;
        ++latest.current;
        pending.current = false;
        setTarget(null);
        setRequest(null);
      };
    }, []),
  );

  function confirm() {
    if (
      !target ||
      pending.current ||
      !focused.current ||
      !isOwner ||
      getActiveVaultIdSyncMaybe() !== vaultId
    )
      return;
    // The same callback can fire twice before React closes the dialog.
    // Claim the operation synchronously, rather than relying on its rerender.
    pending.current = true;
    setTarget(null);
    setRequest({
      id: ++latest.current,
      vaultId,
      accountId,
      target,
      session: captureCurrentSession().catch((err) => {
        console.warn("[transfer] session failed", err);
        return null;
      }),
    });
  }

  useEffect(() => {
    if (!request) return;
    let cancelled = false;
    const current = () =>
      !cancelled &&
      focused.current &&
      request.id === latest.current &&
      getActiveVaultIdSyncMaybe() === request.vaultId &&
      scope.current.vaultId === request.vaultId &&
      scope.current.accountId === request.accountId;
    const applyCurrent = <T>(session: SessionSnapshot, work: () => Promise<T>) =>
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
      const { name } = request.target;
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
          request.target.id,
          request.accountId,
          "editor",
          { expectedSession: session, shouldContinue: current },
        );
        transferred = res.ok;
        const handled = await applyCurrent(session, async () => {
          if (!res.ok) {
            console.warn("[transfer] rejected:", res.error.kind);
            const message =
              res.error.kind === "not_member"
                ? t("members.toast.transferNotMember", { name })
                : res.error.kind === "sync_required"
                  ? t("members.toast.transferSyncRequired")
                  : t("members.toast.transferFailed");
            toast.push(message, "error");
            return true;
          }
          // Returning does not depend on another database read. A failed
          // cosmetic reload must never turn a completed transfer into failure.
          queuePendingToast(t("members.toast.transferred", { name }), "success");
          router.back();
          return true;
        });
        if (!res.ok && handled && current())
          await reload().catch((err) => console.warn("[transfer] reload failed", err));
      } catch (err) {
        if (transferred) {
          if (__DEV__) console.warn("[transfer] completion skipped", err);
          return;
        }
        if (session)
          await applyCurrent(session, async () => {
            console.warn("[transfer] failed", err);
            toast.push(t("members.toast.transferFailed"), "error");
          }).catch(() => undefined);
      } finally {
        if (!cancelled && request.id === latest.current) {
          pending.current = false;
          if (focused.current) setRequest(null);
        }
      }
    };
    const timer = setTimeout(() => void run(), TRANSFER_CONFIRM_EXIT_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [request, reload, router, toast]);

  return {
    target,
    /** Everything else on the page waits meanwhile. */
    busy: request !== null,
    ask: (person: TransferTarget) => {
      if (isOwner && !pending.current && request === null) setTarget(person);
    },
    cancel: () => setTarget(null),
    confirm,
  };
}
