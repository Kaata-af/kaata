import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { isSameWebSession, WebApiError, type WebSession } from "../../lib/web-auth";
import {
  getOwnProfileActivity,
  type ProfileActivityCalendarData,
} from "../../lib/web-profile-activity";
import { ActivityCalendar } from "./ActivityCalendar";
import { profileActivityCopy } from "./profile-activity-copy";
import { Button } from "./WorkspaceUI";

type Status = "loading" | "ready" | "load-error" | "unsupported";
type View = { session: WebSession; status: Status; calendar: ProfileActivityCalendarData | null };

export function OwnProfileActivity({
  session,
  online,
}: {
  session: WebSession;
  online: boolean;
}) {
  const { lang } = useI18n();
  const c = profileActivityCopy[lang];
  const id = useId();
  const pending = useRef<AbortController | null>(null);
  const [view, setView] = useState<View>();
  const current = isSameWebSession(view?.session, session) ? view : undefined;
  const calendar = current?.calendar;
  const status = current?.status ?? "loading";

  const load = useCallback(async () => {
    if (!online || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const signal = controller.signal;
    function publish(status: Status, next?: ProfileActivityCalendarData) {
      if (signal.aborted) return;
      setView((previous) => ({
        session,
        status,
        calendar:
          next ??
          (isSameWebSession(previous?.session, session) ? (previous?.calendar ?? null) : null),
      }));
    }
    publish("loading");
    try {
      publish("ready", await getOwnProfileActivity(session, signal));
    } catch (error) {
      publish(error instanceof WebApiError && error.status === 404 ? "unsupported" : "load-error");
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, [online, session]);

  useEffect(() => {
    void load();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [load]);

  if (status === "unsupported") return null;
  const message =
    online && status === "load-error" ? (
      <div>
        <p className="web-profile-error" role="alert">{c.loadError}</p>
        <Button type="button" variant="ghost" onClick={() => void load()}>
          {c.retry}
        </Button>
      </div>
    ) : !calendar ? (
      <p className="web-profile-hint" role="status">{online ? c.loading : c.offline}</p>
    ) : null;

  if (calendar)
    return (
      <section className="settings-card">
        <div className="settings-card-body">
          <ActivityCalendar calendar={calendar} />
          {message}
        </div>
      </section>
    );
  return (
    <section className="settings-card" aria-labelledby={`${id}-title`}>
      <div className="settings-card-body">
        <h2 id={`${id}-title`}>{c.title}</h2>
        {message}
      </div>
    </section>
  );
}
