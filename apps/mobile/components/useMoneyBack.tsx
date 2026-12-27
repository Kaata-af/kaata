import { usePreventRemove } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Keyboard } from "react-native";
import { getLocale, t } from "../lib/i18n";
import { transactionCopy } from "../lib/transaction-copy";
import { ConfirmDialog } from "./ConfirmDialog";

/** Keep a blocked native pop (including a swipe) until the user answers. */
export function useMoneyBack(dirty: boolean, busy: boolean) {
  const [leaving, setLeaving] = useState(false);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const request = useCallback((action: () => void) => {
    if (busy) return;
    if (!dirty) return action();
    Keyboard.dismiss();
    setPending((previous) => previous ?? action);
  }, [dirty, busy]);
  const disable = usePreventRemove(!leaving && (dirty || busy), ({ repeat }) => request(repeat));
  const latest = useRef(disable);
  latest.current = disable;
  const finish = useCallback((action: () => void) => {
    setLeaving(true);
    latest.current();
    action();
  }, []);
  const dialog = pending && (
    <ConfirmDialog
      visible
      title={transactionCopy[getLocale()].draftTitle}
      emphasizeCancel
      destructive
      confirmLabel={t("credit.discard")}
      onCancel={() => setPending(null)}
      onConfirm={() => {
        setPending(null);
        if (!busy) finish(pending);
      }}
    />
  );
  return { request, finish, dialog };
}
