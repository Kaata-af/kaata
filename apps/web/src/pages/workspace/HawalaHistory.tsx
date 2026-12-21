import { ArrowDownLeft, ArrowUpRight, Layers, Route } from "lucide-react";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import {
  hawalaAmounts,
  hawalaCommissionCopy,
  hawalaCopy,
  hawalaDate,
  type HawalaSettings,
  type HawalaCalendar,
  hawalaSettlement,
  type HawalaRecord,
} from "../../lib/mobile-domain";
import { HawalaActions } from "./HawalaActions";
import { journalCopy } from "./HawalaFilters";
import { commissionMethod, routeTitle, type journalView } from "./hawala-journal-model";
import { money } from "./model";
import { Empty } from "./WorkspaceUI";
import { transactionsCopy } from "./transactions-copy";

type View = ReturnType<typeof journalView>;
type Props = {
  view: View;
  settings: HawalaSettings | null;
  calendar?: HawalaCalendar;
  route: string;
  onRoute: (route: string) => void;
  onOpen: (row: HawalaRecord) => void;
  limit: number;
  more: () => void;
  reset: () => void;
};

function RouteList({
  view,
  route,
  onRoute,
  calendar,
  settings,
}: Pick<Props, "view" | "route" | "onRoute" | "calendar" | "settings">) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const label = journalCopy[lang].routes;
  return (
    <nav className="hawala-route-list" aria-label={label}>
      <h2>{label}</h2>
      <button type="button" aria-pressed={!route} onClick={() => onRoute("")}>
        <Layers />
        <span>{t.routes}</span>
        <small>{view.count}</small>
      </button>
      {view.routes.map(({ key, latest, count }) => (
        <button key={key} type="button" aria-pressed={route === key} onClick={() => onRoute(key)}>
          <Route />
          <span>
            <bdi>{routeTitle(latest)}</bdi>
            {count > 0 && (
              <span className="hawala-last">
                <span>
                  <bdi dir="ltr">#{latest.number}</bdi> ·{" "}
                </span>
                <bdi>
                  {hawalaDate(
                    {
                      occurred_at_ms: latest.occurred_at_ms,
                      calendar: calendar ?? latest.calendar,
                    },
                    lang,
                    settings?.calendar,
                  )}
                </bdi>
                {latest.cancelled && <> · {t.cancelled}</>}
              </span>
            )}
          </span>
          <small>{count}</small>
        </button>
      ))}
    </nav>
  );
}

