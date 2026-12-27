import { useLayoutEffect, useRef, type MouseEvent, type PointerEvent } from "react";

/** How long a new button ignores presses, as on the phone. The second click of a
 *  double click on a row must never land on Delete, or on an answer. */
export const ARM_MS = 350;

/** The start of a press decides. A slow second tap can begin inside the time and
 *  lift after it. Both times are milliseconds since the page was opened. */
export function tooEarly(shownAt: number, beganAt: number): boolean {
  const age = beganAt - shownAt;
  // A clock that jumped back never leaves a button dead.
  return age >= 0 && age < ARM_MS;
}

/**
 * Buttons that wait a moment after they appeared, or after `signature` changed.
 * Put `onPointerDown` on whatever holds them, and ask `takes` in their `onClick`.
 */
export function useArmedPress(signature: unknown) {
  const shownAt = useRef(0);
  const began = useRef<number | null>(null);
  const drop = useRef(false);
  useLayoutEffect(() => {
    shownAt.current = performance.now();
    // A finger that is still down meant the button from before.
    drop.current = began.current !== null;
  }, [signature]);
  return {
    onPointerDown(event: PointerEvent) {
      began.current = event.timeStamp;
      drop.current = false;
    },
    takes(event: MouseEvent): boolean {
      // The keyboard and a screen reader have no pointer: their own time counts.
      const pointer = event.detail > 0 && began.current !== null;
      const at = pointer ? began.current! : event.timeStamp;
      const dropped = pointer && drop.current;
      began.current = null;
      drop.current = false;
      return !dropped && !tooEarly(shownAt.current, at);
    },
  };
}
