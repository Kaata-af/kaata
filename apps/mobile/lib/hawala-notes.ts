import { hawalaSettlement, type HawalaInput, type HawalaRecord } from "./hawala-model";

export type HawalaLanguage = "en" | "fa" | "ps";
/** Whose money a hawala moved, and where to. */
export type HawalaDetails = {
  sender: string;
  recipient: string;
  sender_account: boolean;
  recipient_account: boolean;
  destination?: string;
  district?: string;
  // The server adds it, because a changed note may no longer say it.
  number?: string;
};

function field(value: unknown, limit: number): string | null {
  if (typeof value !== "string" || /[\p{Cc}\p{Cs}\u2028\u2029]/u.test(value)) return null;
  // Older contacts can include direction marks copied with the name. The
  // rendered line sets its own direction and must remain safe to share.
  const text = value
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  return text && Array.from(text).length <= limit ? text : null;
}

/** Whether the names in it can stand in a sentence. */
export const readableDetails = (detail: HawalaDetails) =>
  !!field(detail.sender, 100) &&
  !!field(detail.recipient, 100) &&
  typeof detail.sender_account === "boolean" &&
  typeof detail.recipient_account === "boolean";

// Whose money went where, such as “From Ahmad’s account to Karim in cash ·
// Herat”. A form that is still being filled in gets the part it already knows.
export function describeHawala(lang: HawalaLanguage, details: HawalaDetails): string {
  const route = describeRoute(
    lang,
    field(details.sender, 100),
    field(details.recipient, 100),
    details.sender_account,
    details.recipient_account,
  );
  const line = (...places: (string | null)[]) =>
    [route, places.filter(Boolean).join(lang === "en" ? ", " : "، ")].filter(Boolean).join(" · ");
  const destination = field(details.destination, 80);
  const whole = line(destination, field(details.district, 80));
  // A bill has no room for the district beside two very long names.
  return whole.length <= 300 ? whole : line(destination);
}

function describeRoute(
  lang: HawalaLanguage,
  sender: string | null,
  recipient: string | null,
  fromAccount: boolean,
  toAccount: boolean,
) {
  let from = "";
  let to = "";
  // Cash is said once. A cash sender already implies a cash payout.
  const inCash = !toAccount && (fromAccount || !sender);
  if (lang === "fa") {
    if (sender) from = fromAccount ? `از حساب ${sender}` : `نقد از ${sender}`;
    if (recipient) to = toAccount ? `به حساب ${recipient}` : `به ${recipient}`;
    if (to && inCash) to += " به‌صورت نقدی";
  } else if (lang === "ps") {
    if (sender) from = fromAccount ? `د ${sender} له حسابه` : `له ${sender} څخه`;
    if (from && !fromAccount && (toAccount || !recipient)) from += " په نغدو";
    if (recipient) to = toAccount ? `د ${recipient} حساب ته` : `${recipient} ته په نغدو`;
  } else {
    if (sender) from = fromAccount ? `From ${sender}’s account` : `Cash from ${sender}`;
    if (recipient) to = `${from ? "to" : "To"} ${recipient}${toAccount ? "’s account" : ""}`;
    if (to && inCash) to += " in cash";
  }
  return [from, to].filter(Boolean).join(" ");
}

// The note a customer sees beside a hawala in their account and on their bill.
// It names the hawala and says whose money went where, in the language chosen
// for it. Everything after that, or a text without it, is the shopkeeper's own.
export const HAWALA_NOTE_MAX = 240;
type HawalaNoteAction = "edit" | "cancel";
// What the automatic part is made of. Without access to the journal, or while
// a form is still empty, only the number is known.
export type HawalaNoteSource = { number: string; about?: HawalaDetails };
export type HawalaNote = {
  language: HawalaLanguage;
  action?: HawalaNoteAction;
  // How much of the text in front of the shopkeeper's words is automatic.
  follows: "all" | "number" | "nothing";
  words: string;
};
// A posting with what the reader may know about its hawala.
export type SavedHawalaNote = {
  note?: string | null;
  hawala_description?: HawalaDetails;
};
// Keyed by account and currency, because a correction can post to both.
export type HawalaNotes = Record<string, string>;
export const hawalaNoteKey = (relationship: string, currency: string) =>
  relationship + ":" + currency;
/** The text for one account posting, or the reference it started with. */
export const postedHawalaNote = (
  notes: HawalaNotes | undefined,
  posting: { relationship_id: string; currency: string; note: string },
) => notes?.[hawalaNoteKey(posting.relationship_id, posting.currency)] ?? posting.note;

const words: Record<HawalaLanguage, Record<"hawala" | HawalaNoteAction, string>> = {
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

export function hawalaReference(
  language: HawalaLanguage,
  number: string,
  action?: HawalaNoteAction,
) {
  return (action ? words[language][action] : "") + words[language].hawala + " #" + number;
}

export function automaticHawalaNote(
  language: HawalaLanguage,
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

/** What the shopkeeper added, without the marks in front of it. */
export const ownPart = (text: string) => text.replace(/^[\s·،,:;.\-–—]+/u, "").trimEnd();

// Choosing a language writes the automatic part again, also where it was
// removed or reworded. Nothing the shopkeeper added is translated or lost.
export function translateHawalaNote(
  note: HawalaNote,
  language: HawalaLanguage,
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
export function readHawalaNote(
  text: string,
  expected: HawalaLanguage = "fa",
  about?: HawalaDetails,
) {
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
  let language: HawalaLanguage = expected === "ps" ? "ps" : "fa";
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
export function openHawalaNote(entry: SavedHawalaNote, expected: HawalaLanguage) {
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

// A correction says as much as the account already says about this hawala, so
// a partner can still tell whose money it was and nothing hidden comes back.
// `first` is the oldest entry of this hawala in the account.
export function hawalaChangeNote(
  previous: HawalaRecord,
  next: HawalaInput | null,
  { relationship_id: id, currency }: { relationship_id: string; currency: string },
  expected: HawalaLanguage,
  first: SavedHawalaNote | undefined,
) {
  const action = next ? "edit" : "cancel";
  const { number } = next ?? previous;
  // An account that leaves the hawala, or its old currency, reads about the
  // hawala that is being taken back.
  const stays =
    next?.currency === currency &&
    [next.sender, next.recipient].some(
      (party) => party.relationship_id === id && hawalaSettlement(party) === "ledger",
    );
  const about = hawalaDetails(next && stays ? next : previous);
  const { note } = first
    ? openHawalaNote(first, expected)
    : { note: { language: expected, follows: "all", words: "" } as HawalaNote };
  return savedHawalaNote(
    note.follows === "nothing"
      ? { ...note, action, follows: "number", words: note.words && " " + note.words }
      : { ...note, action },
    { number, about },
  );
}
