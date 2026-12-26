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

type Settings = { enabled: boolean; calendar: ActivityCalendar };
type Issue = "load" | "save" | "unsupported";

async function request(
  accountId: string,
  current: () => boolean,
  enabled?: boolean,
): Promise<Settings> {
  const session = await captureCurrentSession();
  if (!current() || session.accountId !== accountId || !session.jwt)
    throw new SessionChangedError();
  await applyForCurrentSession(session, async () => {});
  if (!current()) throw new SessionChangedError();
  try {
    const reply = await accountRequest(
      enabled === undefined ? "GET" : "PUT",
      "/v1/account/activity-calendar",
      enabled === undefined ? undefined : { enabled },
      session.jwt,
    );
    const calendar = readActivityCalendar(reply.activity_calendar);
    if (typeof reply.enabled !== "boolean" || !calendar)
      throw new Error("Invalid profile activity response");
    return { enabled: reply.enabled, calendar };
  } finally {
    await applyForCurrentSession(session, async () => {});
  }
}

/** The owner can preview activity independently of the public sharing preference. */
export function useOwnProfileActivity(accountId: string, active: boolean) {
  const [value, setValue] = useState<Settings | null>(null);
  const [issue, setIssue] = useState<Issue | null>(null);
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);
  const saving = useRef(false);
  const focused = useRef(active);
  focused.current = active;

  const load = useCallback(
    async (expected?: boolean) => {
      if (!focused.current || saving.current) return;
      const started = ++revision.current;
      const current = () =>
        focused.current && started === revision.current && getSessionAccountIdSync() === accountId;
      try {
        const next = await request(accountId, current);
        if (!current()) return;
        setValue(next);
        setIssue(expected !== undefined && next.enabled !== expected ? "save" : null);
      } catch (err) {
        if (!current() || err instanceof SessionChangedError) return;
        if (err instanceof SignInFailedError && err.stage === "server" && err.detail === "404") {
          setIssue("unsupported");
          setValue(null);
        } else setIssue((previous) => (previous === "save" ? previous : "load"));
      }
    },
    [accountId],
  );

  useEffect(() => {
    focused.current = active;
    setValue(null);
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

  async function change(enabled: boolean) {
    if (!active || !value || saving.current || value.enabled === enabled) return;
    const started = ++revision.current;
    const current = () =>
      focused.current && started === revision.current && getSessionAccountIdSync() === accountId;
    if (!current()) return;
    setIssue(null);
    saving.current = true;
    setBusy(true);
    let refresh = false;
    try {
      const next = await request(accountId, current, enabled);
      if (current()) setValue(next);
    } catch (err) {
      if (current() && !(err instanceof SessionChangedError)) {
        setIssue("save");
        refresh = true;
      }
    } finally {
      saving.current = false;
      setBusy(false);
      // If the server saved the change but the reply was lost, render the actual setting.
      if (refresh) void load(enabled);
      else if (!current() && focused.current) void load();
    }
  }

  return { value, issue, busy, load, change };
}
