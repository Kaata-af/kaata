import { WorkspaceHeader } from "./WorkspaceHeader";
import { Fragment, useContext, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useToast } from "../../components/Toast";
import { SelectField } from "../../components/ui/select-field";
import { formatBillDate } from "../../lib/customer-dates";
import { useI18n } from "../../lib/i18n";
import {
  billBookCopy,
  billNumber,
  cashCopy,
  editCopy,
  hawalaCopy,
  isMetal,
  metalUnitLabel,
  profitOf,
} from "../../lib/mobile-domain";
import { workspacePath, type WorkspaceProduct } from "../../lib/web-routes";
import type { WebSession } from "../../lib/web-auth";
import type { WebLedger, WebPerson, WebVault } from "../../lib/web-ledger";
import { transactionAccess, transactionKinds, type Transaction } from "../../lib/web-transactions";
import { openPage } from "./back-stack";
import { BalanceCard, OtherCurrencies } from "./BalanceOverview";
import { isBill, linesFixed } from "./bill-form";
import { BillDialog } from "./BillDialog";
import { deleteTransactionQuestion } from "./book-questions";
import { keepFocusNear } from "./BookLine";
import { Cashbook, type CashPlace } from "./Cashbook";
import { ConfirmDelete } from "./ConfirmDelete";
import { DateField } from "./DateField";
import { FilterChip, FilterMenu, ListFooter, SearchField } from "./ListToolbar";
import { MenuChoices } from "./MenuSheet";
import { ProfitCard } from "./ProfitCard";
import { ReportLoading } from "./ReportControls";
import { workspaceCopy } from "./copy";
import { localDateValue, money } from "./model";
import { useMediaHistory } from "./TallyMedia";
import { useTallyWords, type QuestionWords } from "./tally-words";
import {
  TransactionDialog,
  type TransactionEditor,
  type TransactionFormProps,
} from "./TransactionDialog";
import { TransactionLine } from "./TransactionLine";
import { HawalaCash } from "./HawalaCash";
import { unsentCopy } from "./unsent-copy";
import { UnsentRows } from "./UnsentWork";
import { useCatalogCosts } from "./use-catalog-costs";
import { useFeed } from "./use-feed";
import { useHawalaRows } from "./useHawalaRows";
import { deletedText, useTransactionRemoval } from "./use-transaction-removal";
import { GoldLink, WebProAccess } from "./WebPro";
import { transactionsCopy } from "./transactions-copy";
import {
  allTransactions,
  hawalaIncomeRows,
  lacksCosts,
  transactionCSV,
  transactionsInView,
  type TransactionFilters,
} from "./transactions-model";
import { Empty, Icon, Notice } from "./WorkspaceUI";
import { hawalaCounts } from "./hawala-journal-model";
import "./Transactions.css";

const pageSize = 50;
const NO_PERMISSIONS: string[] = [];
const NO_SALES: ReadonlyMap<string, Transaction> = new Map();

export type OpenedTransaction = { id: string } | { bill: string };
export type OpenTally = (tally: { id: string; relationship_id: string }) => void;

function findOpened(opened: OpenedTransaction, records: ReadonlyMap<string, Transaction>) {
  if ("id" in opened) {
    const row = records.get(opened.id);
    return row?.deleted ? undefined : row;
  }
  for (const row of records.values())
    if (!row.deleted && row.bill && billNumber(row.id, row.bill) === opened.bill) return row;
}
/** The bill by its number, anything else by its day. */
const filtersFor = (opened: OpenedTransaction, row?: Transaction): TransactionFilters => ({
  ...allTransactions,
  ...("bill" in opened
    ? { query: opened.bill }
    : row && { period: "custom", from: row.date, to: row.date }),
});

