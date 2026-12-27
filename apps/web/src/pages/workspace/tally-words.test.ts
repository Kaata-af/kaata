import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  editCopy,
  type EditKey,
  type RecordAction,
  type RecordPill,
  type RecordQuestion,
  type RecordText,
} from "../../lib/mobile-domain";
import type { Lang } from "../../lib/i18n";
import { workspaceCopy } from "./copy";
import { recordIcons } from "./RecordActions";
import { shortName, tallyWords } from "./tally-words";

const langs: Lang[] = ["en", "fa", "ps"];
const words = (lang: Lang) =>
  tallyWords(lang, { incoming: workspaceCopy[lang].received, outgoing: workspaceCopy[lang].gave });
/** Without the marks that keep a value in its own reading direction. */
const plain = (text: string) => text.replace(/[\u2066-\u2069]/g, "");
const phone = (path: string) =>
  readFileSync(new URL(`../../../../mobile/lib/${path}`, import.meta.url), "utf8");
const day = new Date(2026, 11, 20, 9, 5).getTime();
const karim = { text: "Karim" };

test("the same words are the same object, so that a row can stay as it is", () => {
  assert.equal(words("fa"), words("fa"));
  assert.notEqual(words("fa"), words("ps"));
  assert.notEqual(words("en"), tallyWords("en", { incoming: "Paid", outgoing: "Took" }));
});

test("a browser never speaks of this phone", () => {
  for (const lang of langs)
    for (const key of Object.keys(editCopy[lang]) as EditKey[])
      assert.doesNotMatch(
        words(lang).edit(key),
        /this phone|این تلفون|دې ټیلیفون|دې تلفون/i,
        `${lang}, ${key}`,
      );
});

test("values keep their own direction, and nothing stays open", () => {
  const en = words("en");
  assert.equal(en.amount(500000, "AFN"), "\u20665,000 AFN\u2069");
  const says: RecordText = {
    key: "replaced",
    values: { amount: { money: { minor: 50000, currency: "AFN" } }, date: { date: day } },
  };
  assert.equal(
    plain(en.text(says)),
    "Replaced by 500 AFN on 20 Dec 2026. This one no longer counts.",
  );
  for (const lang of langs) {
    assert.doesNotMatch(words(lang).text(says), /[{}]/);
    assert.match(
      words(lang).text({ key: "whyPendingMine", values: { name: karim } }),
      /\u2068Karim\u2069/,
    );
  }
  assert.equal(
    plain(en.value({ tally: { side: "gave", minor: 500050, currency: "USD" } })),
    "I gave 5,000.50 USD",
  );
});

test("a shop's own names for the two sides are used", () => {
  const own = tallyWords("en", { incoming: "Paid", outgoing: "Took" });
  assert.equal(own.side("gave"), "Took");
  assert.match(
    plain(own.value({ tally: { side: "received", minor: 100, currency: "AFN" } })),
    /^Paid 1 AFN$/,
  );
});

test("every button has a word and a sign, and none is a number that is missing", () => {
  const values = { name: karim, number: { text: "12" } };
  for (const lang of langs)
    for (const action of Object.keys(recordIcons) as RecordAction[]) {
      const label = words(lang).action({ action, values });
      assert.ok(plain(label).length > 1, `${lang}, ${action}`);
      assert.doesNotMatch(label, /[{}]/, `${lang}, ${action}`);
    }
  assert.equal(
    plain(words("en").action({ action: "openBill", values: { number: { text: "12" } } })),
    "Open bill 12",
  );
  assert.equal(
    words("en").action({ action: "openBill", values: { number: { text: "" } } }),
    "Open bill",
  );
  assert.equal(words("en").action({ action: "openHawala" }), "Open hawala");
});

test("the states are the phone's words", () => {
  const source = phone("i18n.ts");
  const keys: Partial<Record<RecordPill, string>> = {
    pending: "tab.status.pending",
    accepted: "tab.status.accepted",
    rejected: "tab.status.disputed",
  };
  for (const [pill, key] of Object.entries(keys)) {
    const texts = [...source.matchAll(new RegExp(`"${key}":\\s*"([^"]+)"`, "g"))].map(
      (hit) => hit[1],
    );
    assert.equal(texts.length, 3, key);
    for (const lang of langs)
      assert.ok(texts.includes(words(lang).pill(pill as RecordPill)), `${lang}, ${pill}`);
  }
  for (const lang of langs)
    for (const pill of [
      "sending",
      "recorded",
      "corrected",
      "undone",
      "fix",
      "drop",
      "notSent",
      "settled",
    ] as const)
      assert.ok(words(lang).pill(pill).length > 1, `${lang}, ${pill}`);
});

