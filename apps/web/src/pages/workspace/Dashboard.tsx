import { useEffect, useMemo, useState } from "react";
import { CalendarDays } from "lucide-react";
import { Link } from "react-router-dom";
import { SelectField } from "../../components/ui/select-field";
import { formatBillDate } from "../../lib/customer-dates";
import { useI18n } from "../../lib/i18n";
import { metalUnitLabel } from "../../lib/mobile-domain";
import { getWebLedger, type WebLedger, type WebVault } from "../../lib/web-ledger";
import { WEB_ROUTES } from "../../lib/web-routes";
import { webBookScope } from "../../lib/web-visibility";
import { BalanceOverview } from "./BalanceOverview";
import { ReportLoading } from "./ReportControls";
import { workspaceCopy } from "./copy";
import {
  dashboardBook,
  dashboardBooks,
  dashboardCopy,
  dashboardTotals,
  type DashboardBook,
} from "./dashboard-model";
import { localDateValue, money } from "./model";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { Icon, Notice } from "./WorkspaceUI";
import "./Dashboard.css";

type Props = { ledger: WebLedger; vaults: WebVault[]; online: boolean; gold: boolean };
type Result = { scope: string; books: DashboardBook[] | null };

function percentage(value: bigint, maximum: bigint) {
  return maximum === 0n ? "0%" : Number((value * 10000n) / maximum) / 100 + "%";
}

// Choose a 1, 2 or 5 × power-of-ten tick in minor units. Keep the labels
// and chart scale exact even when a combined report exceeds safe JS integers.
function tickSize(maximum: bigint) {
  const minimum = (maximum + 3n) / 4n;
  const base = 10n ** BigInt(String(minimum).length - 1);
  return [base, base * 2n, base * 5n, base * 10n].find((n) => n >= minimum)!;
}

