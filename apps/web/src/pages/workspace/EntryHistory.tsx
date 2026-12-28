import { useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n, type Lang } from "../../lib/i18n";
import { editCopy, leftAfterEach, metalUnitLabel } from "../../lib/mobile-domain";
import type { WebEntry, WebLedger, WebPerson } from "../../lib/web-ledger";
import { canActInWebBook } from "../../lib/web-visibility";
import { DateField } from "./DateField";
import { EditNoteButton, EntryNote } from "./EntryNote";
import { FilterChip, FilterMenu, SearchField } from "./ListToolbar";
import { MenuChoices } from "./MenuSheet";
import { showTally, TallyList, TallyRow, type TallyRowParts } from "./TallyRow";
import type { TallyPlaces } from "./tally-entry";
import { wantsTallyHint } from "./tally-hint";
import { UnsentRows } from "./UnsentWork";
import { Icon } from "./WorkspaceUI";
import { selectionCopy } from "./selection-copy";
import {
  EMPTY_HISTORY_FILTERS,
  filterEntryHistory,
  historyDateRange,
  historyFiltersActive,
  summarizeEntryHistory,
  type HistoryDatePreset,
} from "../../lib/web-history";
import { minorUnits, money, type CurrencyBalance } from "./model";
import { EntriesDock } from "./SelectionDocks";
import { SelectButton } from "./SelectionPanel";
import { useMediaHistory } from "./TallyMedia";
import { usePrivateTallies, type TallyRoads } from "./use-private-tallies";
import { useHoldToSelect, useSelection } from "./use-selection";
import { useKnownFacts } from "./use-tally-facts";
import "./EntryHistory.css";

const en = {
  history: "History",
  export: "Export CSV",
  given: "I gave",
  received: "I received",
  whole: "History totals",
  entry: "{count} tally",
  entries: "{count} tallies",
  match: "{count} matching tally",
  matches: "{count} matching tallies",
  search: "Search notes or exact amount",
  currency: "Currency",
  allCurrencies: "All currencies",
  dates: "Dates",
  all: "All dates",
  today: "Today",
  last7: "Last 7 days",
  last30: "Last 30 days",
  month: "This month",
  custom: "Custom range",
  from: "From",
  to: "To",
  dateError: "Choose a valid range with the start date before or on the end date.",
  clear: "Clear filters",
  settledHistory: "Settled history",
  disputedHelp: "Rejected tallies are left out of the totals and the numbers.",
  noMatches: "No tallies match these filters.",
  noCurrent: "No tallies now. Earlier ones are in the settled history.",
};
type Copy = { [K in keyof typeof en]: string };
const fa: Copy = {
  history: "تاریخچه",
  export: "دریافت CSV",
  given: "دادم",
  received: "گرفتم",
  whole: "مجموع تاریخچه",
  entry: "{count} ثبت",
  entries: "{count} ثبت",
  match: "{count} ثبت مطابق",
  matches: "{count} ثبت مطابق",
  search: "جستجوی یادداشت یا مبلغ دقیق",
  currency: "واحد پول",
  allCurrencies: "تمام واحدهای پول",
  dates: "تاریخ‌ها",
  all: "تمام تاریخ‌ها",
  today: "امروز",
  last7: "۷ روز گذشته",
  last30: "۳۰ روز گذشته",
  month: "این ماه (میلادی)",
  custom: "بازهٔ دلخواه",
  from: "از",
  to: "تا",
  dateError: "بازهٔ معتبری انتخاب کنید که تاریخ آغاز پس از پایان نباشد.",
  clear: "پاک کردن فیلترها",
  settledHistory: "تاریخچۀ تصفیه‌شده",
  disputedHelp: "ثبت‌های رد شده در مجموع و تعداد حساب نمی‌شود.",
  noMatches: "هیچ ثبتی مطابق این فیلترها نیست.",
  noCurrent: "حالا ثبتی نیست. ثبت‌های قبلی در تاریخچۀ تصفیه‌شده است.",
};
const ps: Copy = {
  history: "تاریخچه",
  export: "CSV ښکته کول",
  given: "ورکړل",
  received: "واخیستل",
  whole: "د تاریخچې مجموعه",
  entry: "{count} ثبت",
  entries: "{count} ثبتونه",
  match: "{count} برابر ثبت",
  matches: "{count} برابر ثبتونه",
  search: "یادښت یا کره اندازه ولټوئ",
  currency: "اسعار",
  allCurrencies: "ټول اسعار",
  dates: "نېټې",
  all: "ټولې نېټې",
  today: "نن",
  last7: "تېرې ۷ ورځې",
  last30: "تېرې ۳۰ ورځې",
  month: "دا میاشت (میلادي)",
  custom: "خپله موده",
  from: "له",
  to: "تر",
  dateError: "سمه موده وټاکئ چې د پیل نېټه له پای وروسته نه وي.",
  clear: "چاڼونه پاک کړئ",
  settledHistory: "تصفیه شوې تاریخچه",
  disputedHelp: "رد شوي ثبتونه په مجموع او شمېر کې نه حسابېږي.",
  noMatches: "له دې چاڼونو سره برابر ثبت نشته.",
  noCurrent: "اوس ثبت نشته. پخواني ثبتونه په تصفیه شوې تاریخچه کې دي.",
};
const copies: Record<Lang, Copy> = { en, fa, ps };

