import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider, type Lang } from "../../lib/i18n";
import { editCopy, NO_FACTS, type EntryFacts } from "../../lib/mobile-domain";
import type { WebTab, WebTabEntry } from "../../lib/web-tabs";
import { workspaceCopy } from "./copy";
import { privateRecord, sharedRecord, tallyPlaces } from "./tally-entry";
import {
  book,
  correction,
  customer,
  DAY,
  EARLIER,
  privateRow,
  sharedRow,
  sharedTab,
} from "./tally-fixture";
import { TallyList, TallyRow, tallyRowId, type TallyRowProps } from "./TallyRow";
import { tallyWords } from "./tally-words";

const langs: Lang[] = ["en", "fa", "ps"];
const none = () => {};
const wordsOf = (lang: Lang) =>
  tallyWords(lang, { incoming: workspaceCopy[lang].received, outgoing: workspaceCopy[lang].gave });
const places = tallyPlaces({
  ledger: book(),
  person: customer(),
  owner: "Matee",
  writable: true,
  books: true,
});
const mark = (props: Partial<TallyRowProps>, lang: Lang = "en") =>
  renderToStaticMarkup(
    <I18nProvider initial={lang}>
      <TallyList>
        <TallyRow
          entry={privateRecord(privateRow())}
          {...places.private(privateRow())}
          words={wordsOf(lang)}
          open={false}
          onToggle={none}
          onAction={none}
          {...props}
        />
      </TallyList>
    </I18nProvider>,
  ).replace(/[\u2066-\u2069]/g, "");
const shared = (
  row: Partial<WebTabEntry>,
  props: Partial<TallyRowProps> = {},
  lang: Lang = "en",
  tab: WebTab = sharedTab(),
) =>
  mark(
    {
      entry: sharedRecord(tab, sharedRow(row), false),
      ...places.shared(tab),
      clock: true,
      ...props,
    },
    lang,
  );

