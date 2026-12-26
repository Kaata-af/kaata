import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { captureCurrentSession } from "../lib/auth";
import { useCalendar } from "../lib/calendar";
import { colors } from "../lib/colors";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { hawalaCopy } from "../lib/hawala-copy";
import { hawalaDate } from "../lib/hawala-model";
import { queuedHawalas, type QueuedHawala } from "../lib/hawala-queue";
import { removeHawala } from "../lib/hawala-sync";
import { getLocale, t } from "../lib/i18n";
import { useLedgerRefresh } from "../lib/ledger-events";
import { radius, space, typography } from "../lib/tokens";
import { withBookStore } from "../lib/transaction-store";
import { subscribeTransactions } from "../lib/transaction-sync";
import { formatTransactionAmount as money } from "../lib/transaction-view";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { useToast } from "./Toast";

const SHOWN = 3;

/** Hawalas that this member recorded before losing the Daybook. The page that
 * lists them is closed to them now, and the amounts left the balances. */
export function LostHawalas({ vault }: { vault: string }) {
  const c = hawalaCopy[getLocale()];
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const gregorian = useCalendar() === "gregorian";
  const toast = useToast();
  const [lost, setLost] = useState<QueuedHawala[]>([]);
  const [all, setAll] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reads = useRef(0);
  const read = useCallback(() => {
    const run = ++reads.current;
    void captureCurrentSession()
      .then((session) =>
        withBookStore(session, vault, "read", async (db, access) =>
          access.canAccessTransactions
            ? []
            : (await queuedHawalas(db, vault)).filter(
                (row) => row.status === "refused" && row.account_id === session.accountId,
              ),
        ),
      )
      .catch(() => [])
      .then((rows) => {
        if (run === reads.current) setLost(rows);
      });
  }, [vault]);
  useLedgerRefresh(vault, read);
  useFocusEffect(
    useCallback(() => {
      read();
      const stop = subscribeTransactions((id, change) => {
        if (id === vault && change !== "refresh") read();
      });
      return () => {
        reads.current++;
        stop();
      };
    }, [read, vault]),
  );

  async function remove(id: string) {
    setRemoving(null);
    setBusy(true);
    try {
      await removeHawala(await captureCurrentSession(), vault, id);
      toast.push(c.removed, "success");
    } catch {
      toast.push(c.unsaved, "error");
    } finally {
      setBusy(false);
      read();
    }
  }

  if (!lost.length) return null;
  return (
    <View style={s.card} testID="lost-hawalas">
      <Text accessibilityRole="header" style={[s.title, dir]}>
        {t("home.lostHawalas.title")}
      </Text>
      <Text style={[s.note, dir]}>{t("home.lostHawalas.body")}</Text>
      {(all ? lost : lost.slice(0, SHOWN)).map(({ id, input }) => (
        <View key={id} style={[s.row, rowDir(rtl)]}>
          <View style={s.grow}>
            <Text style={[s.name, dir]}>
              {bidiIsolate("#" + input.number)} · {bidiIsolate(input.sender.name)}
              {rtl ? " ← " : " → "}
              {bidiIsolate(input.recipient.name)}
            </Text>
            <Text style={[s.note, dir]}>
              {ltrIsolate(money(input.amount_minor) + " " + input.currency)} ·{" "}
              {bidiIsolate(hawalaDate(input, getLocale(), gregorian ? "miladi" : "shamsi"))}
            </Text>
          </View>
          <Button
            size="pill"
            variant="secondary"
            label={c.remove}
            accessibilityLabel={c.remove + " · #" + input.number}
            disabled={busy}
            onPress={() => setRemoving(id)}
          />
        </View>
      ))}
      {!all && lost.length > SHOWN && (
        <Button size="pill" variant="muted" label={c.more} onPress={() => setAll(true)} />
      )}
      <ConfirmDialog
        visible={removing !== null}
        title={c.removeTitle}
        description={c.removeBody}
        destructive
        confirmLabel={c.remove}
        cancelLabel={c.cancel}
        onConfirm={() => removing && void remove(removing)}
        onCancel={() => setRemoving(null)}
      />
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    gap: space.sm,
    padding: space.md,
    marginHorizontal: space.lg,
    marginBottom: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgMuted,
  },
  row: { alignItems: "center", gap: space.sm },
  grow: { flex: 1, minWidth: 0 },
  title: { ...typography.labelBold, color: colors.textEmphasis },
  name: { ...typography.labelBold, color: colors.textDefault },
  note: { ...typography.bodySm, color: colors.textSubtle },
});
