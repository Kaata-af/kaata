import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { hawalaSettings, type HawalaSettings } from "../../lib/mobile-domain";
import { getWebSession, WebApiError } from "../../lib/web-auth";
import { keepHawalaSettingsCopy, readHawalaSettingsCopy } from "../../lib/web-hawala-copy";
import { requestHawalaSettings } from "../../lib/web-hawala-settings";
import { useOutbox } from "./UnsentWork";

export function useHawalaSettings(vault: string, online: boolean, onDenied?: () => void) {
  const { lang } = useI18n();
  const { enabled: keeps } = useOutbox();
  const session = useRef(getWebSession()).current;
  const fallback = lang === "en" ? "miladi" : "shamsi";
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ vault: string; settings: HawalaSettings }>();
  const [error, setError] = useState<"settingsFailed" | "upgrade" | null>(null);
  const defaults = useMemo(() => hawalaSettings({ revision: 0 }, fallback), [fallback]);
  const accept = useCallback(
    (settings: HawalaSettings) => {
      setLoaded((old) =>
        old?.vault === vault && old.settings.revision > settings.revision
          ? old
          : { vault, settings },
      );
      setError(null);
    },
    [vault],
  );
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    if (!vault || !keeps || !session) return;
    let active = true;
    void readHawalaSettingsCopy(session, vault).then((settings) => {
      if (!active || !settings) return;
      setLoaded((old) => (old?.vault === vault ? old : { vault, settings }));
    });
    return () => {
      active = false;
    };
  }, [vault, keeps, session]);
  // The newest answer, also after a change on the settings page.
  useEffect(() => {
    if (keeps && session && loaded?.vault === vault)
      void keepHawalaSettingsCopy(session, vault, loaded.settings).catch(() => {});
  }, [keeps, session, vault, loaded]);
  useEffect(() => {
    if (!vault || !online) return;
    const controller = new AbortController();
    void requestHawalaSettings(vault, fallback, controller.signal)
      .then((settings) => {
        if (!controller.signal.aborted) accept(settings);
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        if (cause instanceof WebApiError && [401, 403, 410].includes(cause.status)) {
          setLoaded(undefined);
          onDenied?.();
        }
        setError(
          cause instanceof WebApiError && cause.code === "hawala_upgrade_required"
            ? "upgrade"
            : "settingsFailed",
        );
      });
    return () => controller.abort();
  }, [vault, online, fallback, attempt, accept, onDenied]);
  const current = loaded?.vault === vault ? loaded.settings : undefined;
  return {
    settings: current?.revision ? current : defaults,
    ready: !!current,
    accept,
    error,
    refresh,
  };
}
