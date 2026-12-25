import type { Lang } from "./language";
import type { HawalaRecord } from "./mobile-domain";
import type { WebEntry, WebLedger, WebPerson } from "./web-ledger";

// The note a customer sees beside a hawala in their account and on their bill.
// It begins with the reference, which follows the number and the language.
// Everything after it, or a text without it, is the shopkeeper's own words.
export const HAWALA_NOTE_MAX = 240;
type HawalaNoteAction = "edit" | "cancel";
export type HawalaNote = {
  language: Lang;
  action?: HawalaNoteAction;
  // Whether the text still begins with the reference.
  reference: boolean;
  words: string;
};
// Keyed by relationship, because each account has its own reader.
export type HawalaNotes = Record<string, string>;

const words: Record<Lang, Record<"hawala" | HawalaNoteAction, string>> = {
  en: { hawala: "Hawala", edit: "Correction: ", cancel: "Cancelled: " },
  fa: { hawala: "حواله", edit: "اصلاح ", cancel: "لغو " },
  ps: { hawala: "حواله", edit: "سمون: ", cancel: "لغوه: " },
};
const languages = ["fa", "ps", "en"] as const;
const corrections = languages.flatMap((language) =>
  (["edit", "cancel"] as const).map((action) => ({
    language,
    action,
    prefix: words[language][action],
  })),
);
// A full stop or a dash after the number belongs to the sentence.
const start =
  /^(Correction: |Cancelled: |اصلاح |لغو |سمون: |لغوه: )?(Hawala|حواله) #([\p{L}\p{N}](?:[\p{L}\p{N}._/-]{0,30}[\p{L}\p{N}])?)/u;

export function hawalaReference(language: Lang, number: string, action?: HawalaNoteAction) {
  return (action ? words[language][action] : "") + words[language].hawala + " #" + number;
}

// Dari and Pashto share the word for a hawala. Only a correction tells them
// apart, so otherwise the expected language of the account decides.
export function readHawalaNote(text: string, expected: Lang = "fa") {
  const found = start.exec(text);
  if (!found) return null;
  const [all, prefix, name, number] = found;
  const correction = corrections.find((row) => row.prefix === prefix);
  let language: Lang = expected === "ps" ? "ps" : "fa";
  if (name === words.en.hawala) language = "en";
  else if (correction && correction.language !== "en") language = correction.language;
  return { language, action: correction?.action, number, words: text.slice(all.length) };
}

export function hawalaNoteText(note: HawalaNote, number: string) {
  return note.reference
    ? hawalaReference(note.language, number, note.action) + note.words
    : note.words;
}

// Typing keeps the reference attached to the number for as long as it is there.
export function typeHawalaNote(note: HawalaNote, text: string, number: string): HawalaNote {
  const reference = hawalaReference(note.language, number, note.action);
  const rest = text.slice(reference.length);
  return number && text.startsWith(reference) && !/^[\p{L}\p{N}]/u.test(rest)
    ? { ...note, reference: true, words: rest }
    : { ...note, reference: false, words: text };
}

// Choosing a language rewrites the reference, or puts it back in front of the
// words that replaced it. The shopkeeper's own words are never translated.
export function translateHawalaNote(note: HawalaNote, language: Lang): HawalaNote {
  if (note.reference) return { ...note, language };
  const own = (readHawalaNote(note.words)?.words ?? note.words).trim();
  return { ...note, language, reference: true, words: own && " " + own };
}

// The server refuses line breaks and marks that reorder text. They only ever
// arrive by pasting, so they become spaces instead of an error.
export function cleanHawalaNote(text: string) {
  const line = text
    .replace(/[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069\ufeff]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return Array.from(line).slice(0, HAWALA_NOTE_MAX).join("").trim();
}

const languageKey = (vault: string) => "kaata_hawala_note_language:" + vault;

export function rememberHawalaNoteLanguage(vault: string, language: Lang) {
  try {
    localStorage.setItem(languageKey(vault), language);
  } catch {
    // Private browsing. The next hawala starts from the usual language.
  }
}

// A customer's own bill language wins, then the last choice made here. Phones
// write this note in Dari, so an unset Kaata keeps doing the same.
export function hawalaNoteLanguage(ledger: WebLedger, person?: WebPerson): Lang {
  let last: string | null = null;
  try {
    last = localStorage.getItem(languageKey(ledger.vault_id));
  } catch {
    // As above.
  }
  const choices = [person?.bill_language, last, ledger.bill_language];
  return languages.find((l) => l === choices.find((c) => languages.some((l) => l === c))) ?? "fa";
}

// Every account entry of one hawala, first the original and then corrections.
export function hawalaPostings(ledger: WebLedger, id: string): WebEntry[] {
  return [...ledger.entries, ...(ledger.shared_private_entries ?? [])]
    .filter((entry) => entry.hawala_id === id && !entry.is_deleted)
    .sort(
      (a, b) =>
        (a.recorded_at_ms ?? a.created_at) - (b.recorded_at_ms ?? b.created_at) ||
        a.id.localeCompare(b.id),
    );
}

// A correction repeats what the account already says about this hawala, so a
// partner can still tell whose money it was.
export function hawalaChangeNotes(
  ledger: WebLedger,
  previous: HawalaRecord,
  number: string,
  action: HawalaNoteAction,
  accounts: readonly string[],
): HawalaNotes {
  const postings = hawalaPostings(ledger, previous.id);
  const notes: HawalaNotes = {};
  for (const id of accounts) {
    const expected = hawalaNoteLanguage(
      ledger,
      ledger.people.find((person) => person.relationship_id === id),
    );
    const first = postings.find((entry) => entry.relationship_id === id)?.note ?? "";
    const read = readHawalaNote(first, expected);
    const own = read ? read.words : first && " " + first;
    notes[id] = cleanHawalaNote(hawalaReference(read?.language ?? expected, number, action) + own);
  }
  return notes;
}

// What the shopkeeper added to each hawala, without the reference that every
// row already shows. The journal lists it and finds a hawala by it.
export function hawalaOwnWords(ledger: WebLedger) {
  const found = new Map<string, Map<string, string>>();
  for (const entry of [...ledger.entries, ...(ledger.shared_private_entries ?? [])]) {
    if (!entry.hawala_id || entry.is_deleted || !entry.note) continue;
    const read = readHawalaNote(entry.note);
    if (read?.action) continue;
    const own = (read ? read.words : entry.note).replace(/^[\s·،,:;.\-–—]+/u, "").trim();
    if (!own) continue;
    const accounts = found.get(entry.hawala_id) ?? new Map<string, string>();
    accounts.set(entry.relationship_id, own);
    found.set(entry.hawala_id, accounts);
  }
  return found;
}
