import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { HawalaInput, HawalaRecord } from "./mobile-domain";
import type { HawalaDetails } from "./web-hawala-description";
import {
  automaticHawalaNote,
  billHawalaDescription,
  cleanHawalaNote,
  hawalaChangeNotes,
  hawalaDetails,
  hawalaNoteLanguage,
  hawalaNoteText,
  hawalaOwnWords,
  hawalaPostings,
  hawalaReference,
  missingHawalaDescription,
  openHawalaNote,
  readHawalaNote,
  rememberHawalaNoteLanguage,
  savedHawalaNote,
  translateHawalaNote,
  typeHawalaNote,
  type HawalaNote,
} from "./web-hawala-notes";
import type { WebEntry, WebLedger } from "./web-ledger";

const saved = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
  },
});
beforeEach(() => saved.clear());

const about: HawalaDetails = {
  sender: "سیلاب",
  recipient: "کریم",
  sender_account: true,
  recipient_account: false,
  destination: "هرات",
  district: "انجیل",
};
const source = { number: "2107", about };
const automatic: HawalaNote = { language: "fa", follows: "all", words: "" };
const whole = {
  fa: "حواله #2107 · از حساب سیلاب به کریم به‌صورت نقدی · هرات، انجیل",
  ps: "حواله #2107 · د سیلاب له حسابه کریم ته په نغدو · هرات، انجیل",
  en: "Hawala #2107 · From سیلاب’s account to کریم in cash · هرات, انجیل",
};
const text = (note: HawalaNote, from = source) => hawalaNoteText(note, from);

test("the automatic note says the number, both people and the place in the chosen language", () => {
  assert.equal(hawalaReference("fa", "2107"), "حواله #2107");
  assert.equal(hawalaReference("ps", "2107", "edit"), "سمون: حواله #2107");
  assert.equal(hawalaReference("en", "2107", "cancel"), "Cancelled: Hawala #2107");
  for (const language of ["fa", "ps", "en"] as const)
    assert.equal(automaticHawalaNote(language, source), whole[language]);
  assert.equal(
    automaticHawalaNote("fa", { number: "2107", about: { ...about, district: "" } }, "edit"),
    "اصلاح حواله #2107 · از حساب سیلاب به کریم به‌صورت نقدی · هرات",
  );
  assert.equal(automaticHawalaNote("en", { number: "2107" }), "Hawala #2107");
});

test("a form that is still being filled in says what it already knows", () => {
  const known = (changes: Partial<HawalaDetails>, language: "fa" | "ps" | "en" = "en") =>
    automaticHawalaNote(language, {
      number: "7",
      about: { ...about, recipient: "", destination: "", district: "", ...changes },
    });
  assert.equal(known({ sender: "Ali" }), "Hawala #7 · From Ali’s account");
  assert.equal(known({ sender: "علی" }, "fa"), "حواله #7 · از حساب علی");
  assert.equal(known({ sender: "علي" }, "ps"), "حواله #7 · د علي له حسابه");
  assert.equal(
    known({ sender: "علي", sender_account: false }, "ps"),
    "حواله #7 · له علي څخه په نغدو",
  );
  assert.equal(known({ sender: "", destination: "Herat" }), "Hawala #7 · Herat");
  assert.equal(
    known({ sender: " ", recipient: "Karim", recipient_account: true }),
    "Hawala #7 · To Karim’s account",
  );
  assert.equal(known({ sender: "", recipient: "Karim" }), "Hawala #7 · To Karim in cash");
});

