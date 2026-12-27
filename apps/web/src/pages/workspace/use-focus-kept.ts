import { useLayoutEffect, useRef } from "react";

/** A button is switched off while its save runs, and the browser takes the focus away
 *  from it. When the save did not work, the focus comes back to where it was. */
export function useFocusKept(busy: boolean) {
  const from = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (busy) {
      from.current = document.activeElement;
      return;
    }
    const before = from.current;
    from.current = null;
    if (before instanceof HTMLElement && document.activeElement === document.body)
      before.focus({ preventScroll: true });
  }, [busy]);
}
