import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  isLimitedVault,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "../lib/db-tx";
import { bidiIsolate, ltrIsolate, textDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { onInventoryAccessChanged } from "../lib/inventory-access";
import { inventoryCopy } from "../lib/inventory-copy";
import { formatQuantity } from "../lib/inventory-model";
import { useLedgerRefresh } from "../lib/ledger-events";
import { usePro } from "../lib/pro";
import { space, typography } from "../lib/tokens";

type Lines = Awaited<ReturnType<typeof import("../lib/inventory-store").readTallyStock>>;

// Mounted only for expanded rows. The lookup uses the current book's local
// product links, never the peer's shared evidence or a full inventory refresh.
export function EntryStock({
  vault,
  account,
  kind,
  id,
  outgoing,
}: {
  vault: string;
  account: string | null;
  kind: "private" | "shared";
  id: string;
  outgoing: boolean;
}) {
  const dir = textDir(useIsRTL());
  const copy = inventoryCopy[getLocale()];
  const gold = usePro().active;
  const [items, setItems] = useState<Lines>([]);
  const [epoch, bump] = useState(0);
  const current = () =>
    getAccountIdSync() === account &&
    getActiveVaultIdSyncMaybe() === vault &&
    !isLimitedVault(vault);
  useLedgerRefresh(vault, () => bump((n) => n + 1));
  useEffect(() => {
    let live = true;
    let unsubscribe: (() => void) | undefined;
    const invalidate = () => {
      if (!live) return;
      live = false;
      setItems([]);
      bump((n) => n + 1);
    };
    const stopIdentity = onAccountIdentityChanged(invalidate);
    const stopAccess = onLimitedAccessChanged(invalidate);
    const stopInventory = onInventoryAccessChanged((book) => {
      if (book === vault) invalidate();
    });
    void (async () => {
      if (!current()) return;
      const [{ readTallyStock }, { subscribeTransactions }] = await Promise.all([
        import("../lib/inventory-store"),
        import("../lib/transaction-sync"),
      ]);
      if (!live || !current()) return;
      unsubscribe = subscribeTransactions((book, change) => {
        if (book === vault && change === "data") invalidate();
      });
      const lines = await readTallyStock(vault, kind, id);
      if (live && current()) setItems(lines);
    })().catch(() => {
      if (live) setItems([]);
    });
    return () => {
      live = false;
      stopIdentity();
      stopAccess();
      stopInventory();
      unsubscribe?.();
    };
  }, [vault, account, kind, id, epoch, gold]);
  if (!current() || !items.length) return null;
  return (
    <View style={s.section}>
      <Text style={[s.heading, dir]}>{outgoing ? copy.stockOut : copy.stockIn}</Text>
      {items.map((item, i) => (
        <Text key={i} style={[s.line, dir]}>
          {bidiIsolate(item.name) +
            " · " +
            ltrIsolate(formatQuantity(item.qty_milli)) +
            " " +
            bidiIsolate(item.unit)}
        </Text>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  section: { marginTop: space.sm, gap: space.xs },
  heading: { ...typography.bodySm, color: colors.textSubtle },
  line: { ...typography.bodySm, color: colors.textDefault },
});