test("names, place and number follow the form until the shopkeeper changes them", () => {
  let note = typeHawalaNote(automatic, whole.fa + " برای نادر", source);
  assert.deepEqual(note, {
    language: "fa",
    action: undefined,
    follows: "all",
    words: " برای نادر",
  });
  const moved = { number: "2108", about: { ...about, recipient: "نبی", district: "" } };
  assert.equal(
    text(note, moved),
    "حواله #2108 · از حساب سیلاب به نبی به‌صورت نقدی · هرات برای نادر",
  );
  // Rewording the route makes it the shopkeeper's, and the number still follows.
  note = typeHawalaNote(note, "حواله #2107 · از حساب سیلاب به کریم", source);
  assert.equal(note.follows, "number");
  assert.equal(text(note, moved), "حواله #2108 · از حساب سیلاب به کریم");
  // Deleting into the number lets go of that too, and typing it again takes it back.
  note = typeHawalaNote(note, "حواله #210", source);
  assert.equal(note.follows, "nothing");
  assert.equal(text(note, moved), "حواله #210");
  assert.equal(typeHawalaNote(note, whole.fa, source).follows, "all");
  // A longer word or number is a different one.
  assert.equal(typeHawalaNote(automatic, whole.fa + "ی", source).follows, "number");
  assert.equal(typeHawalaNote(automatic, "حواله #21075", source).follows, "nothing");
  assert.equal(typeHawalaNote(automatic, "حواله #", { number: "" }).follows, "nothing");
  // Before any name is known, the note is ready to take them.
  const early = typeHawalaNote(automatic, "حواله #2107 نقد", { number: "2107" });
  assert.equal(text(early), whole.fa + " نقد");
});

test("whatever is typed stays exactly as typed", () => {
  for (const typed of [whole.fa, whole.fa + "، x", "حواله #2107", "حواله #2107 ·", "x", "", " "])
    assert.equal(text(typeHawalaNote(automatic, typed, source)), typed);
});

test("a language rewrites the whole automatic text and keeps the shopkeeper's words", () => {
  const change = (typed: string, to: "fa" | "ps" | "en", from = automatic) =>
    text(translateHawalaNote(typeHawalaNote(from, typed, source), to, source));
  assert.equal(change(whole.fa, "en"), whole.en);
  assert.equal(change(whole.fa, "ps"), whole.ps);
  assert.equal(change(whole.fa + " برای نادر", "en"), whole.en + " برای نادر");
  // A short note, as phones write it, becomes the whole one.
  assert.equal(change("حواله #2107", "fa"), whole.fa);
  assert.equal(change("حواله #2107 برای نادر", "ps"), whole.ps + " · برای نادر");
  assert.equal(change("حواله #2107، نادر", "en"), whole.en + " · نادر");
  // Text of their own keeps standing behind it, also with an old number.
  assert.equal(change("پول نادر", "en"), whole.en + " · پول نادر");
  assert.equal(change("حواله #6 برای نادر", "en"), whole.en + " · برای نادر");
  assert.equal(change("", "en"), whole.en);
  // Taking words out of the automatic text is undone, and adding some is not.
  const english = { ...automatic, language: "en" as const };
  assert.equal(change(whole.en.replace(" in cash", ""), "fa", english), whole.fa);
  assert.equal(
    change(whole.en.replace(" in cash", " by hand"), "fa", english),
    whole.fa + " · by hand",
  );
  assert.equal(
    change(whole.en.replace("کریم in cash", "کریم in cash, for school"), "fa", english),
    whole.fa + " · for school",
  );
  assert.equal(change(whole.fa.slice(1), "en"), whole.en);
});

test("a saved note is read back with its number, language, names and correction", () => {
  for (const language of ["fa", "ps", "en"] as const) {
    const read = readHawalaNote(whole[language] + " x", "fa", about);
    assert.deepEqual(read, {
      language,
      action: undefined,
      number: "2107",
      follows: "all",
      words: " x",
    });
  }
  // Without access to the journal only the number can be recognised.
  assert.equal(readHawalaNote(whole.ps, "ps")?.follows, "number");
  assert.deepEqual(readHawalaNote("حواله #2107 برای احمد", "fa", about), {
    language: "fa",
    action: undefined,
    number: "2107",
    follows: "number",
    words: " برای احمد",
  });
  assert.equal(readHawalaNote("حواله #2107", "ps")?.language, "ps");
  assert.equal(readHawalaNote("حواله #2107", "en")?.language, "fa");
  assert.equal(
    readHawalaNote(automaticHawalaNote("ps", source, "cancel"), "fa", about)?.action,
    "cancel",
  );
  assert.deepEqual(readHawalaNote("سمون: حواله #AF-2026/12.21_1، x", "fa"), {
    language: "ps",
    number: "AF-2026/12.21_1",
    follows: "number",
    words: "، x",
    action: "edit",
  });
  assert.equal(readHawalaNote("Cancelled: Hawala #۲۱۰۷. Paid")?.words, ". Paid");
  for (const other of ["", "برای احمد", "حواله 2107", "# 2107", "The Hawala #5"])
    assert.equal(readHawalaNote(other), null);
});

