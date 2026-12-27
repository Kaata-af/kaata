// The thinking of the form that changes a tally, without a screen: what differs,
// what a correction comes to, what stands above Save, and how much room there is.
// Every sum is in hundredths (lib/money.ts). A balance is only read from the
// account and moved by the tally that changes; it is never worked out anew.
import { evaluateCalculation } from "./calculator";
import { calculatorDraft, selectCalculation, type CalculatorDraft } from "./calculator-input";
import { balanceContribution } from "./export/shared-record";
import { formatMinorAmount, toMinorUnits } from "./money";
import {
  balanceText,
  moneyOf,
  sideOf,
  type EntryFacts,
  type Money,
  type RecordText,
  type Side,
} from "./record-view";
import type { Entry, EntryType } from "./types";

/**
 * "edit": change it where it stands. "again": write it new, and the old one goes
 * if it still counts. "correction": a new tally that makes up the difference.
 * "request": the other side has to say yes.
 */
export type FormMode = "edit" | "again" | "correction" | "request";

export function formMode(value: unknown): FormMode {
  return value === "again" || value === "correction" || value === "request" ? value : "edit";
}

export type TallyFields = {
  personId: string;
  personName: string;
  /** As it was typed: "5000", or "5000+200". */
  amount: string;
  currency: string;
  side: Side;
  /** Epoch ms. */
  date: number;
  note: string;
  bill: string;
};

/** The fields of a saved tally. In a shared account the note is one text, and a
 *  correction of its own gets a note of its own. */
export function fieldsOf(
  entry: Entry,
  person: { id: string; name: string },
  note: { text: string; bill: string },
): TallyFields {
  const { minor, currency } = moneyOf(entry);
  return {
    personId: person.id,
    personName: person.name,
    amount: plainAmount(minor),
    currency,
    side: sideOf(entry),
    date: entry.created_at,
    note: note.text,
    bill: note.bill,
  };
}

/** The fields of a form that was begun, as they were kept on this phone. */
export function keptFields(value: unknown): TallyFields | null {
  if (!value || typeof value !== "object") return null;
  const { side, date, ...words } = value as Partial<TallyFields>;
  const { personId, personName, amount, currency, note, bill } = words;
  const texts = [personId, personName, amount, currency, note, bill];
  if (!texts.every((text) => typeof text === "string") || !personId || !currency) return null;
  if ((side !== "gave" && side !== "received") || !Number.isFinite(date)) return null;
  return value as TallyFields;
}

/** The stored tally is different now. What was typed stays, the rest follows it. */
export function rebase(now: TallyFields, before: TallyFields, stored: TallyFields): TallyFields {
  const changed = changedFields(now, before);
  return {
    ...(changed.customer
      ? { personId: now.personId, personName: now.personName }
      : { personId: stored.personId, personName: stored.personName }),
    ...(changed.amount
      ? { amount: now.amount, currency: now.currency }
      : { amount: stored.amount, currency: stored.currency }),
    side: changed.side ? now.side : stored.side,
    date: changed.date ? now.date : stored.date,
    ...(changed.note
      ? { note: now.note, bill: now.bill }
      : { note: stored.note, bill: stored.bill }),
  };
}

export const typeOf = (side: Side): EntryType => (side === "gave" ? "debt" : "payment");
export const signedMinor = (minor: number, side: Side): number =>
  side === "gave" ? minor : -minor;

/** "5000" or "5000.5", the way the keypad writes it. */
export function plainAmount(minor: number): string {
  const text = formatMinorAmount(Math.abs(minor)).replace(/,/g, "");
  return text.replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}

// ─── The amount ─────────────────────────────────────────────────────────────

export type AmountProblem =
  | "invalid_expression"
  | "division_by_zero"
  | "too_complex"
  | "overflow"
  | "amount_too_large"
  | "non_positive"
  | "incomplete"
  | "empty";

