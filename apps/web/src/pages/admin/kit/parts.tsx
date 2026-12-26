import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import "./kit.css";

export function Head({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="ka-head">
      <h1>{title}</h1>
      {children}
    </header>
  );
}

export function Segments<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; count?: number }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="ka-segments" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
          {option.count !== undefined && <small>{option.count.toLocaleString("en-US")}</small>}
        </button>
      ))}
    </div>
  );
}

/** How a number compares with the same time before it. */
export function Delta({ now, before }: { now: number; before: number | undefined }) {
  if (before === undefined || now === before) return null;
  const text = before
    ? `${now >= before ? "+" : ""}${Math.round((now / before - 1) * 100)}%`
    : "new";
  return (
    <span className="ka-delta" data-up={now > before}>
      {text}
    </span>
  );
}

export function Dialog({
  title,
  sub,
  busy = false,
  onClose,
  children,
}: {
  title: string;
  sub?: ReactNode;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    box.current?.showModal();
    // The browser focuses the first control. A link in the heading is no place to start.
    if (document.activeElement?.tagName === "A") box.current?.focus();
  }, []);
  return (
    <dialog
      ref={box}
      className="ka-dialog"
      tabIndex={-1}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header className="ka-dialog-head">
        <div>
          <h2 dir="auto">{title}</h2>
          {sub && <p>{sub}</p>}
        </div>
        <button
          type="button"
          className="ka-btn"
          data-look="ghost"
          data-icon
          aria-label="Close"
          disabled={busy}
          onClick={onClose}
        >
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}

export function Loading() {
  return (
    <div role="status" className="grid gap-3">
      <span className="sr-only">Loading…</span>
      {[96, 260, 180].map((height) => (
        <div key={height} className="ka-skeleton" style={{ height }} />
      ))}
    </div>
  );
}
