import {
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useI18n, type Lang } from "../../lib/i18n";
import { leftAfterEach, metalUnitLabel } from "../../lib/mobile-domain";
import type { WebEntry, WebLedger } from "../../lib/web-ledger";
import { DateField } from "./DateField";
import { EntryLeft } from "./EntryLeft";
import { EditNoteButton, EntryNote, type TransferPeers } from "./EntryNote";
import { formatBillDate } from "../../lib/customer-dates";
import { FilterChip, FilterMenu, SearchField } from "./ListToolbar";
import { MenuChoices } from "./MenuSheet";
import { unsentCopy } from "./unsent-copy";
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
import { PickMark, SelectButton } from "./SelectionPanel";
import { useMediaHistory } from "./TallyMedia";
import { useHoldToSelect, useSelection } from "./use-selection";
import "./EntryHistory.css";

const en = {
  history: "History",
  export: "Export CSV",
  given: "I gave",
  received: "I received",
  whole: "History totals",
  entry: "{count} entry",
  entries: "{count} entries",
  match: "{count} matching entry",
  matches: "{count} matching entries",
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
  settled: "Settled",
  settledHistory: "Settled history",
  disputed: "Disputed",
  disputedHelp: "Given/received totals and entry counts exclude disputed entries.",
  empty: "No entries yet.",
  noMatches: "No entries match these filters.",
  noCurrent: "No current entries. Earlier entries are in settled history.",
  edit: "Edit entry",
  remove: "Delete entry",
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
  settled: "تصفیه‌شده",
  settledHistory: "تاریخچۀ تصفیه‌شده",
  disputed: "مورد اختلاف",
  disputedHelp: "در مجموع و تعداد «دادم» و «گرفتم»، ثبت‌های مورد اختلاف حساب نمی‌شوند.",
  empty: "هنوز ثبتی وجود ندارد.",
  noMatches: "هیچ ثبتی مطابق این فیلترها نیست.",
  noCurrent: "ثبت جاری وجود ندارد. ثبت‌های پیشین در تاریخچۀ تصفیه‌شده‌اند.",
  edit: "ویرایش ثبت",
  remove: "حذف ثبت",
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
  settled: "تصفیه شوی",
  settledHistory: "تصفیه شوې تاریخچه",
  disputed: "لانجمن",
  disputedHelp: "لانجمن ثبتونه د ورکړو او اخیستنو په مجموع او شمېر کې نه حسابېږي.",
  empty: "تراوسه ثبت نشته.",
  noMatches: "له دې چاڼونو سره برابر ثبت نشته.",
  noCurrent: "اوسني ثبتونه نشته. پخواني ثبتونه په تصفیه شوې تاریخچه کې دي.",
  edit: "ثبت سمول",
  remove: "ثبت ړنګول",
};
const copies: Record<Lang, Copy> = { en, fa, ps };

