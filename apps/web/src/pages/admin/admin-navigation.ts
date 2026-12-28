import { createContext, useContext, useEffect, useMemo, type RefObject } from "react";
import { readAdminURL } from "./admin-url";

export const AdminNavigation = createContext<{
  url: string;
  guard: RefObject<null | (() => boolean)>;
  /** Opens a page. Replacing keeps Back from returning to the current address. */
  open: (url: string, replace?: boolean) => void;
} | null>(null);

/** The page the address asks for, with its customer and its view. */
export function useAdminPage() {
  const url = useContext(AdminNavigation)?.url ?? "/";
  return useMemo(() => readAdminURL(url), [url]);
}

// The shell owns navigation. Warn before it changes sections or customers,
// including browser Back, and also protect reloads while an editor is open.
export function useAdminDraft(
  editing: boolean,
  message = "Leave this customer? Unsaved details will be lost. If you submitted a change, check the history before trying again.",
) {
  const guard = useContext(AdminNavigation)?.guard;
  useEffect(() => {
    if (!editing || !guard) return;
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    guard.current = () => window.confirm(message);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      guard.current = null;
    };
  }, [editing, guard, message]);
}