test("names are recognised after the server tidied their spaces and direction marks", () => {
  const messy = { ...about, sender: " \u200fسیلاب   خان ", recipient: "کریم\u200e" };
  const note = savedHawalaNote(automatic, { number: "5", about: messy });
  assert.equal(note, "حواله #5 · از حساب سیلاب خان به کریم به‌صورت نقدی · هرات، انجیل");
  assert.equal(readHawalaNote(note, "fa", messy)?.follows, "all");
});

test("pasted line breaks and direction marks become spaces, within the limit", () => {
  assert.equal(cleanHawalaNote("  برای\n\tاحمد\u202e خان\u2028 \ufeff"), "برای احمد خان");
  assert.equal(cleanHawalaNote("می\u200cرود\u200f"), "می\u200cرود\u200f");
  assert.equal(cleanHawalaNote("a\ud800b"), "a b");
  assert.equal(cleanHawalaNote("\n \u2067"), "");
  assert.equal(Array.from(cleanHawalaNote("😀".repeat(300))).length, 240);
  assert.equal(cleanHawalaNote("a".repeat(239) + " b"), "a".repeat(239));
});

test("an empty field saves the automatic note, and long words push out the names", () => {
  assert.equal(savedHawalaNote({ ...automatic, follows: "nothing" }, source), whole.fa);
  assert.equal(savedHawalaNote({ ...automatic, follows: "nothing" }, { number: "" }), "");
  const long = " " + "ب".repeat(200);
  assert.equal(savedHawalaNote({ ...automatic, words: long }, source), "حواله #2107" + long);
  const names = { ...about, sender: "س".repeat(100), recipient: "ک".repeat(100) };
  for (const language of ["fa", "ps", "en"] as const) {
    const note = savedHawalaNote({ ...automatic, language }, { number: "1", about: names });
    assert.ok(Array.from(note).length <= 240);
    assert.equal(readHawalaNote(note, language, names)?.language, language);
  }
});

const book: WebLedger = {
  vault_id: "book",
  name: "Shop",
  role: "owner",
  currency: "AFN",
  legacy_currency: "AFN",
  default_entry_currency: "AFN",
  enabled_currencies: ["AFN"],
  archived_at_ms: null,
  server_seq: 0,
  hlc_last: { pms: 1, l: 0, did: "device" },
  device_registered: true,
  incomplete_people: 0,
  people: [],
  entries: [],
  hawala_notes: true,
};
const person = (relationship_id: string, bill_language?: string) =>
  ({ relationship_id, user_id: relationship_id, name: relationship_id, bill_language }) as never;
const entry = (
  id: string,
  relationship_id: string,
  note: string | null,
  at = 1,
  hawala = "h",
  hawala_description?: HawalaDetails,
) =>
  ({
    id,
    relationship_id,
    hawala_id: hawala,
    hawala_description,
    note,
    type: "debt",
    amount_afn: "1",
    currency: "AFN",
    created_at: 1,
    recorded_at_ms: at,
    is_deleted: false,
  }) as unknown as WebEntry;