function Trip({ row }: { row: HawalaRecord }) {
  const { lang, isRTL } = useI18n();
  const t = hawalaCopy[lang];
  const fee = hawalaCommissionCopy[lang];
  const arrow = isRTL ? "←" : "→";
  const amounts = hawalaAmounts(row);
  const charged = !row.cancelled && amounts.commission > 0;
  function partyName(side: "sender" | "recipient") {
    const party = row[side];
    return (
      <span className="hawala-history-party">
        <bdi>{party.name}</bdi>
        <small>
          {t[hawalaSettlement(party)]}
          {charged && (
            <bdi dir="ltr">
              {money(BigInt(amounts[side]))} {row.currency}
            </bdi>
          )}
        </small>
        {party.father_name && (
          <small>
            {t.fatherName} · <bdi>{party.father_name}</bdi>
          </small>
        )}
      </span>
    );
  }
  return (
    <>
      <div className="hawala-names">
        {partyName("sender")}
        <span aria-hidden="true">{arrow}</span>
        {partyName("recipient")}
      </div>
      <small>
        {row.origin && (
          <>
            <bdi>{row.origin}</bdi> {arrow}{" "}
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
      {charged && (
        <small>
          {fee.commission}{" "}
          <bdi dir="ltr">
            {money(BigInt(amounts.commission))} {row.currency}
          </bdi>
          <span>· {commissionMethod(row, lang)}</span>
        </small>
      )}
    </>
  );
}

export function HawalaHistory({
  view,
  route,
  onRoute,
  onOpen,
  limit,
  more,
  reset,
  settings,
  calendar,
}: Props) {
  const { lang, isRTL } = useI18n();
  const t = hawalaCopy[lang];
  const fee = hawalaCommissionCopy[lang];
  const showCommission = view.totals.some((total) => total.commission > 0n);
  const labels = journalCopy[lang];
  const arrow = isRTL ? "←" : "→";
  const selected = view.routes.find((group) => group.key === route);
  return (
    <div className="hawala-workspace">
      <RouteList
        view={view}
        route={route}
        onRoute={onRoute}
        calendar={calendar}
        settings={settings}
      />
      <div className="hawala-history">
        <div className="hawala-history-heading">
          <h2>
            <bdi>{selected ? routeTitle(selected.latest) : t.routes}</bdi>
          </h2>
          <SelectField
            className="hawala-choose-route"
            aria-label={t.route}
            dir={isRTL ? "rtl" : "ltr"}
            value={route}
            onValueChange={onRoute}
            options={[
              { value: "", label: t.routes + " · " + view.count },
              ...view.routes.map(({ key, latest, count }) => ({
                value: key,
                label: (
                  <>
                    <bdi>{routeTitle(latest)}</bdi> · {count}
                  </>
                ),
              })),
            ]}
          />
          <div className="hawala-totals" aria-live="polite">
            {view.totals.map((total) => (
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
                {showCommission && (
                  <span className="hawala-commission-total">
                    {fee.commission}{" "}
                    <bdi dir="ltr">
                      {money(total.commission)} {total.currency}
                    </bdi>
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
        {!view.visible.length ? (
          <div className="hawala-no-results">
            <Empty icon="search" title={t.noMatches} body="" />
            <button type="button" className="workspace-button" onClick={reset}>
              {transactionsCopy[lang].clear}
            </button>
          </div>
        ) : (
          <div className="report-list report-rows hawala-rows">
            <table aria-label={t.journal}>
              <thead>
                <tr>
                  <th>{lang === "en" ? "Number" : t.number}</th>
                  <th>
                    {t.sender} {arrow} {t.recipient}
                  </th>
                  <th>{t.amount}</th>
                  <th>
                    <span className="sr-only">{labels.actions}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {view.visible.slice(0, limit).map((row) => (
                  <tr key={row.id} className={row.cancelled ? "hawala-cancelled" : undefined}>
                    <td>
                      <button type="button" className="hawala-ref" onClick={() => onOpen(row)}>
                        <bdi dir="ltr">#{row.number}</bdi>
                      </button>
                      <small>
                        <bdi>
                          {hawalaDate(
                            {
                              occurred_at_ms: row.occurred_at_ms,
                              calendar: calendar ?? row.calendar,
                            },
                            lang,
                            settings?.calendar,
                          )}
                        </bdi>
                      </small>
                    </td>
                    <td>
                      <Trip row={row} />
                    </td>
                    <td className={row.cancelled ? undefined : "hawala-" + row.direction}>
                      <bdi dir="ltr">
                        {money(BigInt(row.amount_minor))} {row.currency}
                      </bdi>
                      <small>
                        {row.direction === "sent" ? <ArrowUpRight /> : <ArrowDownLeft />}
                        {t[row.direction]}
                      </small>
                    </td>
                    <td>
                      {row.cancelled ? (
                        <button type="button" className="hawala-ref" onClick={() => onOpen(row)}>
                          {t.cancelled}
                        </button>
                      ) : settings ? (
                        <HawalaActions
                          row={row}
                          settings={settings}
                          compact
                          onPreview={() => onOpen(row)}
                        />
                      ) : (
                        <button type="button" className="hawala-ref" onClick={() => onOpen(row)}>
                          {t.viewHawala}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {limit < view.visible.length && (
              <button type="button" className="workspace-button report-more" onClick={more}>
                {t.more}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
