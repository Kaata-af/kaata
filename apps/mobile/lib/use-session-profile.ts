import { addNetworkStateListener } from "expo-network";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import {
  cacheSessionPicture,
  captureCurrentSession,
  type SessionSnapshot,
  type SessionUser,
} from "./auth";
import { subscribeBackgroundCycle } from "./background-cycle";
import { getPersonProfile } from "./friends-api";
import { retryFailedProfilePhotos } from "./profile-photo";

const HOUR = 60 * 60 * 1000;
type Picture = NonNullable<Awaited<ReturnType<typeof cacheSessionPicture>>>;

// Leaving and reopening Home on a slow connection can overlap lookups.
// A new sign-in must never join work started by the previous session.
let pending: { id: string; version: number; result: Promise<Picture | null> } | undefined;
function fetchPicture(id: string, session: SessionSnapshot) {
  if (pending?.id === id && pending.version === session.bindingVersion) return pending.result;
  const result = getPersonProfile(id, session)
    .then(({ person }) => cacheSessionPicture(session, person.picture_url))
    .finally(() => {
      if (pending?.result === result) pending = undefined;
    });
  pending = { id, version: session.bindingVersion, result };
  return result;
}

/** Home and Profile share the account picture shown in people search. Keep
 * the lookup independent of ledger loading and the user's sign-in method. */
export function useSessionProfile(
  accountId: string | null,
  cached: SessionUser | null,
  active: boolean,
): SessionUser | null {
  const [latest, setLatest] = useState<{ accountId: string; picture: Picture } | null>(null);
  const id = cached ? accountId : null;
  // An older Home query can finish after the photo refresh. Overlay only
  // the photo fields, leaving newer name and contact edits alone.
  const picture = latest?.accountId === id ? latest.picture : null;
  let user = id ? cached : null;
  if (user && picture && picture.picture_checked_at > (user.picture_checked_at ?? 0)) {
    user = { ...user, ...picture };
  }
  const checkedAt = user?.picture_checked_at ?? 0;
  const maxAge = user?.picture_url ? 24 * HOUR : HOUR;

  useEffect(() => {
    if (!id) setLatest(null);
    if (!id || !active) return;
    let disposed = false;
    let checking = false;
    const refresh = async () => {
      const age = Date.now() - checkedAt;
      if (disposed || checking || (checkedAt && age >= 0 && age < maxAge)) return;
      checking = true;
      try {
        const session = await captureCurrentSession();
        if (disposed || !session.jwt || session.accountId !== id) return;
        const update = await fetchPicture(id, session);
        if (!disposed && update) setLatest({ accountId: id, picture: update });
      } catch {
        // Offline, signed out or an older server. Keep the last usable photo.
      } finally {
        checking = false;
      }
    };
    const wake = () => {
      if (disposed) return;
      retryFailedProfilePhotos();
      void refresh();
    };
    const app = subscribeBackgroundCycle(wake);
    const network = addNetworkStateListener((state) => {
      if ((state.isInternetReachable ?? state.isConnected) && AppState.currentState === "active")
        wake();
    });
    void refresh();
    return () => {
      disposed = true;
      app.remove();
      network.remove();
    };
  }, [id, active, checkedAt, maxAge]);
  return user;
}