export type TypedAmount = {
  /** Hundredths, or null while it is no amount. 0 comes with the problem "non_positive". */
  minor: number | null;
  problem: AmountProblem | null;
  /** What counts when the field shows something else: the result of a sum, or the
   *  number without its third decimal. */
  result: string | null;
  rounded: boolean;
};

export function typedAmount(expression: string): TypedAmount {
  const result = evaluateCalculation(expression);
  if (result.status !== "valid")
    return {
      minor: null,
      problem:
        result.status === "error"
          ? result.code
          : result.normalizedExpression === ""
            ? "empty"
            : "incomplete",
      result: null,
      rounded: false,
    };
  return {
    // The calculator gives no amount for 0. In a correction 0 is one: nothing at all.
    minor: result.amountMinor ?? (Number(result.value) === 0 ? 0 : null),
    problem: result.applyError,
    result:
      result.rounded || !/^[\d.]*$/.test(result.normalizedExpression)
        ? grouped(result.display).text
        : null,
    rounded: result.rounded,
  };
}

const signs: Record<string, string> = { "*": "×", "/": "÷", "-": "−" };

/** The digits in groups, the signs as on the keys. After "=" it is the result. */
export function shownAmount(draft: CalculatorDraft): {
  text: string;
  selection: { start: number; end: number };
} {
  const source = answerOf(draft);
  if (source !== draft.expression) {
    const { text } = grouped(source);
    return { text, selection: { start: text.length, end: text.length } };
  }
  const { text, places } = grouped(source);
  return {
    text,
    selection: { start: places[draft.selection.start], end: places[draft.selection.end] },
  };
}

function answerOf(draft: CalculatorDraft): string {
  if (!draft.evaluated) return draft.expression;
  const result = evaluateCalculation(draft.expression);
  return result.status === "valid" ? result.display : draft.expression;
}

function grouped(source: string): { text: string; places: number[] } {
  let text = "";
  const places: number[] = [];
  for (let at = 0; at < source.length;) {
    const number = /^\d+(?:\.\d*)?/.exec(source.slice(at))?.[0];
    if (!number) {
      places[at] = text.length;
      text += signs[source[at]] ?? source[at];
      at++;
      continue;
    }
    const whole = number.indexOf(".") < 0 ? number.length : number.indexOf(".");
    for (let digit = 0; digit < number.length; digit++) {
      if (digit > 0 && digit < whole && (whole - digit) % 3 === 0) text += ",";
      places[at + digit] = text.length;
      text += number[digit];
    }
    at += number.length;
  }
  places[source.length] = text.length;
  return { text, places };
}

/** The cursor was put somewhere in the shown text. */
export function selectShown(draft: CalculatorDraft, start: number, end: number): CalculatorDraft {
  const source = answerOf(draft);
  const { places } = grouped(source);
  // The first digit whose place is not before the finger. A group's comma belongs
  // to the digit behind it.
  const back = (shown: number) => {
    const found = places.findIndex((place) => place >= shown);
    return found < 0 ? source.length : found;
  };
  return selectCalculation(
    source === draft.expression ? draft : calculatorDraft(source),
    back(start),
    back(end),
  );
}

/** Something was typed or pasted into the field itself (a keyboard, a paste). */
export function typedInto(shown: string, raw: string): CalculatorDraft {
  return calculatorDraft(shown.includes(",") ? raw.replace(/,/g, "") : raw);
}

/** Long numbers get smaller, so that all of it can be read on a small phone. */
export function amountSize(text: string, width: number, fontScale: number): number {
  // One character of the number font is 0.6 of its size wide.
  const fits = width / (Math.max(1, text.length + 1) * 0.6 * Math.max(1, fontScale));
  return Math.max(17, Math.min(28, Math.floor(fits)));
}

// ─── What differs ───────────────────────────────────────────────────────────

export type Changed = {
  customer: boolean;
  amount: boolean;
  side: boolean;
  date: boolean;
  note: boolean;
  any: boolean;
};

