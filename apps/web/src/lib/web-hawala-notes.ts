import type { Lang } from "./language";
import { hawalaSettlement, type HawalaInput, type HawalaRecord } from "./mobile-domain";
import { describeHawala, hawalaDescription, type HawalaDetails } from "./web-hawala-description";
import type { WebEntry, WebLedger, WebPerson } from "./web-ledger";

// The note a customer sees beside a hawala in their account and on their bill.
// It names the hawala and says whose money went where, in the language chosen
// for it. Everything after that, or a text without it, is the shopkeeper's own.
export const HAWALA_NOTE_MAX = 240;
type HawalaNoteAction = "edit" | "cancel";
// What the automatic part is made of. Without access to the journal, or while
// a form is still empty, only the number is known.
export type HawalaNoteSource = { number: string; about?: HawalaDetails };
export type HawalaNote = {
  language: Lang;
  action?: HawalaNoteAction;
  // How much of the text in front of the shopkeeper's words is automatic.
  follows: "all" | "number" | "nothing";
  words: string;
};
// Keyed by account and currency, because a correction can post to both.
export type HawalaNotes = Record<string, string>;
export const hawalaNoteKey = (relationship: string, currency: string) =>
  relationship + ":" + currency;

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
const separator = " · ";
const size = (text: string) => Array.from(text).length;

export function hawalaReference(language: Lang, number: string, action?: HawalaNoteAction) {
  return (action ? words[language][action] : "") + words[language].hawala + " #" + number;
}

export function automaticHawalaNote(
  language: Lang,
  { number, about }: HawalaNoteSource,
  action?: HawalaNoteAction,
) {
  const reference = hawalaReference(language, number, action);
  const route = about ? describeHawala(language, about) : "";
  const note = route ? reference + separator + route : reference;
  return size(note) <= HAWALA_NOTE_MAX ? note : reference;
}

export function hawalaNoteText(note: HawalaNote, source: HawalaNoteSource) {
  if (note.follows === "nothing") return note.words;
  const about = note.follows === "all" ? source.about : undefined;
  return automaticHawalaNote(note.language, { ...source, about }, note.action) + note.words;
}

const wordContinues = (text: string) => /^[\p{L}\p{N}]/u.test(text);

// Typing after the automatic part keeps it tied to the form. Changing the
// names or the place in it makes them the shopkeeper's own words.
export function typeHawalaNote(
  note: HawalaNote,
  text: string,
  source: HawalaNoteSource,
): HawalaNote {
  const { language, action } = note;
  for (const follows of ["all", "number"] as const) {
    const automatic = hawalaNoteText({ language, action, follows, words: "" }, source);
    const rest = text.slice(automatic.length);
    if (source.number && text.startsWith(automatic) && !wordContinues(rest))
      return { language, action, follows, words: rest };
  }
  return { language, action, follows: "nothing", words: text };
}

// What the shopkeeper added to a text that began as the automatic one. Null
// means the two have too little in common.
function addedTo(automatic: string, text: string) {
  let head = 0;
  while (head < Math.min(automatic.length, text.length) && automatic[head] === text[head]) head++;
  let tail = 0;
  while (
    tail < Math.min(automatic.length, text.length) - head &&
    automatic[automatic.length - 1 - tail] === text[text.length - 1 - tail]
  )
    tail++;
  return head + tail < automatic.length / 2 ? null : text.slice(head, text.length - tail);
}

const ownPart = (text: string) => text.replace(/^[\s·،,:;.\-–—]+/u, "").trimEnd();

// Choosing a language writes the automatic part again, also where it was
// removed or reworded. Nothing the shopkeeper added is translated or lost.
export function translateHawalaNote(
  note: HawalaNote,
  language: Lang,
  source: HawalaNoteSource,
): HawalaNote {
  if (note.follows === "all") return { ...note, language };
  const before = automaticHawalaNote(note.language, source, note.action);
  const reference = hawalaReference(note.language, source.number, note.action);
  const own =
    note.follows === "number"
      ? (addedTo(before.slice(reference.length), note.words) ?? note.words)
      : (addedTo(before, note.words) ?? readHawalaNote(note.words)?.words ?? note.words);
  const kept = ownPart(own);
  return { ...note, language, follows: "all", words: kept && separator + kept };
}

// Exactly what is saved. An empty field means the automatic note, and very
// long words of the shopkeeper's push out the names instead of being cut.
export function savedHawalaNote(note: HawalaNote, source: HawalaNoteSource) {
  const text = tidy(hawalaNoteText(note, source));
  if (!text) return source.number ? automaticHawalaNote(note.language, source, note.action) : "";
  if (size(text) <= HAWALA_NOTE_MAX || note.follows !== "all") return cleanHawalaNote(text);
  return cleanHawalaNote(hawalaNoteText({ ...note, follows: "number" }, source));
}

