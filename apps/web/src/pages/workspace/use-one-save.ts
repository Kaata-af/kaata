import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { getWebSession, isSameWebSession, WebApiError, type WebSession } from "../../lib/web-auth";
import type { WebLedger } from "../../lib/web-ledger";
import { PhotoNotSaved, saveFailure } from "./stock-save";
import { refreshWebProDisplays } from "./WebPro";
import { wasSaved } from "./use-transaction-removal";

export type SavePlace = { session: WebSession; ledger: WebLedger; signal: AbortSignal };

/** Sends one change of a form. When no answer comes it may have arrived all the same, so
 *  from then on only that very change is sent again, until it is known. */
export function useOneSave<
  Change extends { base_revision: number },
  Saved extends { revision: number },
>({
  session,
  ledger,
  send,
  arrived,
  onSaved,
  onRefresh,
}: {
  session: WebSession;
  ledger: WebLedger;
  send: (place: SavePlace, change: Change) => Promise<Saved>;
  /** The change as the server has it, once a refresh brought it. */
  arrived: (change: Change) => Saved | undefined;
  /** `sent` is false while it only waits in this browser. */
  onSaved: (saved: Saved, sent: boolean) => void;
  onRefresh: () => void;
}) {
  const { lang } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [again, setAgain] = useState<Change>();
  const sending = useRef<AbortController | null>(null);
  useEffect(() => () => sending.current?.abort(), []);

  const found = again && !busy ? arrived(again) : undefined;
  useEffect(() => {
    if (found) onSaved(found, true);
  }, [found]);

  async function save(change: Change) {
    // Two fast taps come before the button has turned itself off.
    if (sending.current || !isSameWebSession(getWebSession(), session)) return;
    const controller = new AbortController();
    sending.current = controller;
    setBusy(true);
    setError("");
    try {
      const saved = await send({ session, ledger, signal: controller.signal }, change);
      if (!controller.signal.aborted) onSaved(saved, wasSaved(saved, change.base_revision));
    } catch (cause) {
      if (controller.signal.aborted) return;
      const { text, unsure } = saveFailure(cause, lang);
      if (cause instanceof WebApiError && cause.code === "pro_required") refreshWebProDisplays();
      setError(text);
      const known = cause instanceof WebApiError || cause instanceof PhotoNotSaved;
      setAgain((before) => (unsure ? change : known ? undefined : before));
      onRefresh();
    } finally {
      sending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return { busy, error, setError, again, save };
}
