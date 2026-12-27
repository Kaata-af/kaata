import { useEffect, useRef } from "react";
import { billBookCopy, billNumber } from "../../lib/mobile-domain";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import type { WebLedger } from "../../lib/web-ledger";
import { WebLedgerError } from "../../lib/web-ledger-protocol";
import { saveSales } from "../../lib/web-record-saves";
import {
  transactionChange,
  type Transaction,
  type TransactionChange,
} from "../../lib/web-transactions";
import { workspaceCopy } from "./copy";
import type { TallyWords } from "./tally-words";
import { TallyProblem } from "./tally-problem";
import { transactionsCopy } from "./transactions-copy";
import { notKept } from "./unsent-copy";
import { refreshWebProDisplays } from "./WebPro";

/** The server has it. Work that only waits in this browser keeps the old revision. */
export const wasSaved = (row: { revision: number }, before: number) => row.revision > before;

/** What a deletion is called afterwards. Nothing says "deleted" while it only waits. */
export function deletedText(row: Transaction, saved: boolean, words: TallyWords): string {
  if (!saved) return words.edit("deleteLater", { count: 1 });
  return row.bill
    ? words.edit("billDeleted", { number: billNumber(row.id, row.bill) })
    : words.edit("deleted", { amount: words.amount(row.amount_minor, row.currency) });
}

/** The server may have it all the same. */
const unsureCodes = new Set(["network", "invalid_response", "bill_pending"]);

/** Deletes a transaction or a bill as it was read. What went wrong comes as a
 *  `TallyProblem`, whose message is a sentence already. */
export function useTransactionRemoval({
  session,
  ledger,
  words,
  onRefresh,
}: {
  session: WebSession;
  ledger: WebLedger;
  words: TallyWords;
  onRefresh: () => void;
}) {
  const sending = useRef<AbortController | null>(null);
  // An answer that got lost may still arrive. The same request goes out once more.
  const kept = useRef<{ change: TransactionChange; base: string } | null>(null);
  useEffect(() => () => sending.current?.abort(), []);
  return async (
    row: Transaction,
    current: Transaction | undefined,
  ): Promise<{ row: Transaction; saved: boolean }> => {
    const { lang } = words;
    const c = workspaceCopy[lang];
    let change = kept.current?.change.id === row.id && kept.current.base === row.mutation_id
      ? kept.current.change : null;
    if (!change) {
      if (!current || current.deleted || current.mutation_id !== row.mutation_id) {
        onRefresh();
        throw new TallyProblem(words.edit(current?.deleted ? "whyGone" : "changedSince"));
      }
      change = transactionChange(current, null);
    }
    sending.current?.abort();
    const controller = new AbortController();
    sending.current = controller;
    try {
      const place = { session, ledger, signal: controller.signal };
      const [saved] = await saveSales(place, [change], current ?? row);
      kept.current = null;
      return { row: saved, saved: wasSaved(saved, change.base_revision) };
    } catch (cause) {
      const status = cause instanceof WebApiError ? cause.status : 0;
      const code =
        cause instanceof WebApiError || cause instanceof WebLedgerError ? cause.code : "";
      const unkept = notKept(cause, lang);
      const unsure =
        !unkept &&
        (unsureCodes.has(code) ||
          (!(cause instanceof WebLedgerError) && (!status || status >= 500)));
      kept.current = unsure ? { change, base: row.mutation_id } : null;
      if (!controller.signal.aborted) onRefresh();
      if (unkept) throw new TallyProblem(unkept);
      if (unsure) throw new TallyProblem(transactionsCopy[lang].uncertain);
      if (code === "pro_required") {
        refreshWebProDisplays();
        throw new TallyProblem(c.goldRequired);
      }
      if (status === 409 || code === "transaction_conflict")
        throw new TallyProblem(words.edit("changedSince"));
      if (status === 401 || status === 403 || code === "permission_denied")
        throw new TallyProblem(c.forbidden);
      // The customer's own tally refused, for example after settling up.
      if (cause instanceof WebLedgerError || (row.bill?.entry_id && status === 422))
        throw new TallyProblem(billBookCopy[lang].balanceLocked);
      throw new TallyProblem(words.edit("failed"));
    }
  };
}