// Dari and Pashto share the word for a hawala. The names around it or a
// correction tell them apart, otherwise the expected language decides.
export function readHawalaNote(text: string, expected: Lang = "fa", about?: HawalaDetails) {
  const found = start.exec(text);
  if (!found) return null;
  const [reference, prefix, name, number] = found;
  const correction = corrections.find((row) => row.prefix === prefix);
  const action = correction?.action;
  if (about)
    for (const language of languages) {
      const automatic = automaticHawalaNote(language, { number, about }, action);
      const rest = text.slice(automatic.length);
      if (automatic.length > reference.length && text.startsWith(automatic) && !wordContinues(rest))
        return { language, action, number, follows: "all" as const, words: rest };
    }
  let language: Lang = expected === "ps" ? "ps" : "fa";
  if (name === words.en.hawala) language = "en";
  else if (correction && correction.language !== "en") language = correction.language;
  return {
    language,
    action,
    number,
    follows: "number" as const,
    words: text.slice(reference.length),
  };
}

// A saved note, ready to be changed. The number is unknown when an older
// server left it out and the note no longer says it.
export function openHawalaNote(
  entry: Pick<WebEntry, "note" | "hawala_description">,
  expected: Lang,
) {
  const about = entry.hawala_description;
  const text = entry.note ?? "";
  const read = readHawalaNote(text, expected, about);
  const number = read?.number ?? about?.number ?? null;
  const note: HawalaNote = read
    ? { language: read.language, action: read.action, follows: read.follows, words: read.words }
    : { language: expected, follows: "nothing", words: text };
  return { note, source: number === null ? null : { number, about } };
}

const tidy = (text: string) =>
  text
    .replace(/[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069\ufeff]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();

// The server refuses line breaks and marks that reorder text. They only ever
// arrive by pasting, so they become spaces instead of an error.
export function cleanHawalaNote(text: string) {
  return Array.from(tidy(text)).slice(0, HAWALA_NOTE_MAX).join("").trim();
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

const account = (ledger: WebLedger, id: string) =>
  ledger.people.find((person) => person.relationship_id === id);

// What the server later says about the entry, so a saved note is recognised.
export function hawalaDetails(
  row: Pick<HawalaInput, "sender" | "recipient" | "destination" | "district">,
): HawalaDetails {
  return {
    sender: row.sender.name,
    recipient: row.recipient.name,
    sender_account: hawalaSettlement(row.sender) === "ledger",
    recipient_account: hawalaSettlement(row.recipient) === "ledger",
    destination: row.destination,
    district: row.district,
  };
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

// A correction says as much as the account already says about this hawala, so
// a partner can still tell whose money it was and nothing hidden comes back.
export function hawalaChangeNotes(
  ledger: WebLedger,
  previous: HawalaRecord,
  next: HawalaInput | null,
  accounts: readonly { relationship_id: string; currency: string }[],
): HawalaNotes {
  const postings = hawalaPostings(ledger, previous.id);
  const action = next ? "edit" : "cancel";
  const { number } = next ?? previous;
  const notes: HawalaNotes = {};
  for (const { relationship_id: id, currency } of accounts) {
    const expected = hawalaNoteLanguage(ledger, account(ledger, id));
    // An account that leaves the hawala, or its old currency, reads about the
    // hawala that is being taken back.
    const stays =
      next?.currency === currency &&
      [next.sender, next.recipient].some(
        (party) => party.relationship_id === id && hawalaSettlement(party) === "ledger",
      );
    const about = hawalaDetails(next && stays ? next : previous);
    const first = postings.find((entry) => entry.relationship_id === id);
    const { note } = first
      ? openHawalaNote(first, expected)
      : { note: { language: expected, follows: "all", words: "" } as HawalaNote };
    notes[hawalaNoteKey(id, currency)] = savedHawalaNote(
      note.follows === "nothing"
        ? { ...note, action, follows: "number", words: note.words && " " + note.words }
        : { ...note, action },
      { number, about },
    );
  }
  return notes;
}

// The private history adds the names and the place to a note that lacks them.
export function missingHawalaDescription(entry: WebEntry, lang: Lang) {
  const read = readHawalaNote(entry.note ?? "", lang, entry.hawala_description);
  return read?.follows === "all" ? null : hawalaDescription(entry, lang);
}

// A customer's bill adds them only to a bare reference, as phones write it.
// Any other wording is what the shopkeeper wants the customer to read.
export function billHawalaDescription(entry: WebEntry, lang: Lang) {
  const read = readHawalaNote(entry.note ?? "", lang, entry.hawala_description);
  const bare = read ? read.follows === "number" && !read.words.trim() : !entry.note?.trim();
  return bare ? hawalaDescription(entry, lang) : null;
}

// What the shopkeeper added to each hawala, without the parts that every row
// already shows. The journal lists it and finds a hawala by it.
export function hawalaOwnWords(ledger: WebLedger) {
  const found = new Map<string, Map<string, string>>();
  for (const entry of [...ledger.entries, ...(ledger.shared_private_entries ?? [])]) {
    if (!entry.hawala_id || entry.is_deleted || !entry.note) continue;
    const read = readHawalaNote(entry.note, "fa", entry.hawala_description);
    if (read?.action) continue;
    const own = ownPart(read ? read.words : entry.note);
    if (!own) continue;
    const accounts = found.get(entry.hawala_id) ?? new Map<string, string>();
    accounts.set(entry.relationship_id, own);
    found.set(entry.hawala_id, accounts);
  }
  return found;
}
