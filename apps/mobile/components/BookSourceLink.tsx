import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { captureCurrentSession } from "../lib/auth";
import { billBookCopy } from "../lib/bill-book-copy";
import { colors } from "../lib/colors";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  isLimitedVault,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "../lib/db-tx";
import { useIsRTL, rowDir } from "../lib/direction";
import { hawalaCopy } from "../lib/hawala-copy";
import { getLocale } from "../lib/i18n";
import { space, typography, TOUCH_MIN } from "../lib/tokens";
import { onTransactionAccessChanged } from "../lib/transaction-access";
import { readTransactions, transactionAccess } from "../lib/transaction-store";
import { subscribeTransactions } from "../lib/transaction-sync";
import { postedSale } from "../lib/transaction-view";

// Only expanded ledger rows resolve their source. A ledger reader without the
// separate book grant should see the tally, never the underlying sale or hawala.
export function BookSourceLink({
  vault,
  account,
  entry,
  hawala,
}: {
  vault: string;
  account: string | null;
  entry: string;
  hawala?: string | null;
}) {
  const [id, setId] = useState<string | null>(null);
  const current = useRef<string | null>(null);
  const rtl = useIsRTL();
  const router = useRouter();
  const valid = useCallback(
    () =>
      getActiveVaultIdSyncMaybe() === vault &&
      getAccountIdSync() === account &&
      !isLimitedVault(vault),
    [vault, account],
  );
  useFocusEffect(
    useCallback(() => {
      let version = 0;
      const reset = () => {
        version++;
        current.current = null;
        setId(null);
      };
      const load = async () => {
        reset();
        const run = version;
        try {
          const session = await captureCurrentSession();
          if (!valid() || version !== run || session.accountId !== account) return;
          if (hawala) {
            if (!session.jwt || !account || !(await transactionAccess(session, vault))) return;
            if (version !== run || !valid()) return;
            current.current = hawala;
            setId(hawala);
            return;
          }
          const result = await readTransactions(session, vault);
          if (version !== run || !valid() || !result.canAccessTransactions) return;
          const match = result.rows.find((row) => postedSale(row)?.bill?.entry_id === entry);
          current.current = match?.id ?? null;
          setId(current.current);
        } catch {
          /* Wait for a fresh grant or a synced bill. */
        }
      };
      const access = onTransactionAccessChanged((v) => {
        if (v === vault) void load();
      });
      const changed = subscribeTransactions((v) => {
        if (v === vault) void load();
      });
      const identity = onAccountIdentityChanged(reset);
      const limited = onLimitedAccessChanged(reset);
      void load();
      return () => {
        version++;
        current.current = null;
        access();
        changed();
        identity();
        limited();
      };
    }, [valid, vault, entry, account, hawala]),
  );
  if (!id || !valid()) return null;
  return (
    <Pressable
      accessibilityRole="button"
      style={[styles.link, rowDir(rtl)]}
      onPress={() => {
        if (current.current !== id || !valid()) return;
        if (hawala && account) router.push({ pathname: "/hawala", params: { id, vault, account } });
        else if (!hawala) router.push({ pathname: "/bill-book", params: { id } });
      }}
    >
      <Ionicons name="receipt-outline" color={colors.textDefault} size={17} />
      <Text style={styles.text}>
        {hawala ? hawalaCopy[getLocale()].viewHawala : billBookCopy[getLocale()].bill}
      </Text>
      <Ionicons
        name={rtl ? "chevron-back" : "chevron-forward"}
        color={colors.textSubtle}
        size={15}
      />
    </Pressable>
  );
}
const styles = StyleSheet.create({
  link: { alignItems: "center", gap: space.sm, minHeight: TOUCH_MIN, alignSelf: "stretch" },
  text: { ...typography.body, color: colors.textDefault },
});
