import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ToastProvider } from "../../components/Toast";
import { I18nProvider, type Lang } from "../../lib/i18n";
import { editCopy } from "../../lib/mobile-domain";
import type { WebLedger } from "../../lib/web-ledger";
import type { WebTab, WebTabEntry, WebTabResponse } from "../../lib/web-tabs";
import { sharedTalliesCopy } from "./shared-tallies-copy";
import { SharedTallyRows } from "./SharedTallyRows";
import { tallyPlaces } from "./tally-entry";
import { access, book, correction, customer, DAY, EARLIER, sharedRow, sharedTab } from "./tally-fixture";
import { UnsentRows } from "./UnsentWork";
import { shownRows, useSharedTallies } from "./use-shared-tallies";

const langs: Lang[] = ["en", "fa", "ps"];

type Page = {
  tab: WebTab;
  opened?: string;
  role: WebLedger["role"];
  settlements: WebTabResponse["settlements"];
};

/** The list of a shared account as the page draws it for the first time. */
function List({ tab, entries, opened, role, settlements }: Page & { entries: WebTabEntry[] }) {
  const ledger = book({ role });
  const person = customer({
    read_only: true,
    read_only_reason: "shared_tab",
    shared: {
      tabs: [
        {
          id: tab.id,
          role: tab.you,
          currency: tab.currency,
          recording_mode: tab.recording_mode,
          closed_at_ms: tab.closed_at_ms,
        },
      ],
    } as never,
  });
  const period = { tab, entries, settlements, full: true };
  const desk = useSharedTallies({
    ledger,
    person,
    period,
    latest: true,
    places: tallyPlaces({ ledger, person, owner: "Matee", writable: true, books: true }),
    known: { photos: () => 0 },
    balance: 490_000,
    left: new Map([["s1", 500_000]]),
    keeps: false,
    canRecord: true,
    online: true,
    opened,
    onSave: async () => {},
    onRecord: async () => "",
    onRestored: () => {},
  });
  return (
    <SharedTallyRows
      period={period}
      rows={desk.rows}
      rowOf={desk.rowOf}
      lost={desk.lost}
      lostRowOf={desk.lostRowOf}
      locked={desk.locked}
      tools={() => null}
      more={() => null}
      canChange={tab.access?.amend === true}
      date={(at) => new Date(at).toISOString().slice(0, 10)}
      lang={desk.words.lang}
    />
  );
}

function draw(
  entries: WebTabEntry[],
  {
    tab = sharedTab(),
    opened,
    role = "owner",
    settlements = [],
    unsent = [],
    lang = "en",
  }: Partial<Page> & { unsent?: string[]; lang?: Lang } = {},
) {
  return renderToStaticMarkup(
    <I18nProvider initial={lang}>
      <ToastProvider>
        <UnsentRows.Provider value={new Set(unsent)}>
          <List {...{ tab, entries, opened, role, settlements }} />
        </UnsentRows.Provider>
      </ToastProvider>
    </I18nProvider>,
  ).replace(/[\u2066-\u2069]/g, "");
}

