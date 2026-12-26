import { useCallback, useMemo, useSyncExternalStore } from "react";
import { readWebBrowserValue, writeWebBrowserValue } from "./web-browser-storage";

const CHANGED = "kaata:list-preference-changed";

function readIds(raw: string | null): Set<string> {
  try {
    const ids: unknown = JSON.parse(raw ?? "null");
    if (Array.isArray(ids)) return new Set(ids.filter((id) => typeof id === "string" && id));
  } catch {
    // A damaged preference can be replaced by the next change.
  }
  return new Set();
}

export function useBrowserIdSet(key: string | null) {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (!key) return () => {};
      const storage = (event: StorageEvent) => {
        if (event.key === key || event.key === null) changed();
      };
      window.addEventListener("storage", storage);
      window.addEventListener(CHANGED, changed);
      return () => {
        window.removeEventListener("storage", storage);
        window.removeEventListener(CHANGED, changed);
      };
    },
    [key],
  );
  const snapshot = useCallback(() => {
    if (!key) return null;
    try {
      return readWebBrowserValue(key);
    } catch {
      return null;
    }
  }, [key]);
  const raw = useSyncExternalStore(subscribe, snapshot, () => null);
  return {
    ids: useMemo<ReadonlySet<string>>(() => readIds(raw), [raw]),
    setIncluded(id: string, included: boolean) {
      if (!key) return;
      const next = readIds(readWebBrowserValue(key));
      if (next.has(id) === included) return;
      if (included) next.add(id);
      else next.delete(id);
      writeWebBrowserValue(key, JSON.stringify([...next]));
      window.dispatchEvent(new Event(CHANGED));
    },
  };
}
