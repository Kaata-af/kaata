import { createContext, useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../../lib/i18n";
import type { WebSession } from "../../lib/web-auth";
import { keepGoldCopy, readGoldCopy } from "../../lib/web-copies";
import { getWebProStatus, webProAccess, type WebProStatus } from "../../lib/web-pro";
import { WEB_ROUTES } from "../../lib/web-routes";

const UPDATE_EVENT = "kaata:web-pro-updated";

// One workspace subscription read covers private and shared editors, including portals.
export const WebProAccess = createContext<ReturnType<typeof webProAccess>>("loading");

function ExternalArrow() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      width="16"
      height="16"
      fill="none"
      className="inline-block shrink-0"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth="1.5"
    >
      <path d="M5 15 15 5M6 5h9v9" />
    </svg>
  );
}

export function GoldLink() {
  const { t } = useI18n();
  return (
    <Link className="workspace-inline-link" to={WEB_ROUTES.subscription} aria-haspopup="dialog">
      {t("pricing.pro.name")} <ExternalArrow />
    </Link>
  );
}

export function refreshWebProDisplays() {
  window.dispatchEvent(new Event(UPDATE_EVENT));
}

export function useWebProStatus(session: WebSession) {
  const [status, setStatus] = useState<WebProStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setFailed(false);
    try {
      const next = await getWebProStatus(session, controller.signal);
      if (!controller.signal.aborted) {
        setStatus(next);
        keepGoldCopy(session, next).catch(() => {});
      }
      return next;
    } catch {
      if (!controller.signal.aborted) setFailed(true);
      return null;
    }
  }, [session]);
  useEffect(() => {
    void refresh();
    const update = () => {
      void refresh();
    };
    window.addEventListener("focus", update);
    window.addEventListener(UPDATE_EVENT, update);
    return () => {
      request.current?.abort();
      window.removeEventListener("focus", update);
      window.removeEventListener(UPDATE_EVENT, update);
    };
  }, [refresh]);
  // An editor can stay open beyond expiry. Recheck then, even without a focus change.
  useEffect(() => {
    if (status?.status !== "active" || !status.subscription_expires_at) return;
    const remaining = Date.parse(status.subscription_expires_at) - Date.now();
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => void refresh(), Math.min(remaining + 100, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [status, refresh]);
  return { status, failed, refresh, access: webProAccess(status, failed) } as const;
}

/** For the books. Without an answer, the last known plan counts. */
export function useWorkspaceGold(session: WebSession) {
  const { status, failed } = useWebProStatus(session);
  const [copy, setCopy] = useState<WebProStatus | null>(null);
  useEffect(() => {
    let left = false;
    void readGoldCopy(session).then((found) => {
      if (!left) setCopy(found ?? null);
    });
    return () => {
      left = true;
    };
  }, [session]);
  return webProAccess(status ?? copy, failed);
}
