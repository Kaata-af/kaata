import { billNumber, transactionRecord, transactionUUID } from "./mobile-domain";
import { getWebSession, isSameWebSession, webRequest, type WebSession } from "./web-auth";
import { signWebBillBalance, type WebLedger } from "./web-ledger";
import { WEB_SYNC_HEADERS } from "./web-sync-headers";
import { confirmsTransaction, type Transaction, type TransactionChange } from "./web-transactions";

type Context = { session: WebSession; vaultID: string; signal: AbortSignal };
type SignedBalance = Awaited<ReturnType<typeof signWebBillBalance>>;

function assertContext({ session, signal }: Context) {
  if (signal.aborted || !isSameWebSession(getWebSession(), session))
    throw new DOMException("Session changed", "AbortError");
}

// A sale that leaves a balance reaches the server together with the signed
// tally for that balance. Deleting the sale removes the tally the same way.
export async function saveLinkedSale(ctx: Context, ledger: WebLedger, change: TransactionChange) {
  assertContext(ctx);
  const { id, ...transaction } = change;
  const { bill, base_revision, currency, date, deleted, mutation_id } = transaction;
  transactionRecord({ ...change, revision: base_revision }, true);
  if (
    !transactionUUID.test(ctx.vaultID) ||
    ledger.vault_id !== ctx.vaultID ||
    change.kind !== "sale" ||
    deleted !== base_revision > 0 ||
    !bill?.customer_id ||
    !bill.relationship_id ||
    !bill.entry_id ||
    bill.paid_minor >= change.amount_minor
  )
    throw new Error("Invalid linked sale");

  // The signed event contains only the unpaid tally. Keep the exact signature
  // across a lost response or tab reload so the server can confirm a retry.
  const key = `kaata_web_linked_sale:${ctx.session.install_id}:${ctx.vaultID}${deleted ? ":delete" : ""}`;
  const stored = sessionStorage.getItem(key);
  const previous = stored ? (JSON.parse(stored) as SignedBalance) : null;
  const target = { target: bill.entry_id, relationship: bill.relationship_id };
  const event =
    previous?.event_id === mutation_id
      ? previous
      : await signWebBillBalance(
          ctx.session,
          ctx.vaultID,
          mutation_id,
          bill.customer_id,
          deleted
            ? { ...target, type: "entry_deleted", payload: { bill_balance: true } }
            : {
                ...target,
                type: "entry_created",
                payload: {
                  bill_balance: true,
                  entry_id: bill.entry_id,
                  relationship_id: bill.relationship_id,
                  type: "debt",
                  currency,
                  amount_afn: (change.amount_minor - bill.paid_minor) / 100,
                  occurred_at_ms: Date.parse(`${date}T12:00:00Z`),
                  recorded_at_ms: Date.now(),
                  note: `#${billNumber(id, bill)}`,
                },
              },
        );
  assertContext(ctx);
  sessionStorage.setItem(key, JSON.stringify(event));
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
  // The caller clears its pending change after this returns. Leave the
  // signature available for the gap between confirmation and that clear.
  return saved;
}
