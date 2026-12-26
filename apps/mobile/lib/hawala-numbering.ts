import { toAsciiDigits } from "./digits";
import {
  hawalaNumber,
  type HawalaCalendar,
  type HawalaInput,
  type HawalaParty,
  type HawalaRecord,
} from "./hawala-model";
import { toJalali } from "./jalali";

// One rule for a whole kaata says how the next hawala number is made. Whoever
// records the hawala can still type another number.
export type HawalaNumbering = {
  revision: number;
  // What shares a count: each direction, the whole journal, or each direction
  // of each partner account.
  count: "direction" | "book" | "partner";
  // The year or month stands in front of a count that starts again with it.
  restart: "never" | "year" | "month";
  calendar: HawalaCalendar;
  // Zeros fill a shorter number. 0 keeps the length of the one before it.
  digits: number;
  // Written in front exactly as typed, such as "KBL-". A partner has letters
  // of their own instead, taken from the last number with them.
  sent: string;
  received: string;
};
export const HAWALA_PREFIX_MAX = 12;
const HAWALA_DIGITS_MAX = 8;
const HAWALA_NUMBER_MAX = 32;

// Without a saved rule, sent and received hawalas each continue from their
// highest number.
export const usualHawalaNumbering: HawalaNumbering = {
  revision: 0,
  count: "direction",
  restart: "never",
  calendar: "shamsi",
  digits: 0,
  sent: "",
  received: "",
};

// Null means that a hawala number cannot begin like this.
export function hawalaPrefix(text: string) {
  const prefix = toAsciiDigits(text.trim());
  return Array.from(prefix).length <= HAWALA_PREFIX_MAX &&
    /^(?:[\p{L}\p{N}][\p{L}\p{N}._/-]*)?$/u.test(prefix)
    ? prefix
    : null;
}

// Null for a rule from a newer version. The journal still opens then, and
// goes on with the usual numbers.
export function hawalaNumbering(raw: unknown): HawalaNumbering | null {
  const n = raw as HawalaNumbering;
  if (
    !n ||
    !Number.isSafeInteger(n.revision) ||
    n.revision < 0 ||
    !["direction", "book", "partner"].includes(n.count) ||
    !["never", "year", "month"].includes(n.restart) ||
    !["shamsi", "miladi"].includes(n.calendar) ||
    !Number.isInteger(n.digits) ||
    n.digits < 0 ||
    n.digits > HAWALA_DIGITS_MAX ||
    [n.sent, n.received].some((text) => typeof text !== "string" || hawalaPrefix(text) !== text)
  )
    return null;
  const { revision, count, restart, calendar, digits, sent, received } = n;
  return { revision, count, restart, calendar, digits, sent, received };
}

export function isUsualNumbering({ count, restart, digits, sent, received }: HawalaNumbering) {
  return count === "direction" && restart === "never" && !digits && !sent && !received;
}

type Linked = Pick<HawalaParty, "relationship_id">;
type Counted = Pick<HawalaInput, "direction"> & { sender: Linked; recipient: Linked };
export type HawalaToNumber = Counted & Pick<HawalaInput, "occurred_at_ms">;

// The saved account at the other end. It pays out what is sent, and sends
// what is paid out here.
export function hawalaPartner(row: Counted) {
  return (row.direction === "sent" ? row.recipient : row.sender).relationship_id ?? "";
}

function sharesCount(count: HawalaNumbering["count"], a: Counted, b: Counted) {
  if (count === "book") return true;
  return (
    a.direction === b.direction && (count === "direction" || hawalaPartner(a) === hawalaPartner(b))
  );
}

// A slash keeps its place inside Dari and Pashto text. A hyphen between two
// numbers would turn them around there.
function period({ restart, calendar }: HawalaNumbering, at: number) {
  if (restart === "never") return "";
  const day = new Date(at);
  const { jy, jm } =
    calendar === "shamsi" ? toJalali(at) : { jy: day.getFullYear(), jm: day.getMonth() + 1 };
  return jy + "/" + (restart === "month" ? String(jm).padStart(2, "0") + "/" : "");
}

// What the next number in this count begins with. It also tells whether a
// suggestion made for another date, direction or partner still holds.
const front = (rule: HawalaNumbering, hawala: HawalaToNumber) =>
  (rule.count === "partner" ? "" : rule[hawala.direction]) + period(rule, hawala.occurred_at_ms);

export function sameHawalaCount(rule: HawalaNumbering, a: HawalaToNumber, b: HawalaToNumber) {
  return sharesCount(rule.count, a, b) && front(rule, a) === front(rule, b);
}

