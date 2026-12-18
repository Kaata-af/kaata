import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import { metalUnitLabel } from "../../lib/mobile-domain";
import { getWebLedger, type WebLedger, type WebVault } from "../../lib/web-ledger";
import { WEB_ROUTES } from "../../lib/web-routes";
import { webBookScope } from "../../lib/web-visibility";
import { workspaceCopy } from "./copy";
import {
  dashboardBook,
  dashboardBooks,
  dashboardCopy,
  dashboardTotals,
  type DashboardBook,
} from "./dashboard-model";
import { localDateValue, money } from "./model";
import { Icon, Notice } from "./WorkspaceUI";

type Props = { ledger: WebLedger; vaults: WebVault[]; online: boolean; gold: boolean };
type Result = { scope: string; books: DashboardBook[] | null };

function percentage(value: bigint, maximum: bigint) {
  return maximum === 0n ? "0%" : Number((value * 10000n) / maximum) / 100 + "%";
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
  const unit = metalUnitLabel(currency);
  const { collect, pay, days, rows } = dashboardTotals(reports ?? [], currency, today);
  const maximum = days.flatMap((d) => [d.gave, d.received]).reduce((a, b) => (a > b ? a : b));
  const peak = rows.flatMap((row) => [row.collect, row.pay]).reduce((a, b) => (a > b ? a : b), 0n);
  const format = new Intl.DateTimeFormat(lang, { month: "short", day: "numeric" });
  const short = new Intl.DateTimeFormat(lang, { weekday: "short" });
  const amount = (value: bigint) => (
    <bdi dir="ltr">
      {money(value)} {unit}
    </bdi>
  );
  const bar = (value: bigint, max: bigint, received: boolean) => (
    <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-neutral-100" aria-hidden="true">
      <span
        className={received ? "bg-emerald-700" : "bg-rose-700"}
        style={{ width: percentage(value, max) }}
      />
    </div>
  );
  return (
    <section className="grid min-w-0 gap-4" aria-labelledby="dashboard-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="dashboard-heading" className="text-lg font-semibold">
          {labels.title}
        </h2>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={`workspace-button ${!combined ? "primary" : ""}`}
            aria-pressed={!combined}
            onClick={() => setAll(false)}
          >
            {labels.current}
          </button>
          {gold ? (
            <button
              type="button"
              className={`workspace-button ${combined ? "primary" : ""}`}
              aria-pressed={combined}
              disabled={!online}
              onClick={() => setAll(true)}
            >
              {labels.all}
            </button>
          ) : (
            <Link to={WEB_ROUTES.subscription} className="workspace-button" aria-haspopup="dialog">
              {labels.all} · {t("pricing.pro.name")}
            </Link>
          )}
          {currencies.length > 1 && (
            <SelectField
              aria-label={c.currency}
              value={currency}
              onValueChange={setRequested}
              dir="ltr"
              className="w-auto min-w-24"
              options={currencies.map((value) => ({ value, label: metalUnitLabel(value) }))}
            />
          )}
        </div>
      </div>
      {combined && <p className="text-sm text-neutral-500">{labels.eligible}</p>}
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
        online && <p role="status">{c.loading}</p>
      ) : (
        <>
          {reports.some((book) => book.incomplete) && <Notice>{c.sharedNotice}</Notice>}
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                ["collect", collect],
                ["pay", pay],
              ] as const
            ).map(([side, value]) => (
              <div key={side} className="rounded-xl border border-neutral-200 bg-white p-5">
                <div className="flex items-center gap-2 text-sm text-neutral-600">
                  <Icon name={side === "collect" ? "down" : "up"} /> {c[side]}
                </div>
                <div className="my-3 break-words text-2xl font-semibold tabular-nums">
                  {amount(value)}
                </div>
                {bar(value, collect + pay, side === "collect")}
              </div>
            ))}
          </div>
          <div className="min-w-0 rounded-xl border border-neutral-200 bg-white p-4 sm:p-6">
            <h3 className="font-semibold">{labels.week}</h3>
            <p className="mt-1 text-xs text-neutral-500">{labels.help}</p>
            <div className="mt-5 grid grid-cols-7 gap-1">
              {days.map(({ date, gave, received }, i) => {
                const at = new Date(date + "T12:00:00");
                return (
                  <button
                    key={date}
                    type="button"
                    aria-pressed={day === i}
                    onClick={() => setDay(i)}
                    className="rounded-lg px-1 py-2 text-xs hover:bg-neutral-50 aria-pressed:bg-neutral-100"
                    aria-label={`${format.format(at)} · ${c.gave} ${money(gave)} ${unit} · ${c.received} ${money(received)} ${unit}`}
                  >
                    <span
                      className="mb-2 flex h-32 items-end justify-center gap-1 border-b border-neutral-200"
                      aria-hidden="true"
                    >
                      <span
                        className="w-1/4 max-w-5 rounded-t bg-rose-700"
                        style={{ height: percentage(gave, maximum) }}
                      />
                      <span
                        className="w-1/4 max-w-5 rounded-t bg-emerald-700"
                        style={{ height: percentage(received, maximum) }}
                      />
                    </span>
                    {short.format(at)}
                  </button>
                );
              })}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-4 text-sm" aria-live="polite">
              <time dateTime={days[day].date}>
                {format.format(new Date(days[day].date + "T12:00:00"))}
              </time>
              <span className="flex items-center gap-1 text-rose-800">
                <Icon name="up" />
                {c.gave} {amount(days[day].gave)}
              </span>
              <span className="flex items-center gap-1 text-emerald-800">
                <Icon name="down" />
                {c.received} {amount(days[day].received)}
              </span>
            </div>
          </div>
          {combined && (
            <div className="rounded-xl border border-neutral-200 bg-white p-4 sm:p-6">
              <h3 className="font-semibold">{labels.byBook}</h3>
              <ul className="mt-2 divide-y divide-neutral-100">
                {rows.map((row) => (
                  <li key={row.id} className="grid gap-3 py-4 text-sm sm:grid-cols-3">
                    <strong className="break-words">
                      <bdi>{row.name}</bdi>
                    </strong>
                    <div>
                      {c.collect} · {amount(row.collect)}
                      {bar(row.collect, peak, true)}
                    </div>
                    <div>
                      {c.pay} · {amount(row.pay)}
                      {bar(row.pay, peak, false)}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