const text = (html: string) =>
  html
    .replace(/<svg.*?<\/svg>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
/** The words on the buttons of the opened row, in their order. */
const bar = (html: string) => {
  const place = html.match(/<div class="record-actions".*?<\/div>/)?.[0] ?? "";
  return [...place.matchAll(/<button.*?<\/button>/g)].map(([button]) => text(button));
};
const first = (row: Partial<WebTabEntry>, change: Parameters<typeof draw>[1] = {}) =>
  draw([sharedRow(row)], { opened: "s1", ...change });
const mine = { status: "pending", created_by: "a" } as const;
const theirs = { status: "pending", created_by: "b", direction: "b_to_a" } as const;

test("the first picture of an opened tally has its buttons, in every state and language", () => {
  const states: [string, Partial<WebTabEntry>, (keyof (typeof editCopy)["en"])[], WebTab?][] = [
    ["mine without an answer", mine, ["edit", "delete"]],
    ["theirs without an answer", theirs, ["reject", "accept"]],
    ["accepted, mine", {}, ["askCorrect", "askDelete"]],
    ["accepted, theirs", { created_by: "b", direction: "b_to_a" }, ["askCorrect", "askDelete"]],
    ["rejected, mine", { status: "disputed" }, ["recordAgain"]],
    ["I asked for a correction", { proposal: correction("a") }, ["takeBack"]],
    ["they asked for a correction", { proposal: correction("b") }, ["keepOld", "useNew"]],
    [
      "they asked to delete it",
      { proposal: { ...correction("b")!, kind: "removal", replacement: null } as never },
      ["keep", "yesDelete"],
    ],
    ["without approval, mine", { status: "recorded" }, ["edit", "delete"], sharedTab("notify")],
    [
      "only one side writes, and that is me",
      { status: "recorded" },
      ["edit", "delete"],
      sharedTab("notify_one_way"),
    ],
  ];
  for (const lang of langs)
    for (const [name, row, buttons, tab] of states)
      assert.deepEqual(
        bar(first(row, { lang, tab })),
        buttons.map((key) => editCopy[lang][key]),
        `${lang}: ${name}`,
      );
});

test("a line that only the other side can change says why, and has no dead button", () => {
  const html = first(
    { status: "recorded", created_by: "b", direction: "b_to_a" },
    { tab: sharedTab("notify") },
  );
  assert.doesNotMatch(html, /disabled/);
  assert.doesNotMatch(bar(html).join(" "), /Edit|Delete|Ask/);
  assert.match(html, /Karim/);
});

test("an invitation nobody has accepted keeps its first amount, and says so", () => {
  const opening = { ...mine, kind: "opening" as const, note: null };
  const open = first(opening, { tab: sharedTab("review", { unjoined_invitation: true }) });
  assert.doesNotMatch(bar(open).join(" "), /Delete/);
  assert.match(text(open), /Karim has not joined|has not accepted/i);
  assert.deepEqual(bar(first(opening)), ["Edit", "Delete"]);
});

test("nothing is offered to somebody who may only look", () => {
  const tab = sharedTab("review", {
    access: { ...access, append: false, amend: false, void: false, review: false },
  });
  for (const row of [mine, theirs, {}])
    assert.deepEqual(bar(first(row, { tab, role: "viewer" })), []);
});

test("both halves of a deletion or a correction are one line on the tally itself", () => {
  const cancel = sharedRow({
    id: "v1",
    seq: 5,
    kind: "void",
    direction: "b_to_a",
    voids_entry_id: "s1",
    author_name: "Karim Ahmadi",
    created_at_ms: DAY,
  });
  const old = sharedRow({ voided_by_entry_id: "v1", replaced_by_entry_id: "s2" });
  const next = sharedRow({ id: "s2", seq: 6, amount: "4000", replaces_entry_id: "s1" });
  assert.deepEqual(
    shownRows([old, cancel, next]).map(({ id }) => id),
    ["s1", "s2"],
  );
  // Without the tally it belongs to, a cancellation is all there is to see.
  assert.deepEqual(
    shownRows([cancel]).map(({ id }) => id),
    ["v1"],
  );
  const html = draw([old, cancel, next], { opened: "s1" });
  assert.equal(html.match(/class="tally-row/g)?.length, 2);
  assert.deepEqual(bar(html), [editCopy.en.showNew]);
  assert.match(text(html), new RegExp(`${sharedTalliesCopy.en.correctedBy} · Karim Ahmadi`));
  const after = draw([old, cancel, next], { opened: "s2" });
  assert.deepEqual(bar(after), ["Ask to correct", "Ask to delete"]);
  assert.match(text(after), new RegExp(editCopy.en.showOld));
});

test("closed rows answer without being opened, and only an opened one carries the bar", () => {
  const rows = [
    sharedRow(),
    sharedRow({ id: "s2", seq: 5, ...theirs }),
    sharedRow({ id: "s3", seq: 6, ...mine }),
  ];
  const html = draw(rows);
  assert.equal(html.match(/class="record-actions"/g)?.length, 1);
  assert.deepEqual(bar(html), ["Reject", "Accept"]);
  assert.match(draw(rows, { opened: "s3" }), /Karim has not answered yet and sees the change/);
});

test("my tally that has not left this browser says so and can still be changed", () => {
  const html = first({ seq: 0, rev: 0, ...mine, status_at_ms: null }, { unsent: ["s1"] });
  assert.deepEqual(bar(html), ["Edit", "Delete"]);
  assert.match(text(html), /Not sent yet/);
  assert.doesNotMatch(text(html), /Karim has not answered/);
});

test("a change that waits shows the old amount and can be taken back", () => {
  const direct = {
    action: "replace" as const,
    request_id: "q2",
    replacement: {
      amount: "470",
      direction: "a_to_b" as const,
      occurred_at_ms: EARLIER,
      note: null,
    },
  };
  const html = first({ ...mine, direct_change: direct }, { unsent: ["s1"] });
  assert.deepEqual(bar(html), ["Take back"]);
  assert.match(text(html), /5,000/);
  assert.match(text(html), /470/);
  assert.match(
    text(first({ ...mine, direct_change: { ...direct, action: "remove", replacement: null } })),
    /will be deleted when there is internet/,
  );
});

test("the line of a settlement stands between the tallies, and an empty account says so", () => {
  assert.match(text(draw([])), new RegExp(sharedTalliesCopy.en.empty));
  const settlement = {
    id: "z1",
    rev: 7,
    through_seq: 4,
    settled_at_ms: DAY,
    created_by: "a" as const,
    actor_account_id: null,
    actor_name: "Matee",
    actor_member_role: null,
    semantics_version: "1",
  };
  const rows = [sharedRow(), sharedRow({ id: "s2", seq: 5, amount: "70" })];
  const html = draw(rows, { opened: "s1", settlements: [settlement] });
  const at = ["70", 'class="shared-settlement"', "5,000"].map((part) => html.indexOf(part));
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
  // What was settled can only be put right with a new tally.
  assert.deepEqual(bar(html), [editCopy.en.recordCorrection]);
  assert.deepEqual(bar(draw(rows, { opened: "s2", settlements: [settlement] })), [
    "Ask to correct",
    "Ask to delete",
  ]);
});
