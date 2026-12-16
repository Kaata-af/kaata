import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { captureCurrentSession } from "../lib/auth";
import { colors } from "../lib/colors";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  isLimitedVault,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "../lib/db-tx";
import { bidiIsolate, ltrIsolate, textDir, useIsRTL } from "../lib/direction";
import { formatAmount } from "../lib/format";
import { getLocale } from "../lib/i18n";
import { useLedgerRefresh } from "../lib/ledger-events";
import { space, typography } from "../lib/tokens";
import { transferCopy } from "../lib/transfer-copy";

type Peer = Awaited<ReturnType<typeof import("../lib/transfers").readTransferPeer>>;

// Only an expanded private row needs the opposite account's identifying details.
// Keep them out of the stored note and out of shared/exported history.
export function TransferPeerDetails({
  vault,
  account,
  id,
}: {
  vault: string;
  account: string | null;
  id: string;
}) {
  const dir = textDir(useIsRTL());
  const copy = transferCopy[getLocale()];
  const [peer, setPeer] = useState<Peer>(null);
  const focused = useRef(false);
  const generation = useRef(0);
  const current = useCallback(
    () =>
      getActiveVaultIdSyncMaybe() === vault &&
      getAccountIdSync() === account &&
      !isLimitedVault(vault),
    [vault, account],
  );
  const reload = useCallback(() => {
    if (!focused.current) return;
    const run = ++generation.current;
    const active = () => generation.current === run && current();
    setPeer(null);
    if (!active()) return;
    void (async () => {
      const [{ readTransferPeer }, session] = await Promise.all([
        import("../lib/transfers"),
        captureCurrentSession(),
      ]);
      if (!active()) return;
      const result = await readTransferPeer(session, vault, id);
      if (active()) setPeer(result);
    })().catch(() => {
      // No peer is safer than displaying a previous result on a failed access check.
    });
  }, [current, vault, id]);
  useLedgerRefresh(vault, reload);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      const stopIdentity = onAccountIdentityChanged(reload);
      const stopAccess = onLimitedAccessChanged(reload);
      reload();
      return () => {
        generation.current++;
        focused.current = false;
        stopIdentity();
        stopAccess();
      };
    }, [reload]),
  );

  if (!current()) return null;
  return (
    <View style={s.details}>
      {peer && (
        <Text style={[s.peer, dir]}>
          {copy[peer.side]} · {bidiIsolate(peer.name)} ·{" "}
          {ltrIsolate(formatAmount(peer.amount) + " " + peer.currency)}
        </Text>
      )}
      <Text style={[s.hint, dir]}>{copy.reverseHint}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  details: { marginTop: space.sm, gap: space.xs },
  peer: { ...typography.label, color: colors.textDefault },
  hint: { ...typography.bodySm, color: colors.textSubtle },
});
