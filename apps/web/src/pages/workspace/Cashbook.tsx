import {
  ArrowLeftRight,
  Calculator,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  History,
  Minus,
  Pencil,
  Route,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useToast } from "../../components/Toast";
import { SelectField } from "../../components/ui/select-field";
import { formatBillDate } from "../../lib/customer-dates";
import { useI18n } from "../../lib/i18n";
import {
  billNumber,
  cashCopy,
  cashCurrency,
  cashDayId,
  hawalaCopy,
  previewCount,
  transactionTime,
  type CashDay,
  type CashMovement,
  type CashRecord,
  type CostCatalog,
} from "../../lib/mobile-domain";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import {
  cashbookCurrencies,
  cashChange,
  cashKey,
  mergeCashRecords,
  readWebCashbook,
  saveWebCashbook,
  webCashbookView,
  type WebCashbook,
} from "../../lib/web-cashbook";
import type { HawalaRecord } from "../../lib/web-hawala";
import { readInventory } from "../../lib/web-inventory";
import type { WebLedger, WebVault } from "../../lib/web-ledger";
import {
  saveTransaction,
  transactionAccess,
  transactionChange,
  validTransactionDate,
  type Transaction,
} from "../../lib/web-transactions";
import { BalanceCard, OtherCurrencies } from "./BalanceOverview";
import { CashbookEditor, type CashbookAction } from "./CashbookEditor";
import { CashHistory } from "./CashHistory";
import { ListFooter, listCopy } from "./ListToolbar";
import { ActionMenu } from "./MenuSheet";
import { ReportLoading } from "./ReportControls";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { Empty, Icon, Notice } from "./WorkspaceUI";
import { webCashCopy } from "./cashbook-copy";
import { workspaceCopy } from "./copy";
import { localDateValue, money } from "./model";
import type { TransactionEditor } from "./TransactionDialog";
import { transactionsCopy } from "./transactions-copy";
import "./Cashbook.css";

// Which drawer is open. A missing date follows the calendar past midnight.
export type CashPlace = { date?: string; currency: string };

const pageSize = 50;
const inflows: readonly CashMovement["kind"][] = ["income", "received", "exchangeIn"];
const outflows: readonly CashMovement["kind"][] = ["spent", "lent", "exchangeOut"];

function shiftDay(date: string, by: number) {
  const next = new Date(date + "T12:00:00");
  next.setDate(next.getDate() + by);
  return localDateValue(next.getTime());
}

function cashTotals(day: CashDay) {
  const cashIn = day.received + day.income + day.exchangeIn;
  const cashOut = day.lent + day.spent + day.exchangeOut;
  return { cashIn, cashOut, change: cashIn - cashOut };
}

// Older sales have no cost of their own. Look up today's catalog for those,
// and only while one of them is part of the figures on the page.
function useCatalogCosts(
  session: WebSession,
  vaultID: string,
  needed: boolean,
  refreshVersion: number,
) {
  const [costs, setCosts] = useState<CostCatalog | null>(null);
  const cursor = useRef(0);
  useEffect(() => {
    if (!needed) return;
    const controller = new AbortController();
    void readInventory({ session, vaultID, signal: controller.signal }, cursor.current).then(
      ({ after, rows }) => {
        if (controller.signal.aborted) return;
        cursor.current = after;
        setCosts((old) => {
          const next = new Map(old);
          for (const row of rows) if (row.kind === "product") next.set(row.id, row);
          return next;
        });
      },
      () => {
        // The sales still show. Only their profit waits for the next refresh.
      },
    );
    return () => controller.abort();
  }, [session, vaultID, needed, refreshVersion]);
  return costs;
}

