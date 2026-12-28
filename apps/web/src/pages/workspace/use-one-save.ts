import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { getWebSession, isSameWebSession, WebApiError, type WebSession } from "../../lib/web-auth";
import type { WebLedger } from "../../lib/web-ledger";
import { sendOnce, stockSendingKey, thisTab, type StockChange } from "./stock-sending";
import { refreshWebProDisplays } from "./WebPro";
import { wasSaved } from "./use-transaction-removal";

export type SavePlace = { session: WebSession; ledger: WebLedger; signal: AbortSignal };

/** Sends one change of a form. When no answer comes it may have arrived all the same, so
 *  from then on only that very change is sent again, until it is known. This tab keeps it
 *  meanwhile, also after the form is gone. */
export function useOneSave<
  Change extends StockChange,
  Saved extends { revision: number; mutation_id: string },
>({
  session,
  ledger,
  base,
  first,
  send,
  arrived,
  onSaved,
  onBefore,
  onRefresh,
}: {
  session: WebSession;
  ledger: WebLedger;
  /** The version that the person changes. */
  base?: string;
  /** Sent earlier, by a form that is gone. */
  first?: Change;
  send: (place: SavePlace, change: Change) => Promise<Saved>;
  /** The change as it is among the saved ones, once a refresh brought it. */
  arrived: (change: Change) => Saved | undefined;
  /** `sent` is false while it only waits in this browser. */
  onSaved: (saved: Saved, sent: boolean) => void;
  /** It arrived the first time, and somebody changed it since. */
  onBefore: () => void;
  onRefresh: () => void;
}) {
  const { lang } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [again, setAgain] = useState<Change | undefined>(first);
  const sending = useRef<AbortController | null>(null);
  useEffect(() => () => sending.current?.abort(), []);
  const key = stockSendingKey(session.account_id, ledger.vault_id);

  const found = again && !busy ? arrived(again) : undefined;
  useEffect(() => {
    if (!again || !found) return;
    try {
      thisTab.removeItem(key);
    } catch {
      /* It is found among the saved ones the next time too. */
    }
    if (found.mutation_id === again.mutation_id)
      onSaved(found, wasSaved(found, again.base_revision));
    else onBefore();
  }, [found]);

  async function save(change: Change) {
    // Two fast taps come before the button has turned itself off.
    if (sending.current || !isSameWebSession(getWebSession(), session)) return;
    const controller = new AbortController();
    sending.current = controller;
    setBusy(true);
    setError("");
    const result = await sendOnce(
      thisTab,
      key,
      { change, base },
      !!again,
      () => send({ session, ledger, signal: controller.signal }, change),
      lang,
      () => controller.signal.aborted,
    );
    sending.current = null;
    if (!result || controller.signal.aborted) return;
    setBusy(false);
    if (result.is === "saved")
      return onSaved(result.saved, wasSaved(result.saved, change.base_revision));
    if (result.is === "before") return onBefore();
    const { cause } = result;
    if (cause instanceof WebApiError && cause.code === "pro_required") refreshWebProDisplays();
    setError(result.text);
    setAgain(result.is === "unsure" ? change : undefined);
    onRefresh();
  }
  return { busy, error, setError, again, save };
}
