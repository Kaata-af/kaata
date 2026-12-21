import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { hawalaCopy, type HawalaInput, type HawalaRecord } from "../../lib/mobile-domain";
import { WebApiError } from "../../lib/web-auth";
import { readWebHawalas, type WebLedger } from "../../lib/web-ledger";
import { localDateValue } from "./model";
import { ReportLoading, ReportExport } from "./ReportControls";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { Empty, Icon, Notice } from "./WorkspaceUI";
import { HawalaDialog } from "./HawalaDialog";
import { HawalaFilters } from "./HawalaFilters";
import { HawalaHistory } from "./HawalaHistory";
import {
  allHawalas,
  journalCSV,
  journalView,
  routeForDraft,
  type JournalFilters,
} from "./hawala-journal-model";
import { workspaceCopy } from "./copy";
import { transactionsCopy } from "./transactions-copy";
import "./HawalaJournal.css";

type Props = {
  ledger: WebLedger;
  canCreate: boolean;
  online: boolean;
  canWrite: boolean;
  refreshVersion: number;
  onDenied: () => void;
  onSettled: (saved: boolean) => void;
};

export function HawalaJournal({
  ledger,
  canCreate,
  canWrite,
  online,
  refreshVersion,
  onDenied,
  onSettled,
}: Props) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const vault = ledger.vault_id;
  const [rows, setRows] = useState<HawalaRecord[] | null>(null);
  const [error, setError] = useState(false);
  const requestRefresh = useRef<() => void>(() => {});
  const [dialog, setDialog] = useState<"new" | HawalaInput | null>(null);
  const [filters, setFilters] = useState(allHawalas);
  const [route, setRoute] = useState("");
  const [limit, setLimit] = useState(50);
  const after = useRef(0);

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const { signal } = controller;
    // A busy book can receive live updates faster than an initial paged
    // download. Finish the current read before picking up the next change.
    let running = false;
    let again = false;
    async function refresh() {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        const next = await readWebHawalas(vault, after.current, signal);
        if (signal.aborted) return;
        if (next.length) after.current = next[next.length - 1].revision;
        next.reverse();
        setRows((old) => (next.length ? [...next, ...(old ?? [])] : (old ?? [])));
        setError(false);
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof WebApiError && [401, 403, 404, 410].includes(cause.status)) {
          after.current = 0;
          setDialog(null);
          setRows(null);
          if (ledger.role !== "owner") onDenied();
        }
        setError(true);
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
  }, [online, vault, ledger.role, onDenied]);

  useEffect(() => {
    requestRefresh.current();
  }, [online, vault, ledger.role, onDenied, refreshVersion]);

  const today = localDateValue();
  const currencies = useMemo(() => [...new Set(rows?.map((row) => row.currency))].sort(), [rows]);
  const view = useMemo(
    () => journalView(rows ?? [], filters, route, today),
    [rows, filters, route, today],
  );
  const direction = filters.direction === "received" ? "received" : "sent";
  function update(values: Partial<JournalFilters>) {
    setFilters((old) => ({ ...old, ...values }));
    setLimit(50);
  }
  function selectRoute(value: string) {
    setRoute(value);
    setLimit(50);
  }
  function download() {
    if (!view.visible.length || error) return;
    const url = URL.createObjectURL(
      new Blob([journalCSV(view.visible, lang)], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `kaata-hawalas-${today}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const writable = canWrite && canCreate && online && !!rows && !error;
  function reload() {
    requestRefresh.current();
  }
  const create = canCreate && (
    <button
      type="button"
      className="workspace-button primary"
      disabled={!writable}
      onClick={() => setDialog("new")}
    >
      <Icon name="plus" />
      {t.new}
    </button>
  );

  return (
    <section className="workspace-report hawalas" aria-labelledby="hawala-heading">
      <WorkspaceHeader id="hawala-heading" title={t.journal}>
        <div className="hawala-toolbar">
          <button
            className="workspace-icon-button"
            title={t.refresh}
            aria-label={t.refresh}
            disabled={!online}
            onClick={reload}
          >
            <Icon name="refresh" />
          </button>
          {!!rows?.length && (
            <ReportExport
              label={workspaceCopy[lang].export}
              disabled={!view.visible.length || error}
              onClick={download}
            />
          )}
          {create}
        </div>
      </WorkspaceHeader>
      {error && (
        <Notice error>
          {t.failed}{" "}
          <button className="workspace-button" disabled={!online} onClick={reload}>
            {t.retry}
          </button>
        </Notice>
      )}
      {!rows ? (
        !error && online && <ReportLoading label={t.loading} />
      ) : !rows.length ? (
        <div className="report-list">
          <Empty icon="transfer" title={t.empty} body={t.intro} />
        </div>
      ) : (
        <>
          <HawalaFilters
            filters={filters}
            currencies={currencies}
            today={today}
            update={update}
            reset={() => update(allHawalas)}
          />
          {view.invalid ? (
            <Notice error>{transactionsCopy[lang].invalidRange}</Notice>
          ) : (
            <HawalaHistory
              view={view}
              route={route}
              onRoute={selectRoute}
              onOpen={setDialog}
              limit={limit}
              more={() => setLimit(limit + 50)}
              reset={() => {
                update(allHawalas);
                selectRoute("");
              }}
            />
          )}
        </>
      )}
      {dialog && rows && (
        <HawalaDialog
          ledger={ledger}
          rows={rows}
          existing={dialog === "new" ? null : dialog}
          initialDirection={direction}
          initialRoute={dialog === "new" ? routeForDraft(rows, route, direction) : undefined}
          canWrite={writable}
          onClose={() => setDialog(null)}
          onSettled={(saved) => {
            onSettled(saved);
            reload();
          }}
        />
      )}
    </section>
  );
}
