import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";

/** Something read from the account. It is read again when its owner comes back to
 * the page, because they may have changed it on another device. */
export function useAccountRead<T>(read: (signal: AbortSignal) => Promise<T>, online: boolean) {
  const [value, setValue] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const reading = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    setFailed(false);
    try {
      const next = await read(controller.signal);
      if (!controller.signal.aborted) setValue(next);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    }
  }, [read]);
  /** What it is after a change. Anything still being read is older than that. */
  const replace = useCallback((next: SetStateAction<T | null>) => {
    reading.current?.abort();
    setFailed(false);
    setValue(next);
  }, []);
  useEffect(() => {
    if (!online) return;
    void load();
    const seen = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", seen);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      reading.current?.abort();
    };
  }, [load, online]);

  return { value, failed, load, replace };
}

/** Why there is nothing to see yet, and a way to try again. */
export function AccountReadState({
  value,
  failed,
  load,
  online,
  copy: c,
}: {
  value: unknown;
  failed: boolean;
  load: () => Promise<void>;
  online: boolean;
  copy: { loading: string; failed: string; offline: string; retry: string };
}) {
  if (failed && online)
    return (
      <div className="account-retry">
        <p role="alert">{c.failed}</p>
        <button type="button" className="workspace-button small" onClick={() => void load()}>
          {c.retry}
        </button>
      </div>
    );
  return value ? null : <p role="status">{online ? c.loading : c.offline}</p>;
}
