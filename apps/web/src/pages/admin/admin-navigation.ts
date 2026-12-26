import { createContext, useContext, useEffect, type RefObject } from "react";

export const AdminNavigation = createContext<{
  hash: string;
  guard: RefObject<null | (() => boolean)>;
} | null>(null);

// The shell owns hash navigation. Warn before it changes sections or customers,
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
