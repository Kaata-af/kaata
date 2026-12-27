import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Clock,
  Coins,
  StickyNote,
} from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import {
  fromTo,
  hawalaAmounts,
  hawalaCommissionCopy,
  hawalaCopy,
  hawalaDate,
  type HawalaSettings,
  type HawalaCalendar,
  hawalaSettlement,
} from "../../lib/mobile-domain";
import type { hawalaOwnWords } from "../../lib/web-hawala-notes";
import { BalanceCard } from "./BalanceOverview";
import { HawalaActions } from "./HawalaActions";
import { journalCopy } from "./HawalaFilters";
import { hawalaNoteCopy } from "./HawalaNotes";
import {
  commissionMethod,
  hawalaCounts,
  routeTitle,
  type JournalRow,
  type journalView,
} from "./hawala-journal-model";
import { ListFooter } from "./ListToolbar";
import { money } from "./model";
import { Empty } from "./WorkspaceUI";
import { transactionsCopy } from "./transactions-copy";
import "./HawalaJournal.css";

type View = ReturnType<typeof journalView>;
type Props = {
  view: View;
  notes?: ReturnType<typeof hawalaOwnWords>;
  settings: HawalaSettings | null;
  calendar?: HawalaCalendar;
  /** The hawalas whose number another one has too. */
  repeated?: ReadonlySet<string>;
  route: string;
  onRoute: (route: string) => void;
  onOpen: (row: JournalRow) => void;
  limit: number;
  more: () => void;
  reset: () => void;
};

// A list beside the journal on wide screens. Elsewhere the same buttons are a
// row of chips that scrolls sideways, busiest route first.
function RouteList({ view, route, onRoute }: Pick<Props, "view" | "route" | "onRoute">) {
  const { lang } = useI18n();
  const label = journalCopy[lang].routes;
  return (
    <nav className="hawala-routes" aria-label={label}>
      <h2>{label}</h2>
      <button type="button" aria-pressed={!route} onClick={() => onRoute("")}>
        <span>{hawalaCopy[lang].routes}</span>
        <small>{view.count}</small>
      </button>
      {view.routes.map(({ key, latest, count }) => (
        <button key={key} type="button" aria-pressed={route === key} onClick={() => onRoute(key)}>
          <bdi>{routeTitle(latest)}</bdi>
          <small>{count}</small>
        </button>
      ))}
    </nav>
  );
}

// Without a side it has no color, because it is in no balance.
const sideOf = (row: JournalRow) =>
  !hawalaCounts(row) ? undefined : row.direction === "sent" ? "pay" : "collect";

function Direction({ row }: { row: JournalRow }) {
  const { lang } = useI18n();
  const sent = row.direction === "sent";
  return (
    <span className="hawala-direction" data-side={sideOf(row)}>
      {sent ? <ArrowUpRight aria-hidden="true" /> : <ArrowDownLeft aria-hidden="true" />}
      {hawalaCopy[lang][row.direction]}
    </span>
  );
}

function Marks({ row, repeated }: { row: JournalRow; repeated: boolean }) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  if (row.cancelled) return <mark>{t.cancelled}</mark>;
  if (row.unsent?.state === "refused") return <mark data-problem>{t.refused}</mark>;
  return (
    <>
      {row.unsent && (
        <mark>
          <Clock aria-hidden="true" />
          {t.notSent}
        </mark>
      )}
      {repeated && <mark data-problem>{t.usedTwice}</mark>}
    </>
  );
}

