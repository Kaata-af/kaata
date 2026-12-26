import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  accountRequest,
  applyForCurrentSession,
  captureCurrentSession,
  SessionChangedError,
  SignInFailedError,
} from "./auth";
import { getSessionAccountIdSync } from "./db-tx";
import { readActivityCalendar, type ActivityCalendar } from "./profile-activity";

type Issue = "load" | "unsupported";

async function request(
  accountId: string,
  current: () => boolean,
): Promise<ActivityCalendar> {
  const session = await captureCurrentSession();
  if (!current() || session.accountId !== accountId || !session.jwt)
    throw new SessionChangedError();
  await applyForCurrentSession(session, async () => {});
  if (!current()) throw new SessionChangedError();
  try {
    const reply = await accountRequest(
      "GET",
      "/v1/account/activity-calendar",
      undefined,
      session.jwt,
    );
    const calendar = readActivityCalendar(reply.activity_calendar);
    if (!calendar) throw new Error("Invalid profile activity response");
    return calendar;
  } finally {
    await applyForCurrentSession(session, async () => {});
  }
}

/** The account owner can see the calendar even when profile discovery is off. */
export function useOwnProfileActivity(accountId: string, active: boolean) {
  const [calendar, setCalendar] = useState<ActivityCalendar | null>(null);
  const [issue, setIssue] = useState<Issue | null>(null);
  const revision = useRef(0);
  const focused = useRef(active);
  focused.current = active;

  const load = useCallback(
    async () => {
      if (!focused.current) return;
      const started = ++revision.current;
      const current = () =>
        focused.current && started === revision.current && getSessionAccountIdSync() === accountId;
      try {
        const next = await request(accountId, current);
        if (!current()) return;
        setCalendar(next);
        setIssue(null);
      } catch (err) {
        if (!current() || err instanceof SessionChangedError) return;
        if (err instanceof SignInFailedError && err.stage === "server" && err.detail === "404") {
          setIssue("unsupported");
          setCalendar(null);
        } else setIssue("load");
      }
    },
    [accountId],
  );

  useEffect(() => {
    focused.current = active;
    setCalendar(null);
    setIssue(null);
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

  return { calendar, issue, load };
}