// Every number a hawala carries or carried on an earlier printed slip, with
// the partner it belongs to in that direction.
const numbersOf = (row: HawalaRecord) =>
  [row, ...(row.previous_numbers ?? [])].map(({ number, direction }) => ({
    number,
    direction,
    sender: row.sender,
    recipient: row.recipient,
  }));

// Where the count goes on after this hawala. Only a number that already
// follows the rule fits. Any other one can still pass on what it has.
function follow(rule: HawalaNumbering, row: HawalaRecord, next: HawalaToNumber) {
  const now = period(rule, next.occurred_at_ms);
  if (rule.count === "partner") {
    const [, own, then = "", digits] = /^(.*?)(\d{4}\/(?:\d\d\/)?)?(\d+)$/.exec(row.number) ?? [];
    if (!digits) return null;
    // A partner's own letters stay, also in a new year.
    if (!now) return { front: own + then, digits, fits: true };
    return { front: own + now, digits: then === now ? digits : "", fits: then === now };
  }
  const start = rule[row.direction] + now;
  const rest = row.number.startsWith(start) ? row.number.slice(start.length) : "";
  if (/^\d+$/.test(rest)) return { front: front(rule, next), digits: rest, fits: true };
  // New letters go on with an unbroken count. A new year or month starts at 1.
  const digits = now ? undefined : /\d+$/.exec(row.number)?.[0];
  return digits ? { front: front(rule, next), digits, fits: false } : null;
}

export function nextHawalaNumber(
  rows: HawalaRecord[],
  rule: HawalaNumbering,
  hawala: HawalaToNumber,
) {
  if (isUsualNumbering(rule)) return hawalaNumber(rows, hawala.direction);
  const used = new Set<string>();
  // The count goes on from the newest hawala, so a typed number starts it
  // over and a slip of the finger doesn't push it up for good.
  let last: (NonNullable<ReturnType<typeof follow>> & { row: HawalaRecord }) | null = null;
  for (const row of rows) {
    for (const old of numbersOf(row)) {
      if (!sharesCount(rule.count, old, hawala)) continue;
      used.add(old.number);
      if (/^\d+$/.test(old.number)) used.add(String(BigInt(old.number)));
    }
    const found = sharesCount(rule.count, row, hawala) ? follow(rule, row, hawala) : null;
    if (
      found &&
      (!last ||
        (found.fits === last.fits
          ? row.occurred_at_ms - last.row.occurred_at_ms || row.revision - last.row.revision
          : Number(found.fits) - Number(last.fits)) > 0)
    )
      last = { ...found, row };
  }
  const start = last?.front ?? front(rule, hawala);
  const width = rule.digits || last?.digits.length || 1;
  for (let n = BigInt(last?.digits || 0) + 1n; ; n++) {
    const number = start + String(n).padStart(width, "0");
    // 58, 0058 and KBL-58 would be taken for the same hawala.
    if (used.has(number) || (rule.restart === "never" && used.has(String(n)))) continue;
    return Array.from(number).length <= HAWALA_NUMBER_MAX ? number : "";
  }
}

// Two devices without internet can hand out the same number. Both slips are
// printed by then, so the journal keeps them and points at them.
export function repeatedHawalaNumbers(rows: HawalaRecord[], rule: HawalaNumbering) {
  const count = rule.count === "partner" ? "partner" : "direction";
  const numbers = new Map<string, HawalaRecord[]>();
  for (const row of rows)
    if (!row.cancelled) numbers.set(row.number, [...(numbers.get(row.number) ?? []), row]);
  const repeated = new Set<string>();
  for (const same of numbers.values())
    for (const row of same)
      if (same.some((other) => other !== row && sharesCount(count, other, row)))
        repeated.add(row.id);
  return repeated;
}

// A number can be used once in each direction, or once with each partner in a
// kaata that counts that way. The server makes the same check, and it lets a
// correction keep the number it already has.
export function hawalaNumberUsed(
  rows: HawalaRecord[],
  rule: HawalaNumbering,
  input: Counted & Pick<HawalaInput, "id" | "number">,
) {
  const count = rule.count === "partner" ? "partner" : "direction";
  const own = rows.find((row) => row.id === input.id);
  if (own && own.number === input.number && sharesCount(count, own, input)) return false;
  return rows.some(
    (row) =>
      row.id !== input.id &&
      numbersOf(row).some((old) => old.number === input.number && sharesCount(count, old, input)),
  );
}
