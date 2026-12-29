import {
  onlyUnusedInvitations,
  type WebEntry,
  type WebLedger,
  type WebPerson,
} from "../../lib/web-ledger";
import type { CSSProperties, KeyboardEvent } from "react";
import { minorUnits, type PersonBalanceMap } from "../../lib/web-balances";
import { formatBillDate, localDigits } from "../../lib/customer-dates";
import { missingHawalaDescription } from "../../lib/web-hawala-notes";
import { normalizeWebCustomerNumber } from "../../lib/web-customer-numbers";
import type { Lang } from "../../lib/i18n";
import { quotePair, quoteUnit } from "./exchange-quote";
export { balanceMap, minorUnits, type PersonBalanceMap } from "../../lib/web-balances";

export type BalanceFilter = "all" | "collect" | "pay" | "settled";
export type PeopleSort = "recent" | "name_asc" | "name_desc" | "oldest";
export type CurrencyBalance = { currency: string; balance: bigint };
export type CurrencyTotal = { currency: string; collect: bigint; pay: bigint };

export function sharingBadge(person: WebPerson) {
  if (person.read_only_reason !== "shared_tab") return null;
  const tabs = person.shared?.tabs;
  if (!tabs?.length) return "shared";
  const open = tabs.filter((tab) => tab.closed_at_ms == null);
  if (open.length && open.every((tab) => tab.role === "a" && tab.unjoined_invitation))
    return "invited";
  if (!open.length && tabs.every((tab) => tab.role === "a" && tab.unjoined_invitation)) return null;
  return "shared";
}

export function asciiDigits(value: string): string {
  return value.replace(/[۰-۹٠-٩]/g, (digit) =>
    String(digit.charCodeAt(0) - (digit >= "۰" ? 0x06f0 : 0x0660)),
  );
}

/** A number while somebody types it, also with the digits and the point of a Persian keyboard. */
export const numberText = (text: string) => asciiDigits(text).replaceAll("٫", ".");

/** For the fields of a list inside a form: Enter ends the one that was typed, not the form. */
export function endField(event: Pick<KeyboardEvent<HTMLElement>, "key" | "target" | "preventDefault">) {
  if (event.key === "Enter" && (event.target as Element).tagName === "INPUT") event.preventDefault();
}

/** Tells the stylesheet how long a number is, for a field that grows with it. */
export const fieldDigits = (value: string) => ({ "--digits": value.length }) as CSSProperties;

export function amountInput(value: string): string | null {
  let normalized = asciiDigits(value).replace(/٫/g, ".").trim();
  if (/^\d*,\d{0,2}$/.test(normalized)) normalized = normalized.replace(",", ".");
  if (/^\.\d{1,2}$/.test(normalized)) normalized = `0${normalized}`;
  if (normalized.endsWith(".")) normalized = normalized.slice(0, -1);
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const minor = minorUnits(normalized);
  if (minor <= 0n || minor > 999_999_999_999n) return null;
  return `${minor / 100n}${minor % 100n ? `.${String(minor % 100n).padStart(2, "0")}` : ""}`;
}

