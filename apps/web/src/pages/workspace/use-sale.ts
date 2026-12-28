import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useI18n } from "../../lib/i18n";
import { calculateBill, stockTotal, type Product } from "../../lib/mobile-domain";
import { billRateCurrencies, emptySale, saleTotals } from "../../lib/mobile-sale";
import { getWebSession, isSameWebSession, WebApiError, type WebSession } from "../../lib/web-auth";
import type { WebLedger } from "../../lib/web-ledger";
import { WebLedgerError } from "../../lib/web-ledger-protocol";
import type { ExchangeRates } from "../../lib/web-rates";
import { saveSales } from "../../lib/web-record-saves";
import type { Transaction, TransactionChange } from "../../lib/web-transactions";
import { posCopy } from "./inventory-pos-copy";
import {
  keepPendingSale,
  neverSent,
  pendingPOSKey,
  pendingSaleKey,
  pendingSaleLeaves,
  posCartKey,
  posCurrencies,
  posCustomers,
  pricedPOSDraft,
  readPendingPOSCheckout,
  saleKey as saleKeyOf,
} from "./inventory-pos-model";
import { localDateValue } from "./model";
import { saleBoard } from "./rates-model";
import { saleRefusal } from "./sale-refusal";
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
/** The Sell page that is open now. */
let shown: { key: string; set: Dispatch<SetStateAction<WebSale>> } | undefined;

/** The bill of this tab. It stays while somebody looks something up, and what was sent but
 *  not confirmed is kept until it is known whether it was saved. */
export function useSale({
  ledger,
  session,
  products = nothing,
  records,
  noTrade,
  missing,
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
  /** What was scanned but isn't on the bill yet, in words. It is asked once. */
  missing?: () => string | undefined;
  onSaved: (rows: Transaction[]) => void;
  onDenied: () => void;
  onRefresh: () => void;
}) {
  const { lang } = useI18n();
  const p = posCopy[lang];
  const { on: ratesOn, rates } = useRates();
  const currencies = posCurrencies(ledger);
  const pendingKey = pendingSaleKey(session.account_id, ledger.vault_id);
  const saleKey = saleKeyOf(session.account_id, ledger.vault_id);
  const [initial] = useState(() => {
    try {
      const old = {
        bill: posCartKey(session.account_id, ledger.vault_id),
        pending: pendingPOSKey(session.account_id, ledger.vault_id),
      };
      const here = { bill: saleKey, pending: pendingKey };
      const sale = openSale(window.sessionStorage, here, old, currencies);
      return { sale, pending: readPendingPOSCheckout(window.sessionStorage, pendingKey) };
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
  const last = useRef<WebSale>(undefined);
  if (!ratesOn) last.current = undefined;
  const sending = useRef(false);
  // A sale that somebody confirmed is still sent when only the page changes. It stays in this
  // tab, and the next visit finds it among the saved ones.
  const gone = useRef(false);
  useEffect(() => {
    const here = { key: saleKey, set: setKept };
    shown = here;
    gone.current = false;
    return () => {
      gone.current = true;
      if (shown === here) shown = undefined;
    };
  }, []);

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
    sending.current = true;
    setSaving(how);
    setProblem(undefined);
    try {
      const { signal } = new AbortController();
      const onSend = () => pendingSaleLeaves(window.sessionStorage, pendingKey);
      const rows = await saveSales({ session, ledger, signal, onSend }, changes);
      if (gone.current) return;
      sending.current = false;
      confirm(
        rows.map((row) => {
          const latest = records?.get(row.id);
          return latest && latest.revision > row.revision ? latest : row;
        }),
        changes,
      );
    } catch (cause) {
      if (gone.current) return;
      const unsent = neverSent(window.sessionStorage, pendingKey, changes);
      const rejected = saleRefusal(cause, how === "again", lang, unsent);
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
      sending.current = false;
      if (!gone.current) setSaving(undefined);
    }
  }
  function asksFirst() {
    const text = missing?.();
    if (text) setProblem({ text });
    return !!text;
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
    /** Takes back that the bill was emptied, unless another one has begun. The page that
     *  offered it can be gone by now. */
    restore(before: WebSale) {
      if (shown?.key === saleKey) return shown.set((now) => (now.items.length ? now : before));
      if (!isSameWebSession(getWebSession(), session)) return;
      try {
        if (window.sessionStorage.getItem(saleKey) === null)
          window.sessionStorage.setItem(saleKey, JSON.stringify(before));
      } catch {
        /* This browser keeps no bill. */
      }
    },
    done: () => setReceipt(undefined),
    /** Whether it could be saved now. What is missing is said. */
    check(): boolean {
      if (asksFirst()) return false;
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
      if (sending.current || pending || initial.unavailable || asksFirst()) return;
      const ready = prepareSale(
        priced,
        localDateValue(),
        { how, paid, by },
        { products, currencies, people, records, noTrade, lang },
      );
      if ("problem" in ready) return setProblem(ready.problem);
      const { changes } = ready;
      try {
        keepPendingSale(window.sessionStorage, pendingKey, changes);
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
