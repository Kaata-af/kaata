// The transfer page, opened filled in: again after a transfer that was undone, and
// the other way round after one that could not be undone. The page only shows these
// values. Everything can be changed there, and nothing is written before "Review".
import { toAsciiDigits } from "./digits";
import { fromMinorUnits, parseAmountInput } from "./money";
import { personCurrencyRows } from "./multi-currency-view";
import { moneyOf, type PeerFact } from "./record-view";
import { transferCopy } from "./transfer-copy";
import type { Entry, PersonWithBalance } from "./types";

/** The query of /transfer. All of it is text, as in every route. */
export type TransferParams = {
  from?: string;
  to?: string;
  /** Instead of both: one customer whose balance changes its currency. */
  convert?: string;
  /** Instead of both: one customer whose balance goes to another customer. The page
   * works out from the balance who gets the "gave" and who the "received". */
  move?: string;
  /** What goes out, and its currency. */
  amount?: string;
  currency?: string;
  /** What arrives. Left out while both sides have the same currency. */
  toAmount?: string;
  toCurrency?: string;
  note?: string;
  /** Epoch ms. */
  date?: string;
  /** The customer whose page comes back after saving. */
  returnTo?: string;
};

/** Which balance of a customer in the list can go to another customer, as its
 * currency, or null: nothing stands open, the currency is switched off, the account
 * is shared or invited, or its history is not complete on this phone yet. */
export function movableCurrency(
  person: PersonWithBalance,
  fallback: string,
  preferred: readonly (string | null | undefined)[],
  enabled?: readonly string[],
): string | null {
  const rows = personCurrencyRows(person);
  if (
    rows.some(
      (row) =>
        row.tab_close_pending || row.tab_unsynced === 1 || (row.tab_id && row.tab_closed_at == null),
    )
  )
    return null;
  const open = rows
    .filter((row) => row.balance !== 0)
    .map((row) => row.currency ?? fallback)
    .filter((code) => !enabled || enabled.includes(code));
  return preferred.find((code): code is string => !!code && open.includes(code)) ?? open[0] ?? null;
}

export type TransferLeg = { personId: string; minor: number; currency: string };

const amountOf = (minor: number) => String(fromMinorUnits(Math.abs(minor)));

export function transferParams(
  from: TransferLeg,
  to: TransferLeg,
  more: { note?: string | null; date?: number | null; returnTo?: string | null } = {},
): TransferParams {
  const same = from.currency === to.currency;
  return {
    ...(from.personId === to.personId
      ? { convert: from.personId }
      : { from: from.personId, to: to.personId }),
    amount: amountOf(from.minor),
    currency: from.currency,
    ...(same ? {} : { toAmount: amountOf(to.minor), toCurrency: to.currency }),
    ...(more.note ? { note: more.note } : {}),
    ...(more.date ? { date: String(more.date) } : {}),
    ...(more.returnTo ? { returnTo: more.returnTo } : {}),
  };
}

/** For the two buttons of an opened transfer. "Record again" after it was undone:
 * the same values and day. "New transfer" after undoing was refused: the same
 * amounts from the other customer back to this one, today. */
export function transferAgain(
  entry: Entry,
  peer: PeerFact,
  personId: string,
  action: "recordAgain" | "newTransfer",
): TransferParams {
  const mine: TransferLeg = { personId, ...moneyOf(entry) };
  const other: TransferLeg = {
    personId: peer.personId,
    minor: peer.minor,
    currency: peer.currency,
  };
  const out = entry.transfer_side === "from";
  // Changing a currency starts at the balance that gets smaller.
  const otherFirst = peer.same ? (peer.first ?? !out) : !out;
  const turned = action === "newTransfer" && !peer.same;
  const [from, to] = otherFirst !== turned ? [other, mine] : [mine, other];
  return transferParams(from, to, {
    note: plainTransferNote(entry.note),
    date: turned ? null : entry.created_at,
    returnTo: personId,
  });
}

const labels = Object.values(transferCopy).flatMap((copy) =>
  (["transferOut", "transferIn", "convertFrom", "convertTo"] as const).map((kind) => ({
    kind,
    words: copy[kind],
  })),
);

/** A saved transfer carries its own words and number in front of the note
 * (transferNote in lib/transfer-model.ts). What the person wrote comes after. */
export function plainTransferNote(note: string | null | undefined): string {
  return readTransferNote(note).written;
}

function readTransferNote(note: string | null | undefined) {
  const text = note?.trim() ?? "";
  const label = labels.find(({ words }) => text.startsWith(`${words} #`));
  const rest =
    label && /^[0-9A-F]{12}(?: · ([\s\S]*))?$/.exec(text.slice(label.words.length + 2));
  return rest
    ? { kind: label.kind, written: (rest[1] ?? "").trim() }
    : { kind: null, written: text };
}

/** What a row shows instead of those words and that number: the other customer, for
 * somebody who may see them, in the language of the app. The saved note stays as it is. */
export function shownTransferNote(
  note: string | null,
  other: string | null,
  locale: keyof typeof transferCopy,
): string | null {
  const { kind, written } = readTransferNote(note);
  if (!kind) return note;
  const copy = transferCopy[locale];
  const conversion = kind === "convertFrom" || kind === "convertTo";
  return [conversion ? copy[kind] : copy.title, !conversion && other && `\u2068${other}\u2069`, written]
    .filter(Boolean)
    .join(" · ");
}

export type FilledLeg = { id: string; currency: string; text: string; currencyChosen?: boolean };
export type TransferFill = {
  conversion: boolean;
  moving: boolean;
  from: FilledLeg;
  to: FilledLeg;
  note: string;
  day: number | null;
};

const code = (value: unknown) =>
  typeof value === "string" && /^[A-Z]{3}$/.test(value) ? value : "";
/** Text of a field, or empty for what is no amount. */
const typed = (value: unknown) => {
  const amount = typeof value === "string" ? parseAmountInput(toAsciiDigits(value)) : null;
  return amount == null ? "" : String(amount);
};

/** What the page starts with. An amount never changes its currency: without a
 * currency of its own it is left out, and the page asks for it. */
export function readTransferFill(params: TransferParams): TransferFill {
  const conversion = !!params.convert;
  const moving = !conversion && !!params.move;
  const text = typed(params.amount);
  const currency = text ? code(params.currency) : "";
  const other = currency ? code(params.toCurrency) : "";
  const differs = !!other && other !== currency;
  const day = Number(params.date);
  return {
    conversion,
    moving,
    from: {
      id: params.convert ?? params.move ?? params.from ?? "",
      currency,
      text: currency ? text : "",
      ...(currency ? { currencyChosen: true } : {}),
    },
    to: {
      id: params.convert ?? (moving || params.to === params.from ? "" : (params.to ?? "")),
      // In one currency there is one amount field, the first.
      currency: differs ? other : conversion ? "" : currency,
      text: differs ? typed(params.toAmount) : "",
      ...(differs || (currency && !conversion) ? { currencyChosen: true } : {}),
    },
    note: typeof params.note === "string" ? params.note.trim() : "",
    day:
      Number.isSafeInteger(day) && day >= 86_400_000 && day <= 8_640_000_000_000_000 ? day : null,
  };
}
