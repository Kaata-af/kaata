import type { Lang } from "../../lib/i18n";
import {
  filterHawalas,
  datePresetRange,
  hawalaAmounts,
  hawalaCashDeltas,
  hawalaCommissionCopy,
  hawalaCopy,
  hawalaMethod,
  mergeHawalaHeads,
  normalizeHawalaText,
  hawalaTotals,
  type HawalaCalendar,
  type HawalaRecord,
} from "../../lib/mobile-domain";
import type { hawalaOwnWords } from "../../lib/web-hawala-notes";
import type { OutboxItem } from "../../lib/web-outbox";
import { csvCell, localDateValue, money } from "./model";

/** A hawala, and what is known about it while the server does not have it. */
export type JournalRow = HawalaRecord & {
  unsent?: Pick<OutboxItem, "id" | "state" | "reason" | "deferred">;
};

/** Whether it counts in balances and cash now. A slip is only for these. */
export const hawalaCounts = (row: JournalRow) =>
  !row.cancelled && row.unsent?.state !== "refused" && !row.unsent?.deferred;

/** The journal with this browser's own work, newest first as in the journal. */
export function withUnsentHawalas(
  rows: HawalaRecord[],
  items: readonly OutboxItem[],
  vaultID: string,
): JournalRow[] {
  const confirmed: HawalaRecord[] = [];
  const own = new Map<string, OutboxItem>();
  for (const item of items) {
    if (item.vault !== vaultID || item.op.action !== "hawala") continue;
    if (item.record) confirmed.push(item.record);
    else own.set(item.op.input.id, item);
  }
  const saved = confirmed.length ? mergeJournalRows(rows, confirmed) : rows;
  // The journal can have it already, although its answer was lost.
  for (const row of saved) own.delete(row.id);
  if (!own.size) return saved;
  let revision = saved[0]?.revision ?? 0;
  const unsent: JournalRow[] = [];
  for (const { id, op, hawala, state, reason, deferred } of own.values()) {
    if (op.action !== "hawala") continue;
    const input = hawala ?? op.input;
    revision++;
    unsent.unshift({
      ...input,
      revision,
      ...(state === "sent" ? {} : { unsent: { id, state, reason, deferred } }),
    });
  }
  return [...unsent, ...saved];
}

export type JournalFilters = {
  query: string;
  direction: "all" | HawalaRecord["direction"];
  method: "all" | ReturnType<typeof hawalaMethod>;
  calendar?: HawalaCalendar;
  currency: string;
  period: "all" | "today" | "month" | "custom";
  from: string;
  to: string;
  order: "recent" | "oldest" | "number";
};
export const allHawalas: JournalFilters = {
  query: "",
  direction: "all",
  calendar: undefined,
  method: "all",
  currency: "",
  period: "all",
  from: "",
  to: "",
  order: "recent",
};

// Native date fields can report out-of-range years while a user is typing.
// Keep those out of the secondary calendar's conversion and date comparisons.
export function validHawalaDay(value: string, today: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    value >= "1970-01-01" &&
    value <= today &&
    localDateValue(new Date(value + "T12:00:00").getTime()) === value
  );
}

// Incoming pages may overlap an already confirmed local write or include a
// second revision of a record fetched earlier in the same paged download.
export function mergeJournalRows(previous: HawalaRecord[], incoming: HawalaRecord[]) {
  return mergeHawalaHeads(previous, incoming).sort((a, b) => b.revision - a.revision);
}

// A route is a view over the original records. Keep both endpoint spellings
// and each record's direction. A display label must never become an account ID.
export function routeKey(row: HawalaRecord) {
  const endpoints = [row.origin, row.destination].map(normalizeHawalaText);
  return JSON.stringify(endpoints.sort());
}

export function routeTitle(row: HawalaRecord) {
  if (!row.origin) return row.destination;
  return row.direction === "received"
    ? row.destination + " ↔ " + row.origin
    : row.origin + " ↔ " + row.destination;
}

// What the shopkeeper wrote in the accounts, keyed by hawala. A middleman often
// remembers only the person the money was finally for.
type OwnWords = ReturnType<typeof hawalaOwnWords>;

function searchHawalas(
  rows: JournalRow[],
  { query, direction }: Pick<JournalFilters, "query" | "direction">,
  notes?: OwnWords,
) {
  const found = new Set(filterHawalas(rows, query, "", direction));
  const words = normalizeHawalaText(query).split(" ").filter(Boolean);
  if (!notes?.size || !words.length) return [...found];
  return rows.filter((row) => {
    if (found.has(row)) return true;
    const own = notes.get(row.id);
    if (!own || (direction !== "all" && row.direction !== direction)) return false;
    const text = normalizeHawalaText([...own.values()].join(" "));
    return words.every(
      (word) => text.includes(word) || filterHawalas([row], word, "", "all").length > 0,
    );
  });
}

type RouteGroup = { key: string; latest: JournalRow; count: number };
const byDate = (a: HawalaRecord, b: HawalaRecord) =>
  b.occurred_at_ms - a.occurred_at_ms || b.revision - a.revision;
