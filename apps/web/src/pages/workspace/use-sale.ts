import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { calculateBill, stockTotal, type Product } from "../../lib/mobile-domain";
import { billRateCurrencies, emptySale, saleTotals, type SaleBill } from "../../lib/mobile-sale";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import type { WebLedger } from "../../lib/web-ledger";
import { WebLedgerError } from "../../lib/web-ledger-protocol";
import type { ExchangeRates } from "../../lib/web-rates";
import { saveSales } from "../../lib/web-record-saves";
import type { Transaction, TransactionChange } from "../../lib/web-transactions";
import { saleRefusal } from "./InventoryPOS";
import { posCopy } from "./inventory-pos-copy";
import {
  pendingPOSKey,
  posCartKey,
  posCurrencies,
  posCustomers,
  pricedPOSDraft,
  readPendingPOSCheckout,
  saleKey as saleKeyOf,
} from "./inventory-pos-model";
import { localDateValue } from "./model";
import { saleBoard } from "./rates-model";
import {
  currentSale,
  lineKey,
  openSale,
  prepareSale,
  saleParts,
  type Paid,
  type SaleProblem,
  type WebSale,
} from "./stock-sale";
import { useRates } from "./useExchangeRates";
import { refreshWebProDisplays } from "./WebPro";

const nothing: readonly Product[] = [];

/** The bill of this tab. It stays while somebody looks something up, and what was sent but
 *  not confirmed is kept until it is known whether it was saved. */
