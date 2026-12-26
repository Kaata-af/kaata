import { WorkspaceHeader } from "./WorkspaceHeader";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useToast } from "../../components/Toast";
import { SelectField } from "../../components/ui/select-field";
import { formatBillDate } from "../../lib/customer-dates";
import { useI18n } from "../../lib/i18n";
import { billNumber, cashCopy, hawalaCopy } from "../../lib/mobile-domain";
import { workspacePath, type WorkspaceProduct } from "../../lib/web-routes";
import { inventoryCopy } from "./inventory-copy";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import type { WebLedger, WebVault } from "../../lib/web-ledger";
import {
  mergeTransactions,
  readTransactions,
  transactionAccess,
  transactionKinds,
  type Transaction,
} from "../../lib/web-transactions";
import { BalanceCard, OtherCurrencies } from "./BalanceOverview";
import { Cashbook, type CashPlace } from "./Cashbook";
import { FilterChip, FilterMenu, ListFooter, SearchField } from "./ListToolbar";
import { MenuChoices } from "./MenuSheet";
import { ProfitCard } from "./ProfitCard";
import { ReportLoading } from "./ReportControls";
import { workspaceCopy } from "./copy";
import { localDateValue, money } from "./model";
import { useMediaHistory } from "./TallyMedia";
import { TransactionDialog, type TransactionEditor } from "./TransactionDialog";
import { HawalaCash } from "./HawalaCash";
import { useCatalogCosts } from "./use-catalog-costs";
import { useHawalaRows } from "./useHawalaRows";
import { transactionsCopy } from "./transactions-copy";
import {
  allTransactions,
  hawalaIncomeRows,
  incoming,
  lacksCosts,
  profitOf,
  transactionCSV,
  transactionsInView,
  type TransactionFilters,
} from "./transactions-model";
import { Empty, Icon, Notice } from "./WorkspaceUI";
import { hawalaCounts } from "./hawala-journal-model";
import "./Transactions.css";

const pageSize = 50;

