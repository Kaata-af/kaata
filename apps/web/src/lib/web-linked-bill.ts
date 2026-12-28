import { transactionRecord, transactionUUID } from "./mobile-domain";
import { getWebSession, isSameWebSession, webRequest, type WebSession } from "./web-auth";
import { signWebBillBalance, type SignedPushEvent, type WebLedger } from "./web-ledger";
import { billDraft, type BillBalanceCorrection } from "./web-records";
import { readWebBrowserValue, removeWebBrowserValue, writeWebBrowserValue } from "./web-browser-storage";
import { WEB_SYNC_HEADERS } from "./web-sync-headers";
import { confirmsTransaction, type Transaction, type TransactionChange } from "./web-transactions";

type Context = {
  session: WebSession;
  vaultID: string;
  signal: AbortSignal;
  /** Called right before the server is asked. From then on it may have the sale. */
  onSend?: () => void;
};

function assertContext({ session, signal }: Context) {
  if (signal.aborted || !isSameWebSession(getWebSession(), session))
    throw new DOMException("Session changed", "AbortError");
}

// A sale that leaves a balance reaches the server together with the signed
// tally for that balance. Deleting the sale removes the tally the same way.
export async function saveLinkedSale(
  ctx: Context,
  ledger: WebLedger,
  change: TransactionChange,
  correction?: BillBalanceCorrection,
) {
  assertContext(ctx);
  const { bill, base_revision, deleted, mutation_id } = change;
  const sale = transactionRecord({ ...change, revision: base_revision }, true);
  if (
    !transactionUUID.test(ctx.vaultID) ||
    ledger.vault_id !== ctx.vaultID ||
    change.kind !== "sale" ||
    !bill?.customer_id ||
    !bill.relationship_id ||
    (correction
      ? deleted || base_revision < 1 || !transactionUUID.test(correction.entryId) ||
        (correction.type === "entry_deleted"
          ? !!bill.entry_id || bill.paid_minor !== change.amount_minor
          : bill.entry_id !== correction.entryId || bill.paid_minor >= change.amount_minor)
      : deleted !== (base_revision > 0) || !bill.entry_id || bill.paid_minor >= change.amount_minor)
  )
    throw new Error("Invalid linked sale");

  // The signed event contains only the unpaid tally. Keep the exact signature
  // across a lost response or tab reload so the server can confirm a retry.
  const key = correction
    ? `kaata_web_bill_edit:${ctx.session.install_id}:${ctx.vaultID}:${mutation_id}`
    : `kaata_web_linked_sale:${ctx.session.install_id}:${ctx.vaultID}${deleted ? ":delete" : ""}`;
  const stored = correction ? readWebBrowserValue(key) : sessionStorage.getItem(key);
  const previous = stored ? (JSON.parse(stored) as SignedPushEvent) : null;
  const event =
    previous?.event_id === mutation_id
      ? previous
      : await signWebBillBalance(
          ctx.session,
          ctx.vaultID,
          mutation_id,
          bill.customer_id,
          billDraft(sale, Date.now(), correction),
        );
  assertContext(ctx);
  if (correction) writeWebBrowserValue(key, JSON.stringify(event));
  else sessionStorage.setItem(key, JSON.stringify(event));
  // The caller clears its pending change after this returns. Leave the
  // signature available for the gap between confirmation and that clear.
  ctx.onSend?.();
  const saved = await putLinkedSale(ctx, change, event);
  if (correction) {
    try { removeWebBrowserValue(key); } catch { /* The confirmed save can still be used. */ }
  }
  return saved;
}

export async function putLinkedSale(
  ctx: Context,
  change: TransactionChange,
  event: SignedPushEvent,
) {
  assertContext(ctx);
  const { id, ...transaction } = change;
  const saved = transactionRecord(
    await webRequest<Transaction>(`/v1/vaults/${ctx.vaultID}/transactions/${id}/bill`, {
      method: "PUT",
      headers: WEB_SYNC_HEADERS,
      body: JSON.stringify({ transaction, event }),
      signal: ctx.signal,
    }),
  );
  assertContext(ctx);
  if (!confirmsTransaction(saved, change)) throw new Error("Unconfirmed sale");
  return saved;
}
