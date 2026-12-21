import { useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import {
  hawalaCommissionCopy,
  hawalaCopy,
  hawalaDate,
  hawalaSettlement,
  type HawalaCalendar,
} from "../../lib/mobile-domain";
import type { WebLedger } from "../../lib/web-ledger";
import { localDateValue, money } from "./model";
import { Empty, Notice } from "./WorkspaceUI";
import { ReportLoading } from "./ReportControls";
import { HawalaFilters } from "./HawalaFilters";
import type { useHawalaRows } from "./useHawalaRows";
import { useHawalaSettings } from "./useHawalaSettings";
import {
  allHawalas,
  commissionMethod,
  daybookHawalaCash,
  type JournalFilters,
} from "./hawala-journal-model";
import { transactionsCopy } from "./transactions-copy";
import "./HawalaJournal.css";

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
  journal: Pick<ReturnType<typeof useHawalaRows>, "rows" | "error" | "reload">;
  onDenied: () => void;
  onOpen?: (id: string) => void;
}) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const dates = transactionsCopy[lang];
  const today = localDateValue();
  const { rows, error, reload } = journal;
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
  if (error)
    return (
      <Notice error>
        {t[error]}{" "}
        <button type="button" className="workspace-button" disabled={!online} onClick={reload}>
          {t.retry}
        </button>
      </Notice>
    );
  if (!rows) return online ? <ReportLoading label={t.loading} /> : null;
  if (!view.currencies.length)
    return (
      <div className="report-list">
        <Empty icon="transfer" title={dates.noHawalaCash} body={dates.hawalaHint} />
      </div>
    );
  return (
    <>
      <HawalaFilters
        cashbook
        filters={effective}
        currencies={view.currencies}
        today={today}
        update={update}
        reset={() => update(allHawalas)}
      />
      {view.invalid ? (
        <Notice error>{dates.invalidRange}</Notice>
      ) : !view.movements.length ? (
        <div className="report-list">
          <Empty icon="search" title={t.noMatches} body={dates.tryOther}>
            <button type="button" className="workspace-button" onClick={() => update(allHawalas)}>
              {dates.clear}
            </button>
          </Empty>
        </div>
      ) : (
        <div className="report-list daybook-cash">
          <HawalaCashRows
            view={view}
            limit={limit}
            onOpen={onOpen}
            calendar={filters.calendar}
            fallback={settings.calendar}
          />
          {limit < view.movements.length && (
            <button
              type="button"
              className="workspace-button report-more"
              onClick={() => setLimit(limit + pageSize)}
            >
              {dates.more}
            </button>
          )}
        </div>
      )}
    </>
  );
}

export function HawalaCashRows({
  view,
  calendar,
  fallback,
  limit,
  onOpen,
}: {
  view: ReturnType<typeof daybookHawalaCash>;
  calendar?: HawalaCalendar;
  fallback?: HawalaCalendar;
  limit: number;
  onOpen?: (id: string) => void;
}) {
  const { lang, isRTL } = useI18n();
  const t = hawalaCopy[lang];
  const fee = hawalaCommissionCopy[lang];
  const showCommission = view.totals.some((total) => total.commission > 0n);
  const dates = transactionsCopy[lang];
  const arrow = isRTL ? " ← " : " → ";
  return (
    <>
      <div className="daybook-cash-totals" aria-live="polite">
        {view.totals.map(({ currency, cashIn, cashOut, commission }) => (
          <div key={currency} className={showCommission ? "hawala-cash-with-fees" : undefined}>
            <strong dir="ltr">{currency}</strong>
            <span className="hawala-received">
              <ArrowDownLeft />
              {t.cashIn} <bdi dir="ltr">{money(cashIn)}</bdi>
            </span>
            <span className="hawala-sent">
              <ArrowUpRight />
              {t.cashOut} <bdi dir="ltr">{money(cashOut)}</bdi>
            </span>
            {showCommission && (
              <span className="hawala-commission-total">
                {fee.commission} <bdi dir="ltr">{money(commission)}</bdi>
              </span>
            )}
            <span>
              {dates.net}{" "}
              <bdi dir="ltr">
                {cashIn < cashOut ? "−" : cashIn > cashOut ? "+" : ""}
                {money(cashIn - cashOut)}
              </bdi>
            </span>
          </div>
        ))}
      </div>
      <table aria-label={dates.hawalaCash}>
        <thead>
          <tr>
            <th>{t.number}</th>
            <th>{t.route}</th>
            <th>{t.cashIn}</th>
            <th>{t.cashOut}</th>
          </tr>
        </thead>
        <tbody>
          {view.movements.slice(0, limit).map(({ row, cashIn, cashOut, commission }) => (
            <tr key={row.id}>
              <td>
                {onOpen ? (
                  <button
                    type="button"
                    className="hawala-ref"
                    title={t.viewHawala}
                    aria-label={t.viewHawala + " #" + row.number}
                    onClick={() => onOpen(row.id)}
                  >
                    <bdi dir="ltr">#{row.number}</bdi>
                  </button>
                ) : (
                  <bdi dir="ltr">#{row.number}</bdi>
                )}
                <small>
                  <bdi>
                    {hawalaDate(
                      { occurred_at_ms: row.occurred_at_ms, calendar: calendar ?? row.calendar },
                      lang,
                      fallback,
                    )}
                  </bdi>{" "}
                  · {t[row.direction]}
                </small>
              </td>
              <td>
                <bdi>{row.sender.name}</bdi> · {t[hawalaSettlement(row.sender)]}
                {arrow}
                <bdi>{row.recipient.name}</bdi> · {t[hawalaSettlement(row.recipient)]}
                <small>
                  {row.origin && (
                    <>
                      <bdi>{row.origin}</bdi>
                      {arrow}
                    </>
                  )}
                  <bdi>{row.destination}</bdi>
                  {row.district && (
                    <>
                      {" "}
                      · <bdi>{row.district}</bdi>
                    </>
                  )}
                </small>
                {commission > 0n && row.commission_payer && (
                  <>
                    <small>
                      {t.amount}{" "}
                      <bdi dir="ltr">
                        {money(BigInt(row.amount_minor))} {row.currency}
                      </bdi>
                    </small>
                    <small>
                      {fee.commission}{" "}
                      <bdi dir="ltr">
                        {money(commission)} {row.currency}
                      </bdi>{" "}
                      · {commissionMethod(row, lang)} ·{" "}
                      {t[hawalaSettlement(row[row.commission_payer])]}
                    </small>
                  </>
                )}
              </td>
              <td className="hawala-received">
                <small>{t.cashIn}</small>
                {cashIn ? (
                  <bdi dir="ltr">
                    {money(cashIn)} {row.currency}
                  </bdi>
                ) : (
                  "—"
                )}
              </td>
              <td className="hawala-sent">
                <small>{t.cashOut}</small>
                {cashOut ? (
                  <bdi dir="ltr">
                    {money(cashOut)} {row.currency}
                  </bdi>
                ) : (
                  "—"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
