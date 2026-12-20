import * as Network from "expo-network";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

// An offline book can still be read and edited locally. Preserve the raw
// freshness signal used by financial calculations, but don't turn an expected
// connection loss into an error banner or resurrect it on reconnect.
export function useBookSyncStatus() {
  const network = Network.useNetworkState();
  const offline = network.isConnected === false || network.isInternetReachable === false;
  const knownOffline = useRef(offline);
  knownOffline.current = offline;
  const [status, setStatus] = useState<"updated" | "offline" | "failed">("updated");
  useEffect(() => {
    // The native connectivity update can arrive after a rejected request.
    // Latch that disconnect so the old error doesn't flash on reconnect.
    if (offline) setStatus((previous) => (previous === "failed" ? "offline" : previous));
  }, [offline]);
  const setSyncFailed = useCallback((failed: boolean, confirmedOffline = false) => {
    setStatus(
      !failed ? "updated" : confirmedOffline || knownOffline.current ? "offline" : "failed",
    );
  }, []);
  return {
    offline,
    syncFailed: status !== "updated",
    syncWarning: status === "failed" && !offline,
    setSyncFailed,
  };
}

export type BookSyncReason = "manual" | "reconnect";

export function useBookSyncReconnect(
  offline: boolean,
  sync: (reason: "reconnect") => Promise<void>,
) {
  const wasOffline = useRef(offline);
  useEffect(() => {
    const restored = wasOffline.current && !offline;
    wasOffline.current = offline;
    if (restored && AppState.currentState === "active") void sync("reconnect");
  }, [offline, sync]);
}