// One hawala in the journal or in the Daybook's cash list, which leaves out
// everything about the people except their names. A narrow row is running text
// around the amount, so nothing on a phone holds a column of its own.
export function HawalaRow({
  row,
  calendar,
  fallback,
  notes,
  details = false,
  onOpen,
  children,
}: {
  row: JournalRow;
  calendar?: HawalaCalendar;
  fallback?: HawalaCalendar;
  // The shopkeeper's own words, one text for each account that has any.
  notes?: ReadonlyMap<string, string>;
  details?: boolean;
  onOpen?: () => void;
  children: ReactNode;
}) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const fee = hawalaCommissionCopy[lang];
  const amounts = hawalaAmounts(row);
  const charged = !row.cancelled && amounts.commission > 0;
  // The cash list shows what each side paid, which is often the amount itself.
  const shown =
    details ||
    (["sender", "recipient"] as const).some(
      (side) => hawalaSettlement(row[side]) === "cash" && amounts[side] === row.amount_minor,
    );
  const number = <bdi dir="ltr">#{row.number}</bdi>;
  const amount = (minor: number) => (
    <bdi dir="ltr">
      {money(BigInt(minor))} {row.currency}
    </bdi>
  );
  const party = (side: "sender" | "recipient") => {
    const { name, father_name } = row[side];
    const method = hawalaSettlement(row[side]);
    return (
      <span className="hawala-row-party">
        <span>
          {t[side]} · <bdi>{name}</bdi>
        </span>
        {method === "ledger" && <BookOpen aria-hidden="true" />}
        <small data-method={method}>
          {t[method]}
          {details && charged && <span> · {amount(amounts[side])}</span>}
        </small>
        {details && father_name && (
          <small>
            {t.fatherName} · <bdi>{father_name}</bdi>
          </small>
        )}
      </span>
    );
  };
  return (
    <li
      className="workspace-row hawala-row"
      data-cancelled={row.cancelled || row.unsent?.state === "refused" || undefined}
    >
      {children}
      <div className="hawala-row-who">
        {fromTo.map(({ party: side }, index) => (
          <Fragment key={side}>
            {index > 0 && <ArrowRight aria-hidden="true" />}
            {party(side)}
          </Fragment>
        ))}
      </div>
      {!!notes?.size && (
        <small className="hawala-row-note">
          <StickyNote role="img" aria-label={hawalaNoteCopy[lang].note} />
          <span>
            {[...new Set(notes.values())].map((text, i) => (
              <Fragment key={text}>
                {i > 0 && " · "}
                <bdi>{text}</bdi>
              </Fragment>
            ))}
          </span>
        </small>
      )}
      <div className="hawala-row-meta">
        <div className="hawala-row-ref">
          {onOpen ? (
            <button
              type="button"
              className="hawala-ref workspace-row-open"
              aria-label={t.viewHawala + " #" + row.number}
              onClick={onOpen}
            >
              {number}
            </button>
          ) : (
            <strong>{number}</strong>
          )}
          {!details && <Direction row={row} />}
          <time dateTime={new Date(row.occurred_at_ms).toISOString()}>
            {hawalaDate(
              { occurred_at_ms: row.occurred_at_ms, calendar: calendar ?? row.calendar },
              lang,
              fallback,
            )}
          </time>
        </div>
        <div className="hawala-row-route">
          <span>
            {row.origin && (
              <>
                <bdi>{row.origin}</bdi>
                <ArrowRight aria-hidden="true" />
              </>
            )}
            <bdi>{row.destination}</bdi>
          </span>
          {row.district && (
            <small>
              <bdi>{row.district}</bdi>
            </small>
          )}
        </div>
        {charged && (
          <small className="hawala-row-fee">
            {!shown && (
              <>
                {t.amount} {amount(row.amount_minor)} ·{" "}
              </>
            )}
            {fee.commission} {amount(amounts.commission)} · {commissionMethod(row, lang)}
          </small>
        )}
      </div>
    </li>
  );
}

export function HawalaHistory({
  view,
  notes,
  route,
  onRoute,
  onOpen,
  limit,
  more,
  reset,
  settings,
  calendar,
  repeated,
}: Props) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const showCommission = view.totals.some((total) => total.commission > 0n);
  const selected = view.routes.find((group) => group.key === route);
  const total = (key: "sent" | "received" | "commission") =>
    view.totals.map((row) => ({ currency: row.currency, amount: row[key] }));
  return (
    <div className="hawala-workspace">
      {(view.routes.length > 1 || !!route) && (
        <RouteList view={view} route={route} onRoute={onRoute} />
      )}
      <div className="hawala-results">
        {!!view.totals.length && (
          <div className="balance-overview" aria-live="polite">
            <div className="balance-overview-grid">
              <BalanceCard
                side="pay"
                icon={<ArrowUpRight />}
                label={t.sent}
                amounts={total("sent")}
              />
              <BalanceCard
                side="collect"
                icon={<ArrowDownLeft />}
                label={t.received}
                amounts={total("received")}
              />
              {showCommission && (
                <BalanceCard
                  side="net"
                  icon={<Coins />}
                  signed={false}
                  className="hawala-commission-total"
                  label={hawalaCommissionCopy[lang].commission}
                  amounts={total("commission")}
                />
              )}
            </div>
          </div>
        )}
        <div className="workspace-list hawala-rows">
          {!view.visible.length ? (
            <Empty icon="search" title={t.noMatches} body={transactionsCopy[lang].tryOther}>
              <button type="button" className="workspace-button" onClick={reset}>
                {transactionsCopy[lang].clear}
              </button>
            </Empty>
          ) : (
            <>
              <ul
                className="workspace-rows"
                role="list"
                aria-label={selected ? routeTitle(selected.latest) : t.journal}
              >
                {view.visible.slice(0, limit).map((row) => (
                  <HawalaRow
                    key={row.id}
                    row={row}
                    calendar={calendar}
                    fallback={settings?.calendar}
                    notes={notes?.get(row.id)}
                    details
                    onOpen={() => onOpen(row)}
                  >
                    <div className="workspace-row-amount" data-side={sideOf(row)}>
                      <bdi dir="ltr">
                        {money(BigInt(row.amount_minor))} {row.currency}
                      </bdi>
                      <span>
                        <Direction row={row} />
                        <Marks row={row} repeated={!!repeated?.has(row.id)} />
                      </span>
                    </div>
                    {settings && hawalaCounts(row) && (
                      <div className="workspace-row-tools">
                        <HawalaActions
                          row={row}
                          settings={settings}
                          compact
                          onPreview={() => onOpen(row)}
                        />
                      </div>
                    )}
                  </HawalaRow>
                ))}
              </ul>
              <ListFooter
                shown={Math.min(limit, view.visible.length)}
                total={view.visible.length}
                onMore={more}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
