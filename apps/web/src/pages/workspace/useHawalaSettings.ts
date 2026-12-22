import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { hawalaSettings, type HawalaSettings } from "../../lib/mobile-domain";
import { WebApiError } from "../../lib/web-auth";
import { requestHawalaSettings } from "../../lib/web-hawala-settings";

export function useHawalaSettings(vault: string, online: boolean, onDenied?: () => void) {
  const { lang } = useI18n();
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