export function Cashbook({
  ledger,
  vault,
  session,
  place,
  onPlace,
  transactions,
  hawalas,
  canReadCosts,
  inputsReady,
  inputsFailed,
  online,
  canWrite,
  refreshVersion,
  refreshInputs,
  tabs,
  onTransactionSaved,
  onEditTransaction,
  onOpenHawala,
  onDenied,
}: {
  ledger: WebLedger;
  vault: WebVault;
  session: WebSession;
  place: CashPlace;
  onPlace: (place: CashPlace) => void;
  transactions: ReadonlyMap<string, Transaction>;
  hawalas: readonly HawalaRecord[];
  canReadCosts: boolean;
  inputsReady: boolean;
  inputsFailed: boolean;
  online: boolean;
  canWrite: boolean;
  refreshVersion: number;
  refreshInputs: () => void;
  tabs: ReactNode;
  onTransactionSaved: (row: Transaction) => void;
  onEditTransaction: (editor: TransactionEditor) => void;
  onOpenHawala?: (id: string) => void;
  onDenied: () => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const t = webCashCopy[lang];
  const cash = cashCopy[lang];
  const kinds = transactionsCopy[lang];
  const toast = useToast();
  const vaultID = ledger.vault_id;
  const [snapshot, setSnapshot] = useState<WebCashbook | null>(null);
  const [readError, setReadError] = useState<"upgrade" | "failed" | null>(null);
  const [action, setAction] = useState<CashbookAction | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState("");
  const after = useRef(0);
  const requestRefresh = useRef<() => void>(() => {});
  const marking = useRef<AbortController | null>(null);
  useEffect(() => () => marking.current?.abort(), []);

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const { signal } = controller;
    // Finish one read before picking up the next change, as the Daybook does.
    let running = false;
    let again = false;
    async function refresh() {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        const next = await readWebCashbook({ session, vaultID, signal }, after.current);
        if (signal.aborted) return;
        after.current = next.after;
        setSnapshot((old) => ({
          ...next,
          records: [
            ...mergeCashRecords(
              new Map(old?.records.map((row) => [cashKey(row), row])),
              next.records,
            ).values(),
          ],
        }));
        setReadError(null);
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof WebApiError && [401, 403, 404, 410].includes(cause.status)) {
          after.current = 0;
          setSnapshot(null);
          setAction(null);
          if (vault.role !== "owner") onDenied();
        }
        setReadError(cause instanceof WebApiError && cause.status === 426 ? "upgrade" : "failed");
      } finally {
        running = false;
        if (again && !signal.aborted) {
          again = false;
          void refresh();
        }
      }
    }
    requestRefresh.current = () => void refresh();
    return () => {
      requestRefresh.current = () => {};
      controller.abort();
    };
  }, [online, session, vault.role, vaultID, onDenied]);
  useEffect(() => {
    requestRefresh.current();
  }, [online, session, vault.role, vaultID, onDenied, refreshVersion]);

  const today = localDateValue();
  const date = place.date ?? today;
  const rows = useMemo(() => [...transactions.values()], [transactions]);
  const enabled = useMemo(
    () => [...new Set(ledger.enabled_currencies.filter(cashCurrency))],
    [ledger.enabled_currencies],
  );
  const currencies = useMemo(
    () =>
      snapshot
        ? cashbookCurrencies(
            [ledger.default_entry_currency, ...enabled],
            snapshot.records,
            snapshot.sources,
            rows,
            hawalas,
          )
        : [],
    [snapshot, ledger.default_entry_currency, enabled, rows, hawalas],
  );
  const currency = currencies.includes(place.currency) ? place.currency : (currencies[0] ?? "");
  const {
    visible,
    create,
    amend,
    delete: remove,
  } = transactionAccess(vault, snapshot?.permissions ?? []);
  const needsCatalog =
    canReadCosts &&
    online &&
    rows.some(
      (row) =>
        row.kind === "sale" &&
        !row.deleted &&
        row.currency === currency &&
        row.stock?.some((line) => line.unit_cost_minor === undefined),
    );
  const catalog = useCatalogCosts(session, vaultID, needsCatalog, refreshVersion);
  const costs = useMemo(
    () => (!canReadCosts ? undefined : needsCatalog ? (catalog ?? undefined) : new Map()),
    [canReadCosts, needsCatalog, catalog],
  );
  const view = useMemo(
    () =>
      snapshot && currency && inputsReady
        ? webCashbookView({
            currency,
            date,
            enabled,
            caps: { create, amend, delete: remove },
            records: snapshot.records,
            snapshot,
            transactions: rows,
            hawalas,
            costs,
          })
        : null,
    [snapshot, currency, date, enabled, create, amend, remove, rows, hawalas, costs, inputsReady],
  );
  const canMutate = canWrite && online && !readError && !!view;
  // A shop with two drawers must never read one of them as the whole day.
  const others = useMemo(
    () =>
      snapshot && inputsReady
        ? currencies.flatMap((code) => {
            if (code === currency) return [];
            const other = webCashbookView({
              currency: code,
              date,
              enabled,
              caps: { create, amend, delete: remove },
              records: snapshot.records,
              snapshot,
              transactions: rows,
              hawalas,
            });
            const counted = other.rows.filter((row) => row.cash === true);
            return counted.length ? [{ currency: code, amount: cashTotals(other.day).change }] : [];
          })
        : [],
    [
      snapshot,
      inputsReady,
      currencies,
      currency,
      date,
      enabled,
      create,
      amend,
      remove,
      rows,
      hawalas,
    ],
  );

  const label = (value: string) => formatBillDate(transactionTime(value), lang, "gregorian");
  const amount = (value: bigint, code = currency) => (
    <bdi dir="ltr">
      {value < 0n && "−"}
      {money(value)} {code}
    </bdi>
  );
  function show(next: Partial<CashPlace>) {
    const day = next.date ?? date;
    onPlace({ currency, ...next, date: day === today ? undefined : day });
    setLimit(pageSize);
    setReviewing(false);
  }
  function reload() {
    requestRefresh.current();
    refreshInputs();
  }
  function keep(row: CashRecord) {
    setSnapshot(
      (old) =>
        old && {
          ...old,
          records: [
            ...mergeCashRecords(new Map(old.records.map((item) => [cashKey(item), item])), [
              row,
            ]).values(),
          ],
        },
    );
  }
  function saved(row: CashRecord) {
    keep(row);
    setAction(null);
    if (row.kind === "exchange") {
      show({
        date: row.date,
        currency: currency === row.to_currency ? row.to_currency : row.from_currency,
      });
      toast.push(row.voided ? t.voidedExchange : t.savedExchange, "success");
    } else toast.push(t.counted, "success");
    requestRefresh.current();
  }

  // Say whether an entry was cash. It can be changed back at any time.
  async function mark(targets: readonly CashMovement[], isCash: boolean) {
    if (!snapshot || marking.current) return;
    const controller = new AbortController();
    marking.current = controller;
    const ctx = { session, vaultID, signal: controller.signal };
    const known = new Map(snapshot.records.map((row) => [cashKey(row), row]));
    try {
      for (const row of targets) {
        setSaving(row.source + ":" + row.id);
        if (row.transaction) {
          const { kind, amount_minor, category, note } = row.transaction;
          onTransactionSaved(
            await saveTransaction(
              ctx,
              transactionChange(transactions.get(row.id) ?? row.transaction, {
                kind,
                amount_minor,
                currency: row.transaction.currency,
                date: row.date,
                category,
                note,
                payment_method: isCash ? "cash" : "other",
              }),
            ),
          );
          continue;
        }
        const source = snapshot.sources.find(
          (item) => item.source === row.source && item.id === row.id,
        );
        if (!source) continue;
        const { id, direction, amount_minor, occurred_at_ms } = source;
        keep(
          await saveWebCashbook(
            ctx,
            cashChange(
              {
                kind: source.source,
                direction,
                currency: source.currency,
                amount_minor,
                occurred_at_ms,
                cash: isCash,
              },
              id,
              known.get(source.source + ":" + id)?.revision,
            ),
          ),
        );
      }
      if (!controller.signal.aborted) toast.push(t.marked, "success");
    } catch {
      if (controller.signal.aborted) return;
      toast.push(t.failed, "error");
      reload();
    } finally {
      marking.current = null;
      if (!controller.signal.aborted) setSaving("");
    }
  }

  if (!visible && snapshot) return null;
  const canAdd = !!view && create && enabled.includes(currency);
  const add = (kind: "income" | "expense") =>
    onEditTransaction({ action: "create", row: null, preset: { kind, date, currency } });
  const header = (
    <WorkspaceHeader
      id="cashbook-heading"
      title={cash.title}
      hint={t.intro}
      action={
        canAdd && (
          <div className="cash-entry-pair">
            <button
              type="button"
              className="workspace-button received"
              disabled={!canMutate}
              onClick={() => add("income")}
            >
              <Icon name="down" /> {cash.cashIn}
            </button>
            <button
              type="button"
              className="workspace-button gave"
              disabled={!canMutate}
              onClick={() => add("expense")}
            >
              <Icon name="up" /> {cash.cashOut}
            </button>
          </div>
        )
      }
    />
  );
  if (!view || !snapshot)
    return (
      <>
        {header}
        <section className="workspace-report" aria-labelledby="cashbook-heading">
          <div className="daybook">
            {tabs}
            {readError || inputsFailed ? (
              <Notice error>
                {readError === "upgrade" ? t.upgrade : t.unavailable}{" "}
                <button
                  type="button"
                  className="workspace-button"
                  disabled={!online}
                  onClick={reload}
                >
                  {c.retry}
                </button>
              </Notice>
            ) : snapshot && inputsReady ? (
              <div className="workspace-list">
                <Empty icon="transactions" title={cash.title} body={cash.noCurrency} />
              </div>
            ) : (
              online && <ReportLoading label={kinds.loading} />
            )}
          </div>
        </section>
      </>
    );

  const { day } = view;
  const { cashIn, cashOut } = cashTotals(day);
  const count = previewCount(day, day.explicitOpening, day.counted);
  const savedDay = snapshot.records.find(
    (row) => row.kind === "day" && row.id === cashDayId(currency, date),
  );
  const openCount = (field: "opening" | "counted") =>
    setAction({ kind: "count", field, previous: savedDay?.kind === "day" ? savedDay : undefined });
  // Goods sold on credit are the usual reason, so these wait behind one line.
  const outside = view.rows.filter((row) => row.cash !== true);
  const unclear = outside.filter((row) => row.cash === null);
  const inReview = reviewing && outside.length > 0;
  const listed = inReview ? outside : view.rows.filter((row) => row.cash === true);
  const unclearDay = view.history.find((earlier) => earlier.unclassified > 0);
  const profit = day.soldCost === null ? null : day.sales - day.soldCost;

  function entry(row: CashMovement) {
    const incoming = inflows.includes(row.kind);
    const hawala =
      row.source === "hawala"
        ? hawalas.find((item) => row.id.startsWith(item.id + ":"))
        : undefined;
    const kind = row.exchange
      ? cash.exchange
      : row.transaction
        ? kinds[row.transaction.kind]
        : hawala
          ? hawalaCopy[lang].title
          : cash[row.kind];
    const name = hawala ? undefined : row.name;
    const key = row.source + ":" + row.id;
    const exchange = row.exchange && snapshot!.records.find((item) => cashKey(item) === key);
    const busy = !canMutate || !!saving;
    const current = row.transaction && transactions.get(row.id);
    const open = hawala
      ? onOpenHawala && (() => onOpenHawala(hawala.id))
      : exchange?.kind === "exchange"
        ? row.canEditExchange || row.canVoidExchange
          ? () =>
              setAction({
                kind: "exchange",
                previous: exchange,
                canVoid: row.canVoidExchange,
                void: !row.canEditExchange,
              })
          : undefined
        : current && amend && row.cash !== null
          ? () => onEditTransaction({ action: "amend", row: current })
          : undefined;
    const title = hawala ? (
      <>
        {kind} <bdi dir="ltr">#{hawala.number}</bdi>
      </>
    ) : (
      <bdi>{name || kind}</bdi>
    );
    return (
      <li key={key} className="workspace-row" data-cash={row.cash ?? "unknown"}>
        <span
          className="workspace-tile"
          data-side={row.cash ? (incoming ? "collect" : "pay") : undefined}
          aria-hidden="true"
        >
          {row.cash === null ? (
            <CircleHelp />
          ) : !row.cash ? (
            <Minus />
          ) : row.exchange ? (
            <ArrowLeftRight />
          ) : hawala ? (
            <Route />
          ) : (
            <Icon name={incoming ? "down" : "up"} />
          )}
        </span>
        <div className="cash-entry-title">
          {open ? (
            <button
              type="button"
              className="workspace-row-open"
              disabled={!hawala && busy}
              onClick={open}
            >
              {title}
            </button>
          ) : (
            <strong>{title}</strong>
          )}
          <small>
            {row.cash === null
              ? incoming
                ? cash.receivedQuestion
                : cash.givenQuestion
              : row.cash === false
                ? cash.noncash
                : [
                    name && kind,
                    row.exchange &&
                      (incoming
                        ? amount(BigInt(row.exchange.from_minor), row.exchange.from_currency)
                        : amount(BigInt(row.exchange.to_minor), row.exchange.to_currency)),
                    row.transaction?.bill && (
                      <bdi dir="ltr">#{billNumber(row.id, row.transaction.bill)}</bdi>
                    ),
                    hawala && cash[row.kind],
                  ]
                    .filter(Boolean)
                    .map((part, index) => <span key={index}>{part}</span>)}
          </small>
        </div>
        <div
          className="workspace-row-amount"
          data-side={row.cash ? (incoming ? "collect" : "pay") : undefined}
        >
          <bdi dir="ltr">
            {row.cash ? (incoming ? "+" : "−") : ""}
            {money(row.amount)} {currency}
          </bdi>
        </div>
        {row.cash === null && row.canClassify ? (
          <div className="cash-entry-answer">
            <button
              type="button"
              className="workspace-button small"
              disabled={busy}
              onClick={() => void mark([row], true)}
            >
              {incoming ? cash.markIn : cash.markOut}
            </button>
            <button
              type="button"
              className="workspace-button small"
              disabled={busy}
              onClick={() => void mark([row], false)}
            >
              {cash.exclude}
            </button>
          </div>
        ) : (
          <div className="workspace-row-tools">
            {open && <ChevronRight className="cash-entry-open" aria-hidden="true" />}
            {!row.transaction && row.canClassify && (
              <ActionMenu
                className="ghost"
                label={listCopy[lang].more + " · " + (name || kind)}
                icon={<Icon name="edit" />}
                disabled={busy}
              >
                {(close) =>
                  [true, false].map((isCash) => (
                    <button
                      key={String(isCash)}
                      type="button"
                      className="nav-menu-row"
                      aria-pressed={row.cash === isCash}
                      onClick={() => {
                        close();
                        if (row.cash !== isCash) void mark([row], isCash);
                      }}
                    >
                      <span className="nav-menu-text">
                        {!isCash ? cash.exclude : incoming ? cash.markIn : cash.markOut}
                      </span>
                    </button>
                  ))
                }
              </ActionMenu>
            )}
          </div>
        )}
      </li>
    );
  }
  function line(key: CashMovement["kind"]) {
    if (!day[key]) return null;
    return (
      <div key={key} data-side={inflows.includes(key) ? "collect" : "pay"}>
        <dt>{cash[key]}</dt>
        <dd>
          <bdi dir="ltr">
            {inflows.includes(key) ? "+" : "−"}
            {money(day[key])}
          </bdi>
        </dd>
      </div>
    );
  }

  return (
    <>
      {header}
      <section className="workspace-report" aria-labelledby="cashbook-heading">
        <div className="daybook">
          {tabs}
          <div className="cashbook">
            <div className="cash-bar">
              <div className="cash-day" role="group" aria-label={t.date}>
                <button
                  type="button"
                  className="workspace-button icon-only"
                  aria-label={cash.previous}
                  title={cash.previous}
                  disabled={date <= "1900-01-01"}
                  onClick={() => show({ date: shiftDay(date, -1) })}
                >
                  <ChevronLeft />
                </button>
                <label className="workspace-button">
                  <CalendarDays aria-hidden="true" />
                  <span>
                    {date === today && cash.today + " · "}
                    {label(date)}
                  </span>
                  <input
                    type="date"
                    aria-label={t.date}
                    min="1900-01-01"
                    value={date}
                    onChange={(event) => {
                      if (validTransactionDate(event.target.value))
                        show({ date: event.target.value });
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="workspace-button icon-only"
                  aria-label={cash.next}
                  title={cash.next}
                  disabled={date >= today}
                  onClick={() => show({ date: shiftDay(date, 1) })}
                >
                  <ChevronRight />
                </button>
              </div>
              {currencies.length > 1 && (
                <SelectField
                  className="cash-currency"
                  dir="ltr"
                  aria-label={c.currency}
                  value={currency}
                  onValueChange={(code) => show({ currency: code })}
                  options={currencies.map((code) => ({ value: code, label: code }))}
                />
              )}
              <button
                type="button"
                className="workspace-button cash-history-open"
                title={cash.history}
                aria-haspopup="dialog"
                onClick={() => setHistoryOpen(true)}
              >
                <History aria-hidden="true" />
                <span className="workspace-button-text">{cash.history}</span>
              </button>
              {view.canSave && (
                <button
                  type="button"
                  className="workspace-button"
                  disabled={!canMutate}
                  onClick={() => openCount("counted")}
                >
                  <Calculator aria-hidden="true" />
                  {cash.count}
                </button>
              )}
              {create && enabled.length > 1 && snapshot.supportsExchanges && (
                <button
                  type="button"
                  className="workspace-button"
                  disabled={!canMutate}
                  onClick={() => setAction({ kind: "exchange" })}
                >
                  <ArrowLeftRight aria-hidden="true" />
                  {cash.exchange}
                </button>
              )}
            </div>
            {readError && (
              <Notice error>
                {readError === "upgrade" ? t.upgrade : t.unavailable}{" "}
                <button
                  type="button"
                  className="workspace-button"
                  disabled={!online}
                  onClick={reload}
                >
                  {c.retry}
                </button>
              </Notice>
            )}
            <div className="balance-overview" aria-live="polite">
              <div className="balance-overview-grid">
                <BalanceCard
                  side="collect"
                  label={cash.cashIn}
                  amounts={[{ currency, amount: cashIn }]}
                />
                <BalanceCard
                  side="pay"
                  label={cash.cashOut}
                  amounts={[{ currency, amount: cashOut }]}
                />
                <BalanceCard
                  side="net"
                  signed={count.expected === null}
                  label={count.expected === null ? cash.net : cash.expected}
                  amounts={[{ currency, amount: count.expected ?? count.net }]}
                />
              </div>
            </div>
            <OtherCurrencies totals={others} copy={c} onPick={(code) => show({ currency: code })} />
            {view.missing && <Notice>{cash.missing}</Notice>}
            <div className="cash-side">
              <section className="cash-card" aria-labelledby="cash-drawer">
                <h2 id="cash-drawer">{t.drawer}</h2>
                <dl>
                  <div>
                    <dt>
                      {cash.opening}
                      {day.explicitOpening === null && day.carriedFrom && (
                        <small>
                          {cash.carry} {label(day.carriedFrom)}
                        </small>
                      )}
                      {day.incompleteCarry && unclearDay && (
                        <small>
                          <button
                            type="button"
                            className="workspace-inline-link"
                            title={cash.earlier}
                            onClick={() => show({ date: unclearDay.date })}
                          >
                            {t.reviewDay.replace("{date}", label(unclearDay.date))}
                          </button>
                        </small>
                      )}
                    </dt>
                    <dd>
                      {count.expected === null ? "—" : amount(day.opening)}
                      {view.canSave && (
                        <button
                          type="button"
                          className="workspace-icon-button"
                          disabled={!canMutate}
                          title={cash.setOpening}
                          aria-label={cash.setOpening}
                          onClick={() => openCount("opening")}
                        >
                          <Pencil />
                        </button>
                      )}
                    </dd>
                  </div>
                  {inflows.map(line)}
                  {outflows.map(line)}
                  <div className="cash-card-total">
                    <dt>{count.expected === null ? cash.net : cash.expected}</dt>
                    <dd>{amount(count.expected ?? count.net)}</dd>
                  </div>
                  <div>
                    <dt>{cash.counted}</dt>
                    <dd>{day.counted === null ? cash.notCounted : amount(BigInt(day.counted))}</dd>
                  </div>
                  {count.difference !== null && (
                    <div data-difference={count.difference !== 0n || undefined}>
                      <dt>
                        {count.difference === 0n
                          ? cash.exact
                          : count.difference < 0n
                            ? cash.short
                            : cash.over}
                        {(day.unclassified > 0 || view.missing || day.incompleteCarry) && (
                          <small>{cash.warning}</small>
                        )}
                      </dt>
                      <dd>
                        {amount(count.difference < 0n ? -count.difference : count.difference)}
                      </dd>
                    </div>
                  )}
                </dl>
              </section>
              {day.sales > 0n && (
                <section className="cash-card" aria-labelledby="cash-sales">
                  <h2 id="cash-sales">
                    {cash.sales} <span>{amount(day.sales)}</span>
                  </h2>
                  {view.canShowSaleCost && day.soldCost !== null && profit !== null && (
                    <dl>
                      <div>
                        <dt>{cash.costOfSales}</dt>
                        <dd>{amount(-day.soldCost)}</dd>
                      </div>
                      <div className="cash-card-total" data-side={profit < 0n ? "pay" : "collect"}>
                        <dt>{day.estimatedCost ? cash.estimatedProfit : cash.grossProfit}</dt>
                        <dd>{amount(profit)}</dd>
                      </div>
                    </dl>
                  )}
                  {view.canShowSaleCost && day.soldCost === null && <p>{cash.missingSaleCost}</p>}
                </section>
              )}
            </div>
            <div className="workspace-list cash-entries">
              {outside.length > 0 && (
                <div className="cash-review">
                  <CircleHelp aria-hidden="true" />
                  <span role="status">
                    {inReview
                      ? cash.reviewHint
                      : outside.length === 1
                        ? t.reviewOne
                        : t.review.replace("{count}", String(outside.length))}
                  </span>
                  {inReview && unclear.length > 1 && unclear.every((row) => row.transaction) && (
                    <button
                      type="button"
                      className="workspace-button small"
                      disabled={!canMutate || !!saving}
                      onClick={() => void mark(unclear, true)}
                    >
                      {t.allCash}
                    </button>
                  )}
                  <button
                    type="button"
                    className="workspace-button small"
                    aria-pressed={inReview}
                    onClick={() => {
                      setReviewing(!inReview);
                      setLimit(pageSize);
                    }}
                  >
                    {inReview ? cash.records : t.reviewNow}
                  </button>
                </div>
              )}
              {listed.length ? (
                <>
                  <ul className="workspace-rows" role="list" aria-label={cash.records}>
                    {listed.slice(0, limit).map(entry)}
                  </ul>
                  <ListFooter
                    shown={Math.min(limit, listed.length)}
                    total={listed.length}
                    onMore={() => setLimit(limit + pageSize)}
                  />
                </>
              ) : (
                <Empty icon="transactions" title={t.emptyDay} body={cash.empty}>
                  {view.canSave && count.expected === null && (
                    <button
                      type="button"
                      className="workspace-button"
                      disabled={!canMutate}
                      onClick={() => openCount("opening")}
                    >
                      {cash.setOpening}
                    </button>
                  )}
                </Empty>
              )}
            </div>
          </div>
        </div>
      </section>
      {historyOpen && (
        <CashHistory
          days={view.history}
          currency={currency}
          onOpen={(next: CashDay) => {
            setHistoryOpen(false);
            show({ date: next.date });
          }}
          onClose={() => setHistoryOpen(false)}
        />
      )}
      {action && (
        <CashbookEditor
          key={action.kind + (action.previous?.id ?? "")}
          action={action}
          day={day}
          currency={currency}
          enabled={enabled}
          session={session}
          vaultID={vaultID}
          onClose={() => setAction(null)}
          onSaved={saved}
          onConflict={reload}
          onDenied={() => {
            setAction(null);
            reload();
            if (vault.role !== "owner") onDenied();
          }}
        />
      )}
    </>
  );
}
