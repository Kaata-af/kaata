import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { captureCurrentSession } from "../lib/auth";
import { useCalendar } from "../lib/calendar";
import { colors } from "../lib/colors";
import { sayDeleted } from "../lib/deletions";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { actionAbout, editText } from "../lib/edit-text";
import { deleteHawalaQuestion } from "../lib/hawala-cancel";
import { fromTo } from "../lib/from-to";
import { hawalaCopy } from "../lib/hawala-copy";
import { hawalaDate } from "../lib/hawala-model";
import { queuedHawalas, type QueuedHawala } from "../lib/hawala-queue";
import { removeHawala } from "../lib/hawala-sync";
import { getLocale, t } from "../lib/i18n";
import { useLastAnswer } from "../lib/last-answer";
import { useLedgerRefresh } from "../lib/ledger-events";
import type { RecordQuestion as Question } from "../lib/record-view";
import { radius, space, typography } from "../lib/tokens";
import { withBookStore } from "../lib/transaction-store";
import { subscribeTransactions } from "../lib/transaction-sync";
import { formatTransactionAmount as money } from "../lib/transaction-view";
import { Button } from "./Button";
import { RecordQuestion } from "./RecordQuestion";
import { useToast } from "./Toast";

const SHOWN = 3;
const nothing: QueuedHawala[] = [];

/** Hawalas that this member recorded before losing the Daybook. The page that
 * lists them is closed to them now, and the amounts left the balances. */
export function LostHawalas({ vault }: { vault: string }) {
  const c = hawalaCopy[getLocale()];
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const gregorian = useCalendar() === "gregorian";
  const toast = useToast();
  const [lost, setLost] = useLastAnswer<QueuedHawala[]>("lost-hawalas", vault, nothing);
  const [all, setAll] = useState(false);
  const [asked, setAsked] = useState<{ id: string; question: Question } | null>(null);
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
  }, [vault, setLost]);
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
    setAsked(null);
    setBusy(true);
    try {
      await removeHawala(await captureCurrentSession(), vault, id);
      sayDeleted({ text: editText("hawalaDeleted") });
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
      {(all ? lost : lost.slice(0, SHOWN)).map(({ id, input, status, reason, deferred }) => (
        <View key={id} style={[s.row, rowDir(rtl)]}>
          <View style={s.grow}>
            <Text style={[s.note, dir]}>{bidiIsolate("#" + input.number)}</Text>
            {fromTo.map(({ party }) => (
              <Text key={party} style={[s.name, dir]}>
                {c[party]} · {bidiIsolate(input[party].name)}
              </Text>
            ))}
            <Text style={[s.note, dir]}>
              {ltrIsolate(money(input.amount_minor) + " " + input.currency)} ·{" "}
              {bidiIsolate(hawalaDate(input, getLocale(), gregorian ? "miladi" : "shamsi"))}
            </Text>
          </View>
          <Button
            size="pill"
            variant="dangerQuiet"
            label={editText("delete")}
            accessibilityLabel={actionAbout(editText("delete"), "#" + input.number)}
            disabled={busy}
            onPress={() =>
              setAsked({
                id,
                question: deleteHawalaQuestion(
                  { ...input, revision: 0, unsent: { status, reason, deferred } },
                  {},
                ),
              })
            }
          />
        </View>
      ))}
      {!all && lost.length > SHOWN && (
        <Button size="pill" variant="muted" label={c.more} onPress={() => setAll(true)} />
      )}
      <RecordQuestion
        question={asked?.question ?? null}
        onKeep={() => setAsked(null)}
        onConfirm={() => asked && void remove(asked.id)}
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
