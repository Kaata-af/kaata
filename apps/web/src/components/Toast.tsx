import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

// kaata's toast system. Visual language pulled from the rest of the bundle:
// Inter weight ladder, generous padding, monochrome cards with a single colored
// accent for state, refined shadow. Bottom-right on desktop, bottom-edge on
// mobile. Build vs. library trade-off: react-hot-toast was one extra dep for
// very little win, so we ship our own.

type ToastKind = "success" | "error" | "info";

type Toast = {
  id: string;
  message: string;
  kind: ToastKind;
  action?: ToastAction;
};
/** One way back, such as Undo. `until`: when that is over, and the message with it. */
export type ToastAction = { label: string; run: () => void; until?: number };

type ToastContextValue = {
  push: (message: string, kind?: ToastKind, action?: ToastAction) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);
const TOAST_DURATION_MS = 3000;
// Long enough to notice the mistake and reach the button.
const ACTION_DURATION_MS = 8000;
// A longer message stays until it can be read.
const READING_MS = 60;
const ANIMATION_MS = 220;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const remove = useCallback(
    (id: string) => setToasts((prev) => prev.filter((t) => t.id !== id)),
    [],
  );
  const push = useCallback(
    (message: string, kind: ToastKind = "info", action?: ToastAction) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => [...prev, { id, message, kind, action }]);
      window.setTimeout(
        () => remove(id),
        action?.until
          ? Math.max(0, action.until - Date.now())
          : Math.max(
              action ? ACTION_DURATION_MS : TOAST_DURATION_MS,
              message.length * READING_MS,
            ),
      );
    },
    [remove],
  );

  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      <ToastViewport toasts={toasts} onRemove={remove} />
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}

function ToastViewport({ toasts, onRemove }: { toasts: Toast[]; onRemove: (id: string) => void }) {
  const viewport = useRef<HTMLDivElement>(null);
  // An open dialog sits in the browser's top layer. Joining it last puts a
  // message above the dialog it is about.
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element?.showPopover) return;
    if (element.matches(":popover-open")) element.hidePopover();
    if (toasts.length) element.showPopover();
  }, [toasts]);
  return (
    <div
      ref={viewport}
      popover="manual"
      aria-live="polite"
      // A page with its own bar at the bottom of a phone lifts toasts above it,
      // and an open bottom sheet sends them to the top.
      className="fixed inset-auto top-[var(--toast-top,auto)] bottom-[var(--toast-bottom,1rem)] left-4 right-4 z-50 m-0 flex h-auto w-auto flex-col gap-2 overflow-visible border-0 bg-transparent p-0 pointer-events-none sm:bottom-6 sm:left-auto sm:right-6 sm:max-w-sm"
    >
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} onRemove={() => onRemove(t.id)} />
      ))}
    </div>
  );
}

function ToastItem({ toast, onRemove }: { toast: Toast; onRemove: () => void }) {
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setEntered(true), 10);
    return () => window.clearTimeout(t);
  }, []);

  // All variants share the white card so toasts feel like calm UI rather than
  // shouting. The kind shows through the icon + accent, not the whole bg.
  const accent =
    toast.kind === "error"
      ? "text-[color:var(--pay-mark)]"
      : toast.kind === "success"
        ? "text-foreground"
        : "text-muted-foreground";

  return (
    <div
      role="status"
      className={[
        "pointer-events-auto",
        "rounded-xl border border-border bg-popover",
        "shadow-[0_10px_15px_-3px_rgba(0,0,0,0.08),_0_4px_6px_-4px_rgba(0,0,0,0.08)]",
        "transition-all ease-out",
        entered ? "opacity-100 translate-y-0" : "opacity-0 translate-y-3",
      ].join(" ")}
      style={{ transitionDuration: `${ANIMATION_MS}ms` }}
    >
      <div className="flex items-center gap-2.5 px-4 py-3">
        <div className={`shrink-0 ${accent}`}>
          <ToastIcon kind={toast.kind} />
        </div>
        <p className="text-sm font-medium text-foreground leading-snug">{toast.message}</p>
        {toast.action && (
          <button
            type="button"
            className="-my-1.5 -me-2 ms-auto shrink-0 cursor-pointer rounded-lg px-3 py-1.5 text-sm font-semibold text-foreground underline underline-offset-4 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => {
              onRemove();
              toast.action?.run();
            }}
          >
            {toast.action.label}
          </button>
        )}
      </div>
    </div>
  );
}

function ToastIcon({ kind }: { kind: ToastKind }) {
  if (kind === "success") {
    return (
      <svg
        width="18"
        height="18"
        viewBox="0 0 20 20"
        fill="none"
        aria-hidden="true"
        className="block"
      >
        <circle cx="10" cy="10" r="9" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M6.25 10.25 8.75 12.75 13.75 7.25"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (kind === "error") {
    return (
      <svg
        width="18"
        height="18"
        viewBox="0 0 20 20"
        fill="none"
        aria-hidden="true"
        className="block"
      >
        <circle cx="10" cy="10" r="9" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M7 7 13 13 M13 7 7 13"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      className="block"
    >
      <circle cx="10" cy="10" r="9" stroke="currentColor" strokeWidth="1.5" />
      <path d="M10 9 v5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="10" cy="6.25" r="1" fill="currentColor" />
    </svg>
  );
}
