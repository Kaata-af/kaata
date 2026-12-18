import { useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "../../components/Toast";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import { billNumber } from "../../lib/mobile-domain";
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
import { workspaceCopy } from "./copy";
import { localDateValue, money } from "./model";
import { useMediaHistory } from "./TallyMedia";
import { TransactionDialog, type TransactionEditor } from "./TransactionDialog";
import { transactionsCopy } from "./transactions-copy";
import {
  allTransactions,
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
  refreshVersion,
}: {
  ledger: WebLedger;
  vault: WebVault;
  onDenied: () => void;
  session: WebSession;
  online: boolean;
  canWrite: boolean;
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
  const [limit, setLimit] = useState(pageSize);
  const today = localDateValue();
  const access = transactionAccess(vault, permissions ?? []);
  const writable = canWrite && online && !error;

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
    for (const row of records.values()) {
      if (row.deleted) continue;
      used.add(row.currency);
      if (row.category) categories.add(row.category);
    }
    return {
      currencies: [...new Set([...enabled, ...used])],
      enabled,
      categories: [...categories].sort(),
      used,
    };
  }, [records, ledger.default_entry_currency, ledger.enabled_currencies]);
  const currency = currencies.includes(selected)
    ? selected
    : (currencies.find((code) => used.has(code)) ?? ledger.default_entry_currency);
  const view = useMemo(
    () => transactionsInView(records.values(), currency, filters, today, lang),
    [records, currency, filters, today, lang],
  );
  // Itemized sales have their own permissions and files, independent of any
  // linked debt. Never look up a bill using the customer's tally ID.
  const visibleRows = view?.rows.slice(0, limit) ?? [];
  const media = useMediaHistory(
    vaultID,
    "bill",
    access.visible && online ? visibleRows.filter((row) => row.bill).map((row) => row.id) : [],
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
    if (!view?.rows.length) return;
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
    <section className="transactions" aria-labelledby="transactions-heading">
      <div className="transactions-heading">
        <div>
          <h2 id="transactions-heading">{t.title}</h2>
          <p>{t.hint}</p>
        </div>
        {access.create && (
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
      </div>
      {error && (
        <Notice error>
          {t.loadError}{" "}
          <button type="button" className="workspace-button" disabled={!online} onClick={refresh}>
            {c.retry}
          </button>
        </Notice>
      )}
      {!permissions ? (
        online && !error && <p role="status">{t.loading}</p>
      ) : !used.size ? (
        <div className="transaction-list">
          <Empty icon="transactions" title={t.empty} body={access.create ? t.emptyBody : t.hint} />
        </div>
      ) : (
        <>
          <div className="transaction-filters">
            {currencies.length > 1 && (
              <label>
                {c.currency}
                <SelectField
                  value={currency}
                  dir="ltr"
                  onValueChange={(value) => {
                    setSelected(value);
                    setLimit(pageSize);
                  }}
                  options={currencies.map((value) => ({ value, label: value }))}
                />
              </label>
            )}
            <label>
              {t.period}
              <SelectField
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
            </label>
            <label>
              {t.type}
              <SelectField
                value={filters.kind}
                dir={dir}
                onValueChange={(kind) =>
                  updateFilters({ kind: kind as TransactionFilters["kind"] })
                }
                options={[
                  { value: "", label: t.allKinds },
                  ...transactionKinds.map((value) => ({ value, label: t[value] })),
                ]}
              />
            </label>
            <label className="transaction-search">
              {t.search}
              <input
                type="search"
                dir="auto"
                value={filters.query}
                onChange={(event) => updateFilters({ query: event.target.value })}
              />
            </label>
            {filters.period === "custom" &&
              (["from", "to"] as const).map((key) => (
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
            {(filters.period !== "all" || filters.kind || filters.query) && (
              <button
                type="button"
                className="workspace-button"
                onClick={() => updateFilters(allTransactions)}
              >
                {t.clear}
              </button>
            )}
          </div>
          {!view ? (
            <Notice error>{t.invalidRange}</Notice>
          ) : (
            <>
              <div className="transaction-totals">
                {(["moneyIn", "moneyOut", "net"] as const).map((key) => (
                  <div
                    key={key}
                    className="balance-overview-card"
                    data-side={key === "moneyIn" ? "collect" : key === "moneyOut" ? "pay" : "net"}
                  >
                    <div className="balance-overview-heading">
                      <span className="balance-overview-arrow">
                        <Icon
                          name={
                            key === "moneyIn" ? "down" : key === "moneyOut" ? "up" : "transactions"
                          }
                        />
                      </span>
                      {t[key]}
                    </div>
                    <div className="balance-overview-value" dir="ltr">
                      <strong>
                        {view[key] < 0n ? "−" : ""}
                        {money(view[key])}
                      </strong>
                      <span>{currency}</span>
                    </div>
                  </div>
                ))}
              </div>
              <div className="transaction-list">
                {!view.rows.length ? (
                  <Empty icon="search" title={t.noResults} body={t.tryOther} />
                ) : (
                  <>
                    <div className="transaction-list-heading">
                      <span>
                        {view.rows.length} {c.entryCount}
                      </span>
                      <button
                        type="button"
                        className="workspace-button"
                        onClick={download}
                        disabled={error}
                      >
                        {c.export}
                      </button>
                    </div>
                    <ol>
                      {visibleRows.map((row) => (
                        <li key={row.id} data-incoming={incoming(row.kind)}>
                          <div className="transaction-entry">
                            <strong>{t[row.kind]}</strong>{" "}
                            {row.bill && <bdi>#{billNumber(row.id, row.bill)}</bdi>}
                            {row.category && (
                              <bdi className="workspace-group-label">{row.category}</bdi>
                            )}
                            {!!row.stock?.length && (
                              <span className="workspace-group-label">
                                {inventoryCopy[lang].title} · {row.stock.length}
                              </span>
                            )}
                            <time dateTime={row.date} dir="ltr">
                              {row.date}
                            </time>
                            {row.bill && media.button(row.id)}
                            {row.note && <p dir="auto">{row.note}</p>}
                          </div>
                          <bdi dir="ltr" className="transaction-value">
                            {incoming(row.kind) ? "+" : "−"}
                            {money(BigInt(row.amount_minor))} {row.currency}
                          </bdi>
                          {(access.amend || access.delete) && (
                            <div className="transaction-actions">
                              {access.amend && (
                                <button
                                  type="button"
                                  className="workspace-button"
                                  disabled={!writable}
                                  onClick={() => setEditor({ action: "amend", row })}
                                >
                                  {c.edit}
                                </button>
                              )}
                              {access.delete && (
                                <button
                                  type="button"
                                  className="workspace-button"
                                  disabled={!writable}
                                  onClick={() => setEditor({ action: "delete", row })}
                                >
                                  {c.delete}
                                </button>
                              )}
                            </div>
                          )}
                        </li>
                      ))}
                    </ol>
                    {limit < view.rows.length && (
                      <button
                        type="button"
                        className="workspace-button transactions-more"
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
