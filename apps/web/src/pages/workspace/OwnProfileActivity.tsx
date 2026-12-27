import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { isSameWebSession, type WebSession } from "../../lib/web-auth";
import {
  blankProfileActivity,
  profileActivityThrough,
  untilKabulMidnight,
  refreshProfileActivity,
  savedProfileActivity,
  type ProfileActivityCalendarData,
} from "../../lib/web-profile-activity";
import { ActivityCalendar } from "./ActivityCalendar";
import { profileActivityCopy } from "./profile-activity-copy";
import { Button } from "./WorkspaceUI";

type View = { session: WebSession; calendar: ProfileActivityCalendarData | null; failed: boolean };

/** Opens with the saved copy and refreshes it quietly. The card has one height,
 * with or without the days, and a refresh that fails is only worth a word when
 * there is nothing to show. */
export function OwnProfileActivity({ session, online }: { session: WebSession; online: boolean }) {
  const { lang } = useI18n();
  const c = profileActivityCopy[lang];
  const pending = useRef<AbortController | null>(null);
  const opened = (): View => ({
    session,
    calendar: savedProfileActivity(session),
    failed: false,
  });
  const [view, setView] = useState(opened);
  let current = view;
  if (!isSameWebSession(view.session, session)) {
    current = opened();
    setView(current);
  }
  const { calendar, failed } = current;
  const today = blankProfileActivity().end_date;
  const [, setDay] = useState(today);
  useEffect(() => {
    const check = () => setDay(blankProfileActivity().end_date);
    const timer = setTimeout(check, untilKabulMidnight());
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [today]);
  const visible = useMemo(() => calendar && profileActivityThrough(calendar, today), [calendar, today]);
  const shown = useRef(calendar);
  shown.current = calendar;

  const load = useCallback(async () => {
    if (!online || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const publish = (failed: boolean, next = shown.current) => {
      if (controller.signal.aborted) return;
      setView((previous) =>
        previous.failed === failed && previous.calendar === next
          ? previous
          : { session, calendar: next, failed },
      );
    };
    publish(false);
    try {
      publish(false, await refreshProfileActivity(session, shown.current, controller.signal));
    } catch {
      publish(true);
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

  return (
    <section className="settings-card">
      <div className="settings-card-body">
        <ActivityCalendar
          calendar={visible}
          note={
            calendar ? undefined : online && failed ? (
              <>
                <span role="alert">{c.loadError}</span>
                <Button type="button" size="sm" onClick={() => void load()}>
                  {c.retry}
                </Button>
              </>
            ) : (
              <span role="status">{online ? c.loading : c.offline}</span>
            )
          }
        />
      </div>
    </section>
  );
}
