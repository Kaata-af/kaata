// Whether this phone lost its sign-in, for a tally in a shared account: writing
// there needs one. A private tally never asks. Known on the first frame.
import { useEffect, useState } from "react";
import { onSessionBindingChanged } from "./auth";
import { isSessionEnded } from "./db-tx";
import {
  onSharedWriteAccessChanged,
  peekSharedWriteAccess,
  readSharedWriteAccess,
  type SharedWriteAction,
} from "./tabs/write-access";
import type { TabLink } from "./tabs/types";

function peek(shared: boolean, link: TabLink | null, action: SharedWriteAction): boolean {
  if (!shared) return false;
  const access = link && peekSharedWriteAccess(link, action);
  return access ? !access.can && access.reason === "signed_out" : isSessionEnded();
}

/** `link` is null until the shared account was read. */
export function useSignedOut(
  shared: boolean,
  link: TabLink | null,
  action: SharedWriteAction,
): boolean {
  const [out, setOut] = useState(() => peek(shared, link, action));
  const account = link?.tab_id;
  useEffect(() => {
    setOut(peek(shared, link, action));
    if (!shared) return;
    if (!link) return onSessionBindingChanged(() => setOut(peek(shared, null, action)));
    let live = true;
    const check = () => {
      void readSharedWriteAccess(link, action).then(
        (access) => {
          if (live) setOut(!access.can && access.reason === "signed_out");
        },
        () => {},
      );
    };
    const stop = onSharedWriteAccessChanged(link, check);
    check();
    return () => {
      live = false;
      stop();
    };
    // The same account in a new object is the same account.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared, account, link?.role, link?.recording_mode, link?.closed_at, action]);
  return out;
}
