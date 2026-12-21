import { WorkspaceHeader } from "./WorkspaceHeader";
import { useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "../../components/Toast";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import { billNumber, hawalaCopy } from "../../lib/mobile-domain";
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
import { BalanceCard } from "./BalanceOverview";
import { ReportLoading, ReportSearch, ReportExport } from "./ReportControls";
import { workspaceCopy } from "./copy";
import { localDateValue, money } from "./model";
import { useMediaHistory } from "./TallyMedia";
import { TransactionDialog, type TransactionEditor } from "./TransactionDialog";
import { HawalaCash } from "./HawalaCash";
import { useHawalaRows } from "./useHawalaRows";
import { transactionsCopy } from "./transactions-copy";
import {
  allTransactions,
  hawalaIncomeRows,
  incoming,
  transactionCSV,
  transactionsInView,
  type TransactionFilters,
} from "./transactions-model";
import { Empty, Icon, Notice } from "./WorkspaceUI";
import "./Transactions.css";

const pageSize = 50;
export function Transactions({
  ledger,
  vault,
  onDenied,
  session,
  online,
  canWrite,
  onOpenHawala,
  refreshVersion,
}: {
  ledger: WebLedger;
  vault: WebVault;
  onDenied: () => void;
  session: WebSession;
  online: boolean;
  canWrite: boolean;
  onOpenHawala?: (id: string) => void;
  refreshVersion: number;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const t = transactionsCopy[lang];
  const dir = lang === "en" ? "ltr" : "rtl";
  const toast = useToast();
  const vaultID = ledger.vault_id;
  const cursor = useRef(0);
  const [records, setRecords] = useState(new Map<string, Transaction>());
  const [permissions, setPermissions] = useState<string[] | null>(null);
  const [error, setError] = useState(false);
  const requestRefresh = useRef<() => void>(() => {});
  const [editor, setEditor] = useState<TransactionEditor | null>(null);
  const [filters, setFilters] = useState(allTransactions);
  const [selected, setSelected] = useState("");
  const [cash, setCash] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const today = localDateValue();
  const access = transactionAccess(vault, permissions ?? []);
  const writable = canWrite && online && !error;
  // One set of latest revisions serves both tabs. Keep the two independent
  // cursors separate and never send a commission through the manual editor.
  const journal = useHawalaRows(ledger, online && access.visible, refreshVersion, onDenied);
  const complete = !!permissions && !error && !!journal.rows && !journal.error;
  const daybook = useMemo(
    () => [...records.values(), ...hawalaIncomeRows(journal.rows ?? [], lang)],
    [records, journal.rows, lang],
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
        const page = await readTransactions(
          { session, vaultID, signal },
          cursor.current,
          vault.role === "owner",
        );
        if (signal.aborted) return;
        if (page.rows.length) setRecords((old) => mergeTransactions(old, page.rows));
        cursor.current = page.after;
        setPermissions(page.permissions);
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
  function refresh() {
    requestRefresh.current();
  }
  function saved(row: Transaction) {
    setRecords((old) => mergeTransactions(old, [row]));
    setEditor(null);
    if (!row.deleted) {
      setSelected(row.currency);
      if (!transactionsInView([row], row.currency, filters, today, lang)?.rows.length)
        updateFilters(allTransactions);
    }
    toast.push(row.deleted ? c.deleted : c.saved, "success");
    refresh();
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
  return (
    <section className="workspace-report transactions" aria-labelledby="transactions-heading">
      <WorkspaceHeader
        id="transactions-heading"
        title={t.title}
        hint={cash ? t.hawalaHint : t.hint}
      >
        {access.create && !cash && (
          <button
            type="button"
            className="workspace-button primary"
            disabled={!writable}
            onClick={() => setEditor({ action: "create", row: null })}
          >
            <Icon name="plus" />
            {t.add}
          </button>
        )}
      </WorkspaceHeader>
      <div className="report-segments daybook-tabs" role="group" aria-label={t.title}>
        <button type="button" aria-pressed={!cash} onClick={() => setCash(false)}>
          {t.transactions}
        </button>
        <button type="button" aria-pressed={cash} onClick={() => setCash(true)}>
          {t.hawalaCash}
        </button>
      </div>
      {!cash && error && (
        <Notice error>
          {t.loadError}{" "}
          <button type="button" className="workspace-button" disabled={!online} onClick={refresh}>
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
          <div className="report-list">
            <Empty
              icon="transactions"
              title={t.empty}
              body={access.create ? t.emptyBody : t.hint}
            />
          </div>
        )
      ) : (
        <>
          <div className="report-toolbar">
            <ReportSearch
              label={t.search}
              value={filters.query}
              onChange={(query) => updateFilters({ query })}
            />
            <div className="transaction-filters">
              {currencies.length > 1 && (
                <SelectField
                  aria-label={c.currency}
                  value={currency}
                  dir="ltr"
                  onValueChange={(value) => {
                    setSelected(value);
                    setLimit(pageSize);
                  }}
                  options={currencies.map((value) => ({ value, label: value }))}
                />
              )}
              <SelectField
                aria-label={t.period}
                value={filters.period}
                dir={dir}
                onValueChange={(period) =>
                  updateFilters({
                    period: period as TransactionFilters["period"],
                    from: filters.from || today.slice(0, 8) + "01",
                    to: filters.to || today,
                  })
                }
                options={[
                  { value: "all", label: t.all },
                  { value: "today", label: c.today },
                  { value: "month", label: t.month },
                  { value: "custom", label: t.custom },
                ]}
              />
              <SelectField
                aria-label={t.type}
                value={filters.kind}
                dir={dir}
                onValueChange={(kind) =>
                  updateFilters({ kind: kind as TransactionFilters["kind"] })
                }
                options={[
                  { value: "", label: t.allKinds },
                  ...transactionKinds.map((value) => ({ value, label: t[value] })),
                  { value: "commission", label: t.commission },
                ]}
              />
            </div>
            {filtered && (
              <button
                type="button"
                className="workspace-icon-button"
                aria-label={t.clear}
                title={t.clear}
                onClick={() => updateFilters(allTransactions)}
              >
                <Icon name="close" />
              </button>
            )}
            <ReportExport
              label={c.export}
              disabled={!view?.rows.length || !complete}
              onClick={download}
            />
            {filters.period === "custom" && (
              <div className="transaction-range">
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
              </div>
            )}
          </div>
          {!view ? (
            <Notice error>{t.invalidRange}</Notice>
          ) : (
            <>
              {complete && (
                <div className="balance-overview-grid">
                  <BalanceCard
                    side="collect"
                    label={t.moneyIn}
                    amount={view.moneyIn}
                    currency={currency}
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
                    amount={view.moneyOut}
                    currency={currency}
                  />
                  <BalanceCard side="net" label={t.net} amount={view.net} currency={currency} />
                </div>
              )}
              <div className="report-list report-rows transaction-list">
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
                    <table aria-labelledby="transactions-heading">
                      <thead>
                        <tr>
                          <th scope="col">{c.date}</th>
                          <th scope="col">{t.type}</th>
                          <th scope="col">{t.category}</th>
                          <th scope="col">{t.notes}</th>
                          <th scope="col" className="report-number">
                            {c.amount}
                          </th>
                          {hasActions && (
                            <th scope="col">
                              <span className="sr-only">{t.actions}</span>
                            </th>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {visibleRows.map((row) => {
                          const linked = "hawalaId" in row;
                          const signed = incoming(row.kind) ? "+" : "−";
                          const amount =
                            signed + money(BigInt(row.amount_minor)) + " " + row.currency;
                          const label = [t[row.kind], row.date, amount].join(" · ");
                          return (
                            <tr key={row.id} data-incoming={incoming(row.kind)}>
                              <td className="transaction-date">
                                <time dateTime={row.date} dir="ltr">
                                  {row.date}
                                </time>
                              </td>
                              <td className="transaction-entry">
                                <strong>{t[row.kind]}</strong>
                                {!linked && row.bill && <bdi>#{billNumber(row.id, row.bill)}</bdi>}
                                {!linked && !!row.stock?.length && (
                                  <span className="workspace-group-label">
                                    {inventoryCopy[lang].title} · {row.stock.length}
                                  </span>
                                )}
                                {!linked && row.bill && media.button(row.id)}
                              </td>
                              <td className="transaction-category">
                                {row.category && <bdi>{row.category}</bdi>}
                              </td>
                              <td className="transaction-note">
                                {linked && onOpenHawala ? (
                                  <button
                                    type="button"
                                    className="hawala-ref"
                                    aria-label={hawalaCopy[lang].viewHawala + " · " + row.note}
                                    onClick={() => onOpenHawala(row.hawalaId)}
                                  >
                                    <bdi>{row.note}</bdi>
                                  </button>
                                ) : (
                                  row.note && <bdi>{row.note}</bdi>
                                )}
                              </td>
                              <td className="report-number transaction-value">
                                <bdi dir="ltr">{amount}</bdi>
                              </td>
                              {hasActions && (
                                <td className="transaction-tools">
                                  {!linked && (
                                    <div className="report-actions">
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
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    <div className="transaction-count">
                      {view.rows.length} {c.entryCount}
                    </div>
                    {limit < view.rows.length && (
                      <button
                        type="button"
                        className="workspace-button report-more"
                        onClick={() => setLimit((n) => n + pageSize)}
                      >
                        {t.more}
                      </button>
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </>
      )}
      {media.dialog}
      {editor && (
        <TransactionDialog
          editor={editor}
          vaultID={vaultID}
          session={session}
          canWrite={canWrite && online && access[editor.action]}
          defaultCurrency={enabled.includes(currency) ? currency : ledger.default_entry_currency}
          enabled={enabled}
          categories={categories}
          records={records}
          onClose={() => setEditor(null)}
          onSaved={saved}
          onRefresh={refresh}
        />
      )}
    </section>
  );
}
