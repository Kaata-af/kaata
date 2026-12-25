import { useEffect } from "react";

// Every workspace dialog already owns a cancel handler that knows when a save
// is running and when to step back first. A tap outside, or a downward drag on
// a phone, asks through that same handler. Both are refused once something has
// been typed, so an unfinished entry is never lost to a stray touch. A dialog
// that knows better says so with data-keep, for example after it has saved.
const sheets = "dialog.workspace-dialog[open], .nav-popover";
const grips = ".workspace-dialog-heading, .sheet-grip";
const controls = "button, a, input, select, textarea, label";

export function releasesSheet(offset: number, height: number, velocity: number) {
  return offset > Math.min(140, height * 0.25) || (offset > 24 && velocity > 0.45);
}

type Drag = {
  sheet: HTMLElement;
  pointer: number;
  start: number;
  offset: number;
  active: boolean;
  last: { y: number; time: number };
  velocity: number;
};

function installDialogGestures(document: Document) {
  const view = document.defaultView!;
  const phone = view.matchMedia("(max-width: 639px)");
  const still = view.matchMedia("(prefers-reduced-motion: reduce)");
  const edited = new WeakSet<Element>();
  let pressed: HTMLDialogElement | null = null;
  let drag: Drag | null = null;

  const locked = (sheet: HTMLElement) =>
    sheet.dataset.keep ? sheet.dataset.keep === "true" : edited.has(sheet);

  function requestClose(sheet: HTMLElement) {
    sheet.dispatchEvent(
      sheet instanceof view.HTMLDialogElement
        ? new Event("cancel", { cancelable: true })
        : new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  }
  function settle(sheet: HTMLElement, from: number) {
    sheet.style.removeProperty("translate");
    if (from && !still.matches)
      sheet.animate([{ translate: `0 ${from}px` }, { translate: "0 0" }], {
        duration: 280,
        easing: "cubic-bezier(0.32, 0.72, 0, 1)",
      });
  }
  function nudge(sheet: HTMLElement) {
    if (!still.matches)
      sheet.animate([{ scale: 1 }, { scale: 1.012 }, { scale: 1 }], { duration: 200 });
  }
  function outside(sheet: HTMLElement, event: MouseEvent) {
    const box = sheet.getBoundingClientRect();
    return (
      event.clientX < box.left ||
      event.clientX > box.right ||
      event.clientY < box.top ||
      event.clientY > box.bottom
    );
  }

  function changed(event: Event) {
    const field = event.target as Element | null;
    if (!field?.closest || field.matches('[type="search"]')) return;
    const dialog = field.closest("dialog");
    if (dialog) edited.add(dialog);
  }
  function down(event: PointerEvent) {
    const target = event.target as Element | null;
    pressed =
      target instanceof view.HTMLDialogElement && target.matches(sheets) && outside(target, event)
        ? target
        : null;
    if (event.pointerType === "mouse" || !event.isPrimary || !phone.matches) return;
    if (!target?.closest(grips) || target.closest(controls)) return;
    const sheet = target.closest<HTMLElement>(sheets);
    if (!sheet) return;
    drag = {
      sheet,
      pointer: event.pointerId,
      start: event.clientY,
      offset: 0,
      active: false,
      last: { y: event.clientY, time: event.timeStamp },
      velocity: 0,
    };
  }
  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const distance = event.clientY - drag.start;
    if (!drag.active) {
      if (Math.abs(distance) < 5) return;
      if (distance < 0) {
        drag = null;
        return;
      }
      drag.active = true;
    }
    const elapsed = event.timeStamp - drag.last.time;
    if (elapsed > 0)
      drag.velocity = drag.velocity * 0.4 + ((event.clientY - drag.last.y) / elapsed) * 0.6;
    drag.last = { y: event.clientY, time: event.timeStamp };
    // A sheet that holds unsaved work gives a little, then stays.
    drag.offset = Math.max(0, locked(drag.sheet) ? Math.min(36, distance * 0.2) : distance);
    drag.sheet.style.translate = `0 ${drag.offset}px`;
  }
  function up(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const { sheet, active, offset, velocity } = drag;
    drag = null;
    if (!active) return;
    const height = sheet.getBoundingClientRect().height;
    if (event.type === "pointercancel" || locked(sheet) || !releasesSheet(offset, height, velocity))
      return settle(sheet, offset);
    if (still.matches) {
      sheet.style.removeProperty("translate");
      return requestClose(sheet);
    }
    const exit = sheet.animate([{ translate: `0 ${offset}px` }, { translate: `0 ${height}px` }], {
      duration: 180,
      easing: "ease-in",
      fill: "forwards",
    });
    exit.onfinish = () => {
      requestClose(sheet);
      // A dialog may step back or finish a save instead of closing.
      view.setTimeout(() => {
        if (!sheet.isConnected || sheet.dataset.state === "closed") return;
        exit.cancel();
        settle(sheet, height);
      }, 60);
    };
  }
  function click(event: MouseEvent) {
    const dialog = pressed;
    pressed = null;
    if (!dialog || event.target !== dialog || !outside(dialog, event)) return;
    if (locked(dialog)) nudge(dialog);
    else requestClose(dialog);
  }

  const listeners = [
    ["input", changed],
    ["change", changed],
    ["pointerdown", down],
    ["pointermove", move],
    ["pointerup", up],
    ["pointercancel", up],
    ["click", click],
  ] as [string, EventListener][];
  for (const [type, listener] of listeners) document.addEventListener(type, listener, true);
  return () => {
    for (const [type, listener] of listeners) document.removeEventListener(type, listener, true);
  };
}

export function useDialogGestures() {
  useEffect(() => installDialogGestures(document), []);
}
