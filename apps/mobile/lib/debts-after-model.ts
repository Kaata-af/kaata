// Who pays the owner's debts after their death: what the phone keeps. No storage here,
// so it can be tested.
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";

export const DEBTS_AFTER_NAME_MAX = 80;
export const DEBTS_AFTER_WORDS_MAX = 2000;

export type DebtsAfter = {
  /** Empty: nobody is named. */
  name: string;
  /** With the country code, or empty. */
  phone: string;
  words: string;
  /** When the list was last opened in WhatsApp. 0: never. */
  sentAt: number;
  /** The fingerprint of the debts in that list. */
  sentList: string;
};

export const NOBODY: DebtsAfter = { name: "", phone: "", words: "", sentAt: 0, sentList: "" };

const PREFIX = "debts_after_me:";
/** The row of one account, or of a phone that never had one. */
export const debtsAfterKey = (account: string | null) =>
  account === null ? `${PREFIX}local` : `${PREFIX}account:${account}`;

const letters = (text: string, max: number) => Array.from(text).slice(0, max).join("");
const text = (value: unknown) => (typeof value === "string" ? value : "");
const whole = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;

// Letters that nobody sees. A name of nothing else is no name.
const UNSEEN =
  /[\s\p{Cc}\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\u{e0000}-\u{e0fff}]/gu;
export const isDebtsAfterName = (name: string) => !!name.replace(UNSEEN, "");
/** What is kept as a number. Anything else would be dropped without a word. */
export const isDebtsAfterPhone = (phone: string) => /^\+[1-9][0-9]{6,14}$/.test(phone);

export function cleanDebtsAfter(value: DebtsAfter): DebtsAfter {
  const name = letters(
    value.name.replace(/[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, "").replace(/[\p{Cc}\u2028\u2029]+/gu, " ").replace(/\s+/g, " ").trim(),
    DEBTS_AFTER_NAME_MAX,
  ).trim();
  if (!isDebtsAfterName(name)) return NOBODY;
  const words = letters(
    value.words.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n]/gu, "").trim(),
    DEBTS_AFTER_WORDS_MAX,
  ).trim();
  const sentAt = whole(value.sentAt);
  return {
    name,
    phone: isDebtsAfterPhone(value.phone) ? value.phone : "",
    words,
    sentAt,
    sentList: sentAt && /^[0-9a-f]{64}$/.test(value.sentList) ? value.sentList : "",
  };
}

export function readDebtsAfter(raw: string | null | undefined): DebtsAfter {
  if (!raw) return NOBODY;
  try {
    const saved = JSON.parse(raw) as Record<string, unknown> | null;
    if (saved?.v !== 1) return NOBODY;
    return cleanDebtsAfter({
      name: text(saved.name),
      phone: text(saved.phone),
      words: text(saved.words),
      sentAt: whole(saved.sentAt),
      sentList: text(saved.sentList),
    });
  } catch {
    return NOBODY;
  }
}

const same = (a: DebtsAfter, b: DebtsAfter) =>
  a.name === b.name &&
  a.phone === b.phone &&
  a.words === b.words &&
  a.sentAt === b.sentAt &&
  a.sentList === b.sentList;

/** A list that went to one person says nothing about the next one. */
export function withPerson(now: DebtsAfter, name: string, phone: string): DebtsAfter {
  const next = cleanDebtsAfter({ ...now, name, phone });
  const other = next.phone || now.phone ? next.phone !== now.phone : next.name !== now.name;
  return other ? { ...next, sentAt: 0, sentList: "" } : next;
}

/** What is written, or `now` itself when nothing changed. */
export function editDebtsAfter(now: DebtsAfter, next: DebtsAfter): DebtsAfter & { v?: 1 } {
  const clean = cleanDebtsAfter(next);
  return same(now, clean) ? now : { v: 1, ...clean };
}

export type Debt = {
  vaultId: string;
  vaultName: string;
  personId: string;
  name: string;
  phone: string | null;
  currency: string;
  /** What the owner owes, positive. */
  amount: number;
  minor: number;
};

/** Says whether the debts changed, without names or amounts in it. */
export function debtsFingerprint(debts: readonly Debt[]): string {
  const lines = debts.map((d) => [d.vaultId, d.personId, d.currency, d.minor].join(" ")).sort();
  return bytesToHex(sha256(utf8ToBytes(lines.join("\n"))));
}

export type DebtGroup = { vaultId: string; vaultName: string; debts: Debt[] };

/** By kaata, as they stand in the list. */
export function debtGroups(debts: readonly Debt[]): DebtGroup[] {
  const groups = new Map<string, DebtGroup>();
  for (const debt of debts) {
    const group = groups.get(debt.vaultId);
    if (group) group.debts.push(debt);
    else groups.set(debt.vaultId, { vaultId: debt.vaultId, vaultName: debt.vaultName, debts: [debt] });
  }
  return [...groups.values()];
}

/** One total for each currency, in the order of the list. Never added together. */
export function debtTotals(debts: readonly Debt[]): { currency: string; minor: number }[] {
  const totals = new Map<string, number>();
  for (const { currency, minor } of debts) {
    const sum = (totals.get(currency) ?? 0) + minor;
    if (!Number.isSafeInteger(sum)) throw new RangeError("Total exceeds safe cents range");
    totals.set(currency, sum);
  }
  return [...totals].map(([currency, minor]) => ({ currency, minor }));
}