export function changedFields(now: TallyFields, before: TallyFields): Changed {
  const amount =
    now.currency !== before.currency ||
    typedAmount(now.amount).minor !== typedAmount(before.amount).minor;
  const customer = now.personId !== before.personId;
  const side = now.side !== before.side;
  const date = now.date !== before.date;
  const note = now.note !== before.note || now.bill !== before.bill;
  return { customer, amount, side, date, note, any: customer || amount || side || date || note };
}

/** What the amount should have been. Empty and 0 both mean: nothing at all. */
export function shouldBe(typed: TypedAmount): number | null {
  if (typed.problem === null) return typed.minor;
  return typed.problem === "empty" || (typed.problem === "non_positive" && typed.minor === 0)
    ? 0
    : null;
}

/**
 * The one tally that turns what was written into what it should have been. Both in
 * hundredths. Nothing at all takes the whole amount back; the wrong side needs both
 * amounts together. null: it was right.
 */
export function correctionOf(
  written: { minor: number; side: Side },
  should: { minor: number; side: Side },
): { minor: number; side: Side } | null {
  const difference =
    signedMinor(should.minor, should.side) - signedMinor(written.minor, written.side);
  if (difference === 0) return null;
  return { minor: Math.abs(difference), side: difference > 0 ? "gave" : "received" };
}

// ─── The line above Save ────────────────────────────────────────────────────

/** Signed hundredths per currency, as the customer's page shows them. */
export type Balances = Readonly<Record<string, number>>;

/**
 * The balance on the page after saving, or null if it can't be said.
 * `oldGoes`: the tally that is replaced leaves the balance.
 * `counts`: the new one counts right away; a shared one that waits for a yes doesn't.
 */
export function balanceAfter({
  balances,
  entry,
  oldGoes,
  counts,
  moved,
  next,
}: {
  balances: Balances | null;
  entry: Entry;
  oldGoes: boolean;
  counts: boolean;
  moved: boolean;
  next: Money & { side: Side };
}): Money | null {
  if (!balances) return null;
  const oldCurrency = entry.currency ?? "";
  const old = oldGoes ? toMinorUnits(balanceContribution(entry)) : 0;
  const currency = moved ? oldCurrency : next.currency;
  const now = balances[currency];
  // A currency without tallies stands at nothing. The tally's own one is known.
  if (now === undefined && currency === oldCurrency) return null;
  const minor =
    (now ?? 0) -
    (currency === oldCurrency ? old : 0) +
    (moved || !counts ? 0 : signedMinor(next.minor, next.side));
  return Number.isSafeInteger(minor) ? { minor, currency } : null;
}

export type FormLine = RecordText & { strong?: boolean };

export function formLines({
  mode,
  changed,
  oldGoes,
  counts,
  name,
  newName,
  next,
  balance,
}: {
  mode: FormMode;
  changed: Changed;
  /** There is an old one that is deleted when the new one is saved. */
  oldGoes: boolean;
  counts: boolean;
  /** The customer the tally stands with now. */
  name: string;
  /** Where it goes. */
  newName: string;
  /** What will be written. null: it can't be saved like this. */
  next: (Money & { side: Side }) | null;
  balance: Money | null;
}): FormLine[] {
  const after = balance ? [balanceText(name, balance.minor, balance.currency)] : [];
  const records: RecordText[] = next ? [{ key: "records", values: { what: { tally: next } } }] : [];
  if (mode === "correction") {
    if (!next) return [{ key: "clearIfNothing" }];
    return [{ ...records[0], strong: true }, ...(counts ? after : [])];
  }
  if (mode === "again" && oldGoes) return [{ key: "againHow" }, ...after];
  if (mode === "again") return counts && !changed.customer && after.length ? after : records;
  if (!changed.any) return [{ key: "unchanged" }];
  if (changed.customer) return [{ key: "moves", values: { name: { text: newName } } }, ...after];
  // A tally without an answer is not in the balance on this phone yet, so the
  // same balance as before would say that nothing happens.
  return mode === "edit" && !counts ? records : after.length ? after : records;
}