test("a question says which tally it is, then what happens", () => {
  const question: RecordQuestion = {
    title: {
      key: "askDeleteTally",
      values: { what: { tally: { side: "gave", minor: 500000, currency: "AFN" } } },
    },
    about: { date: day, note: "2 bags of rice" },
    body: [
      {
        key: "thenTheyOwe",
        values: { name: karim, amount: { money: { minor: 740000, currency: "AFN" } } },
      },
      { key: "canUndo" },
    ],
    confirm: "delete",
    red: true,
    undo: true,
  };
  for (const lang of ["fa", "ps"] as const) {
    const w = words(lang);
    const date = w.date(day);
    assert.match(date, /^\u2067\u2066۲۰\u2069\u00a0.+\u00a0\u2066۲۰۲۶\u2069\u2069$/);
    for (const name of ["Omar", "کریم"]) {
      for (const currency of ["AFN", "USD", "AUM", "AGM"]) {
        const money = { minor: 1250, currency };
        const q = w.question({
          ...question,
          about: { lead: [{ text: name }, { money }], date: day, note: null },
        });
        const amount = w.amount(1250, currency);
        assert.equal(q.lines[0], `\u2067\u2068${name}\u2069، ${amount}، ${date}.\u2069`);
      }
    }
  }
  const en = words("en").question(question);
  assert.deepEqual(
    { ...en, title: plain(en.title), lines: en.lines.map(plain) },
    {
      title: "Delete “I gave 5,000 AFN”?",
      lines: [
        "20 Dec 2026, 2 bags of rice.",
        "Then Karim owes you 7,400 AFN. You can undo it for a moment.",
      ],
      confirm: "Delete",
      keep: "Keep it",
      red: true,
    },
  );
  const lead = words("en").question({ ...question, about: { ...question.about!, lead: [karim] } });
  assert.match(plain(lead.lines[0]), /^Karim, 20 Dec 2026, 2 bags/);
  for (const lang of langs) {
    const asked = words(lang).question(question);
    assert.equal(asked.lines.length, 2);
    assert.equal(asked.confirm, editCopy[lang].delete);
    assert.equal(asked.keep, editCopy[lang].keep);
    if (lang !== "en") assert.doesNotMatch(plain(asked.lines.join(" ")), /, |\?/);
  }
});

test("a comparison is read as before and now", () => {
  assert.equal(
    plain(
      words("en").change({
        field: "amount",
        before: { money: { minor: 500000, currency: "AFN" } },
        after: { money: { minor: 50000, currency: "AFN" } },
      }),
    ),
    "Amount: before 5,000 AFN, now 500 AFN",
  );
  assert.match(
    plain(words("en").change({ field: "note", before: null, after: { text: "rice" } })),
    /^Note: before .+, now rice$/,
  );
});

test("the page and the shared rules say the same word for the same thing", () => {
  for (const lang of langs) {
    const [copy, edit] = [workspaceCopy[lang], editCopy[lang]];
    for (const key of ["edit", "delete", "close"] as const) assert.equal(copy[key], edit[key]);
    // Cancel is a word for a hawala. A form is closed.
    assert.equal(copy.cancel, edit.close);
  }
  for (const text of Object.values(workspaceCopy.en)) assert.doesNotMatch(text, /\bentr(y|ies)\b/i);
  for (const text of Object.values(workspaceCopy.ps)) assert.doesNotMatch(text, /معامل/);
});

test("the short name leaves out what is no name on its own, as on the phone", () => {
  assert.equal(shortName("Haji Karim Noori"), "Haji Karim");
  assert.equal(shortName("  Farid   Noori "), "Farid");
  assert.equal(shortName("حاجی محمد کریم نوری"), "حاجی محمد کریم");
  assert.equal(shortName("Haji"), "Haji");
  const list = (source: string) => {
    const [, body] = source.match(/const titles = new Set\(\s*\(([\s\S]*?)\)\.split\(" "\)/)!;
    return [...body.matchAll(/"([^"]*)"/g)].map((part) => part[1]).join("");
  };
  const mine = readFileSync(new URL("./tally-words.ts", import.meta.url), "utf8");
  assert.equal(list(mine), list(phone("edit-text.ts")));
});
