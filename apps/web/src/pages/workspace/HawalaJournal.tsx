import { useCallback, useMemo, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { hawalaCopy } from "../../lib/mobile-domain";
import { useHawalaRows } from "./useHawalaRows";
import { type WebLedger } from "../../lib/web-ledger";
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
  initialID?: string;
  canCreate: boolean;
  online: boolean;
  canWrite: boolean;
  refreshVersion: number;
  onDenied: () => void;
  onSettled: (saved: boolean) => void;
};

export function HawalaJournal({
  ledger,
  initialID,
  canCreate,
  canWrite,
  online,
  refreshVersion,
  onDenied,
  onSettled,
}: Props) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const [dialog, setDialog] = useState<string | null>(initialID ?? null);
  const clearDialog = useCallback(() => setDialog(null), []);
  const { rows, error, reload, mergeLatest } = useHawalaRows(
    ledger,
    online,
    refreshVersion,
    onDenied,
    clearDialog,
  );
  const existing = dialog && dialog !== "new" ? rows?.find((row) => row.id === dialog) : null;
  const [filters, setFilters] = useState(allHawalas);
  const [route, setRoute] = useState("");
  const [limit, setLimit] = useState(50);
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
  const canExport = !error && view.visible.some((row) => !row.cancelled);
  function download() {
    if (!canExport) return;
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
  const denied = useCallback(() => {
    setDialog(null);
    if (ledger.role !== "owner") onDenied();
    reload();
  }, [ledger.role, onDenied, reload]);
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
              disabled={!canExport}
              onClick={download}
            />
          )}
          {create}
        </div>
      </WorkspaceHeader>
      {error && (
        <Notice error>
          {t[error]}{" "}
          <button className="workspace-button" disabled={!online} onClick={reload}>
            {t.retry}
          </button>
        </Notice>
      )}
      {dialog && dialog !== "new" && rows && !existing && (
        <Notice error>
          {t.stale}{" "}
          <button type="button" className="workspace-button" onClick={() => setDialog(null)}>
            {t.close}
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
              onOpen={(row) => setDialog(row.id)}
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
      {(dialog === "new" || !!existing) && rows && (
        <HawalaDialog
          ledger={ledger}
          rows={rows}
          existing={existing ?? null}
          initialDirection={direction}
          initialRoute={dialog === "new" ? routeForDraft(rows, route, direction) : undefined}
          canWrite={writable}
          onClose={() => setDialog(null)}
          onSettled={(record) => {
            if (record) {
              mergeLatest(record);
              setDialog(record.id);
            }
            onSettled(!!record);
            reload();
          }}
          onDenied={denied}
          onLatest={mergeLatest}
        />
      )}
    </section>
  );
}
