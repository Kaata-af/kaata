import { useState } from "react";
import { Keyboard } from "react-native";
import { getLocale, t } from "../lib/i18n";
import { transactionCopy } from "../lib/transaction-copy";
import { ConfirmDialog } from "./ConfirmDialog";
import type { SheetMode } from "./PageSheet";

/** Use the same discard prompt for swipe, system Back and the header. */
export function useDraftDismissal(dirty: boolean, busy: boolean, close: () => void) {
  const [asking, setAsking] = useState(false);
  const copy = transactionCopy[getLocale()];
  const sheet: SheetMode = busy || asking ? "locked" : dirty ? "guarded" : "dismissible";
  function dismiss() {
    if (sheet === "locked") return;
    Keyboard.dismiss();
    if (dirty) setAsking(true);
    else close();
  }
  const dialog = (
    <ConfirmDialog
      visible={asking}
      title={copy.draftTitle}
      description={copy.draftBody}
      confirmLabel={t("credit.discard")}
      destructive
      onCancel={() => setAsking(false)}
      onConfirm={close}
    />
  );
  return { sheet, dismiss, dialog };
}
