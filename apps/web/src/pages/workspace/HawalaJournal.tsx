import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import {
  filterHawalas,
  hawalaCopy,
  hawalaRoute,
  hawalaTotals,
  type HawalaInput,
  type HawalaRecord,
} from "../../lib/mobile-domain";
import { WebApiError } from "../../lib/web-auth";
import { readWebHawalas, type WebLedger } from "../../lib/web-ledger";
import { localDateValue, money } from "./model";
import { ReportLoading, ReportSearch } from "./ReportControls";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { Empty, Icon, Notice } from "./WorkspaceUI";
import { HawalaDialog } from "./HawalaDialog";
import { HawalaActions } from "./HawalaActions";
import "./HawalaJournal.css";

type Direction = HawalaInput["direction"];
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
  const [query, setQuery] = useState("");
  const [route, setRoute] = useState("");
  const [direction, setDirection] = useState<"all" | Direction>("all");
  const [day, setDay] = useState("");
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

  const routes = useMemo(() => [...new Set(rows?.map(hawalaRoute))], [rows]);
  const filtered = useMemo(() => {
    const matches = filterHawalas(rows ?? [], query, route, direction);
    return day ? matches.filter((r) => localDateValue(r.occurred_at_ms) === day) : matches;
  }, [rows, query, route, direction, day]);
  const totals = useMemo(() => hawalaTotals(filtered), [filtered]);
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
          <div className="report-toolbar">
            <ReportSearch
              label={t.search}
              value={query}
              onChange={(value) => {
                setQuery(value);
                setLimit(50);
              }}
            />
            <div className="report-segments" role="group" aria-label={t.direction}>
              {(["all", "sent", "received"] as const).map((key) => (
                <button
                  type="button"
                  key={key}
                  aria-pressed={direction === key}
                  onClick={() => {
                    setDirection(key);
                    setLimit(50);
                  }}
                >
                  {t[key]}
                </button>
              ))}
            </div>
            <SelectField
              aria-label={t.route}
              dir={lang === "en" ? "ltr" : "rtl"}
              value={route}
              onValueChange={(value) => {
                setRoute(value);
                setLimit(50);
              }}
              options={[
                { value: "", label: t.routes },
                ...routes.map((value) => ({ value, label: value })),
              ]}
            />
            <input
              type="date"
              dir="ltr"
              aria-label={t.date}
              title={t.date}
              value={day}
              onChange={(e) => {
                setDay(e.target.value);
                setLimit(50);
              }}
            />
          </div>
          {totals.length > 0 && (
            <div className="hawala-totals">
              {totals.map((total) => (
                <div key={total.currency}>
                  <span className="hawala-sent">
                    <ArrowUpRight />
                    {t.sent}{" "}
                    <bdi dir="ltr">
                      {money(total.sent)} {total.currency}
                    </bdi>
                  </span>
                  <span className="hawala-received">
                    <ArrowDownLeft />
                    {t.received}{" "}
                    <bdi dir="ltr">
                      {money(total.received)} {total.currency}
                    </bdi>
                  </span>
                </div>
              ))}
            </div>
          )}
          <div className="report-list report-rows hawala-rows">
            {!filtered.length ? (
              <Empty icon="search" title={t.noMatches} body="" />
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>{t.number}</th>
                    <th>
                      {t.sender} / {t.recipient}
                    </th>
                    <th>{t.route}</th>
                    <th>{t.amount}</th>
                    <th>
                      <span className="sr-only">{t.message}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice(0, limit).map((row) => (
                    <tr key={row.id}>
                      <td>
                        <button className="hawala-ref" onClick={() => setDialog(row)}>
                          <bdi>#{row.number}</bdi>
                        </button>
                        <small>
                          <bdi dir="ltr">{localDateValue(row.occurred_at_ms)}</bdi>
                        </small>
                      </td>
                      <td>
                        <bdi>{row.sender.name}</bdi>
                        <small>
                          <bdi>{row.recipient.name}</bdi>
                        </small>
                      </td>
                      <td>
                        {row.origin && (
                          <>
                            <bdi>{row.origin}</bdi> {lang === "en" ? "→" : "←"}{" "}
                          </>
                        )}
                        <bdi>{row.destination}</bdi>
                        <small>
                          <bdi>{row.district}</bdi>
                        </small>
                      </td>
                      <td className={"hawala-" + row.direction}>
                        <bdi dir="ltr">
                          {money(BigInt(row.amount_minor))} {row.currency}
                        </bdi>
                        <small>
                          {row.direction === "sent" ? <ArrowUpRight /> : <ArrowDownLeft />}
                          {t[row.direction]}
                        </small>
                      </td>
                      <td>
                        <HawalaActions row={row} compact />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {limit < filtered.length && (
              <button className="workspace-button report-more" onClick={() => setLimit(limit + 50)}>
                {t.more}
              </button>
            )}
          </div>
        </>
      )}
      {dialog && rows && (
        <HawalaDialog
          ledger={ledger}
          rows={rows}
          existing={dialog === "new" ? null : dialog}
          initialDirection={direction === "all" ? "sent" : direction}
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
