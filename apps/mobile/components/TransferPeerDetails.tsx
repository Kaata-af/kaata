import { StyleSheet, Text } from "react-native";
import { colors } from "../lib/colors";
import { getCurrencyLabel } from "../lib/currency";
import { bidiIsolate, ltrIsolate, textDir, useIsRTL } from "../lib/direction";
import { formatMinorAmount } from "../lib/money";
import type { PeerFact } from "../lib/record-view";
import { space, typography } from "../lib/tokens";

// What a transfer between two currencies was for the other customer, on an opened
// private row and only for somebody who may see the books (lib/entry-facts.ts). It
// stays out of the stored note and out of shared or exported history.
export function TransferPeerDetails({ peer }: { peer: PeerFact }) {
  const dir = textDir(useIsRTL());
  return (
    <Text style={[s.peer, dir]}>
      {bidiIsolate(peer.name)} ·{" "}
      {ltrIsolate(formatMinorAmount(peer.minor) + " " + getCurrencyLabel(peer.currency))}
    </Text>
  );
}

const s = StyleSheet.create({
  peer: { ...typography.label, marginTop: space.sm, color: colors.textDefault },
});