function writable(entry: WebEntry) {
  return !entry.read_only && !entry.transfer_id && !entry.hawala_id && entry.disputed_at == null;
}
const datePresets: HistoryDatePreset[] = ["all", "today", "last7", "last30", "month", "custom"];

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
  entries,
  balances,
  actions,
  canAmend,
  canDelete = canAmend,
  onEdit,
  onDelete,
  onDeleted,
  onExport,
  hideTotals,
  peers,
}: {
  ledger: WebLedger;
  entries: readonly WebEntry[];
  balances: readonly CurrencyBalance[];
  // The buttons for a new entry, when they share the bar at the bottom.
  actions?: ReactNode;
  canAmend: boolean;
  canDelete?: boolean;
  onEdit: (entry: WebEntry) => void;
  onDelete: (entry: WebEntry) => void;
  onDeleted?: (saved: boolean) => void;
  onExport?: () => void;
  hideTotals: boolean;
  peers?: TransferPeers;
}) {
  const { lang } = useI18n();
  const c = copies[lang];
  const unsent = useContext(UnsentRows);
  const id = useId();
  const [filters, setFilters] = useState({ ...EMPTY_HISTORY_FILTERS });
  const [settledOpen, setSettledOpen] = useState(false);
  const active = historyFiltersActive(filters);
  const whole = useMemo(() => entries.filter((entry) => !entry.is_deleted), [entries]);
  const media = useMediaHistory(
    ledger.vault_id,
    "private",
    whole.map((entry) => entry.id),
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
  const matches = useMemo(() => filterEntryHistory(entries, filters), [entries, filters]);
  const removable = useMemo(
    () => (canDelete ? whole.filter((row) => writable(row) && row.settled_at == null) : []),
    [whole, canDelete],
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
  const current = matches.filter((entry) => entry.settled_at == null);
  const settled = matches.filter((entry) => entry.settled_at != null);
  const countFormatter = useMemo(() => new Intl.NumberFormat(lang), [lang]);
  const count = (value: number) =>
    (value === 1 ? c.entry : c.entries).replace("{count}", countFormatter.format(value));
  const range = historyDateRange(filters);
  const searchable = whole.length > 0 || active;
  const dates =
    filters.preset === "all"
      ? ""
      : filters.preset === "custom" && range.valid && (filters.from || filters.to)
        ? `${filters.from || "…"} – ${filters.to || "…"}`
        : c[filters.preset];

  useEffect(() => {
    setSettledOpen(active);
  }, [active, filters.query, filters.currency, filters.preset, filters.from, filters.to]);

  const rows = (values: readonly WebEntry[]) =>
    values.map((entry, row) => {
      const date = formatBillDate(entry.created_at, lang, "gregorian");
      const amount = money(minorUnits(String(entry.amount_afn)));
      const amountLabel = `${amount} ${metalUnitLabel(entry.currency)}`;
      const given = entry.type === "debt";
      const pickable = canSelect && removableIDs.has(entry.id);
      const picked = picking && selection.ids.has(entry.id);
      const name = `${given ? c.given : c.received} · ${date} · ${amountLabel}`;
      return (
        <li
          className="entry-history-row"
          key={entry.id}
          data-pick={pickable ? entry.id : undefined}
          data-picked={picked || undefined}
          style={{ "--pick-order": row } as CSSProperties}
        >
          {pickable && !picking && (
            <button
              type="button"
              className="pick-handle"
              tabIndex={-1}
              aria-label={`${selectionCopy[lang].select} · ${name}`}
              onClick={() => selection.start(entry.id)}
            />
          )}
          {pickable && picking && (
            <button
              type="button"
              className="pick-row"
              role="checkbox"
              aria-checked={picked}
              aria-label={name}
              onClick={(event) => selection.toggle(entry.id, event.shiftKey)}
            />
          )}
          <span
            className={`entry-history-direction pick-slot ${given ? "is-given" : "is-received"}`}
            aria-hidden="true"
          >
            <Icon name={given ? "up" : "down"} />
            {pickable && <PickMark />}
          </span>
          <strong className="entry-history-title">{given ? c.given : c.received}</strong>
          <time dateTime={new Date(entry.created_at).toISOString()}>{date}</time>
          <div className="entry-history-note">
            <EntryNote entry={entry} peers={peers} />
            {(entry.settled_at != null || entry.disputed_at != null || unsent.has(entry.id)) && (
              <div className="entry-history-tags">
                {unsent.has(entry.id) && <span>{unsentCopy[lang].notSent}</span>}
                {entry.settled_at != null && <span>{c.settled}</span>}
                {entry.disputed_at != null && <span className="is-disputed">{c.disputed}</span>}
              </div>
            )}
          </div>
          <strong className={`entry-history-amount ${given ? "is-given" : "is-received"}`}>
            <bdi dir="ltr">
              {amount} <small>{metalUnitLabel(entry.currency)}</small>
            </bdi>
          </strong>
          <EntryLeft minor={left.get(entry.id)} />
          <div className="entry-history-tools" inert={picking}>
            {media.button(entry.id)}
            <EditNoteButton entry={entry} />
            {writable(entry) && (canAmend || canDelete) && (
              <div className="entry-history-controls">
                {canAmend && (
                  <button
                    type="button"
                    className="workspace-icon-button"
                    aria-label={`${c.edit} · ${date} · ${amountLabel}`}
                    title={c.edit}
                    onClick={() => onEdit(entry)}
                  >
                    <Icon name="edit" />
                  </button>
                )}
                {canDelete && (
                  <button
                    type="button"
                    className="workspace-icon-button"
                    aria-label={`${c.remove} · ${date} · ${amountLabel}`}
                    title={c.remove}
                    onClick={() => onDelete(entry)}
                  >
                    <Icon name="trash" />
                  </button>
                )}
              </div>
            )}
          </div>
        </li>
      );
    });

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
        {!whole.length ? (
          <p className="entry-history-empty">{c.empty}</p>
        ) : !matches.length ? (
          <p className="entry-history-empty">{range.valid ? c.noMatches : c.dateError}</p>
        ) : (
          <>
            {current.length ? (
              <ul className="entry-history-list" role="list">
                {rows(current)}
              </ul>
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
                  <ul className="entry-history-list" role="list">
                    {rows(settled)}
                  </ul>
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
          ledger={ledger}
          selection={selection}
          entries={removable}
          ready={canDelete}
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
          onSettled={(saved) => onDeleted?.(saved)}
        />
      )}
    </>
  );
}
