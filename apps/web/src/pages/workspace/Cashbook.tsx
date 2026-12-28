import {
  ArrowLeftRight,
  Calculator,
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
import { cashbookCurrencies, cashChange, cashKey, webCashbookView } from "../../lib/web-cashbook";
import { withUnsentTallies } from "../../lib/web-cash-sources";
import type { HawalaRecord } from "../../lib/web-hawala";
import type { WebLedger, WebPerson, WebVault } from "../../lib/web-ledger";
import { saveCash, saveSales } from "../../lib/web-record-saves";
import {
  transactionAccess,
  transactionChange,
  type Transaction,
} from "../../lib/web-transactions";
import { BalanceCard, OtherCurrencies } from "./BalanceOverview";
import { CashbookEditor, type CashbookAction } from "./CashbookEditor";
import { CashHistory } from "./CashHistory";
import { DateButton } from "./DateField";
import { ListFooter } from "./ListToolbar";
import { BookLine, LineShortcuts, type LinePanel } from "./BookLine";
import { recordBarButton, type BarButton } from "./RecordActions";
import { useBookTally } from "./use-book-tally";
import { useTallyWords } from "./tally-words";
import type { OpenTally } from "./Transactions";
import { rightsReason } from "./TransactionLine";
import { wasSaved } from "./use-transaction-removal";
import { ReportLoading } from "./ReportControls";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { Empty, Icon, Notice } from "./WorkspaceUI";
import { webCashCopy } from "./cashbook-copy";
import { workspaceCopy } from "./copy";
import { localDateValue, money } from "./model";
import type { TransactionEditor } from "./TransactionDialog";
import { transactionsCopy } from "./transactions-copy";
import { lacksCosts } from "./transactions-model";
import { notKept, unsentCopy } from "./unsent-copy";
import { UnsentMark, useOutbox } from "./UnsentWork";
import { useFeed } from "./use-feed";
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

export function Cashbook({
  ledger,
  vault,
  session,
  place,
  onPlace,
  transactions,
  hawalas,
  canReadCosts,
  catalog,
  inputsReady,
  inputsFailed,
  inputsMissing,
  online,
  canWrite,
  refreshVersion,
  refreshInputs,
  tabs,
  onTransactionSaved,
  onAddTransaction,
  onEditTransaction,
  onDeleteTransaction,
  onOpenBill,
  onOpenTally,
  onBringBack,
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
  catalog: CostCatalog | null;
  inputsReady: boolean;
  inputsFailed: boolean;
  /** This browser never had them, and there is no internet. */
  inputsMissing: boolean;
  online: boolean;
  canWrite: boolean;
  refreshVersion: number;
  refreshInputs: () => void;
  tabs: ReactNode;
  onTransactionSaved: (row: Transaction) => void;
  onAddTransaction: (preset: NonNullable<Extract<TransactionEditor, { action: "create" }>["preset"]>) => void;
  onEditTransaction: (row: Transaction) => void;
  onDeleteTransaction: (row: Transaction) => void;
  onOpenBill: (id: string) => void;
  onOpenTally?: OpenTally;
  onBringBack?: (person: WebPerson) => void;
  onOpenHawala?: (id: string) => void;
  onDenied: () => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const t = webCashCopy[lang];
  const cash = cashCopy[lang];
  const kinds = transactionsCopy[lang];
  const toast = useToast();
  const words = useTallyWords();
  const [opened, setOpened] = useState("");
  const tally = useBookTally(ledger, session, words, opened, onOpenTally);
  const vaultID = ledger.vault_id;
  const [action, setAction] = useState<CashbookAction | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState("");
  const marking = useRef<AbortController | null>(null);
  useEffect(() => () => marking.current?.abort(), []);

  const feed = useFeed("cash", {
    session,
    vaultID,
    active: true,
    online,
    isOwner: vault.role === "owner",
    refreshVersion,
    onRefused: () => {
      setAction(null);
      if (vault.role !== "owner") onDenied();
    },
  });
  const readError = !feed.failed
    ? null
    : feed.cause instanceof WebApiError && feed.cause.status === 426
      ? "upgrade"
      : "failed";
  const { items } = useOutbox();
  const records = useMemo(() => [...(feed.rows?.values() ?? [])], [feed.rows]);
  const snapshot = useMemo(
    () =>
      feed.about && {
        ...feed.about,
        sources: withUnsentTallies(feed.about.sources, ledger, items),
      },
    [feed.about, ledger, items],
  );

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
            records,
            snapshot.sources,
            rows,
            hawalas,
          )
        : [],
    [snapshot, records, ledger.default_entry_currency, enabled, rows, hawalas],
  );
  const currency = currencies.includes(place.currency) ? place.currency : (currencies[0] ?? "");
  const {
    visible,
    create,
    amend,
    delete: remove,
  } = transactionAccess(vault, snapshot?.permissions ?? []);
  const needsCatalog =
    canReadCosts && rows.some((row) => row.currency === currency && lacksCosts(row));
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
            records,
            snapshot,
            transactions: rows,
            hawalas,
            costs,
          })
        : null,
    [
      snapshot,
      records,
      currency,
      date,
      enabled,
      create,
      amend,
      remove,
      rows,
      hawalas,
      costs,
      inputsReady,
    ],
  );
  const canMutate = canWrite && (online || feed.keeps) && !readError && !!view;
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
              records,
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
      records,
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
    setOpened("");
  }
  function reload() {
    feed.reload();
    refreshInputs();
  }
  function saved(row: CashRecord, sent: boolean, removed: boolean) {
    feed.merge([row]);
    setAction(null);
    if (row.kind === "exchange") {
      show({
        date: row.date,
        currency: currency === row.to_currency ? row.to_currency : row.from_currency,
      });
    }
    const message = row.kind === "exchange"
      ? row.voided ? words.edit("exchangeDeleted") : t.savedExchange
      : removed ? words.edit("deletedHere") : t.counted;
    toast.push(sent ? message : words.edit("savedLater"), "success");
    feed.reload();
  }

  // Say whether an entry was cash. It can be changed back at any time.
  async function mark(targets: readonly CashMovement[], isCash: boolean) {
    if (!snapshot || !feed.rows || marking.current) return;
    const controller = new AbortController();
    marking.current = controller;
    const place = { session, ledger, signal: controller.signal };
    try {
      let sent = true;
      for (const row of targets) {
        if (!row.canClassify || controller.signal.aborted) return;
        setSaving(row.source + ":" + row.id);
        if (row.transaction) {
          const { kind, amount_minor, category, note } = row.transaction;
          const sale = transactions.get(row.id) ?? row.transaction;
          const change = transactionChange(sale, {
            kind,
            amount_minor,
            currency: row.transaction.currency,
            date: row.date,
            category,
            note,
            payment_method: isCash ? "cash" : "other",
          });
          const [saved] = await saveSales(place, [change], sale);
          sent &&= wasSaved(saved, change.base_revision);
          onTransactionSaved(saved);
          continue;
        }
        const source = snapshot.sources.find(
          (item) => item.source === row.source && item.id === row.id,
        );
        if (!source) throw new Error("Cash source changed");
        const { id, direction, amount_minor, occurred_at_ms } = source;
        const before = feed.rows.get(source.source + ":" + id);
        const record = cashChange(
          {
            kind: source.source,
            direction,
            currency: source.currency,
            amount_minor,
            occurred_at_ms,
            cash: isCash,
          },
          id,
          before?.revision,
        );
        const saved = await saveCash(place, record, before, source.name);
        sent &&= wasSaved(saved, record.revision);
        feed.merge([saved]);
      }
      if (!controller.signal.aborted) {
        setOpened("");
        toast.push(sent ? t.marked : words.edit("savedLater"), "success");
      }
    } catch (cause) {
      if (controller.signal.aborted) return;
      toast.push(notKept(cause, lang) ?? t.failed, "error");
      reload();
    } finally {
      marking.current = null;
      if (!controller.signal.aborted) setSaving("");
    }
  }

  if (!visible && snapshot) return null;
  const canAdd = !!view && create && enabled.includes(currency);
  const add = (kind: "income" | "expense") =>
    onAddTransaction({ kind, date, currency });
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
            ) : feed.missing || inputsMissing ? (
              <Notice>{unsentCopy[lang].missing}</Notice>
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
  const savedDay = records.find(
    (row) => row.kind === "day" && row.id === cashDayId(currency, date),
  );
  const exchangeRow = action?.kind === "exchange" && action.previous
    ? view.rows.find((row) => row.source === "exchange" && row.id === action.previous?.id)
    : undefined;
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
    const privatePerson = row.source === "private" ? tally.people.get(row.id) : undefined;
    const name = hawala ? undefined : row.name || privatePerson?.name;
    const key = row.source + ":" + row.id;
    const exchange = row.exchange && records.find((item) => cashKey(item) === key);
    const busy = !canMutate || !!saving;
    const current = row.transaction && transactions.get(row.id);
    const open = opened === key;
    const direct = !!current && !current.bill;
    const edit = direct && amend ? () => onEditTransaction(current)
      : exchange?.kind === "exchange" && row.canEditExchange ? () =>
        setAction({ kind: "exchange", previous: exchange, canVoid: row.canVoidExchange }) : null;
    const del = direct && remove ? () => onDeleteTransaction(current)
      : exchange?.kind === "exchange" && row.canVoidExchange ? () =>
        setAction({ kind: "exchange", previous: exchange, canVoid: true, void: true }) : null;
    const label = words.list([name || kind, words.amount(Number(row.amount), currency), words.date(transactionTime(row.date))]);
    const editing = edit && recordBarButton({ action: "edit" }, words, edit, { about: label, disabled: busy });
    const deleting = del && recordBarButton({ action: "delete" }, words, del, { about: label, disabled: busy });
    const panel = (): LinePanel => {
      const more = row.canClassify && (
        <div className="cash-classify" role="group" aria-label={words.edit("cashIsCash")}>
          <span>{words.edit("cashIsCash")}</span>
          {[true, false].map((value) => (
            <button key={String(value)} type="button" className="workspace-button"
              disabled={busy} aria-pressed={row.cash === value}
              onClick={() => { if (row.cash !== value) void mark([row], value); }}>
              {words.edit(value ? "cashYes" : "cashNo")}
            </button>
          ))}
        </div>
      );
      if (current?.bill) {
        const number = billNumber(current.id, current.bill);
        return { more, says: [words.edit("whyBill", { number })],
          start: recordBarButton({ action: "openBill", values: { number: { text: number } } },
            words, () => onOpenBill(current.id)) };
      }
      if (hawala) {
        const number = hawala.number;
        return onOpenHawala ? {
          says: [words.edit("whyHawala", { number })],
          start: recordBarButton({ action: "openHawala", values: { number: { text: number } } },
            words, () => onOpenHawala(hawala.id)),
        } : { says: [words.edit("whyHawalaClosed", { owner: words.edit("ownerWord") })] };
      }
      if (row.source === "private" || row.source === "shared") {
        const person = privatePerson ??
          ledger.people.find((p) => p.relationship_id === row.customer?.relationshipId);
        if (person && person.archived_at != null) {
          // The web ledger rejects writes to a removed customer, including deletes.
          return { more, says: [words.edit("cashOrphan", { name: person.name }),
            words.edit("whyRemoved", { name: person.name })],
            start: onOpenTally && {
              label: words.edit("openTally"),
              icon: "eye",
              onPress: () => onOpenTally({ id: row.id, relationship_id: person.relationship_id }),
            },
            end: onBringBack && recordBarButton({ action: "bringBack" }, words, () => onBringBack(person), { disabled: busy }) };
        }
        const start = tally.button(row.id, row.source === "shared", currency, row.name);
        return { more, start, says: [
          start && row.name ? words.edit("cashFromTally", { name: row.name }) : words.edit("fromTallyOnly"),
          tally.failed === row.id && t.failed,
        ] };
      }
      return { more, start: editing, end: deleting, says: [rightsReason({ create, amend, delete: remove }, words)] };
    };
    const title = (
      <>
        {hawala ? (
          <>
            {kind} <bdi dir="ltr">#{hawala.number}</bdi>
          </>
        ) : (
          <bdi>{name || kind}</bdi>
        )}
        <UnsentMark id={hawala?.id ?? row.id} />
      </>
    );
    return (
      <BookLine key={key} id={key} className="workspace-row" data-cash={row.cash ?? "unknown"}
        open={open} label={label} onToggle={() => setOpened(open ? "" : key)} panel={panel}>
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
          <strong>{title}</strong>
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
        <LineShortcuts open={open} about={label}
          items={[editing, deleting].filter((item): item is BarButton => !!item)} />
      </BookLine>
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
                <DateButton
                  label={t.date}
                  text={
                    <>
                      {date === today && cash.today + " · "}
                      {label(date)}
                    </>
                  }
                  required
                  value={date}
                  onChange={(value) => {
                    if (value) show({ date: value });
                  }}
                />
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
                  {inReview && unclear.length > 1 && unclear.every((row) => row.transaction && row.canClassify) && (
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
          action={action.kind === "exchange"
            ? { ...action, canVoid: exchangeRow?.canVoidExchange }
            : action}
          current={action.kind === "count" ? savedDay ?? null
            : action.previous ? feed.rows?.get(cashKey(action.previous)) ?? null : null}
          canWrite={canMutate && (action.kind === "count" ? view.canSave
            : !action.previous ? create : action.void ? !!exchangeRow?.canVoidExchange : !!exchangeRow?.canEditExchange)}
          day={day}
          currency={currency}
          enabled={enabled}
          session={session}
          ledger={ledger}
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
