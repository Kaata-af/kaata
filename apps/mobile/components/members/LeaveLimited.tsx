// "Leave this kaata" for somebody from whom part of it is hidden. They have no
// Kaata settings, and no local seat to sign with, so only the server can do it.
import * as Network from "expo-network";
import { useState } from "react";
import { getSessionAccountIdSync } from "../../lib/db-tx";
import { membersText } from "../../lib/members-copy";
import { useLeaveKaata } from "../../lib/use-leave-kaata";
import { LoadingIndicator } from "../LoadingIndicator";
import { NavRow } from "../SettingsScreen";

export function LeaveLimited(props: { vaultId: string; disabled: boolean; isRTL: boolean }) {
  const network = Network.useNetworkState();
  const offline = network.isConnected === false || network.isInternetReachable === false;
  const [busy, setBusy] = useState(false);
  const leave = useLeaveKaata({
    vaultId: props.vaultId,
    accountId: getSessionAccountIdSync(),
    role: "viewer",
    limited: true,
    onBusy: setBusy,
  });

  return (
    <>
      <NavRow
        icon="exit-outline"
        label={membersText("leave")}
        hint={membersText(offline ? "leaveOffline" : "leaveHint")}
        hintLines={0}
        danger
        disabled={props.disabled || offline || busy}
        trailing={busy ? <LoadingIndicator size="small" /> : undefined}
        onPress={leave.ask}
        isRTL={props.isRTL}
        isLast
      />
      {leave.dialogs}
    </>
  );
}