// The Daybook, the Cash book and the hawala cash read the same transactions and
// hawalas, so one mounted component serves all three and none starts over.
export function Transactions({
  page,
  product,
  showHawala,
  showProducts,
  ledger,
  vault,
  onDenied,
  session,
  online,
  canWrite,
  onOpenHawala,
  onLedgerChanged,
  refreshVersion,
}: {
  page: "transactions" | "cashbook" | "hawalacash";
  product: WorkspaceProduct;
  showHawala: boolean;
  showProducts: boolean;
  ledger: WebLedger;
  vault: WebVault;
  onDenied: () => void;
  session: WebSession;
  online: boolean;
  canWrite: boolean;
  onOpenHawala?: (id: string) => void;
  // A sale can leave or remove a balance on a customer's account.
  onLedgerChanged: () => void;
  refreshVersion: number;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const t = transactionsCopy[lang];
  const toast = useToast();
  const vaultID = ledger.vault_id;
  const cursor = useRef(0);
  const [records, setRecords] = useState(new Map<string, Transaction>());
  const [permissions, setPermissions] = useState<string[] | null>(null);
  const [canReadCosts, setCanReadCosts] = useState(false);
  const readsCosts = useRef(false);
  const [error, setError] = useState(false);
  const requestRefresh = useRef<() => void>(() => {});
  const [editor, setEditor] = useState<TransactionEditor | null>(null);
  const [filters, setFilters] = useState(allTransactions);
  const [selected, setSelected] = useState("");
  const [place, setPlace] = useState<CashPlace>({ currency: ledger.default_entry_currency });
  const [limit, setLimit] = useState(pageSize);
  const today = localDateValue();
  const access = transactionAccess(vault, permissions ?? []);
  const writable = canWrite && online && !error;
  // One set of latest revisions serves both tabs. Keep the two independent
  // cursors separate and never send a commission through the manual editor.
  const journal = useHawalaRows(ledger, online && access.visible, refreshVersion, onDenied);
  const complete = !!permissions && !error && !!journal.rows && !journal.error;
  // Shops without hawalas never see the word here.
  const hasHawalas = !!journal.rows?.length;
  const cash = page === "hawalacash";
  const hawalas = useMemo(() => journal.rows?.filter(hawalaCounts) ?? [], [journal.rows]);
  const daybook = useMemo(
    () => [...records.values(), ...hawalaIncomeRows(hawalas, lang)],
    [records, hawalas, lang],
  );

  useEffect(() => {
    if (!online || !access.visible) return;
    const controller = new AbortController();
    const { signal } = controller;
    // Coalesce live hints and periodic refreshes. Restarting a long first
    // download on every hint could prevent a busy book from ever opening.
    let running = false;
    let pending = false;
    async function request() {
      if (running) {
        pending = true;
        return;
      }
      running = true;
      try {
        const ctx = { session, vaultID, signal };
        let next = await readTransactions(ctx, cursor.current, vault.role === "owner");
        // A new grant shows or hides costs on sales that did not change.
        const restart = next.canReadCosts !== readsCosts.current && cursor.current > 0;
        if (restart) next = await readTransactions(ctx, 0, vault.role === "owner");
        if (signal.aborted) return;
        if (next.rows.length || restart)
          setRecords((old) => mergeTransactions(restart ? new Map() : old, next.rows));
        cursor.current = next.after;
        readsCosts.current = next.canReadCosts;
        setCanReadCosts(next.canReadCosts);
        setPermissions(next.permissions);
        setError(false);
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof WebApiError && [401, 403, 404, 410, 422].includes(cause.status)) {
          cursor.current = 0;
          setEditor(null);
          setRecords(new Map());
          setPermissions(null);
          if (vault.role !== "owner") onDenied();
        }
        setError(true);
      } finally {
        running = false;
        if (pending && !signal.aborted) {
          pending = false;
          void request();
        }
      }
    }
    requestRefresh.current = () => void request();
    return () => {
      requestRefresh.current = () => {};
      controller.abort();
    };
  }, [session, online, vaultID, access.visible, onDenied, vault.role]);

  useEffect(() => {
    requestRefresh.current();
  }, [session, online, vaultID, access.visible, refreshVersion]);

  const { currencies, enabled, categories, used } = useMemo(() => {
    const enabled = [...new Set([ledger.default_entry_currency, ...ledger.enabled_currencies])];
    const used = new Set<string>();
    const categories = new Set<string>();
    for (const row of daybook) {
      if (row.deleted) continue;
      used.add(row.currency);
      if (!("hawalaId" in row) && row.category) categories.add(row.category);
    }
    return {
      currencies: [...new Set([...enabled, ...used])],
      enabled,
      categories: [...categories].sort(),
      used,
    };
  }, [daybook, ledger.default_entry_currency, ledger.enabled_currencies]);
  const currency = currencies.includes(selected)
    ? selected
    : (currencies.find((code) => used.has(code)) ?? ledger.default_entry_currency);
  const view = useMemo(
    () => transactionsInView(daybook, currency, filters, today, lang),
    [daybook, currency, filters, today, lang],
  );
  const needsCatalog = useMemo(
    () => canReadCosts && [...records.values()].some(lacksCosts),
    [canReadCosts, records],
  );
  const catalog = useCatalogCosts(session, vaultID, needsCatalog && online, refreshVersion);
  const waiting = needsCatalog && !catalog;
  const profit = useMemo(
    () => (canReadCosts && view ? profitOf(view.rows, catalog ?? undefined) : null),
    [canReadCosts, view, catalog],
  );
  const others = useMemo(
    () =>
      waiting
        ? []
        : [...used].flatMap((code) => {
            const other =
              code !== currency && transactionsInView(daybook, code, filters, today, lang);
            if (!other || !other.rows.length) return [];
            const amount = canReadCosts
              ? profitOf(other.rows, catalog ?? undefined).profit
              : other.net;
            return [{ currency: code, amount }];
          }),
    [daybook, used, currency, filters, today, lang, canReadCosts, catalog, waiting],
  );
  const hasActions = access.amend || access.delete;
  const filtered = !!(filters.query || filters.kind || filters.period !== "all");
  // Itemized sales have their own permissions and files, independent of any
  // linked debt. Never look up a bill using the customer's tally ID.
  const visibleRows = view?.rows.slice(0, limit) ?? [];
  const media = useMediaHistory(
    vaultID,
    "bill",
    access.visible && online && !cash
      ? visibleRows.filter((row) => !("hawalaId" in row) && row.bill).map((row) => row.id)
      : [],
    refreshVersion,
  );

  function updateFilters(changes: Partial<TransactionFilters>) {
    setFilters((old) => ({ ...old, ...changes }));
    setLimit(pageSize);
  }
  function pickCurrency(code: string) {
    setSelected(code);
    setLimit(pageSize);
  }
  function refresh() {
    requestRefresh.current();
  }
  function saved(row: Transaction) {
    setRecords((old) => mergeTransactions(old, [row]));
    setEditor(null);
    if (!row.deleted) {
      setSelected(row.currency);
      setPlace({ date: row.date === today ? undefined : row.date, currency: row.currency });
      if (!transactionsInView([row], row.currency, filters, today, lang)?.rows.length)
        updateFilters(allTransactions);
    }
    toast.push(row.deleted ? c.deleted : c.saved, "success");
    refresh();
    if (row.bill?.entry_id) onLedgerChanged();
  }
  function download() {
    if (!complete || !view?.rows.length) return;
    const url = URL.createObjectURL(
      new Blob([transactionCSV(view.rows, lang)], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `kaata-transactions-${currency}-${today}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  if (!access.visible) return null;
  const periods = { all: t.all, today: c.today, month: t.month, custom: t.custom };
  const kinds: Record<string, string> = {
    "": t.allKinds,
    ...Object.fromEntries(transactionKinds.map((kind) => [kind, t[kind]])),
    ...(hasHawalas && { commission: t.commission }),
  };
  const day = (date: string) =>
    formatBillDate(new Date(date + "T12:00:00").getTime(), lang, "gregorian");
  // The sidebar lists these pages on wide screens, except that only Hawala has
  // the hawala cash there. Phones keep all of them in reach.
  const listed = page === "cashbook" || product === "hawala";
  const tab = (id: typeof page, label: string, small: boolean) => (
    <Link
      to={workspacePath(id, product)}
      className={small ? "small-screens" : undefined}
      aria-current={page === id ? "page" : undefined}
    >
      {label}
    </Link>
  );
  const tabs = (
    <nav className="workspace-segments daybook-tabs" aria-label={t.title}>
      {tab("transactions", t.transactions, listed)}
      {tab("cashbook", cashCopy[lang].title, true)}
      {showHawala && (hasHawalas || cash) && tab("hawalacash", t.hawalaCash, listed)}
    </nav>
  );
  const dialog = editor && (
    <TransactionDialog
      key={editor.action + (editor.row?.id ?? "")}
      editor={editor}
      ledger={ledger}
      session={session}
      canWrite={canWrite && online && access[editor.action]}
      defaultCurrency={enabled.includes(currency) ? currency : ledger.default_entry_currency}
      enabled={enabled}
      categories={categories}
      records={records}
      onClose={() => setEditor(null)}
      onSaved={saved}
      onRefresh={refresh}
      onDelete={
        editor.action === "amend" && access.delete
          ? () => setEditor({ action: "delete", row: editor.row })
          : undefined
      }
    />
  );
  if (page === "cashbook")
    return (
      <>
        <Cashbook
          ledger={ledger}
          vault={vault}
          session={session}
          place={place}
          onPlace={setPlace}
          transactions={records}
          hawalas={hawalas}
          canReadCosts={canReadCosts}
          catalog={catalog}
          inputsReady={complete}
          inputsFailed={error || !!journal.error}
          online={online}
          canWrite={canWrite}
          refreshVersion={refreshVersion}
          refreshInputs={() => {
            refresh();
            journal.reload();
          }}
          tabs={tabs}
          onTransactionSaved={(row) => setRecords((old) => mergeTransactions(old, [row]))}
          onEditTransaction={setEditor}
          onOpenHawala={onOpenHawala}
          onDenied={onDenied}
        />
        {dialog}
      </>
    );
  return (
    <>
      <WorkspaceHeader
        id="transactions-heading"
        title={cash ? t.hawalaCash : t.title}
        hint={cash ? t.hawalaHint : hasHawalas ? t.hint : t.hintPlain}
        action={
          access.create &&
          !cash && (
            <button
              type="button"
              className="workspace-button primary"
              disabled={!writable}
              onClick={() => setEditor({ action: "create", row: null })}
            >
              <Icon name="plus" />
              {t.add}
            </button>
          )
        }
      >
        {!cash && (
          <button
            type="button"
            className="workspace-button collapsible"
            title={c.export}
            disabled={!view?.rows.length || !complete}
            onClick={download}
          >
            <Icon name="download" />
            <span className="workspace-button-text">{c.export}</span>
          </button>
        )}
      </WorkspaceHeader>
      <section className="workspace-report" aria-labelledby="transactions-heading">
        <div className="daybook">
          {tabs}
          {!cash && error && (
            <Notice error>
              {t.loadError}{" "}
              <button
                type="button"
                className="workspace-button"
                disabled={!online}
                onClick={refresh}
              >
                {c.retry}
              </button>
            </Notice>
          )}
          {!cash && journal.error && (
            <Notice error>
              {journal.error === "upgrade" ? hawalaCopy[lang].upgrade : t.commissionError}{" "}
              <button
                type="button"
                className="workspace-button"
                disabled={!online}
                onClick={journal.reload}
              >
                {c.retry}
              </button>
            </Notice>
          )}
          {cash ? (
            <HawalaCash
              ledger={ledger}
              online={online}
              journal={journal}
              onDenied={onDenied}
              onOpen={onOpenHawala}
            />
          ) : !permissions || (!journal.rows && !journal.error) ? (
            online && !error && <ReportLoading label={t.loading} />
          ) : !used.size ? (
            complete && (
              <div className="workspace-list">
                <Empty
                  icon="transactions"
                  title={t.empty}
                  body={access.create ? t.emptyBody : t.hint}
                />
              </div>
            )
          ) : (
            <>
              <header className="workspace-toolbar plain">
                <SearchField
                  label={t.search}
                  value={filters.query}
                  onChange={(query) => updateFilters({ query })}
                />
                <FilterMenu count={Number(filters.period !== "all") + Number(!!filters.kind)}>
                  {(close) => (
                    <>
                      <MenuChoices
                        title={t.period}
                        value={filters.period}
                        options={Object.entries(periods).map(([value, label]) => ({
                          value,
                          label,
                        }))}
                        onChange={(period) => {
                          updateFilters({
                            period: period as TransactionFilters["period"],
                            from: filters.from || today.slice(0, 8) + "01",
                            to: filters.to || today,
                          });
                          if (period !== "custom") close();
                        }}
                      />
                      {filters.period === "custom" && (
                        <div className="nav-menu-dates">
                          {(["from", "to"] as const).map((key) => (
                            <label key={key}>
                              {t[key]}
                              <input
                                dir="ltr"
                                type="date"
                                min="1900-01-01"
                                max="9999-12-31"
                                value={filters[key]}
                                onChange={(event) => updateFilters({ [key]: event.target.value })}
                              />
                            </label>
                          ))}
                          {!view && (
                            <p className="nav-menu-error" role="alert">
                              {t.invalidRange}
                            </p>
                          )}
                        </div>
                      )}
                      <MenuChoices
                        title={t.type}
                        value={filters.kind}
                        options={Object.entries(kinds).map(([value, label]) => ({ value, label }))}
                        onChange={(kind) => {
                          updateFilters({ kind: kind as TransactionFilters["kind"] });
                          close();
                        }}
                      />
                    </>
                  )}
                </FilterMenu>
                {currencies.length > 1 && (
                  <SelectField
                    className="workspace-more"
                    aria-label={c.currency}
                    value={currency}
                    dir="ltr"
                    onValueChange={pickCurrency}
                    options={currencies.map((value) => ({ value, label: value }))}
                  />
                )}
                {filtered && (
                  <div className="workspace-chips">
                    <span role="status">
                      {view?.rows.length ?? 0} {c.entryCount}
                    </span>
                    {filters.period !== "all" && (
                      <FilterChip
                        label={
                          filters.period !== "custom" || !view
                            ? periods[filters.period]
                            : filters.from === filters.to
                              ? day(filters.from)
                              : day(filters.from) + " – " + day(filters.to)
                        }
                        onClear={() => updateFilters({ period: "all", from: "", to: "" })}
                      />
                    )}
                    {filters.kind && (
                      <FilterChip
                        label={kinds[filters.kind]}
                        onClear={() => updateFilters({ kind: "" })}
                      />
                    )}
                    <button
                      type="button"
                      className="workspace-button ghost small"
                      onClick={() => updateFilters(allTransactions)}
                    >
                      {t.clear}
                    </button>
                  </div>
                )}
              </header>
              {!view ? (
                <Notice error>{t.invalidRange}</Notice>
              ) : (
                <>
                  {complete && (
                    <div className="balance-overview" aria-live="polite">
                      <div className="balance-overview-grid">
                        <BalanceCard
                          side="collect"
                          label={t.moneyIn}
                          amounts={[{ currency, amount: view.moneyIn }]}
                          detail={
                            view.commission > 0n && (
                              <small className="transaction-commission">
                                {t.includesCommission}{" "}
                                <bdi dir="ltr">
                                  {money(view.commission)} {currency}
                                </bdi>
                              </small>
                            )
                          }
                        />
                        <BalanceCard
                          side="pay"
                          label={t.moneyOut}
                          amounts={[{ currency, amount: view.moneyOut }]}
                        />
                        {profit ? (
                          <ProfitCard
                            profit={profit}
                            currency={currency}
                            waiting={waiting}
                            showProducts={showProducts}
                          />
                        ) : (
                          <BalanceCard
                            side="net"
                            label={t.net}
                            amounts={[{ currency, amount: view.net }]}
                          />
                        )}
                      </div>
                    </div>
                  )}
                  {complete && <OtherCurrencies totals={others} copy={c} onPick={pickCurrency} />}
                  <div className="workspace-list transaction-list">
                    {!view.rows.length ? (
                      <Empty icon="search" title={t.noResults} body={t.tryOther}>
                        {filtered && (
                          <button
                            type="button"
                            className="workspace-button"
                            onClick={() => updateFilters(allTransactions)}
                          >
                            {t.clear}
                          </button>
                        )}
                      </Empty>
                    ) : (
                      <>
                        <ul
                          className="workspace-rows"
                          role="list"
                          aria-labelledby="transactions-heading"
                        >
                          {visibleRows.map((row, index) => {
                            const linked = "hawalaId" in row;
                            const side = incoming(row.kind) ? "collect" : "pay";
                            const signed = side === "collect" ? "+" : "−";
                            const amount =
                              signed + money(BigInt(row.amount_minor)) + " " + row.currency;
                            const label = [t[row.kind], row.date, amount].join(" · ");
                            const about = [!linked && row.bill?.customer, row.category].filter(
                              Boolean,
                            );
                            return (
                              <Fragment key={row.id}>
                                {row.date !== visibleRows[index - 1]?.date && (
                                  <li className="transaction-day">
                                    <time dateTime={row.date}>
                                      {row.date === today && c.today + " · "}
                                      {day(row.date)}
                                    </time>
                                  </li>
                                )}
                                <li className="workspace-row">
                                  <span
                                    className="workspace-tile"
                                    data-side={side}
                                    aria-hidden="true"
                                  >
                                    <Icon name={side === "collect" ? "down" : "up"} />
                                  </span>
                                  <div className="transaction-title">
                                    <strong>{t[row.kind]}</strong>
                                    {about.length > 0 && (
                                      <span>
                                        {about.map((part, at) => (
                                          <bdi key={at}>{part}</bdi>
                                        ))}
                                      </span>
                                    )}
                                  </div>
                                  <div className="transaction-note">
                                    {linked && onOpenHawala ? (
                                      <button
                                        type="button"
                                        className="hawala-ref"
                                        aria-label={hawalaCopy[lang].viewHawala + " · " + row.note}
                                        onClick={() => onOpenHawala(row.hawalaId)}
                                      >
                                        <bdi>
                                          {/* "#1042" stays whole inside a right-to-left note. */}
                                          {row.note.split(/(#\S+)/).map((part, at) =>
                                            at % 2 ? (
                                              <bdi key={at} dir="ltr">
                                                {part}
                                              </bdi>
                                            ) : (
                                              part
                                            ),
                                          )}
                                        </bdi>
                                      </button>
                                    ) : (
                                      row.note && <bdi>{row.note}</bdi>
                                    )}
                                    {!linked && (row.bill || !!row.stock?.length) && (
                                      <span className="transaction-tags">
                                        {row.bill && <bdi>#{billNumber(row.id, row.bill)}</bdi>}
                                        {!!row.stock?.length && (
                                          <span>
                                            {inventoryCopy[lang].title} · {row.stock.length}
                                          </span>
                                        )}
                                      </span>
                                    )}
                                  </div>
                                  <div className="workspace-row-amount" data-side={side}>
                                    <bdi dir="ltr">{amount}</bdi>
                                  </div>
                                  {!linked && (row.bill || hasActions) && (
                                    <div className="workspace-row-tools">
                                      {row.bill && media.button(row.id)}
                                      {access.amend && (
                                        <button
                                          type="button"
                                          className="workspace-icon-button"
                                          disabled={!writable}
                                          title={c.edit}
                                          aria-label={c.edit + " · " + label}
                                          onClick={() => setEditor({ action: "amend", row })}
                                        >
                                          <Icon name="edit" />
                                        </button>
                                      )}
                                      {access.delete && (
                                        <button
                                          type="button"
                                          className="workspace-icon-button"
                                          disabled={!writable}
                                          title={c.delete}
                                          aria-label={c.delete + " · " + label}
                                          onClick={() => setEditor({ action: "delete", row })}
                                        >
                                          <Icon name="trash" />
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </li>
                              </Fragment>
                            );
                          })}
                        </ul>
                        <ListFooter
                          shown={visibleRows.length}
                          total={view.rows.length}
                          onMore={() => setLimit((n) => n + pageSize)}
                        />
                      </>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </section>
      {media.dialog}
      {dialog}
    </>
  );
}
