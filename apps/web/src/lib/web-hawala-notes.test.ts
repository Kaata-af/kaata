import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { HawalaRecord } from "./mobile-domain";
import {
  cleanHawalaNote,
  hawalaChangeNotes,
  hawalaNoteLanguage,
  hawalaNoteText,
  hawalaOwnWords,
  hawalaPostings,
  hawalaReference,
  readHawalaNote,
  rememberHawalaNoteLanguage,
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

const automatic: HawalaNote = { language: "fa", reference: true, words: "" };

test("the automatic note is the reference phones write, in the chosen language", () => {
  assert.equal(hawalaReference("fa", "2107"), "حواله #2107");
  assert.equal(hawalaReference("ps", "2107"), "حواله #2107");
  assert.equal(hawalaReference("en", "2107"), "Hawala #2107");
  assert.equal(hawalaReference("fa", "2107", "edit"), "اصلاح حواله #2107");
  assert.equal(hawalaReference("fa", "2107", "cancel"), "لغو حواله #2107");
  assert.equal(hawalaReference("ps", "2107", "edit"), "سمون: حواله #2107");
  assert.equal(hawalaReference("en", "2107", "cancel"), "Cancelled: Hawala #2107");
});

test("typing after the reference keeps it tied to the number and the language", () => {
  let note = typeHawalaNote(automatic, "حواله #2107 برای احمد", "2107");
  assert.deepEqual(note, { language: "fa", reference: true, words: " برای احمد" });
  assert.equal(hawalaNoteText(note, "2108"), "حواله #2108 برای احمد");
  note = translateHawalaNote(note, "en");
  assert.equal(hawalaNoteText(note, "2108"), "Hawala #2108 برای احمد");
  // Deleting into the reference lets go of it, and typing it again takes it back.
  note = typeHawalaNote(note, "Hawala #210 برای احمد", "2108");
  assert.equal(note.reference, false);
  assert.equal(hawalaNoteText(note, "9"), "Hawala #210 برای احمد");
  assert.equal(typeHawalaNote(note, "Hawala #2108 برای احمد", "2108").reference, true);
  // A longer number is a different reference.
  assert.equal(typeHawalaNote(automatic, "حواله #21075", "2107").reference, false);
  assert.equal(typeHawalaNote(automatic, "حواله #2107، احمد", "2107").words, "، احمد");
  assert.equal(typeHawalaNote(automatic, "حواله #", "").reference, false);
});

test("a language puts the reference back in front of words that replaced it", () => {
  const own: HawalaNote = { language: "fa", reference: false, words: "  برای احمد " };
  assert.equal(hawalaNoteText(translateHawalaNote(own, "en"), "7"), "Hawala #7 برای احمد");
  assert.equal(hawalaNoteText(translateHawalaNote({ ...own, words: "" }, "ps"), "7"), "حواله #7");
  const old = { ...own, words: "حواله #6 برای احمد" };
  assert.equal(hawalaNoteText(translateHawalaNote(old, "en"), "7"), "Hawala #7 برای احمد");
});

test("a saved note is read back with its number, language and correction", () => {
  assert.deepEqual(readHawalaNote("حواله #2107 برای احمد"), {
    language: "fa",
    action: undefined,
    number: "2107",
    words: " برای احمد",
  });
  assert.equal(readHawalaNote("حواله #2107", "ps")?.language, "ps");
  assert.equal(readHawalaNote("حواله #2107", "en")?.language, "fa");
  assert.deepEqual(readHawalaNote("سمون: حواله #AF-2026/12.21_1، x", "fa"), {
    language: "ps",
    number: "AF-2026/12.21_1",
    words: "، x",
    action: "edit",
  });
  assert.deepEqual(readHawalaNote("Cancelled: Hawala #۲۱۰۷. Paid"), {
    language: "en",
    number: "۲۱۰۷",
    words: ". Paid",
    action: "cancel",
  });
  for (const text of ["", "برای احمد", "حواله 2107", "# 2107", "The Hawala #5"])
    assert.equal(readHawalaNote(text), null);
});

test("pasted line breaks and direction marks become spaces, within the limit", () => {
  assert.equal(cleanHawalaNote("  برای\n\tاحمد\u202e خان\u2028 \ufeff"), "برای احمد خان");
  assert.equal(cleanHawalaNote("می\u200cرود\u200f"), "می\u200cرود\u200f");
  assert.equal(cleanHawalaNote("a\ud800b"), "a b");
  assert.equal(cleanHawalaNote("\n \u2067"), "");
  assert.equal(Array.from(cleanHawalaNote("😀".repeat(300))).length, 240);
  assert.equal(cleanHawalaNote("a".repeat(239) + " b"), "a".repeat(239));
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
const entry = (id: string, relationship_id: string, note: string | null, at = 1, hawala = "h") =>
  ({
    id,
    relationship_id,
    hawala_id: hawala,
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

test("a correction repeats the account's own words after its new reference", () => {
  const previous = { id: "h", number: "2107" } as HawalaRecord;
  const ledger: WebLedger = {
    ...book,
    people: [person("a"), person("b", "ps"), person("c", "en"), person("d"), person("new", "en")],
    entries: [
      entry("3", "a", "اصلاح حواله #2107 old", 9),
      entry("1", "a", "حواله #2107 برای احمد", 2),
      entry("4", "b", "حواله #2107", 2),
      entry("5", "c", "Hawala #2107 for Ahmad", 2),
      entry("6", "d", "پول احمد", 2),
      entry("7", "a", "حواله #1 other", 1, "other"),
    ],
  };
  assert.deepEqual(
    hawalaChangeNotes(ledger, previous, "2108", "edit", ["a", "b", "c", "d", "new"]),
    {
      a: "اصلاح حواله #2108 برای احمد",
      b: "سمون: حواله #2108",
      c: "Correction: Hawala #2108 for Ahmad",
      d: "اصلاح حواله #2108 پول احمد",
      new: "Correction: Hawala #2108",
    },
  );
  assert.equal(
    hawalaChangeNotes(ledger, previous, "2107", "cancel", ["a"]).a,
    "لغو حواله #2107 برای احمد",
  );
  const long = { ...ledger, entries: [entry("1", "a", "حواله #2107 " + "ب".repeat(228))] };
  assert.equal(Array.from(hawalaChangeNotes(long, previous, "2107", "edit", ["a"]).a).length, 240);
  assert.deepEqual(
    hawalaPostings({ ...ledger, shared_private_entries: [entry("0", "z", "x", 1)] }, "h").map(
      (row) => row.id,
    ),
    ["0", "1", "4", "5", "6", "3"],
  );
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
    ],
  });
  assert.deepEqual(
    [...found].map(([id, accounts]) => [id, [...accounts]]),
    [
      ["h", [["a", "برای احمد"]]],
      ["two", [["b", "Money for Karim"]]],
    ],
  );
});
