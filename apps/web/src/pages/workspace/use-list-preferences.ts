// What one person has chosen about the list of customers: shared ones that are hidden
// from it, and settled ones that stay in the main list. It is part of the first frame.
import { useCallback, useMemo, useSyncExternalStore } from "react";
import {
  readHiddenSharedCustomers,
  subscribeHiddenSharedCustomers,
} from "../../lib/hidden-shared-customers";
import {
  readKeepSettledCustomers,
  subscribeKeepSettledCustomers,
} from "../../lib/web-keep-settled-customers";

const line = (ids: ReadonlySet<string>) => [...ids].sort().join(",");

/** The same set until something in it changes. */
function useIds(
  subscribe: (listener: () => void) => () => void,
  read: () => ReadonlySet<string>,
): ReadonlySet<string> {
  const text = useSyncExternalStore(
    subscribe,
    () => line(read()),
    () => "",
  );
  return useMemo(() => new Set(text ? text.split(",") : []), [text]);
}

export function useHiddenCustomers(vault: string): ReadonlySet<string> {
  return useIds(
    subscribeHiddenSharedCustomers,
    useCallback(() => readHiddenSharedCustomers(vault), [vault]),
  );
}

export function useKeptInList(vault: string): ReadonlySet<string> {
  return useIds(
    useCallback((listener) => subscribeKeepSettledCustomers(vault, listener), [vault]),
    useCallback(() => readKeepSettledCustomers(vault), [vault]),
  );
}
