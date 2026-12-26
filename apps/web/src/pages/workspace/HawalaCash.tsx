import { useMemo, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { hawalaCopy, type HawalaCalendar } from "../../lib/mobile-domain";
import type { WebLedger } from "../../lib/web-ledger";
import { BalanceCard } from "./BalanceOverview";
import { localDateValue, money } from "./model";
import { Empty, Notice } from "./WorkspaceUI";
import { ListFooter } from "./ListToolbar";
import { ReportLoading } from "./ReportControls";
import { HawalaFilters } from "./HawalaFilters";
import { HawalaRow } from "./HawalaHistory";
import type { useHawalaRows } from "./useHawalaRows";
import { useHawalaSettings } from "./useHawalaSettings";
import { allHawalas, daybookHawalaCash, type JournalFilters } from "./hawala-journal-model";
import { transactionsCopy } from "./transactions-copy";

const pageSize = 50;

export function HawalaCash({
  ledger,
  online,
  journal,
  onDenied,
  onOpen,
}: {
  ledger: WebLedger;
  online: boolean;
  journal: Pick<
    ReturnType<typeof useHawalaRows>,
    "rows" | "error" | "reload" | "keeps" | "missing"
  >;
  onDenied: () => void;
  onOpen?: (id: string) => void;
}) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const dates = transactionsCopy[lang];
  const today = localDateValue();
  const { rows, error, reload } = journal;
  const offline = journal.keeps && !!rows && error === "failed";
  const { settings } = useHawalaSettings(ledger.vault_id, online, onDenied);
  const [filters, setFilters] = useState(allHawalas);
  const [limit, setLimit] = useState(pageSize);
  const effective = useMemo(
    () => ({ ...filters, calendar: filters.calendar ?? settings.calendar }),
    [filters, settings.calendar],
  );
  const view = useMemo(
    () => daybookHawalaCash(rows ?? [], effective, today),
    [rows, effective, today],
  );
  function update(changes: Partial<JournalFilters>) {
    setFilters((old) => ({ ...old, ...changes }));
    setLimit(pageSize);
  }
  const problem = error && (
    <Notice error={!offline}>
      {offline ? t.offline : t[error]}{" "}
      <button type="button" className="workspace-button" disabled={!online} onClick={reload}>
        {t.retry}
      </button>
    </Notice>
  );
  if (problem && !offline) return problem;
  if (journal.missing) return <Notice>{t.notDownloaded}</Notice>;
  if (!rows) return online ? <ReportLoading label={t.loading} /> : null;
  if (!view.currencies.length)
    return (
      <>
        {problem}
        <div className="workspace-list">
          <Empty icon="transfer" title={dates.noHawalaCash} body={dates.hawalaHint} />
        </div>
      </>
    );
  return (
    <>
      {problem}
      <HawalaFilters
        cashbook
        filters={effective}
        currencies={view.currencies}
        today={today}
        found={view.movements.length}
        invalid={view.invalid}
        update={update}
      />
      {view.invalid ? (
        <Notice error>{dates.invalidRange}</Notice>
      ) : !view.movements.length ? (
        <div className="workspace-list">
          <Empty icon="search" title={t.noMatches} body={dates.tryOther}>
            <button type="button" className="workspace-button" onClick={() => update(allHawalas)}>
              {dates.clear}
            </button>
          </Empty>
        </div>
      ) : (
        <HawalaCashRows
          view={view}
          limit={limit}
          onMore={() => setLimit(limit + pageSize)}
          onOpen={onOpen}
          calendar={filters.calendar}
          fallback={settings.calendar}
        />
      )}
    </>
  );
}

export function HawalaCashRows({
  view,
  calendar,
  fallback,
  limit,
  onMore = () => {},
  onOpen,
}: {
  view: ReturnType<typeof daybookHawalaCash>;
  calendar?: HawalaCalendar;
  fallback?: HawalaCalendar;
  limit: number;
  onMore?: () => void;
  onOpen?: (id: string) => void;
}) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const dates = transactionsCopy[lang];
  const { movements, totals } = view;
  return (
    <>
      <div className="balance-overview" aria-live="polite">
        <div className="balance-overview-grid">
          <BalanceCard
            side="collect"
            label={t.cashIn}
            amounts={totals.map(({ currency, cashIn }) => ({ currency, amount: cashIn }))}
          />
          <BalanceCard
            side="pay"
            label={t.cashOut}
            amounts={totals.map(({ currency, cashOut }) => ({ currency, amount: cashOut }))}
          />
          <BalanceCard
            side="net"
            label={dates.netCash}
            amounts={totals.map(({ currency, cashIn, cashOut }) => ({
              currency,
              amount: cashIn - cashOut,
            }))}
          />
        </div>
      </div>
      <div className="workspace-list daybook-cash">
        <ul className="workspace-rows" role="list" aria-label={dates.hawalaCash}>
          {movements.slice(0, limit).map(({ row, cashIn, cashOut }) => (
            <HawalaRow
              key={row.id}
              row={row}
              calendar={calendar}
              fallback={fallback}
              onOpen={onOpen && (() => onOpen(row.id))}
            >
              <div className="hawala-row-cash">
                {cashIn > 0n && (
                  <div className="workspace-row-amount" data-side="collect">
                    <bdi dir="ltr">
                      {money(cashIn)} {row.currency}
                    </bdi>
                    <span>{t.cashIn}</span>
                  </div>
                )}
                {cashOut > 0n && (
                  <div className="workspace-row-amount" data-side="pay">
                    <bdi dir="ltr">
                      {money(cashOut)} {row.currency}
                    </bdi>
                    <span>{t.cashOut}</span>
                  </div>
                )}
              </div>
            </HawalaRow>
          ))}
        </ul>
        <ListFooter
          shown={Math.min(limit, movements.length)}
          total={movements.length}
          onMore={onMore}
        />
      </div>
    </>
  );
}
