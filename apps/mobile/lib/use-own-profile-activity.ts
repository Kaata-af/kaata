import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  accountRequest,
  applyForCurrentSession,
  captureCurrentSession,
  SessionChangedError,
} from "./auth";
import { getSessionAccountIdSync } from "./db-tx";
import { readActivityCalendar, type ActivityCalendar } from "./profile-activity";
import { beginActivityRead, savedActivity, saveActivity } from "./profile-activity-cache";

async function request(accountId: string, current: () => boolean): Promise<ActivityCalendar> {
  const session = await captureCurrentSession();
  if (!current() || session.accountId !== accountId || !session.jwt)
    throw new SessionChangedError();
  await applyForCurrentSession(session, async () => {});
  if (!current()) throw new SessionChangedError();
  let reply: Awaited<ReturnType<typeof accountRequest>>;
  try {
    reply = await accountRequest("GET", "/v1/account/activity-calendar", undefined, session.jwt);
  } catch (err) {
    await applyForCurrentSession(session, async () => {});
    throw err;
  }
  const calendar = readActivityCalendar(reply.activity_calendar);
  // Sign-out clears the saved copy under the same lock, so a late answer can't
  // put it back.
  return applyForCurrentSession(session, async () => {
    if (!current()) throw new SessionChangedError();
    if (!calendar) throw new Error("Invalid profile activity response");
    return saveActivity(accountId, calendar);
  });
}

/** The account owner can see the calendar even when profile discovery is off.
 *  The saved copy is there on the first render, and a visit refreshes it
 *  quietly: `failed` only matters while there is nothing to show. */
export function useOwnProfileActivity(accountId: string, active: boolean) {
  const [shown, setShown] = useState(() => ({ accountId, calendar: savedActivity(accountId) }));
  const [failed, setFailed] = useState(false);
  const revision = useRef(0);
  const focused = useRef(active);
  focused.current = active;
  const calendar = shown.accountId === accountId ? shown.calendar : savedActivity(accountId);

  const load = useCallback(async () => {
    if (!focused.current) return;
    if (getSessionAccountIdSync() !== accountId) return;
    const latest = beginActivityRead();
    const started = ++revision.current;
    const current = () =>
      latest() && focused.current && started === revision.current && getSessionAccountIdSync() === accountId;
    setFailed(false);
    try {
      const next = await request(accountId, current);
      if (!current()) return;
      setShown((previous) =>
        previous.accountId === accountId && previous.calendar === next
          ? previous
          : { accountId, calendar: next },
      );
    } catch (err) {
      if (!current() || err instanceof SessionChangedError) return;
      setFailed(true);
    }
  }, [accountId]);

  useEffect(() => {
    focused.current = active;
    if (!active) return;
    void load();
    const foreground = AppState.addEventListener("change", (state) => {
      if (state === "active") void load();
    });
    return () => {
      focused.current = false;
      revision.current++;
      foreground.remove();
    };
  }, [active, load]);

  return { calendar, failed: failed && !calendar, load };
}
