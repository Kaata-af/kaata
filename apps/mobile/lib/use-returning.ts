// Giving access back to somebody who said yes to a new invitation. The owner
// confirms one person and one role, once. A lost answer is never sent again
// blindly: the list is read first.
import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { AppState } from "react-native";
import { useToast } from "../components/Toast";
import { applyForCurrentSession, captureCurrentSession, type SessionSnapshot } from "./auth";
import { t } from "./i18n";
import { completeMemberReadmission, type MemberReadmission } from "./member-readmission";
import { membersText } from "./members-copy";
import { forgetReturning, loadMembers, refreshReturning } from "./members-store";
import type { MembersView } from "./use-members";

const sameGrant = (a: MemberReadmission, b: MemberReadmission) =>
  a.invite_id === b.invite_id &&
  a.account_id === b.account_id &&
  a.role === b.role &&
  a.device_id === b.device_id &&
  a.device_pubkey === b.device_pubkey;

type Asked = { request: MemberReadmission; identity: string; vaultId: string };

export function useReturning(members: MembersView, blocked: boolean) {
  const toast = useToast();
  const { snapshot, identity } = members;
  const [stored, setAsked] = useState<Asked | null>(null);
  /** The invitation being answered right now. */
  const [busy, setBusy] = useState<string | null>(null);
  /** The list is being asked for again after a failure. */
  const [retrying, setRetrying] = useState(false);
  const asked = useRef<Asked | null>(null);
  const pending = useRef(false);
  const view = useRef(members);
  view.current = members;

  // The question stays open through an unchanged refresh and closes when the
  // grant changed, went away or can't be read any more.
  const request =
    stored && snapshot && stored.identity === identity && stored.vaultId === snapshot.vaultId
      ? (snapshot.returning.find((row) => sameGrant(row, stored.request)) ?? null)
      : null;

  const close = () => {
    asked.current = null;
    setAsked(null);
  };
  useFocusEffect(
    useCallback(() => {
      if (!pending.current) setBusy(null);
      return () => {
        asked.current = null;
        setAsked(null);
      };
    }, []),
  );

  const active = () => view.current.can("custom") && AppState.currentState === "active";

  async function restore(grant: MemberReadmission, session: SessionSnapshot, vaultId: string) {
    pending.current = true;
    setBusy(grant.invite_id);
    close();
    const current = () =>
      active() &&
      view.current.identity === identity &&
      view.current.snapshot?.vaultId === vaultId;
    const say = (work: () => void) =>
      applyForCurrentSession(session, async () => {
        if (current()) {
          forgetReturning(vaultId);
          work();
        }
      });
    try {
      await completeMemberReadmission(vaultId, grant, session, () => {
        if (!current()) throw new Error("Members changed before giving access back");
      });
      await say(() =>
        toast.push(
          membersText("gaveBack", { name: grant.name || t("members.nameUnavailable") }),
          "success",
        ),
      );
    } catch {
      await say(() => toast.push(membersText("giveBackFailed"), "error")).catch(() => undefined);
    } finally {
      pending.current = false;
      if (view.current.focused.current) setBusy(null);
      if (current()) {
        await loadMembers().catch(() => undefined);
        await refreshReturning(vaultId, session);
      }
    }
  }

  return {
    request,
    busy,
    retrying,
    ask: (grant: MemberReadmission) => {
      if (!snapshot || blocked || pending.current || !active()) return;
      asked.current = { request: grant, identity, vaultId: snapshot.vaultId };
      setAsked(asked.current);
    },
    cancel: close,
    confirm: () => {
      const session = snapshot?.returningSession;
      if (!request || !session || !snapshot || !asked.current || pending.current || !active())
        return;
      void restore(request, session, snapshot.vaultId);
    },
    retry: () => {
      if (!snapshot || retrying || !active()) return;
      setRetrying(true);
      void captureCurrentSession()
        .then((session) => refreshReturning(snapshot.vaultId, session))
        .catch(() => undefined)
        .then(() => setRetrying(false));
    },
  };
}