/** The words of the bar, in the order in which they stand and are reached. */
const bar = (html: string) => {
  const [, inside = ""] = html.match(/<div class="record-actions[^>]*>([\s\S]*?)<\/div>/) ?? [];
  return [...inside.matchAll(/<\/svg><span>([^<]+)<\/span><\/span><\/button>/g)].map(
    (hit) => hit[1],
  );
};
const barLabels = (html: string) => {
  const [, inside = ""] = html.match(/<div class="record-actions[^>]*>([\s\S]*?)<\/div>/) ?? [];
  return [...inside.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map((hit) => hit[1]);
};
const shortcuts = (html: string) => {
  const [, inside = ""] = html.match(/<span class="tally-short"[^>]*>([\s\S]*?)<\/span>/) ?? [];
  return [...inside.matchAll(/aria-label="([^"]+)"/g)].map((hit) => hit[1]);
};
/** What a screen reader and an eye get, without the marks around it. */
const text = (html: string) =>
  html
    .replace(/<svg[\s\S]*?<\/svg>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const facts = (change: Partial<EntryFacts>): EntryFacts => ({ ...NO_FACTS, photos: 0, ...change });

test("closed: a real button that opens it, the shortcuts, and no bar", () => {
  const html = mark({ left: 1240000 });
  assert.match(html, new RegExp(`<li id="${tallyRowId("e1")}" class="tally-row"`));
  assert.match(
    html,
    /<button[^>]*class="workspace-icon-button tally-open"[^>]*aria-expanded="false"/,
  );
  assert.match(html, /aria-label="I gave 5,000 AFN, 27 Dec 2026"/);
  assert.deepEqual(shortcuts(html), ["Edit, I gave 5,000 AFN", "Delete, I gave 5,000 AFN"]);
  assert.doesNotMatch(html, /record-actions|tally-panel|data-open/);
  assert.match(text(html), /I gave .*5,000 AFN .*27 Dec 2026 .*2 bags of rice .*They owe/);
});

test("open: Edit first and Delete last, and the shortcuts step back without moving anything", () => {
  const html = mark({ open: true });
  assert.match(html, /aria-expanded="true"/);
  assert.deepEqual(bar(html), ["Edit", "Delete"]);
  assert.deepEqual(barLabels(html), ["Edit, I gave 5,000 AFN", "Delete, I gave 5,000 AFN"]);
  assert.match(html, /class="workspace-button danger-quiet"[^>]*aria-label="Delete/);
  // Their place stays, and neither a pointer nor the keyboard finds them twice.
  assert.match(html, /<span class="tally-short" data-resting="true" inert=""/);
  for (const lang of langs)
    assert.deepEqual(bar(mark({ open: true }, lang)), [editCopy[lang].edit, editCopy[lang].delete]);
});

test("only an opened tally carries the bar, also in a long list", () => {
  const rows = Array.from({ length: 400 }, (_, index) => privateRow({ id: `e${index}` }));
  const { account, rights } = places.private(rows[0]);
  const began = performance.now();
  const html = renderToStaticMarkup(
    <I18nProvider initial="en">
      <TallyList>
        {rows.map((row) => (
          <TallyRow
            key={row.id}
            entry={privateRecord(row)}
            account={account}
            rights={rights}
            words={wordsOf("en")}
            open={row.id === "e7"}
            onToggle={none}
            onAction={none}
          />
        ))}
      </TallyList>
    </I18nProvider>,
  );
  const took = performance.now() - began;
  assert.equal(html.match(/class="tally-row"/g)!.length, 400);
  assert.equal(html.match(/class="record-actions/g)!.length, 1);
  assert.ok(took < 1500, `${took} ms`);
});

test("a button that stands alone keeps its side", () => {
  const mine = shared({ proposal: correction("a") }, { open: true });
  assert.deepEqual(bar(mine), ["Take back"]);
  assert.match(mine, /class="record-actions" data-alone="end"/);
  const settled = mark({ open: true, settled: EARLIER });
  assert.deepEqual(bar(settled), ["Record a correction"]);
  assert.match(settled, /class="record-actions" data-alone="start"/);
  assert.match(text(settled), /This account was settled on 20 Dec 2026\./);
  assert.deepEqual(shortcuts(settled), []);
});

test("somebody else's question is on the closed row, and is answered in the opened one", () => {
  const closed = shared({ proposal: correction("b") });
  assert.match(text(closed), /Karim asks for this correction/);
  assert.deepEqual(bar(closed), []);
  const open = shared({ proposal: correction("b") }, { open: true, balance: 1240000 });
  assert.deepEqual(bar(open), ["Keep the old one", "Use the new one"]);
  // It is said once.
  assert.equal(text(open).match(/Karim asks for this correction/g)!.length, 1);
  assert.match(text(open), /Amount: before 5,000 AFN, now 500 AFN/);
  // 12,400 without 5,000 and with 500.
  assert.match(text(open), /Then Karim owes you 7,900 AFN\./);
  assert.doesNotMatch(open, /class="workspace-button danger/);

  const removal = {
    removal_state: "pending",
    removal_request_id: "q2",
    removal_requested_by: "b",
  } as const;
  assert.match(text(shared(removal)), /Karim asks to delete this/);
  const asked = shared(removal, { open: true });
  assert.deepEqual(bar(asked), ["Keep it", "Yes, delete"]);
  assert.equal(text(asked).match(/Karim asks to delete this/g)!.length, 1);
});

test("a new tally that waits for me has its answers without being opened", () => {
  for (const open of [false, true]) {
    const html = shared({ status: "pending", created_by: "b" }, { open });
    assert.deepEqual(bar(html), ["Reject", "Accept"]);
    assert.match(html, /data-status="pending"/);
  }
  assert.deepEqual(bar(shared({ status: "pending", created_by: "b" }, { picking: true })), []);
});

test("deleted: it keeps its place, says so and offers Undo", () => {
  for (const lang of langs) {
    const closed = mark({ deleted: "undo", left: undefined }, lang);
    assert.match(closed, /data-gone="true"/);
    assert.ok(text(closed).includes(editCopy[lang].deletedHere));
    assert.ok(text(closed).includes(editCopy[lang].undo));
    assert.deepEqual(bar(mark({ deleted: "undo", open: true }, lang)), [editCopy[lang].undo]);
  }
  const again = shared({}, { deleted: "again", open: true });
  assert.deepEqual(bar(again), ["Record again"]);
  const gone = shared({ voided_by_entry_id: "v1" });
  assert.match(gone, /data-struck="true"/);
  assert.match(text(gone), /Deleted/);
  assert.doesNotMatch(gone, /class="tally-link"/);
});

test("what was replaced or did not count is struck, and says why when opened", () => {
  const rejected = shared({ status: "disputed" }, { open: true });
  assert.match(rejected, /data-struck="true"/);
  assert.doesNotMatch(rejected, /data-gone/);
  assert.deepEqual(bar(rejected), ["Record again"]);
  assert.match(text(rejected), /Karim rejected this\. It does not count\./);
});

test("one works: its sign turns, its word stays, and the other takes no press", () => {
  const html = mark({ open: true, busy: "delete" });
  const [, inside] = html.match(/<div class="record-actions[^>]*>([\s\S]*?)<\/div>/)!;
  assert.match(
    inside,
    /aria-busy="true"[^>]*><span class="record-label"><span class="workspace-spinner"/,
  );
  assert.match(inside, /<span>Delete<\/span>/);
  assert.equal(inside.match(/aria-disabled="true"/g)!.length, 2);
  // It doesn't turn grey for the blink of an eye either.
  assert.doesNotMatch(inside, / disabled=""/);
});

test("selecting: one checkbox for the row, and no other button in the way", () => {
  const html = mark({ open: true, picking: true, pickable: true, picked: true, onPick: none });
  assert.match(
    html,
    /role="checkbox" aria-checked="true" aria-label="I gave 5,000 AFN, 27 Dec 2026"/,
  );
  assert.doesNotMatch(html, /record-actions|data-open/);
  assert.match(html, /<div class="tally-tools" inert=""/);
  assert.match(mark({ picking: true, pickable: false }), /data-off="true"/);
});

test("opening one, a message, the page's own parts and what hangs on it", () => {
  const html = mark({
    open: true,
    title: "Opening balance",
    message: "This is over the credit limit of Karim.",
    facts: facts({ stock: [{ name: "rice", qty_milli: 2000, unit: "bag" }] }),
    parts: {
      note: (id) => <p>own note of {id}</p>,
      tools: () => <button type="button">Files</button>,
      details: () => <p>Added by Matee</p>,
    },
  });
  const says = text(html);
  for (const part of [
    "Opening balance",
    "own note of e1",
    "Files",
    "Added by Matee",
    "2 bag rice",
    "over the credit limit",
  ])
    assert.ok(says.includes(part), part);
  assert.doesNotMatch(says, /2 bags of rice/);
});

test("every state in every language is written out", () => {
  const rows: Partial<WebTabEntry>[] = [
    {},
    { status: "pending" },
    { status: "pending", created_by: "b" },
    { status: "disputed" },
    { status: "disputed", created_by: "b" },
    { proposal: correction("a") },
    { proposal: correction("b") },
    { voided_by_entry_id: "v1" },
    { kind: "opening" },
  ];
  for (const lang of langs) {
    for (const row of rows)
      for (const open of [false, true]) {
        const html = shared(row, { open, balance: 1240000 }, lang);
        assert.doesNotMatch(html, /[{}]|undefined|NaN|\[object/, `${lang} ${JSON.stringify(row)}`);
        assert.doesNotMatch(
          html,
          /<button(?![^>]*aria-label)[^>]*><svg[^>]*>[\s\S]*?<\/svg><\/button>/,
        );
      }
    const date = new Date(DAY).toISOString();
    assert.match(shared({}, {}, lang), new RegExp(`<time dateTime="${date}"`));
  }
});