export function useSale({
  ledger,
  session,
  products = nothing,
  records,
  noTrade,
  onSaved,
  onDenied,
  onRefresh,
}: {
  ledger: WebLedger;
  session: WebSession;
  products?: readonly Product[];
  records?: ReadonlyMap<string, Transaction>;
  /** Why this person can't sell products now, if so. */
  noTrade?: string;
  onSaved: (rows: Transaction[]) => void;
  onDenied: () => void;
  onRefresh: () => void;
}) {
  const { lang } = useI18n();
  const p = posCopy[lang];
  const { on: ratesOn, rates } = useRates();
  const currencies = posCurrencies(ledger);
  const pendingKey = pendingPOSKey(session.account_id, ledger.vault_id);
  const saleKey = saleKeyOf(session.account_id, ledger.vault_id);
  const [initial] = useState(() => {
    try {
      const pending = readPendingPOSCheckout(window.sessionStorage, pendingKey);
      const oldKey = posCartKey(session.account_id, ledger.vault_id);
      return { pending, sale: openSale(window.sessionStorage, saleKey, oldKey, currencies) };
    } catch {
      return { pending: null, sale: emptySale(), unavailable: true };
    }
  });
  const [kept, setKept] = useState<WebSale>(initial.sale);
  const [pending, setPending] = useState(initial.pending);
  const [receipt, setReceipt] = useState<Transaction[]>();
  /** Another device or tab filed the same sale, so the receipt here would be a guess. */
  const [replaced, setReplaced] = useState(false);
  const [problem, setProblem] = useState<SaleProblem>();
  const [saving, setSaving] = useState<Paid | "again">();
  const [changedPrices, setChangedPrices] = useState<string[]>([]);
  const last = useRef<SaleBill>(undefined);
  if (!ratesOn) last.current = undefined;
  const sending = useRef<AbortController | null>(null);
  useEffect(() => () => sending.current?.abort(), []);

  // While it is being saved its goods already leave the stock. It rests until then.
  const settled = useMemo(
    () => (saving || pending ? undefined : currentSale(kept, products, currencies, ratesOn)),
    [saving, pending, kept, products, currencies.join(), ratesOn],
  );
  const sale: WebSale = settled?.sale ?? kept;
  useEffect(() => {
    if (!settled || settled.sale === kept) return;
    setKept(settled.sale);
    if (settled.repriced.length)
      setChangedPrices((names) => [...new Set([...names, ...settled.repriced])]);
  }, [settled, kept]);
  useEffect(() => {
    try {
      if (sale.items.length) window.sessionStorage.setItem(saleKey, JSON.stringify(sale));
      else window.sessionStorage.removeItem(saleKey);
    } catch {
      /* The bill still works until this page closes. */
    }
  }, [saleKey, sale]);

  // Today's middle rate, and only for a kaata that switched exchange rates on.
  const day = localDateValue();
  const board = useRef<ExchangeRates | null>(null);
  board.current = saleBoard(
    board.current,
    !sale.dated || sale.date === day ? rates : null,
    billRateCurrencies(sale),
  );
  const quoted = board.current;
  const priced = useMemo<WebSale>(() => pricedPOSDraft(sale, quoted), [sale, quoted]);
  const parts = useMemo(() => saleParts(sale, currencies), [sale, currencies.join()]);
  const split = !!sale.splitPayment && parts.length > 1;
  /** What is shown and paid: one bill, or one for each currency. */
  const bills = (split ? parts : [priced]).map((bill) => ({
    bill,
    ...calculateBill(bill),
    totalMinor: saleTotals(bill).totalMinor,
  }));
  const people = useMemo(
    () => posCustomers(ledger.people).sort((a, z) => a.name.localeCompare(z.name, lang)),
    [ledger.people, lang],
  );

  function update(next: WebSale) {
    if (sending.current || pending) return;
    const lines = new Set(next.items.map(lineKey));
    const prices = Object.entries(next.splitPrices ?? {}).filter(([line]) => lines.has(line));
    setKept(next.splitPrices ? { ...next, splitPrices: Object.fromEntries(prices) } : next);
    setProblem(undefined);
    // The next product after a finished sale starts the next sale.
    if (next.items.length) setReceipt(undefined);
    else setChangedPrices([]);
  }

  function confirm(rows: Transaction[], submitted: readonly TransactionChange[]) {
    try {
      window.sessionStorage.removeItem(pendingKey);
    } catch {
      setProblem({ text: p.storage });
      return;
    }
    setReceipt(rows);
    setReplaced(
      rows.some((row, index) => row.mutation_id !== submitted[index].mutation_id || row.deleted),
    );
    if (ratesOn) last.current = kept;
    setPending(null);
    setKept(emptySale());
    setChangedPrices([]);
    setProblem(undefined);
    onSaved(rows);
  }
  // A refresh can bring the sale back before its own answer does.
  useEffect(() => {
    if (saving || !pending || !records) return;
    const rows = pending.flatMap((change) => records.get(change.id) ?? []);
    if (rows.length === pending.length) confirm(rows, pending);
  }, [pending, records, saving]);

  async function send(changes: readonly TransactionChange[], how: Paid | "again") {
    const controller = new AbortController();
    sending.current = controller;
    setSaving(how);
    setProblem(undefined);
    try {
      const rows = await saveSales({ session, ledger, signal: controller.signal }, changes);
      if (controller.signal.aborted) return;
      sending.current = null;
      confirm(
        rows.map((row) => {
          const latest = records?.get(row.id);
          return latest && latest.revision > row.revision ? latest : row;
        }),
        changes,
      );
    } catch (cause) {
      if (controller.signal.aborted) return;
      const rejected = saleRefusal(cause, how === "again", lang);
      if (cause instanceof WebApiError) {
        if (cause.code === "pro_required") refreshWebProDisplays();
        else if (cause.status === 401 || cause.status === 403) onDenied();
      } else if (cause instanceof WebLedgerError && cause.code === "permission_denied") onDenied();
      if (rejected?.clear) {
        try {
          window.sessionStorage.removeItem(pendingKey);
          setPending(null);
        } catch {
          setProblem({ text: p.storage });
          return;
        }
      }
      if (rejected) setProblem({ text: rejected.message });
      onRefresh();
    } finally {
      sending.current = null;
      if (!controller.signal.aborted) setSaving(undefined);
    }
  }

  return {
    sale,
    priced,
    split,
    canSplit: parts.length > 1,
    bills,
    currencies,
    people,
    ratesOn,
    pending,
    receipt,
    replaced,
    saving,
    problem,
    setProblem,
    /** The browser can't keep a sale for a second try, so none is started. */
    unavailable: initial.unavailable,
    last: last.current,
    /** Which prices changed since they were put on the bill, as far as they still are on it. */
    changedPrices: changedPrices.filter((name) => sale.items.some((line) => line.name === name)),
    update,
    set: (change: Partial<WebSale>) => update({ ...sale, ...change }),
    /** Takes back that the bill was emptied, unless another one has begun. */
    restore: (before: WebSale) => setKept((now) => (now.items.length ? now : before)),
    done: () => setReceipt(undefined),
    /** Whether it could be saved now. What is missing is said. */
    check(): boolean {
      const ready = prepareSale(
        priced,
        day,
        { how: "cash" },
        { products, currencies, people, records, noTrade, lang },
      );
      if ("problem" in ready) setProblem(ready.problem);
      return !("problem" in ready);
    },
    async save(how: Paid, paid?: string, by?: "cash" | "bank") {
      if (sending.current || pending || initial.unavailable) return;
      const ready = prepareSale(
        priced,
        localDateValue(),
        { how, paid, by },
        { products, currencies, people, records, noTrade, lang },
      );
      if ("problem" in ready) return setProblem(ready.problem);
      const { changes } = ready;
      try {
        window.sessionStorage.setItem(
          pendingKey,
          JSON.stringify(changes.length > 1 ? changes : changes[0]),
        );
      } catch {
        setProblem({ text: p.storage });
        return;
      }
      setPending(changes);
      await send(changes, how);
    },
    /** The answer to the last sale never came. The same sale is sent again. */
    async again() {
      if (!sending.current && pending) await send(pending, "again");
    },
  };
}
export type Sale = ReturnType<typeof useSale>;
/** What one line comes to, once it has its quantity and price. */
export function lineTotal(item: { qty_milli: number; unit_minor: number }): number | null {
  if (!item.qty_milli || !item.unit_minor) return null;
  const total = stockTotal([{ ...item, product_id: "" }]);
  return Number.isFinite(total) ? total : null;
}