// The Daybook, the Cash book and the hawala cash read the same transactions and
// hawalas, so one mounted component serves all three and none starts over.
export function Transactions({
  page,
  start,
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
  onOpenTally,
  onBringBack,
  onLedgerChanged,
  refreshVersion,
}: {
  page: "transactions" | "cashbook" | "hawalacash";
  /** What was opened from another page, by its id or by the number of its bill. */
  start?: OpenedTransaction;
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
  onOpenTally?: OpenTally;
  onBringBack?: (person: WebPerson) => void;
  // A sale can leave or remove a balance on a customer's account.
  onLedgerChanged: () => void;
  refreshVersion: number;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const t = transactionsCopy[lang];
  const words = useTallyWords();
  const toast = useToast();
  const navigate = useNavigate();
  const gold = useContext(WebProAccess) === "active";
  const vaultID = ledger.vault_id;
  const isOwner = vault.role === "owner";
  const { visible } = transactionAccess(vault, NO_PERMISSIONS);
  const [editor, setEditor] = useState<TransactionEditor | null>(null);
  const [asked, setAsked] = useState<{ row: Transaction; text: QuestionWords } | null>(null);
  const [filters, setFilters] = useState(() => (start ? filtersFor(start) : allTransactions));
  const [openID, setOpenID] = useState("");
  // It is shown as soon as the records are here.
  const [wanted, setWanted] = useState(start);
  const [arrived, setArrived] = useState("");
  const [selected, setSelected] = useState("");
  const [drawer, setDrawer] = useState<CashPlace>({ currency: ledger.default_entry_currency });
  const [limit, setLimit] = useState(pageSize);
  const today = localDateValue();
  const place = { session, vaultID, online, isOwner, refreshVersion };
  const sales = useFeed("sales", {
    ...place,
    active: visible,
    onRefused: () => {
      setEditor(null);
      setAsked(null);
      if (!isOwner) onDenied();
    },
  });
  const records = sales.rows ?? NO_SALES;
  const remove = useTransactionRemoval({ session, ledger, words, onRefresh: sales.reload });
  const canReadCosts = sales.about?.canReadCosts ?? false;
  const access = transactionAccess(vault, sales.about?.permissions ?? NO_PERMISSIONS);
  // This browser can keep a new entry until the server gets it.
  const connected = online || sales.keeps;
  const writable = canWrite && connected && !sales.failed;
  // One set of latest revisions serves both tabs. Keep the two independent
  // cursors separate and never send a commission through the manual editor.
  const journal = useHawalaRows(ledger, online, refreshVersion, onDenied, undefined, visible);
  const journalFailed = !!journal.error && !(journal.keeps && journal.rows);
  const complete = !!sales.rows && !sales.failed && !!journal.rows && !journalFailed;
  const missing = sales.missing || journal.missing;
  // Shops without hawalas never see the word here.
  const hasHawalas = !!journal.rows?.length;
  const cash = page === "hawalacash";
  const hawalas = useMemo(() => journal.rows?.filter(hawalaCounts) ?? [], [journal.rows]);
  const daybook = useMemo(
    () => [...records.values(), ...hawalaIncomeRows(hawalas, lang)],
    [records, hawalas, lang],
  );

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
  const catalog = useCatalogCosts({ ...place, active: needsCatalog }, records);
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
  const filtered = !!(filters.query || filters.kind || filters.period !== "all");
  // Itemized sales have their own permissions and files, independent of any
  // linked debt. Never look up a bill using the customer's tally ID.
  const openAt = view && openID ? view.rows.findIndex((row) => row.id === openID) : -1;
  const visibleRows = view?.rows.slice(0, Math.max(limit, openAt + 1)) ?? [];
  const unsent = useContext(UnsentRows);
  const media = useMediaHistory(
    vaultID,
    "bill",
    access.visible && online && !cash
      ? visibleRows
          .filter((row) => !("hawalaId" in row) && row.bill && !unsent.has(row.id))
          .map((row) => row.id)
      : [],
    refreshVersion,
  );

  function updateFilters(changes: Partial<TransactionFilters>) {
    setWanted(undefined);
    setArrived("");
    setFilters((old) => ({ ...old, ...changes }));
    setLimit(pageSize);
  }
  function pickCurrency(code: string) {
    setSelected(code);
    setLimit(pageSize);
  }
  const found = wanted && findOpened(wanted, records);
  if (found) {
    setWanted(undefined);
    setSelected(found.currency);
    setFilters(filtersFor(wanted, found));
    setLimit(pageSize);
    setOpenID(found.id);
    setArrived(found.id);
  }
  function openTransaction(opened: OpenedTransaction) {
    updateFilters(filtersFor(opened));
    setWanted(opened);
    openPage(navigate, workspacePath("transactions", product));
  }
  function saved(row: Transaction, sent: boolean) {
    sales.merge([row]);
    setEditor(null);
    setSelected(row.currency);
    setDrawer({ date: row.date === today ? undefined : row.date, currency: row.currency });
    if (!transactionsInView([row], row.currency, filters, today, lang)?.rows.length)
      updateFilters(allTransactions);
    toast.push(sent ? c.saved : editCopy[lang].savedLater, "success");
    sales.reload();
    if (row.bill || records.get(row.id)?.bill) onLedgerChanged();
  }
  function deleted(row: Transaction, sent: boolean) {
    keepFocusNear(row.id);
    sales.merge([row]);
    setEditor(null);
    setOpenID("");
    const again = sent && access.create && isBill(row) && !linesFixed(row) && !isMetal(row.currency);
    toast.push(deletedText(row, sent, words), "success", again ? {
      label: words.edit("recordAgain"),
      run: () => setEditor((current) => current ?? { action: "amend", row }),
    } : undefined);
    sales.reload();
    if (row.bill || records.get(row.id)?.bill) onLedgerChanged();
  }
  const ask = (row: Transaction) => setAsked({ row, text: deleteTransactionQuestion(row, words) });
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
  const form: Omit<TransactionFormProps, "canWrite"> = {
    ledger,
    session,
    canDelete: writable && access.delete,
    categories,
    records,
    onClose: () => setEditor(null),
    onSaved: saved,
    onDeleted: deleted,
    onRefresh: sales.reload,
  };
  // The products of a deleted sale go back into the stock, and that belongs to Gold.
  const needsGold = !gold && !!asked?.row.stock?.length;
  const dialog = (
    <>
      {editor?.row && isBill(editor.row) ? (
        <BillDialog
          key={editor.row.id}
          {...form}
          row={editor.row}
          canWrite={writable && (editor.row.deleted ? access.create : access.amend)}
        />
      ) : (
        editor && (
          <TransactionDialog
            key={editor.action + (editor.row?.id ?? "")}
            {...form}
            editor={editor}
            canWrite={writable && access[editor.action]}
            defaultCurrency={enabled.includes(currency) ? currency : ledger.default_entry_currency}
            enabled={enabled}
          />
        )
      )}
      {asked && (
        <ConfirmDelete
          title={asked.text.title}
          body={asked.text.lines}
          confirm={asked.text.confirm}
          keep={asked.text.keep}
          red={asked.text.red}
          note={
            !form.canDelete ? c.forbidden : needsGold && (
              <>
                {asked.row.bill ? billBookCopy[lang].deleteGold : c.goldRequired} <GoldLink />
              </>
            )
          }
          disabled={needsGold || !form.canDelete}
          onConfirm={async () => {
            const { row, saved: sent } = await remove(asked.row, records.get(asked.row.id));
            deleted(row, sent);
          }}
          onClose={() => setAsked(null)}
        />
      )}
    </>
  );
  if (page === "cashbook")
    return (
      <>
        <Cashbook
          ledger={ledger}
          vault={vault}
          session={session}
          place={drawer}
          onPlace={setDrawer}
          transactions={records}
          hawalas={hawalas}
          canReadCosts={canReadCosts}
          catalog={catalog}
          inputsReady={complete}
          inputsFailed={sales.failed || journalFailed}
          inputsMissing={missing}
          online={online}
          canWrite={canWrite}
          refreshVersion={refreshVersion}
          refreshInputs={() => {
            sales.reload();
            journal.reload();
          }}
          tabs={tabs}
          onTransactionSaved={(row) => sales.merge([row])}
          onAddTransaction={(preset) => setEditor({ action: "create", row: null, preset })}
          onEditTransaction={(row) => setEditor({ action: "amend", row })}
          onDeleteTransaction={ask}
          onOpenBill={(id) => openTransaction({ id })}
          onOpenHawala={onOpenHawala}
          onOpenTally={onOpenTally}
          onBringBack={onBringBack}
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
          {!cash && sales.failed && (
            <Notice error>
              {t.loadError}{" "}
              <button
                type="button"
                className="workspace-button"
                disabled={!online}
                onClick={sales.reload}
              >
                {c.retry}
              </button>
            </Notice>
          )}
          {!cash && journalFailed && (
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
          ) : missing ? (
            <Notice>{unsentCopy[lang].missing}</Notice>
          ) : !sales.rows || (!journal.rows && !journal.error) ? (
            online && !sales.failed && <ReportLoading label={t.loading} />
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
                            <DateField
                              key={key}
                              label={t[key]}
                              value={filters[key]}
                              onChange={(value) => updateFilters({ [key]: value })}
                            />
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
                    options={currencies.map((value) => ({
                      value,
                      label: metalUnitLabel(value, lang),
                    }))}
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
                                  {money(view.commission)} {metalUnitLabel(currency, lang)}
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
                            const hawala =
                              "hawalaId" in row
                                ? hawalas.find(({ id }) => id === row.hawalaId)
                                : undefined;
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
                                <TransactionLine
                                  row={row}
                                  words={words}
                                  open={openID === row.id}
                                  arrive={arrived === row.id}
                                  unsent={unsent.has(row.id)}
                                  may={access}
                                  disabled={!writable}
                                  photos={
                                    !("hawalaId" in row) && row.bill
                                      ? media.button(row.id)
                                      : undefined
                                  }
                                  hawala={
                                    hawala && {
                                      number: hawala.number,
                                      open: onOpenHawala && (() => onOpenHawala(hawala.id)),
                                    }
                                  }
                                  onToggle={() => {
                                    setWanted(undefined);
                                    setArrived("");
                                    setOpenID(openID === row.id ? "" : row.id);
                                  }}
                                  onEdit={(row) => setEditor({ action: "amend", row })}
                                  onDelete={ask}
                                />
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
