import { useCallback, useEffect, useMemo, useState } from "react";
import { Hash, Settings2 } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { hawalaCopy } from "../../lib/mobile-domain";
import { useHawalaRows } from "./useHawalaRows";
import type { useHawalaSettings } from "./useHawalaSettings";
import { HawalaSettingsDialog } from "./HawalaSettingsDialog";
import { hawalaNumberCopy, HawalaNumberSettings } from "./HawalaNumberSettings";
import { hawalaOwnWords } from "../../lib/web-hawala-notes";
import { type WebLedger } from "../../lib/web-ledger";
import { localDateValue } from "./model";
import { MoreMenu } from "./ListToolbar";
import { ReportLoading } from "./ReportControls";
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
  preferences: ReturnType<typeof useHawalaSettings>;
  initialID?: string;
  canCreate: boolean;
  online: boolean;
  canWrite: boolean;
  refreshVersion: number;
  onDenied: () => void;
  onSettled: () => Promise<void>;
};

export function HawalaJournal({
  ledger,
  preferences,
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
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [numbersOpen, setNumbersOpen] = useState(false);
  const [savedSettings, setSavedSettings] = useState(false);
  const clearDialog = useCallback(() => {
    setDialog(null);
    setPreferencesOpen(false);
    setNumbersOpen(false);
  }, []);
  const settings = preferences.ready && !preferences.error ? preferences.settings : null;
  useEffect(() => {
    if (!savedSettings) return;
    const timer = window.setTimeout(() => setSavedSettings(false), 3500);
    return () => window.clearTimeout(timer);
  }, [savedSettings]);
  const { rows, error, reload, mergeLatest, numbering, managesNumbers, acceptNumbering } =
    useHawalaRows(ledger, online, refreshVersion, onDenied, clearDialog);
  const existing = dialog && dialog !== "new" ? rows?.find((row) => row.id === dialog) : null;
  const [filters, setFilters] = useState(allHawalas);
  const effective = useMemo(
    () => ({ ...filters, calendar: filters.calendar ?? preferences.settings.calendar }),
    [filters, preferences.settings.calendar],
  );
  const [route, setRoute] = useState("");
  const [limit, setLimit] = useState(50);
  const today = localDateValue();
  const currencies = useMemo(() => [...new Set(rows?.map((row) => row.currency))].sort(), [rows]);
  const notes = useMemo(() => hawalaOwnWords(ledger), [ledger]);
  const view = useMemo(
    () => journalView(rows ?? [], effective, route, today, notes),
    [rows, effective, route, today, notes],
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
    clearDialog();
    if (ledger.role !== "owner") onDenied();
    reload();
  }, [ledger.role, onDenied, reload, clearDialog]);
  const create = canCreate && (
    <button
      type="button"
      className="workspace-button primary"
      disabled={!writable || (!preferences.ready && !preferences.error)}
      onClick={() => setDialog("new")}
    >
      <Icon name="plus" />
      {t.new}
    </button>
  );

  return (
    <>
      <WorkspaceHeader id="hawala-heading" title={t.journal} action={rows?.length !== 0 && create}>
        <MoreMenu>
          {(close) => (
            <>
              <button
                type="button"
                className="nav-menu-row hawala-settings-button"
                disabled={!online || !settings || !!error}
                onClick={() => {
                  close();
                  setPreferencesOpen(true);
                }}
              >
                <Settings2 />
                <span className="nav-menu-text">{t.settings}</span>
              </button>
              {managesNumbers && (
                <button
                  type="button"
                  className="nav-menu-row"
                  disabled={!online || !!error}
                  onClick={() => {
                    close();
                    setNumbersOpen(true);
                  }}
                >
                  <Hash />
                  <span className="nav-menu-text">{hawalaNumberCopy[lang].title}</span>
                </button>
              )}
              {!!rows?.length && (
                <button
                  type="button"
                  className="nav-menu-row"
                  disabled={!canExport}
                  onClick={() => {
                    close();
                    download();
                  }}
                >
                  <Icon name="download" />
                  <span className="nav-menu-text">{workspaceCopy[lang].export}</span>
                </button>
              )}
              <button
                type="button"
                className="nav-menu-row"
                disabled={!online}
                onClick={() => {
                  close();
                  reload();
                  preferences.refresh();
                }}
              >
                <Icon name="refresh" />
                <span className="nav-menu-text">{t.refresh}</span>
              </button>
            </>
          )}
        </MoreMenu>
      </WorkspaceHeader>
      {savedSettings && <Notice>{t.settingsSaved}</Notice>}
      {preferences.error && (
        <Notice error>
          {t[preferences.error]}{" "}
          <button
            type="button"
            className="workspace-button"
            disabled={!online}
            onClick={preferences.refresh}
          >
            {t.retry}
          </button>
        </Notice>
      )}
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
        <Empty icon="transfer" title={t.empty} body={t.intro}>
          {create}
        </Empty>
      ) : (
        <section className="workspace-report hawalas" aria-labelledby="hawala-heading">
          <HawalaFilters
            filters={effective}
            currencies={currencies}
            today={today}
            found={view.visible.length}
            invalid={view.invalid}
            update={update}
          />
          {view.invalid ? (
            <Notice error>{transactionsCopy[lang].invalidRange}</Notice>
          ) : (
            <HawalaHistory
              settings={settings}
              calendar={filters.calendar}
              view={view}
              notes={notes}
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
        </section>
      )}
      {preferencesOpen && settings && (
        <HawalaSettingsDialog
          vault={ledger.vault_id}
          initial={settings}
          online={online}
          onDenied={denied}
          onClose={clearDialog}
          onUpdate={(latest, success) => {
            preferences.accept(latest);
            if (success) {
              setPreferencesOpen(false);
              setSavedSettings(true);
            }
          }}
        />
      )}
      {(dialog === "new" || !!existing) && rows && (
        <HawalaDialog
          settings={settings}
          numbering={numbering}
          onNumbers={managesNumbers ? () => setNumbersOpen(true) : undefined}
          ledger={ledger}
          rows={rows}
          existing={existing ?? null}
          initialDirection={direction}
          initialRoute={dialog === "new" ? routeForDraft(rows, route, direction) : undefined}
          canWrite={writable}
          onClose={() => setDialog(null)}
          onRefreshAccounts={onSettled}
          onSettled={(record) => {
            if (record) {
              mergeLatest(record);
              setDialog(record.id);
            }
            void onSettled();
            reload();
          }}
          onDenied={denied}
          onLatest={mergeLatest}
        />
      )}
      {/* After the form, because it can open over an unfinished hawala. */}
      {numbersOpen && rows && (
        <HawalaNumberSettings
          ledger={ledger}
          rows={rows}
          numbering={numbering}
          online={online}
          onDenied={denied}
          onStale={reload}
          onClose={() => setNumbersOpen(false)}
          onSaved={(rule) => {
            acceptNumbering(rule);
            setNumbersOpen(false);
          }}
        />
      )}
    </>
  );
}
