import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { hasCurrencyChoice } from "../lib/currency";
import { getSessionAccountIdSync } from "../lib/db-tx";
import { textDir, useIsRTL } from "../lib/direction";
import { formatTimestamp } from "../lib/format";
import { t } from "../lib/i18n";
import type { SharedDueChange, SharedDueState } from "../lib/tabs/api";
import { sharedDueRequest } from "../lib/tabs/due-reminder";
import { TabApiError } from "../lib/tabs/errors";
import type { TabLink } from "../lib/tabs/types";
import { typography } from "../lib/tokens";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { CurrencySelector } from "./CurrencySelector";
import { ReminderEditor } from "./ReminderEditor";
import { SharedDueNotificationNotice } from "./SharedDueNotificationNotice";
import { useToast } from "./Toast";
import { LoadingIndicator } from "./LoadingIndicator";

function tomorrowMorning() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(9, 0, 0, 0);
  return date.getTime();
}

/** Mounted separately for each account, customer and currency leg. */
export function SharedDueReminder({
  link,
  links,
  personId,
  initialEntryId,
  busy,
  setBusy,
  onChoose,
  onCancel,
}: {
  link: TabLink;
  links: TabLink[];
  personId: string;
  initialEntryId?: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onChoose: (tabId: string) => void;
  onCancel: () => void;
}) {
  const rtl = useIsRTL();
  const toast = useToast();
  const [state, setState] = useState<SharedDueState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ entryId: string; dueAt: number | null } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [retry, setRetry] = useState(0);
  const [owner] = useState(getSessionAccountIdSync);
  const request = useRef(0);
  const focused = useRef(false);
  const working = useRef(false);
  const initial = useRef(initialEntryId);
  const reload = useCallback(() => {
    if (!working.current) setRetry((n) => n + 1);
  }, []);
  useFocusEffect(
    useCallback(() => {
      const generation = ++request.current;
      focused.current = true;
      const current = () => generation === request.current && owner === getSessionAccountIdSync();
      setRefreshing(true);
      setError(null);
      setConfirm(false);
      void sharedDueRequest(link, current)
        .then((result) => {
          if (!current()) return;
          if (initial.current) {
            const candidate =
              result.offer_entry_id === undefined
                ? result.suggested_entry_id
                : result.offer_entry_id;
            if (result.can_set && !result.reminder && initial.current === candidate)
              setDraft({ entryId: initial.current, dueAt: null });
            else if (!result.reminder) setError(t("sharedDue.changed"));
            initial.current = undefined;
          }
          setState(result);
        })
        .catch(() => {
          if (current()) {
            setState(null);
            setError(t("sharedDue.loadFailed"));
          }
        })
        .finally(() => {
          if (current()) setRefreshing(false);
        });
      return () => {
        focused.current = false;
        request.current++;
        if (working.current) {
          working.current = false;
          setBusy(false);
        }
      };
    }, [link, owner, retry, setBusy]),
  );

  async function submit(change: SharedDueChange) {
    if (
      !focused.current ||
      !state ||
      busy ||
      refreshing ||
      working.current ||
      !owner ||
      owner !== getSessionAccountIdSync()
    )
      return;
    const generation = request.current;
    const current = () => generation === request.current && owner === getSessionAccountIdSync();
    working.current = true;
    setBusy(true);
    setError(null);
    setConfirm(false);
    try {
      const result = await sharedDueRequest(link, current, change);
      if (!current()) return;
      setState(result);
      setDraft(null);
      toast.push(t("cancel" in change ? "sharedDue.removed" : "reminders.saved"), "success");
    } catch (err) {
      if (!current()) return;
      if (err instanceof TabApiError && err.status === 400) setError(t("reminders.future"));
      else {
        // A timeout may mean the write succeeded. Reload before permitting
        // another write, including when the other side edited the schedule.
        setState(null);
        setDraft(null);
        setError(
          t(
            err instanceof TabApiError && err.status === 409
              ? "sharedDue.changed"
              : "sharedDue.saveFailed",
          ),
        );
      }
    } finally {
      if (current()) {
        working.current = false;
        setBusy(false);
      }
    }
  }

  const reminder = state?.reminder;
  const entryId = reminder?.entry_id ?? state?.suggested_entry_id;
  const draftChanged =
    draft != null &&
    state != null &&
    (!state.can_set ||
      draft.dueAt !== (reminder?.due_at_ms ?? null) ||
      (draft.entryId !== entryId && draft.entryId !== state.offer_entry_id));
  const currencyOptions = links.map((item) => item.currency);
  return (
    <View style={styles.body}>
      {!(initialEntryId && draft && !reminder) &&
      hasCurrencyChoice(link.currency, currencyOptions) ? (
        <CurrencySelector
          value={link.currency}
          allowedCurrencies={currencyOptions}
          disabled={busy || refreshing}
          onChange={(code) => {
            const next = links.find((item) => item.currency === code);
            if (next && !working.current) onChoose(next.tab_id);
          }}
        />
      ) : null}
      <Text style={[styles.hint, textDir(rtl)]}>{t("sharedDue.hint")}</Text>
      {state && (state.can_set || reminder) ? (
        <SharedDueNotificationNotice
          vaultId={link.vault_id}
          personId={personId}
          yourPushReady={state.your_push_ready}
          otherPushReady={state.other_push_ready}
          onRefresh={reload}
          busy={busy || refreshing}
        />
      ) : null}
      {error || draftChanged ? (
        <Text style={[styles.error, textDir(rtl)]} accessibilityLiveRegion="polite">
          {error ?? t("sharedDue.changed")}
        </Text>
      ) : null}
      {!state ? (
        error ? (
          <Button variant="secondary" label={t("inbox.retry")} onPress={reload} />
        ) : (
          <LoadingIndicator color={colors.textDefault} />
        )
      ) : draft && !draftChanged ? (
        <ReminderEditor
          value={{ kind: "once", at: draft.dueAt ?? tomorrowMorning() }}
          busy={busy || refreshing}
          oneOffAction={t("sharedDue.save")}
          onSave={(schedule) => {
            if (schedule.kind !== "once" || schedule.at <= Date.now()) {
              setError(t("reminders.future"));
              return;
            }
            void submit({
              entry_id: draft.entryId,
              due_at_ms: schedule.at,
              expected_due_at_ms: draft.dueAt,
            });
          }}
          onCancel={() => {
            setDraft(null);
            setError(null);
            if (!reminder && initialEntryId) onCancel();
          }}
        />
      ) : (
        <>
          {reminder ? (
            <Text style={[styles.date, textDir(rtl)]}>{formatTimestamp(reminder.due_at_ms)}</Text>
          ) : !state.can_set ? (
            <Text style={[styles.hint, textDir(rtl)]}>{t("sharedDue.unavailable")}</Text>
          ) : null}
          {state.can_set && entryId ? (
            <Button
              label={t(reminder ? "reminders.edit" : "sharedDue.chooseDate")}
              disabled={busy || refreshing}
              onPress={() => {
                setError(null);
                setDraft({ entryId, dueAt: reminder?.due_at_ms ?? null });
              }}
              fullWidth
            />
          ) : null}
          {reminder && state.can_cancel ? (
            <>
              <Button
                label={t("reminders.remove")}
                variant="secondary"
                disabled={busy || refreshing}
                onPress={() => setConfirm(true)}
                fullWidth
              />
              <ConfirmDialog
                visible={confirm}
                title={t("sharedDue.removeConfirm")}
                confirmLabel={t("reminders.remove")}
                cancelLabel={t("common.cancel")}
                destructive
                onConfirm={() =>
                  void submit({ cancel: true, expected_due_at_ms: reminder.due_at_ms })
                }
                onCancel={() => setConfirm(false)}
              />
            </>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 14 },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  date: { ...typography.heading, color: colors.textEmphasis },
  error: { ...typography.bodySm, color: colors.danger },
});