test("the customer's bill language wins, then the last choice, then the Kaata's", () => {
  assert.equal(hawalaNoteLanguage(book), "fa");
  assert.equal(hawalaNoteLanguage({ ...book, bill_language: "auto" }), "fa");
  assert.equal(hawalaNoteLanguage({ ...book, bill_language: "ps" }), "ps");
  rememberHawalaNoteLanguage("book", "en");
  assert.equal(hawalaNoteLanguage({ ...book, bill_language: "ps" }), "en");
  assert.equal(hawalaNoteLanguage({ ...book, vault_id: "other" }), "fa");
  assert.equal(hawalaNoteLanguage(book, person("a", "ps")), "ps");
  assert.equal(hawalaNoteLanguage(book, person("a", "ask")), "en");
  saved.set("kaata_hawala_note_language:book", "de");
  assert.equal(hawalaNoteLanguage(book), "fa");
});

const hawala = (changes: Partial<HawalaInput> = {}) =>
  ({
    id: "h",
    revision: 1,
    direction: "sent",
    number: "2107",
    currency: "AFN",
    amount_minor: 100,
    occurred_at_ms: 1,
    origin: "",
    destination: "هرات",
    district: "",
    sender: { name: "سیلاب", phone: "", relationship_id: "a", settlement: "ledger" },
    recipient: { name: "کریم", phone: "", relationship_id: "b", settlement: "ledger" },
    ...changes,
  }) as HawalaRecord;
const both = (ids: readonly string[], currency = "AFN") =>
  ids.map((relationship_id) => ({ relationship_id, currency }));

test("a correction says as much as the account already says about the hawala", () => {
  const previous = hawala();
  const details = hawalaDetails(previous);
  const next = hawala({
    number: "2108",
    recipient: { ...previous.recipient, name: "نبی" },
    destination: "بلخ",
  });
  const ledger: WebLedger = {
    ...book,
    people: [person("a"), person("b", "en")],
    entries: [
      entry("3", "a", "اصلاح حواله #2107 old", 9, "h", details),
      entry(
        "1",
        "a",
        automaticHawalaNote("ps", { number: "2107", about: details }) + " برای نادر",
        2,
        "h",
        details,
      ),
      entry("7", "a", "حواله #1 other", 1, "other"),
    ],
  };
  // The whole text stays whole, in its language, with the new names.
  assert.deepEqual(hawalaChangeNotes(ledger, previous, next, both(["a", "b"])), {
    "a:AFN": "سمون: حواله #2108 · د سیلاب له حسابه د نبی حساب ته · بلخ برای نادر",
    // This account joins the hawala now.
    "b:AFN": "Correction: Hawala #2108 · From سیلاب’s account to نبی’s account · بلخ",
  });
  assert.equal(
    hawalaChangeNotes(ledger, previous, null, both(["a"]))["a:AFN"],
    "لغوه: حواله #2107 · د سیلاب له حسابه د کریم حساب ته · هرات برای نادر",
  );
  // Names the shopkeeper left out of the first note stay out.
  const kept = (note: string, language?: string) =>
    hawalaChangeNotes(
      {
        ...ledger,
        people: [person("a", language)],
        entries: [entry("1", "a", note, 2, "h", details)],
      },
      previous,
      next,
      both(["a"]),
    )["a:AFN"];
  assert.equal(kept("حواله #2107"), "اصلاح حواله #2108");
  assert.equal(kept("حواله #2107", "ps"), "سمون: حواله #2108");
  assert.equal(kept("Hawala #2107 for Ahmad"), "Correction: Hawala #2108 for Ahmad");
  assert.equal(kept("پول احمد"), "اصلاح حواله #2108 پول احمد");
  assert.equal(Array.from(kept("حواله #2107 " + "ب".repeat(228))).length, 240);
});