function writable(entry: WebEntry) {
  return !entry.read_only && !entry.transfer_id && !entry.hawala_id && entry.disputed_at == null;
}
const datePresets: HistoryDatePreset[] = ["all", "today", "last7", "last30", "month", "custom"];
/** The first rows answer one after the other when selecting starts. */
const IN_ORDER = 12;

/** Settled entries stand below the current ones, whatever their dates are. */
function leftAfterEntries(entries: readonly WebEntry[], balances: readonly CurrencyBalance[]) {
  const all = filterEntryHistory(entries, EMPTY_HISTORY_FILTERS);
  const rows = [
    ...all.filter((entry) => entry.settled_at == null),
    ...all.filter((entry) => entry.settled_at != null),
  ];
  return new Map(
    balances.flatMap(({ currency, balance }) => [
      ...leftAfterEach(
        rows.filter((entry) => entry.currency === currency),
        Number(balance),
        (entry) =>
          entry.disputed_at != null
            ? null
            : Number(minorUnits(String(entry.amount_afn))) * (entry.type === "debt" ? 1 : -1),
      ),
    ]),
  );
}

export function EntryHistory({
  ledger,
  person,
  entries,
  balances,
  places,
  ready,
  opened,
  roads,
  actions,
  empty,
  onSettled,
  onExport,
  hideTotals,
}: {
  ledger: WebLedger;
  person: WebPerson;
  entries: readonly WebEntry[];
  balances: readonly CurrencyBalance[];
  /** Whose tallies these are and what may be done with them. */
  places: TallyPlaces;
  /** A save can begin now. The buttons keep their place while it can't. */
  ready: boolean;
  /** The tally that was saved a moment ago. */
  opened?: string;
  roads: TallyRoads;
  // The buttons for a new entry, when they share the bar at the bottom.
  actions?: ReactNode;
  /** Under "Nothing written yet". */
  empty?: ReactNode;
  /** A save ended, or got no answer. */
  onSettled: (saved: boolean) => void;
  onExport?: () => void;
  hideTotals: boolean;
}) {
  const { lang } = useI18n();
  const c = copies[lang];
  const unsent = useContext(UnsentRows);
  const id = useId();
  const [filters, setFilters] = useState({ ...EMPTY_HISTORY_FILTERS });
  const [settledOpen, setSettledOpen] = useState(() =>
    !!opened && entries.some((row) => row.id === opened && row.settled_at != null),
  );
  useEffect(() => {
    if (opened) showTally(opened);
  }, [opened]);
  const active = historyFiltersActive(filters);
  const whole = useMemo(() => entries.filter((entry) => !entry.is_deleted), [entries]);
  const media = useMediaHistory(
    ledger.vault_id,
    "private",
    useMemo(() => whole.map((entry) => entry.id), [whole]),
    entries,
  );
  const summary = useMemo(
    () => (hideTotals ? [] : summarizeEntryHistory(entries)),
    [entries, hideTotals],
  );
  const left = useMemo(
    () => (hideTotals ? new Map<string, number>() : leftAfterEntries(entries, balances)),
    [entries, balances, hideTotals],
  );
  const known = useKnownFacts({
    ledger,
    kind: "private",
    count: whole.length,
    photos: media.count,
    bills: useMemo(() => whole.some((entry) => entry.bill_balance), [whole]),
  });
  const desk = usePrivateTallies({
    ledger,
    person,
    entries: whole,
    known,
    places,
    left,
    balanceOf: (currency) => {
      if (hideTotals) return null;
      const now = balances.find((row) => row.currency === currency);
      return now ? Number(now.balance) : 0;
    },
    hideTotals,
    opened,
    roads,
    onSettled,
  });
  const currencies = useMemo(
    () =>
      [
        ...new Set([
          ...whole.map((entry) => entry.currency),
          ...(filters.currency ? [filters.currency] : []),
        ]),
      ].sort(),
    [whole, filters.currency],
  );
  const matches = useMemo(() => filterEntryHistory(desk.rows, filters), [desk.rows, filters]);
  const canDelete = canActInWebBook(ledger, "entry.delete");
  const removable = useMemo(
    () =>
      canDelete
        ? whole.filter(
            (row) => writable(row) && row.settled_at == null && !desk.gone.has(row.id),
          )
        : [],
    [whole, canDelete, desk.gone],
  );
  const removableIDs = useMemo(() => new Set(removable.map((entry) => entry.id)), [removable]);
  const canSelect = removable.length > 0 && !hideTotals;
  const selection = useSelection({
    enabled: canSelect,
    rows: useMemo(() => [...removableIDs], [removableIDs]),
    inView: useMemo(
      () => matches.map((entry) => entry.id).filter((entry) => removableIDs.has(entry)),
      [matches, removableIDs],
    ),
  });
  const picking = selection.active;
  const hold = useHoldToSelect(canSelect ? selection : undefined);
  const latest = useRef(selection);
  latest.current = selection;
  const pick = useMemo(
    () => ({
      onPick: (id: string, range: boolean) => latest.current.toggle(id, range),
      onPickStart: (id: string) => latest.current.start(id),
      pickLabel: selectionCopy[lang].select,
    }),
    [lang],
  );
  const current = matches.filter((entry) => entry.settled_at == null);
  const settled = matches.filter((entry) => entry.settled_at != null);
  const countFormatter = useMemo(() => new Intl.NumberFormat(lang), [lang]);
  const count = (value: number) =>
    (value === 1 ? c.entry : c.entries).replace("{count}", countFormatter.format(value));
  const range = historyDateRange(filters);
  const searchable = desk.rows.length > 0 || active;
  const dates =
    filters.preset === "all"
      ? ""
      : filters.preset === "custom" && range.valid && (filters.from || filters.to)
        ? `${filters.from || "…"} – ${filters.to || "…"}`
        : c[filters.preset];

  useEffect(() => {
    setSettledOpen(active);
  }, [active, filters.query, filters.currency, filters.preset, filters.from, filters.to]);

  const { rows: all, facts } = desk;
  const parts = useMemo<TallyRowParts>(() => {
    const byID = new Map(all.map((entry) => [entry.id, entry]));
    return {
      note: (id) => {
        const entry = byID.get(id);
        return entry && <EntryNote entry={entry} other={facts.get(id)?.peer?.name} />;
      },
      tools: (id) => {
        const entry = byID.get(id);
        return (
          <>
            {media.button(id)}
            {entry?.hawala_id && <EditNoteButton entry={entry} />}
          </>
        );
      },
    };
  }, [all, facts, media.button]);
  const rows = (values: readonly WebEntry[]) =>
    values.map((entry, row) => (
      <TallyRow
        key={entry.id}
        {...desk.rowOf(entry)}
        {...pick}
        parts={parts}
        unsent={unsent.has(entry.id)}
        // Undo has its own time and never waits for the page.
        disabled={!ready && !desk.gone.has(entry.id)}
        picking={picking}
        pickable={canSelect && removableIDs.has(entry.id)}
        picked={picking && selection.ids.has(entry.id)}
        order={row < IN_ORDER ? row : undefined}
      />
    ));
  // It is there from the first frame or not at all.
  const [wanted] = useState(wantsTallyHint);
  const hint =
    wanted && (canDelete || canActInWebBook(ledger, "entry.amend"))
      ? editCopy[lang].tapHint
      : undefined;

  const history = (
    <section
      className="entry-history"
      aria-labelledby={`${id}-title`}
      data-picking={picking || undefined}
      {...hold}
    >
      <header className="workspace-toolbar">
        <div className="workspace-toolbar-heading">
          <h3 id={`${id}-title`}>{c.history}</h3>
          <span className="workspace-tally">
            <span aria-hidden="true">{whole.length}</span>
            <span className="sr-only">{count(whole.length)}</span>
          </span>
        </div>
        {searchable && (
          <SearchField
            label={c.search}
            value={filters.query}
            onChange={(query) => setFilters({ ...filters, query })}
          />
        )}
        {searchable && (
          <FilterMenu count={(filters.currency ? 1 : 0) + (dates ? 1 : 0)}>
            {(close) => (
              <>
                {currencies.length > 1 && (
                  <MenuChoices
                    title={c.currency}
                    value={filters.currency}
                    options={[
                      { value: "", label: c.allCurrencies },
                      ...currencies.map((currency) => ({
                        value: currency,
                        label: metalUnitLabel(currency),
                      })),
                    ]}
                    onChange={(currency) => {
                      setFilters({ ...filters, currency });
                      close();
                    }}
                  />
                )}
                <MenuChoices
                  title={c.dates}
                  value={filters.preset}
                  options={datePresets.map((preset) => ({ value: preset, label: c[preset] }))}
                  onChange={(value) => {
                    setFilters({ ...filters, preset: value as HistoryDatePreset });
                    if (value !== "custom") close();
                  }}
                />
                {filters.preset === "custom" && (
                  <div className="nav-menu-dates">
                    {(["from", "to"] as const).map((key) => (
                      <DateField
                        key={key}
                        label={c[key]}
                        value={filters[key]}
                        onChange={(value) => setFilters({ ...filters, [key]: value })}
                      />
                    ))}
                    {!range.valid && (
                      <p className="nav-menu-error" role="alert">
                        {c.dateError}
                      </p>
                    )}
                  </div>
                )}
              </>
            )}
          </FilterMenu>
        )}
        {(canSelect || onExport) && (
          <div className="workspace-more workspace-tools">
            {canSelect && <SelectButton selection={selection} className="wide-screens" />}
            {onExport && (
              <button
                type="button"
                className="workspace-button collapsible"
                disabled={!whole.length}
                title={c.export}
                onClick={onExport}
              >
                <Icon name="download" />
                <span className="workspace-button-text">{c.export}</span>
              </button>
            )}
          </div>
        )}
        {active && (
          <div className="workspace-chips">
            <span role="status">
              {(matches.length === 1 ? c.match : c.matches).replace(
                "{count}",
                countFormatter.format(matches.length),
              )}
            </span>
            {filters.currency && (
              <FilterChip
                label={metalUnitLabel(filters.currency)}
                onClear={() => setFilters({ ...filters, currency: "" })}
              />
            )}
            {dates && (
              <FilterChip
                label={dates}
                onClear={() => setFilters({ ...filters, preset: "all", from: "", to: "" })}
              />
            )}
            <button
              type="button"
              className="workspace-button ghost small"
              onClick={() => setFilters({ ...EMPTY_HISTORY_FILTERS })}
            >
              {c.clear}
            </button>
          </div>
        )}
      </header>
      {!hideTotals && whole.some((entry) => entry.disputed_at != null) && (
        <p className="entry-history-disputed-help">{c.disputedHelp}</p>
      )}
      <div className="entry-history-records">
        {media.dialog}
        {desk.dialogs}
        {!!summary.length && (
          <details className="entry-history-summary">
            <summary>
              {c.whole}
              <Icon name="chevron" />
            </summary>
            <div>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{c.currency}</th>
                    <th scope="col">{c.given}</th>
                    <th scope="col">{c.received}</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.map((row) => (
                    <tr key={row.currency}>
                      <th scope="row">
                        <bdi>{metalUnitLabel(row.currency)}</bdi>
                      </th>
                      <td>
                        <bdi>{money(row.given)}</bdi>
                        <small>{count(row.givenCount)}</small>
                      </td>
                      <td>
                        <bdi>{money(row.received)}</bdi>
                        <small>{count(row.receivedCount)}</small>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
        {!desk.rows.length ? (
          <div className="entry-history-empty">
            <p>{editCopy[lang].noTallies}</p>
            {empty}
          </div>
        ) : !matches.length ? (
          <p className="entry-history-empty">{range.valid ? c.noMatches : c.dateError}</p>
        ) : (
          <>
            {current.length ? (
              <TallyList className="is-inside" picking={picking} hint={hint}>
                {rows(current)}
              </TallyList>
            ) : (
              <p className="entry-history-empty">{c.noCurrent}</p>
            )}
            {!!settled.length && (
              <details
                className="entry-history-settled"
                open={settledOpen}
                onToggle={(event) => setSettledOpen(event.currentTarget.open)}
              >
                <summary>
                  {c.settledHistory}
                  <span className="workspace-tally">{settled.length}</span>
                  <Icon name="chevron" />
                </summary>
                {settledOpen && (
                  <TallyList className="is-inside" picking={picking}>
                    {rows(settled)}
                  </TallyList>
                )}
              </details>
            )}
          </>
        )}
      </div>
    </section>
  );
  return (
    <>
      {history}
      {(canSelect || actions) && (
        <EntriesDock
          selection={selection}
          entries={removable}
          ready={ready}
          onDelete={(picked) => desk.deleteMany(picked, selection.stop)}
          rest={
            actions && (
              <>
                {actions}
                {canSelect && (
                  <SelectButton selection={selection} className="dock-select" compact />
                )}
              </>
            )
          }
        />
      )}
    </>
  );
}