export function money(value: bigint): string {
  const magnitude = value < 0n ? -value : value;
  const whole = String(magnitude / 100n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${whole}${magnitude % 100n ? `.${String(magnitude % 100n).padStart(2, "0")}` : ""}`;
}

// The way people quote a rate: what one unit of the dearer money buys, and
// what 1,000 PKR are in afghanis. Only for reading. The two amounts are what
// gets saved.
export function quoteRate(from: string, sent: number, to: string, received: number): string {
  if (!(sent > 0 && received > 0)) return "";
  const pair = [from, to].includes("AFN")
    ? quotePair(from, to)
    : { unit: received >= sent ? from : to, count: 1, other: received >= sent ? to : from };
  const exact = (pair.unit === from ? received / sent : sent / received) * pair.count;
  const rate = Math.round(exact * 1e4) / 1e4;
  return `${quoteUnit(pair)} ${Math.abs(rate - exact) < 1e-9 ? "=" : "≈"} ${rate.toLocaleString("en-US", { maximumFractionDigits: 4 })} ${pair.other}`;
}

function currencyOrder(a: string, b: string, fallback: string): number {
  return a === b ? 0 : a === fallback ? -1 : b === fallback ? 1 : a.localeCompare(b);
}

export function personBalances(
  balances: PersonBalanceMap,
  relationshipID: string,
  fallback: string,
): CurrencyBalance[] {
  const currencies = balances.get(relationshipID);
  if (!currencies?.size) return [{ currency: fallback, balance: 0n }];
  return [...currencies]
    .map(([currency, balance]) => ({ currency, balance }))
    .sort((a, b) => currencyOrder(a.currency, b.currency, fallback));
}

const nameCollators = new Map<string, Intl.Collator>();

/** Match mobile's locale-aware names, including numbers typed in Dari/Arabic. */
function compareNames(a: string, b: string, locale: string): number {
  let collator = nameCollators.get(locale);
  if (!collator) {
    collator = new Intl.Collator(locale, { sensitivity: "base" });
    nameCollators.set(locale, collator);
  }
  const left = asciiDigits(a).match(/\d+|\D+/g) ?? [];
  const right = asciiDigits(b).match(/\d+|\D+/g) ?? [];
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    let order: number;
    if (/^\d/.test(left[i]) && /^\d/.test(right[i])) {
      const x = left[i].replace(/^0+(?=\d)/, "");
      const y = right[i].replace(/^0+(?=\d)/, "");
      order = x.length - y.length || (x < y ? -1 : x > y ? 1 : 0);
    } else {
      order = collator.compare(left[i], right[i]);
    }
    if (order) return order;
  }
  return left.length - right.length || collator.compare(a, b);
}

/** Shops write their own numbers into names: "25" finds "Ahmad 25" first, then
 * "Ahmad 125". From three digits on, phone numbers count too, however the
 * country code is written. Null when the search isn't a number. */
function numberSearch(needle: string, showNumbers: boolean): ((person: WebPerson) => number) | null {
  if (!/^[\d\s+().-]*\d[\d\s+().-]*$/.test(needle)) return null;
  const customerNumber = showNumbers && normalizeWebCustomerNumber(needle);
  const typed = needle.replace(/\D/g, "");
  const local = typed.replace(/^0+/, "");
  return (person) => {
    if (customerNumber && customerNumber === person.customer_number) return 4;
    const numbers: string[] = asciiDigits(person.name).match(/\d+/g) ?? [];
    if (numbers.includes(typed)) return 3;
    if (numbers.some((number) => number.includes(typed))) return 2;
    // "12 45" and "10-25" can stand in a name just like that.
    if (asciiDigits(person.name).includes(needle)) return 2;
    const phone = person.phone_e164?.replace(/\D/g, "") ?? "";
    return typed.length > 2 &&
      (phone.includes(typed) || (local.length > 2 && phone.includes(local)))
      ? 1
      : 0;
  };
}

export function peopleInView(
  people: readonly WebPerson[],
  balances: PersonBalanceMap,
  query: string,
  filter: BalanceFilter,
  locale = "en",
  options: {
    archived?: boolean;
    showNumbers?: boolean;
    prefer?: (person: WebPerson) => boolean;
    group?: string | null;
    sort?: PeopleSort;
    hiddenSettledIds?: ReadonlySet<string>;
    keepSettledIds?: ReadonlySet<string>;
  } = {},
): WebPerson[] {
  const inSettledList = (person: WebPerson) =>
    person.is_settled === true && !options.keepSettledIds?.has(person.relationship_id);
  let needle = asciiDigits(query).trim().toLocaleLowerCase(locale);
  const rank = numberSearch(needle, options.showNumbers !== false);
  const inThisList = (person: WebPerson) => (person.archived_at != null) === !!options.archived;
  // One or two digits can also be the start of a phone number. With no such
  // name in this list, the list stays as it is.
  if (rank && needle.replace(/\D/g, "").length < 3 && !people.some((p) => inThisList(p) && rank(p)))
    needle = "";
  return people
    .filter((person) => {
      if (!inThisList(person)) return false;
      if (!needle && !options.archived && inSettledList(person) &&
        options.hiddenSettledIds?.has(person.relationship_id)) return false;
      if (options.group === null && person.group_ids?.length) return false;
      if (typeof options.group === "string" && !person.group_ids?.includes(options.group))
        return false;
      if (
        needle &&
        (rank
          ? !rank(person)
          : !asciiDigits(`${person.name} ${person.phone_e164 ?? ""}`)
              .toLocaleLowerCase(locale)
              .includes(needle))
      )
        return false;
      if (filter === "all") return true;
      if (person.read_only_reason === "shared_tab" && !person.shared) return false;
      const values = [...(balances.get(person.relationship_id)?.values() ?? [])];
      return filter === "collect"
        ? values.some((balance) => balance > 0n)
        : filter === "pay"
          ? values.some((balance) => balance < 0n)
          : values.every((balance) => balance === 0n);
    })
    .sort((a, b) => {
      const number = rank ? rank(b) - rank(a) : 0;
      if (number) return number;
      if (options.prefer) {
        const preferred = Number(options.prefer(b)) - Number(options.prefer(a));
        if (preferred) return preferred;
      }
      const activity =
        (b.last_entry_at ?? b.created_at ?? 0) - (a.last_entry_at ?? a.created_at ?? 0);
      const names = () => compareNames(a.name, b.name, locale);
      const identity = () =>
        a.user_id.localeCompare(b.user_id) || a.relationship_id.localeCompare(b.relationship_id);
      if (options.archived)
        return (b.archived_at ?? 0) - (a.archived_at ?? 0) || names() || identity();
      if (options.sort === "name_asc") return names() || identity();
      if (options.sort === "name_desc") return -names() || identity();
      if (options.sort === "oldest") return -activity || names() || identity();
      return (
        Number(inSettledList(a)) - Number(inSettledList(b)) ||
        activity ||
        names() ||
        identity()
      );
    });
}

export function totals(
  people: readonly WebPerson[],
  balances: PersonBalanceMap,
  fallback: string,
): CurrencyTotal[] {
  const currencies = new Map<string, CurrencyTotal>();
  for (const person of people) {
    if (person.archived_at != null || (person.read_only_reason === "shared_tab" && !person.shared))
      continue;
    for (const [currency, value] of balances.get(person.relationship_id) ?? []) {
      const row = currencies.get(currency) ?? { currency, collect: 0n, pay: 0n };
      if (value > 0n) row.collect += value;
      else row.pay -= value;
      currencies.set(currency, row);
    }
  }
  const active = [...currencies.values()].filter((row) => row.collect !== 0n || row.pay !== 0n);
  return active.length
    ? active.sort((a, b) => currencyOrder(a.currency, b.currency, fallback))
    : [{ currency: fallback, collect: 0n, pay: 0n }];
}

export function ledgerCurrencies(ledger: WebLedger): string[] {
  return [
    ...new Set(
      [
        ledger.default_entry_currency,
        ...ledger.enabled_currencies,
        ...ledger.entries.map((entry) => entry.currency),
        ...ledger.people.flatMap(
          (person) => person.shared?.balances.map((row) => row.currency) ?? [],
        ),
      ].filter(Boolean),
    ),
  ];
}

/** Pick only when opening a new draft; later user choices remain explicit. */
export function defaultPersonEntryCurrency(
  ledger: Pick<WebLedger, "entries" | "enabled_currencies" | "default_entry_currency">,
  person: Pick<WebPerson, "relationship_id" | "default_entry_currency">,
): string {
  const fallback = ledger.default_entry_currency;
  const override = person.default_entry_currency;
  if (override !== null)
    return /^[A-Z]{3}$/.test(override) && ledger.enabled_currencies.includes(override)
      ? override
      : fallback;
  const recorded = [
    ...new Set(
      ledger.entries
        .filter(
          (entry) =>
            entry.relationship_id === person.relationship_id &&
            !entry.is_deleted &&
            /^[A-Z]{3}$/.test(entry.currency),
        )
        .map((entry) => entry.currency),
    ),
  ];
  return recorded.length === 1 && ledger.enabled_currencies.includes(recorded[0])
    ? recorded[0]
    : fallback;
}

export function localDateValue(ms = Date.now()): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function localTimeValue(ms = Date.now()): string {
  const date = new Date(ms);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** The day and time of an event. A browser's own Dari has the Iranian months
 *  and calendar, and it has no Pashto at all. */
export function eventTime(ms: number, lang: Lang): string {
  const date = formatBillDate(ms, lang, "gregorian");
  return `${date}${lang === "en" ? ", " : "، "}${localDigits(localTimeValue(ms), lang)}`;
}

export function entryDate(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const timestamp = new Date(`${value}T12:00:00`).getTime();
  if (
    !Number.isFinite(timestamp) ||
    timestamp < 0 ||
    localDateValue(timestamp) !== value ||
    value > localDateValue()
  )
    return null;
  return timestamp;
}

/** Stable across retries; today's new entries must stay after today's settlement. */
export function entryTimestamp(
  value: string,
  openedAt: number,
  original?: number,
  time?: string,
): number | null {
  const date = entryDate(value);
  if (date === null) return null;
  if (time !== undefined) {
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
    const initial = original ?? openedAt;
    if (value === localDateValue(initial) && time === localTimeValue(initial)) return initial;
    const timestamp = new Date(`${value}T${time}:00`).getTime();
    // A nonexistent local DST time must not silently move the tally's date.
    return Number.isFinite(timestamp) &&
      timestamp <= Date.now() &&
      localDateValue(timestamp) === value &&
      localTimeValue(timestamp) === time
      ? timestamp
      : null;
  }
  if (original !== undefined && value === localDateValue(original)) return original;
  return value === localDateValue(openedAt) ? openedAt : date;
}

export function csvCell(value: unknown): string {
  let text = String(value ?? "");
  // A CSV opened in Excel must treat names/notes as text, never formulas.
  if (/^[\s]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** A number that Kaata wrote itself. Unlike a name it can start with a minus, and a table
 *  still counts with it. */
export function csvNumber(value: string): string {
  return /^-?\d+(\.\d+)?$/.test(value) ? `"${value}"` : csvCell(value);
}

const statementCopy = {
  en: {
    columns: ["Person", "Date", "Type", "Amount", "Currency", "Note", "Status"],
    gave: "I gave",
    received: "I received",
    current: "Current",
    settled: "Settled",
    disputed: "Disputed",
  },
  fa: {
    columns: ["شخص", "تاریخ", "نوع", "مبلغ", "واحد پول", "یادداشت", "وضعیت"],
    gave: "دادم",
    received: "گرفتم",
    current: "جاری",
    settled: "تصفیه‌شده",
    disputed: "مورد اختلاف",
  },
  ps: {
    columns: ["شخص", "نېټه", "ډول", "اندازه", "اسعار", "یادښت", "حالت"],
    gave: "ورکړل",
    received: "واخیستل",
    current: "اوسنی",
    settled: "تصفیه شوی",
    disputed: "لانجمن",
  },
};

export function statementEntryNote(entry: WebEntry, locale: Lang, includeHawalaDetails: boolean) {
  const description = includeHawalaDetails ? missingHawalaDescription(entry, locale) : null;
  return description ? [description, entry.note].filter(Boolean).join("\n") : entry.note;
}

/** Full private history retains disputed rows, explicitly marked so they
 * cannot be mistaken for amounts included in the current balance. */
export function statementCSV(
  person: WebPerson,
  entries: WebEntry[],
  locale: Lang = "en",
  includeHawalaDetails = false,
): string {
  if (person.read_only_reason === "shared_tab" && !onlyUnusedInvitations(person))
    throw new Error("Shared statements are available in the mobile app");
  const copy = statementCopy[locale];
  const rows: unknown[][] = [copy.columns];
  for (const entry of entries
    .filter((row) => row.relationship_id === person.relationship_id && !row.is_deleted)
    .sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id))) {
    rows.push([
      person.name,
      localDateValue(entry.created_at),
      entry.type === "debt" ? copy.gave : copy.received,
      entry.amount_afn,
      entry.currency,
      statementEntryNote(entry, locale, includeHawalaDetails),
      entry.disputed_at != null
        ? copy.disputed
        : entry.settled_at != null
          ? copy.settled
          : copy.current,
    ]);
  }
  return "\ufeff" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}