test("an account that leaves the hawala reads about the one that is taken back", () => {
  const previous = hawala();
  const details = hawalaDetails(previous);
  const ledger: WebLedger = {
    ...book,
    people: [person("a", "en"), person("b", "en")],
    entries: [
      entry(
        "1",
        "a",
        automaticHawalaNote("en", { number: "2107", about: details }),
        2,
        "h",
        details,
      ),
      entry(
        "2",
        "b",
        automaticHawalaNote("en", { number: "2107", about: details }),
        2,
        "h",
        details,
      ),
    ],
  };
  const next = hawala({
    currency: "USD",
    destination: "بلخ",
    recipient: { name: "نبی", phone: "", settlement: "cash" },
  });
  const notes = hawalaChangeNotes(ledger, previous, next, [
    ...both(["a", "b"]),
    ...both(["a"], "USD"),
  ]);
  const old = "Correction: Hawala #2107 · From سیلاب’s account to کریم’s account · هرات";
  assert.deepEqual(notes, {
    "a:AFN": old,
    "b:AFN": old,
    "a:USD": "Correction: Hawala #2107 · From سیلاب’s account to نبی in cash · بلخ",
  });
  // Each is recognised again with what the server says about that entry.
  assert.equal(readHawalaNote(notes["a:AFN"], "fa", details)?.follows, "all");
  assert.equal(readHawalaNote(notes["a:USD"], "fa", hawalaDetails(next))?.follows, "all");
  assert.deepEqual(
    hawalaPostings({ ...ledger, shared_private_entries: [entry("0", "z", "x", 1)] }, "h").map(
      (row) => row.id,
    ),
    ["0", "1", "2"],
  );
});

test("a saved note opens with everything needed to change it on the spot", () => {
  const opened = openHawalaNote(entry("1", "a", whole.ps + " برای نادر", 1, "h", about), "fa");
  assert.deepEqual(opened.source, source);
  assert.equal(opened.note.language, "ps");
  assert.equal(
    savedHawalaNote(translateHawalaNote(opened.note, "en", source), source),
    whole.en + " برای نادر",
  );
  // The server still knows the number of a note that lost it.
  const lost = openHawalaNote(
    entry("1", "a", "پول نادر", 1, "h", { ...about, number: "2107" }),
    "ps",
  );
  assert.equal(lost.note.follows, "nothing");
  assert.equal(lost.source?.number, "2107");
  assert.equal(openHawalaNote(entry("1", "a", "پول نادر"), "ps").source, null);
});

test("a bill adds names only to a bare reference, the private history to every note without them", () => {
  const line = "From سیلاب’s account to کریم in cash · هرات, انجیل";
  const about1 = (note: string | null) => entry("1", "a", note, 1, "h", about);
  for (const [note, bill, history] of [
    ["حواله #2107", line, line],
    [null, line, line],
    ["اصلاح حواله #2107", line, line],
    [whole.fa, null, null],
    [whole.fa + " برای نادر", null, null],
    ["حواله #2107 برای نادر", null, line],
    ["پول نادر", null, line],
  ] as const) {
    assert.equal(billHawalaDescription(about1(note), "en"), bill);
    assert.equal(missingHawalaDescription(about1(note), "en"), history);
  }
  assert.equal(missingHawalaDescription(entry("1", "a", "حواله #1"), "en"), null);
});

test("the journal sees only what the shopkeeper added", () => {
  const found = hawalaOwnWords({
    ...book,
    entries: [
      entry("1", "a", "حواله #2107 · برای احمد"),
      entry("2", "a", "اصلاح حواله #2107 برای احمد", 3),
      entry("3", "b", "حواله #2107"),
      entry("4", "b", "Money for Karim", 1, "two"),
      { ...entry("5", "b", "Deleted", 1, "three"), is_deleted: true },
      { ...entry("6", "b", "Tea"), hawala_id: null },
      entry("7", "a", whole.ps, 1, "four", about),
      entry("8", "a", whole.ps + "، برای نادر", 1, "five", about),
    ],
  });
  assert.deepEqual(
    [...found].map(([id, accounts]) => [id, [...accounts]]),
    [
      ["h", [["a", "برای احمد"]]],
      ["two", [["b", "Money for Karim"]]],
      ["five", [["a", "برای نادر"]]],
    ],
  );
});
