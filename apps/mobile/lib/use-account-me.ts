import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import {
  type AccountMe,
  applyForCurrentSession,
  captureCurrentSession,
  fetchAccountMe,
  SessionChangedError,
  setAccountDiscovery,
} from "./auth";
import { getAccountIdSync } from "./db-tx";

// A change that is still on its way when the next page opens. That page reads the
// account after it, or it would show the setting as it was.
let changing: Promise<unknown> = Promise.resolve();

/** The account as the server knows it, read again on every visit to the page, and
 * the one setting that two pages change: "Let people find me". */
export function useAccountMe(
  signedIn: boolean,
  options: {
    /** The page is busy with something the setting must not run beside. */
    blocked: { readonly current: boolean };
    /** Read this account and no other: what the page holds belongs to it. */
    accountId?: string | null;
    onRead?: (me: AccountMe) => void;
  },
) {
  const { blocked, accountId } = options;
  const onRead = useRef(options.onRead);
  onRead.current = options.onRead;
  const [me, setMe] = useState<AccountMe | null>(null);
  const meAccount = useRef<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const savingRef = useRef(false);
  const revision = useRef(0);
  const focused = useRef(false);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      let current = true;
      const load = async () => {
        setFailure(null);
        try {
          await changing;
          const before = revision.current;
          const session = await captureCurrentSession();
          if (!current) return;
          if (!session.jwt || !session.accountId || (accountId && session.accountId !== accountId))
            return setMe(null);
          const account = await fetchAccountMe(session);
          await applyForCurrentSession(session, async () => {
            if (!current) return;
            meAccount.current = session.accountId;
            // The setting was changed while this was read: what is shown is newer.
            setMe((shown) =>
              shown && (savingRef.current || before !== revision.current)
                ? { ...account, discoveryEnabled: shown.discoveryEnabled }
                : account,
            );
            onRead.current?.(account);
          });
        } catch (err) {
          if (!current || err instanceof SessionChangedError) return;
          console.warn("[account] fetchAccountMe failed", err);
          setFailure(err);
        }
      };
      if (signedIn) void load();
      return () => {
        focused.current = false;
        current = false;
      };
    }, [signedIn, accountId, attempt]),
  );

  async function changeDiscovery(enabled: boolean) {
    // Only for the account on the screen, never for one that took its place.
    const intended = meAccount.current;
    if (
      !me ||
      !intended ||
      intended !== getAccountIdSync() ||
      savingRef.current ||
      blocked.current ||
      !focused.current
    )
      return;
    savingRef.current = true;
    revision.current++;
    setSaving(true);
    setSaveFailed(false);
    try {
      const session = await captureCurrentSession();
      if (!focused.current || session.accountId !== intended || getAccountIdSync() !== intended)
        return;
      const change = setAccountDiscovery(enabled, session);
      changing = change.catch(() => {});
      const saved = await change;
      await applyForCurrentSession(session, async () => {
        revision.current++;
        if (!focused.current) return;
        setMe((shown) => (shown ? { ...shown, discoveryEnabled: saved } : shown));
      });
    } catch (err) {
      if (!(err instanceof SessionChangedError) && focused.current) setSaveFailed(true);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return {
    /** Null until it was read, and while nobody is signed in. */
    me,
    /** Why it couldn't be read. */
    failure,
    reload: () => setAttempt((count) => count + 1),
    discovery: { saving, failed: saveFailed, change: changeDiscovery },
  };
}