const numberOrder = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export function journalView(
  rows: JournalRow[],
  filters: JournalFilters,
  selected: string,
  today: string,
  notes?: OwnWords,
) {
  const { method, currency, period, from, to, order } = filters;
  const invalid =
    period === "custom" &&
    (!validHawalaDay(from, today) || !validHawalaDay(to, today) || from > to);
  const month =
    period === "month"
      ? datePresetRange(
          "month",
          new Date(today + "T12:00:00").getTime(),
          filters.calendar === "shamsi" ? "jalali" : "gregorian",
        )
      : null;
  const groups = new Map<string, RouteGroup>();
  const visible: JournalRow[] = [];
  let count = 0;
  for (const row of invalid ? [] : searchHawalas(rows, filters, notes)) {
    if (method !== "all" && hawalaMethod(row) !== method) continue;
    if (currency && currency !== row.currency) continue;
    if (period !== "all") {
      const date = localDateValue(row.occurred_at_ms);
      if (period === "today" && date !== today) continue;
      if (month && (row.occurred_at_ms < month.start || row.occurred_at_ms >= month.end)) continue;
      if (period === "custom" && (date < from || date > to)) continue;
    }
    const key = routeKey(row);
    const group = groups.get(key) ?? { key, latest: row, count: 0 };
    if (byDate(row, group.latest) < 0) group.latest = row;
    group.count++;
    groups.set(key, group);
    count++;
    if (!selected || key === selected) visible.push(row);
  }
  // Keep a zero-result route selectable, so a search can be widened explicitly.
  if (selected && !groups.has(selected)) {
    const row = rows.find((candidate) => routeKey(candidate) === selected);
    if (row) groups.set(selected, { key: selected, latest: row, count: 0 });
  }
  const routes = [...groups.values()].sort((a, b) => byDate(a.latest, b.latest));
  visible.sort((a, b) => {
    if (order === "number") return numberOrder.compare(b.number, a.number) || byDate(a, b);
    return order === "oldest" ? byDate(b, a) : byDate(a, b);
  });
  return { invalid, routes, count, visible, totals: hawalaTotals(visible.filter(hawalaCounts)) };
}

// Both the cash report and CSV use the actual cash legs. A commission can
// be on a ledger side of a mixed settlement, so never add it again to cash.
function reportAmounts(row: HawalaRecord) {
  const [cash] = hawalaCashDeltas(null, row);
  const amounts = hawalaAmounts(row);
  return {
    cashIn: BigInt(cash?.cash_in ?? 0),
    cashOut: BigInt(cash?.cash_out ?? 0),
    commission: BigInt(amounts.commission),
    collect: BigInt(amounts.sender),
    pay: BigInt(amounts.recipient),
  };
}

export function commissionMethod(row: HawalaRecord, lang: Lang) {
  const fee = hawalaCommissionCopy[lang];
  if (!row.commission_payer) return "";
  return row.commission_payer === "recipient" ? fee.deducted : fee.separate;
}

// Keep both cash legs separate from transaction income and expense.
export function daybookHawalaCash(rows: JournalRow[], filters: JournalFilters, today: string) {
  const active = rows.filter((r) => hawalaCounts(r) && hawalaMethod(r) !== "ledger");
  const { invalid, visible } = journalView(active, filters, "", today);
  const totals = new Map<
    string,
    { currency: string; cashIn: bigint; cashOut: bigint; commission: bigint }
  >();
  const movements = visible.map((row) => {
    const { cashIn, cashOut, commission } = reportAmounts(row);
    const total = totals.get(row.currency) ?? {
      currency: row.currency,
      cashIn: 0n,
      cashOut: 0n,
      commission: 0n,
    };
    total.cashIn += cashIn;
    total.cashOut += cashOut;
    total.commission += commission;
    totals.set(row.currency, total);
    return { row, cashIn, cashOut, commission };
  });
  return {
    movements,
    invalid,
    totals: [...totals.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
    currencies: [...new Set(active.map((r) => r.currency))].sort(),
  };
}

// Reuse a real trip in the requested direction, never an alphabetized label.
// A destination-only record has no second endpoint to infer.
export function routeForDraft(
  rows: HawalaRecord[],
  key: string,
  direction: HawalaRecord["direction"],
) {
  if (!key) return;
  let latest: HawalaRecord | undefined;
  for (const row of rows) {
    if (row.cancelled) continue;
    if (routeKey(row) !== key) continue;
    latest ??= row;
    if (row.direction === direction) return { origin: row.origin, destination: row.destination };
  }
  if (!latest) return;
  return latest.origin
    ? { origin: latest.destination, destination: latest.origin }
    : { origin: "", destination: latest.destination };
}

// Spreadsheets would read 0058 as 58 and 2026/05/0012 as a day in May. Written
// as a formula that is only text, a number stays as it is on the slip.
const numberCell = (number: string) =>
  /^(?:0\d|\d+\D)/.test(number) ? `"=""${number}"""` : csvCell(number);

// Export only the visible transfer fields. Contacts, fathers' names and
// private relationship references stay in the permission-scoped journal.
export function journalCSV(rows: JournalRow[], lang: Lang) {
  const t = hawalaCopy[lang];
  const fee = hawalaCommissionCopy[lang];
  const decimal = (amount: bigint) => money(amount).replaceAll(",", "");
  const data = [
    [
      t.number,
      t.date,
      t.direction,
      t.sender,
      t.recipient,
      t.origin,
      t.destination,
      t.district,
      t.amount,
      t.currency,
      fee.commission,
      fee.mode,
      fee.collect,
      fee.pay,
      t.cashIn,
      t.cashOut,
    ],
  ];
  for (const row of rows) {
    if (!hawalaCounts(row)) continue;
    const { commission, collect, pay, cashIn, cashOut } = reportAmounts(row);
    data.push([
      row.number,
      localDateValue(row.occurred_at_ms),
      t[row.direction],
      row.sender.name,
      row.recipient.name,
      row.origin,
      row.destination,
      row.district,
      decimal(BigInt(row.amount_minor)),
      row.currency,
      decimal(commission),
      commissionMethod(row, lang),
      decimal(collect),
      decimal(pay),
      decimal(cashIn),
      decimal(cashOut),
    ]);
  }
  const lines = data.map(([number, ...row]) => [numberCell(number), ...row.map(csvCell)].join(","));
  return "\ufeff" + lines.join("\r\n");
}