// ─── What is locked ─────────────────────────────────────────────────────────

export type FormLock = { customer: boolean; side: boolean; reason: RecordText | null };

const open: FormLock = { customer: false, side: false, reason: null };

/** Some fields of a saved tally can't change. Record again unlocks all of them. */
export function formLock(
  mode: FormMode,
  entry: Entry,
  facts: Pick<EntryFacts, "stock" | "cash" | "photos">,
  /** What the save has just refused, if this phone didn't know it before. */
  refused: "stock" | "cash" | "attachment" | null = null,
): FormLock {
  if (mode !== "edit" || entry.tab) return open;
  if (facts.stock.length || refused === "stock")
    return { customer: true, side: true, reason: { key: "lockBoth" } };
  const what =
    facts.photos || refused === "attachment"
      ? "whatPhoto"
      : facts.cash || refused === "cash"
        ? "whatCash"
        : null;
  if (!what) return open;
  return {
    customer: true,
    side: false,
    reason: { key: "lockMove", values: { what: { word: what } } },
  };
}

// ─── Room ───────────────────────────────────────────────────────────────────

export const FORM_HEADER = 48;
export const FORM_SIDE_HEIGHT = 52;
export const AMOUNT_HEIGHT = 64;
const KEY_MIN = 44;
const KEY_MAX = 52;
const KEY_ROWS = 6;
/** Five gaps, the space under the keys, and the row of small keys above them. */
const KEY_CHROME = 5 * 5 + 8 + 45;

export type FormLayout = {
  /** The calculator is open on the first frame, with customer, amount and side above it. */
  tall: boolean;
  keyHeight: number;
  /** What the open calculator leaves free at the top. */
  reserve: number;
};

/**
 * Decided from the window and the text size, before the first frame, so nothing
 * has to be measured and nothing jumps. A phone where customer, amount and side
 * don't fit above the calculator opens with it closed and shows all five lines.
 */
export function formLayout({
  height,
  top,
  bottom,
  fontScale,
  sheet,
  above,
}: {
  height: number;
  top: number;
  bottom: number;
  fontScale: number;
  /** iOS shows a modal page as a sheet that begins a little below the status bar. */
  sheet: boolean;
  /** What stands above the amount, with the space under it (aboveAmount). */
  above: number;
}): FormLayout {
  const scale = Math.max(1, fontScale);
  const amount = 20 * scale + 6 + Math.max(AMOUNT_HEIGHT, 40 * scale + 16);
  const needed = 10 + above + amount + 12 + Math.max(FORM_SIDE_HEIGHT, 24 * scale + 20) + 6;
  const saveBar = 10 + saveLineHeight(scale) + 8 + Math.max(52, 24 * scale + 20) + 10;
  const room =
    height - top - bottom - (sheet ? 14 : 0) - Math.max(FORM_HEADER, 24 * scale + 8) - saveBar;
  const smallest = Math.max(KEY_MIN, Math.ceil(29 * scale) + 10);
  const spare = Math.floor((room - needed - KEY_CHROME) / KEY_ROWS);
  const tall = spare >= smallest;
  return {
    tall,
    keyHeight: tall ? Math.max(smallest, Math.min(KEY_MAX, spare)) : smallest,
    reserve: Math.ceil(tall ? needed : amount + 16),
  };
}

/** The height of the customer line, and of a sentence of two lines, above the amount. */
export function aboveAmount(
  { customer, notice, button }: { customer: boolean; notice: boolean; button: boolean },
  fontScale: number,
): number {
  const scale = Math.max(1, fontScale);
  return (
    (customer ? Math.max(44, 22 * scale) + (notice ? 12 : 8) : 0) +
    (notice ? Math.max(button ? 44 : 0, 40 * scale) + 12 : 0)
  );
}

/** Two lines of text always fit, so Save never moves while somebody types. */
export function saveLineHeight(fontScale: number): number {
  return Math.max(44, Math.ceil(40 * Math.max(1, fontScale)) + 4);
}
