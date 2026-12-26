import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { isSameWebSession, WebApiError, type WebSession } from "../../lib/web-auth";
import {
  getOwnProfileActivity,
  setOwnProfileActivity,
  type OwnProfileActivity,
} from "../../lib/web-profile-activity";
import { ProfileActivityCalendar } from "./ProfileActivityCalendar";
import { profileActivityCopy } from "./profile-activity-copy";
import { Button } from "./WorkspaceUI";

type Status = "loading" | "saving" | "ready" | "load-error" | "save-error" | "unsupported";
type View = { session: WebSession; status: Status; result: OwnProfileActivity | null };

export function ProfileActivitySetting({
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
  const result = current?.result;
  const status = current?.status ?? "loading";

  const request = useCallback(
    async (enabled?: boolean) => {
      if (!online || pending.current) return;
      const controller = new AbortController();
      pending.current = controller;
      const signal = controller.signal;
      const writing = enabled !== undefined;
      function publish(status: Status, next?: OwnProfileActivity) {
        if (signal.aborted) return;
        setView((previous) => ({
          session,
          status,
          result:
            next ??
            (isSameWebSession(previous?.session, session) ? (previous?.result ?? null) : null),
        }));
      }
      publish(writing ? "saving" : "loading");
      try {
        const result = writing
          ? await setOwnProfileActivity(session, enabled, signal)
          : await getOwnProfileActivity(session, signal);
        publish("ready", result);
      } catch (error) {
        if (!writing && error instanceof WebApiError && error.status === 404)
          publish("unsupported");
        else publish(writing ? "save-error" : "load-error");
      } finally {
        if (pending.current === controller) pending.current = null;
      }
    },
    [online, session],
  );

  useEffect(() => {
    void request();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [request]);

  if (status === "unsupported") return null;
  const error = status === "load-error" || status === "save-error";
  const progress = !online
    ? c.offline
    : status === "loading"
      ? c.loading
      : status === "saving"
        ? c.saving
        : "";
  const messages = (
    <>
      {progress && (
        <p className="web-profile-hint" role="status">
          {progress}
        </p>
      )}
      {online && error && (
        <div>
          <p className="web-profile-error" role="alert">
            {status === "load-error" ? c.loadError : c.saveError}
          </p>
          <Button type="button" variant="ghost" onClick={() => void request()}>
            {c.retry}
          </Button>
        </div>
      )}
    </>
  );
  if (!result)
    return (
      <section className="settings-card" aria-labelledby={`${id}-title`}>
        <div className="settings-card-body">
          <h2 id={`${id}-title`}>{c.title}</h2>
          {messages}
        </div>
      </section>
    );
  return (
    <ProfileActivityCalendar calendar={result.activity_calendar}>
      <div className="profile-activity-sharing">
        <div className="web-profile-discovery-row">
          <h3 id={`${id}-label`}>{c.share}</h3>
          {!error && (
            <button
              type="button"
              role="switch"
              className="web-profile-discovery-switch"
              aria-checked={result.enabled}
              aria-labelledby={`${id}-label`}
              aria-describedby={`${id}-hint`}
              disabled={!online || status !== "ready"}
              onClick={() => void request(!result.enabled)}
            >
              <span aria-hidden="true" className="web-profile-discovery-track">
                <span />
              </span>
            </button>
          )}
        </div>
        <p className="web-profile-hint" id={`${id}-hint`}>
          {c.sharingHint}
        </p>
        {messages}
      </div>
    </ProfileActivityCalendar>
  );
}
