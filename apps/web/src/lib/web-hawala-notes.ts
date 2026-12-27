import type { Lang } from "./language";
import {
  hawalaChangeNote,
  hawalaNoteKey,
  ownPart,
  readHawalaNote,
  type HawalaInput,
  type HawalaNotes,
  type HawalaRecord,
} from "./mobile-domain";
import { hawalaDescription } from "./web-hawala-description";
import type { WebEntry, WebLedger, WebPerson } from "./web-ledger";

// The phone and the web write and read these notes the same way.
export * from "../../../mobile/lib/hawala-notes";

const languages = ["fa", "ps", "en"] as const;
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

export function hawalaChangeNotes(
  ledger: WebLedger,
  previous: HawalaRecord,
  next: HawalaInput | null,
  accounts: readonly { relationship_id: string; currency: string }[],
): HawalaNotes {
  const postings = hawalaPostings(ledger, previous.id);
  return Object.fromEntries(
    accounts.map((delta) => {
      const { relationship_id: id, currency } = delta;
      const language = hawalaNoteLanguage(ledger, account(ledger, id));
      const first = postings.find((entry) => entry.relationship_id === id);
      return [
        hawalaNoteKey(id, currency),
        hawalaChangeNote(previous, next, delta, language, first),
      ];
    }),
  );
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