export function Dashboard({ ledger, vaults, online, gold }: Props) {
  const { lang, t } = useI18n();
  const labels = dashboardCopy[lang];
  const c = workspaceCopy[lang];
  const [all, setAll] = useState(false);
  const [requested, setRequested] = useState(ledger.default_entry_currency);
  const [day, setDay] = useState(6);
  const [result, setResult] = useState<Result | null>(null);
  const [retry, setRetry] = useState(0);
  const combined = all && gold;
  const today = localDateValue();
  const books = useMemo(
    () => dashboardBooks(vaults, ledger.vault_id, combined, gold),
    [vaults, ledger.vault_id, combined, gold],
  );
  const current = books.find((book) => book.vault_id === ledger.vault_id);
  const scope = JSON.stringify([today, combined, books.map(webBookScope)]);
  const single = useMemo(
    () => current && dashboardBook(current, ledger, today),
    [current, ledger, today],
  );

  useEffect(() => {
    if (!gold) setAll(false);
    if (!combined || !single || !online) {
      setResult(null);
      return;
    }
    // Keep only per-currency totals in memory. A role change hides the
    // previous result synchronously. A failed book never becomes a zero.
    const controller = new AbortController();
    const { signal } = controller;
    const active = single;
    async function load() {
      const rows: DashboardBook[] = [];
      for (let i = 0; i < books.length; i += 3) {
        const batch = await Promise.all(
          books
            .slice(i, i + 3)
            .map(async (book) =>
              book.vault_id === active.id
                ? active
                : dashboardBook(book, await getWebLedger(book.vault_id, signal), today),
            ),
        );
        if (signal.aborted) return;
        rows.push(...batch);
      }
      setResult({ scope, books: rows });
    }
    void load().catch(() => {
      if (!signal.aborted) setResult({ scope, books: null });
    });
    return () => controller.abort();
  }, [books, single, gold, online, combined, scope, today, retry]);

  if (!single) return null;
  const reports = combined
    ? online && result?.scope === scope
      ? result.books
      : undefined
    : [single];
  const currencies = [...new Set(reports?.flatMap((book) => [...book.currencies.keys()]))];
  const currency = currencies.includes(requested) ? requested : ledger.default_entry_currency;
  const unit = metalUnitLabel(currency, lang);
  const { collect, pay, days, rows } = dashboardTotals(reports ?? [], currency, today);
  const maximum = days.flatMap((d) => [d.gave, d.received]).reduce((a, b) => (a > b ? a : b));
  const step = maximum > 0n ? tickSize(maximum) : 0n;
  const peak = rows.flatMap((row) => [row.collect, row.pay]).reduce((a, b) => (a > b ? a : b), 0n);
  const format = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
  const short = new Intl.DateTimeFormat("en", { weekday: "short" });
  // Avoid the host browser’s locale fallback for Pashto. Use Afghan month
  // names, and short day numbers that fit even on narrow RTL charts.
  const dates = days.map(({ date }) => {
    const at = new Date(date + "T12:00:00");
    const label =
      lang === "en" ? format.format(at) : formatBillDate(at.getTime(), lang, "gregorian");
    return { label, day: lang === "en" ? short.format(at) : label.split(" ")[0] };
  });
  const amount = (value: bigint) => (
    <bdi dir="ltr">
      {money(value)} {unit}
    </bdi>
  );

  return (
    <>
      <WorkspaceHeader
        id="dashboard-heading"
        title={labels.title}
        hint={combined ? labels.eligible : undefined}
      />
      <section className="workspace-report dashboard" aria-labelledby="dashboard-heading">
        <div className="dashboard-options">
          <div className="workspace-segments dashboard-scope" role="group" aria-label={c.kaatas}>
            <button type="button" aria-pressed={!combined} onClick={() => setAll(false)}>
              {labels.current}
            </button>
            {gold ? (
              <button
                type="button"
                aria-pressed={combined}
                disabled={!online}
                onClick={() => setAll(true)}
              >
                {labels.all}
              </button>
            ) : (
              <Link to={WEB_ROUTES.subscription} aria-haspopup="dialog">
                {labels.all} <span>{t("pricing.pro.name")}</span>
              </Link>
            )}
          </div>
          {currencies.length > 1 && (
            <SelectField
              aria-label={c.currency}
              value={currency}
              onValueChange={setRequested}
              dir="ltr"
              options={currencies.map((value) => ({ value, label: metalUnitLabel(value, lang) }))}
            />
          )}
        </div>
        {reports === null ? (
          <Notice error>
            {c.loadError}{" "}
            <button
              type="button"
              className="workspace-button"
              onClick={() => {
                setResult(null);
                setRetry((n) => n + 1);
              }}
            >
              {c.retry}
            </button>
          </Notice>
        ) : !reports ? (
          online && <ReportLoading label={c.loading} />
        ) : (
          <>
            {reports.some((book) => book.incomplete) && <Notice>{c.sharedNotice}</Notice>}
            <BalanceOverview totals={[{ currency, collect, pay }]} copy={c} />
            <section className="dashboard-week" aria-labelledby="dashboard-week-heading">
              <header className="dashboard-week-heading">
                <h2 id="dashboard-week-heading">{labels.week}</h2>
                {maximum > 0n && <p>{labels.help}</p>}
              </header>
              {maximum > 0n ? (
                <>
                  <div className="dashboard-chart">
                    <div className="dashboard-scale" aria-hidden="true">
                      {[4n, 3n, 2n, 1n, 0n].map((index) => (
                        <span key={String(index)}>
                          <bdi dir="ltr">{money(index * step)}</bdi>
                        </span>
                      ))}
                    </div>
                    <div
                      className="dashboard-days"
                      role="group"
                      aria-labelledby="dashboard-week-heading"
                    >
                      <div className="dashboard-guides" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                        <span />
                        <span />
                      </div>
                      {days.map(({ date, gave, received }, i) => (
                        <button
                          key={date}
                          type="button"
                          aria-pressed={day === i}
                          onClick={() => setDay(i)}
                          aria-label={`${dates[i].label} · ${c.gave} ${money(gave)} ${unit} · ${c.received} ${money(received)} ${unit}`}
                        >
                          <span className="dashboard-bars" aria-hidden="true">
                            <span data-side="pay" style={{ height: percentage(gave, step * 4n) }} />
                            <span
                              data-side="collect"
                              style={{ height: percentage(received, step * 4n) }}
                            />
                          </span>
                          <span className="dashboard-day">{dates[i].day}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="dashboard-reading" aria-live="polite" aria-atomic="true">
                    <time dateTime={days[day].date}>
                      <CalendarDays aria-hidden="true" />
                      {dates[day].label}
                    </time>
                    <dl>
                      <div data-side="pay">
                        <dt>
                          <Icon name="up" />
                          {c.gave}
                        </dt>
                        <dd>{amount(days[day].gave)}</dd>
                      </div>
                      <div data-side="collect">
                        <dt>
                          <Icon name="down" />
                          {c.received}
                        </dt>
                        <dd>{amount(days[day].received)}</dd>
                      </div>
                    </dl>
                  </div>
                </>
              ) : (
                <div className="dashboard-no-activity">
                  <span>
                    <Icon name="dashboard" />
                  </span>
                  <p>{labels.noActivity}</p>
                </div>
              )}
            </section>
            {combined && (
              <section className="dashboard-books" aria-labelledby="dashboard-books-heading">
                <h2 id="dashboard-books-heading">{labels.byBook}</h2>
                <div className="workspace-list">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">{c.kaatas}</th>
                        <th scope="col">{c.collect}</th>
                        <th scope="col">{c.pay}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.id}>
                          <td>
                            <bdi>{row.name}</bdi>
                          </td>
                          {(["collect", "pay"] as const).map((side) => (
                            <td key={side} data-side={side}>
                              {amount(row[side])}
                              <div className="dashboard-comparison" aria-hidden="true">
                                <span style={{ width: percentage(row[side], peak) }} />
                              </div>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}
      </section>
    </>
  );
}
