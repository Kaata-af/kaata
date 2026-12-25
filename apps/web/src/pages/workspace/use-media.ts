import { useCallback, useSyncExternalStore } from "react";

export const PHONE = "(max-width: 639px)";
export const SMALL_SCREEN = "(max-width: 1024px)";

export function useMedia(query: string) {
  const watch = useCallback(
    (update: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", update);
      return () => media.removeEventListener("change", update);
    },
    [query],
  );
  return useSyncExternalStore(
    watch,
    () => window.matchMedia(query).matches,
    () => false,
  );
}
