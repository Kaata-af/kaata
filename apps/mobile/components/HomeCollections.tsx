import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { captureCurrentSession } from "../lib/auth";
import { collections, isMetal } from "../lib/business-summary";
import { summaryCopy } from "../lib/business-summary-copy";
import { readToday } from "../lib/business-summary-data";
import { colors } from "../lib/colors";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  isLimitedVault,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "../lib/db-tx";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { useLedgerRefresh } from "../lib/ledger-events";
import { shiftLocalDay } from "../lib/tally-date-filter";
import { space, TOUCH_MIN, typography } from "../lib/tokens";
import { TransactionAccessError } from "../lib/transaction-store";
import { subscribeTransactions } from "../lib/transaction-sync";
import { formatTransactionAmount } from "../lib/transaction-view";

type Props = { vault: string; currency: string; disabled: boolean; onOpen: () => void };

export function HomeCollections({ vault, currency, disabled, onOpen }: Props) {
  const rtl = useIsRTL();
  const copy = summaryCopy[getLocale()];
  const account = getAccountIdSync();
  const [today, setToday] = useState<Awaited<ReturnType<typeof readToday>> | null>(null);
  const [denied, setDenied] = useState(false);
  const reload = useRef<() => void>(() => {});
  useLedgerRefresh(vault, () => reload.current());
  useFocusEffect(
    useCallback(() => {
      let generation = 0;
      let timer: ReturnType<typeof setTimeout>;
      const read = async () => {
        const run = ++generation;
        if (account !== getAccountIdSync() || vault !== getActiveVaultIdSyncMaybe()) return;
        try {
          const session = await captureCurrentSession();
          if (session.accountId !== account) return;
          const result = await readToday(session, vault, Date.now());
          if (
            run !== generation ||
            account !== getAccountIdSync() ||
            vault !== getActiveVaultIdSyncMaybe()
          )
            return;
          setToday(result);
          setDenied(false);
        } catch (e) {
          if (run !== generation) return;
          setToday(null);
          setDenied(e instanceof TransactionAccessError);
        }
      };
      const tick = () => {
        clearTimeout(timer);
        const now = Date.now();
        timer = setTimeout(tick, shiftLocalDay(now, 1) - now + 100);
        void read();
      };
      const clear = () => {
        setToday(null);
        void read();
      };
      const stopIdentity = onAccountIdentityChanged(clear);
      const stopAccess = onLimitedAccessChanged(clear);
      const stopData = subscribeTransactions((id, change) => {
        if (id === vault && change === "data") void read();
      });
      const sub = AppState.addEventListener("change", (value) => {
        if (value === "active") tick();
      });
      reload.current = read;
      tick();
      return () => {
        generation++;
        reload.current = () => {};
        clearTimeout(timer);
        stopData();
        stopIdentity();
        stopAccess();
        sub.remove();
      };
    }, [account, vault]),
  );
  const receipt = useMemo(
    () => (today ? collections(today.rows, currency, today.range) : null),
    [today, currency],
  );
  if (denied || isLimitedVault(vault) || vault !== getActiveVaultIdSyncMaybe()) return null;
  const incomplete =
    !today || !receipt || today.missing.includes(currency) || today.range.end <= Date.now();
  const metal = isMetal(currency);
  const unclassified = !incomplete && !receipt.total && receipt.unclassified > 0;
  const value = incomplete ? "…" : unclassified ? "—" : formatTransactionAmount(receipt.total);
  return (
    <Pressable
      testID="home-summary"
      accessibilityRole="button"
      disabled={disabled}
      onPress={onOpen}
      style={({ pressed }) => [s.row, rowDir(rtl), pressed && s.pressed]}
    >
      <Ionicons name="stats-chart-outline" size={17} color={colors.textSubtle} />
      <View style={s.caption}>
        <Text style={[s.label, textDir(rtl)]}>{copy.title}</Text>
        {!metal && (
          <Text style={[s.hint, textDir(rtl)]}>
            {unclassified ? copy.untaggedToday : copy.shortcut}
          </Text>
        )}
      </View>
      <Text style={s.amount} numberOfLines={1} adjustsFontSizeToFit>
        {ltrIsolate(metal ? currency : currency + " " + value)}
      </Text>
      <Ionicons
        name={rtl ? "chevron-back" : "chevron-forward"}
        color={colors.textMuted}
        size={16}
      />
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: {
    minHeight: TOUCH_MIN,
    gap: space.sm,
    marginTop: space.xs,
    marginBottom: -space.sm,
    alignItems: "center",
    paddingHorizontal: space.xs,
    borderRadius: 10,
  },
  pressed: { backgroundColor: colors.bgMuted },
  caption: { flex: 1, paddingVertical: space.xs },
  label: { ...typography.label, color: colors.textDefault },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  amount: { ...typography.numRow, flexShrink: 1, maxWidth: "55%", color: colors.collectStrong },
});
