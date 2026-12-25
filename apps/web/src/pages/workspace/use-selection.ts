import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import { useBackLayer } from "./back-stack";

// Shift and a click picks everything between the last row and this one.
export function between(rows: readonly string[], from: string | null, to: string) {
  const [a, b] = [from === null ? -1 : rows.indexOf(from), rows.indexOf(to)];
  return a < 0 || b < 0 ? [to] : rows.slice(Math.min(a, b), Math.max(a, b) + 1);
}

// Selecting rows of a list. `inView` is what the current search shows, in order.
// Rows picked earlier stay picked while the search changes, and drop out only
// once they are gone for good.
export function useSelection({
  enabled,
  rows,
  inView = rows,
}: {
  enabled: boolean;
  rows: readonly string[];
  inView?: readonly string[];
}) {
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const last = useRef<string | null>(null);
  const active = enabled && picked !== null;
  const ids = useMemo(
    () => (picked ? new Set(rows.filter((id) => picked.has(id))) : new Set<string>()),
    [picked, rows],
  );
  const all = inView.length > 0 && inView.every((id) => ids.has(id));
  function start(id?: string) {
    if (!enabled) return;
    last.current = id ?? null;
    setPicked(new Set(id ? [id] : []));
  }
  function stop() {
    setPicked(null);
  }
  function toggle(id: string, range = false) {
    const run = range ? between(inView, last.current, id) : [id];
    const next = new Set(ids);
    for (const row of run) ids.has(id) ? next.delete(row) : next.add(row);
    last.current = id;
    setPicked(next);
  }
  function toggleAll() {
    const next = new Set(ids);
    for (const row of inView) all ? next.delete(row) : next.add(row);
    setPicked(next);
  }

  // Back and Escape leave the selection before they leave the page.
  useBackLayer(active, stop);
  useEffect(() => {
    if (!enabled) stop();
  }, [enabled]);
  useEffect(() => {
    if (!active) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector("dialog[open], [data-radix-popper-content-wrapper]")) return;
      stop();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [active]);
  return { active, ids, all, some: inView.length > 0, start, stop, toggle, toggleAll };
}
export type Selection = ReturnType<typeof useSelection>;

// Holding a finger on a row starts selecting with that row, as in the phone app.
export function useHoldToSelect(selection: Selection | undefined) {
  const timer = useRef(0);
  const from = useRef({ x: 0, y: 0 });
  const held = useRef(false);
  const release = () => window.clearTimeout(timer.current);
  useEffect(() => release, []);
  if (!selection) return {};
  return {
    onPointerDown(event: React.PointerEvent) {
      held.current = false;
      release();
      const row = (event.target as Element).closest<HTMLElement>("[data-pick]");
      if (event.pointerType === "mouse" || selection.active || !row) return;
      from.current = { x: event.clientX, y: event.clientY };
      timer.current = window.setTimeout(() => {
        held.current = true;
        navigator.vibrate?.(10);
        selection.start(row.dataset.pick);
      }, 420);
    },
    onPointerMove(event: React.PointerEvent) {
      if (Math.hypot(event.clientX - from.current.x, event.clientY - from.current.y) > 10)
        release();
    },
    onPointerUp: release,
    onPointerCancel: release,
    onContextMenu(event: SyntheticEvent) {
      if (held.current) event.preventDefault();
    },
    // The finger lifting is not a tap on the row it just picked.
    onClickCapture(event: SyntheticEvent) {
      if (!held.current) return;
      held.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
