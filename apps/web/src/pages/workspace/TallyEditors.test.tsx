import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider, type Lang } from "../../lib/i18n";
import {
  deleteQuestion,
  editCopy,
  NO_FACTS,
  type EditKey,
  type EntryFacts,
} from "../../lib/mobile-domain";
import { WebApiError } from "../../lib/web-auth";
import type { WebEntry } from "../../lib/web-ledger";
import type { WebTabEntry } from "../../lib/web-tabs";
import { workspaceCopy } from "./copy";
import { SharedTallyEditor, type SharedEditWay } from "./SharedTallyEditor";
import { privateRecord, sharedRecord } from "./tally-entry";
import { book, customer, privateRow, sharedRow, sharedTab } from "./tally-fixture";
import { sharedProblem } from "./tally-problem";
import { tallyWords } from "./tally-words";
import { TallyCorrection } from "./TallyCorrection";
import { TallyEditor } from "./TallyEditor";
import { problemText } from "./unsent-copy";
import { mutationError } from "./WorkspaceModal";

const langs: Lang[] = ["en", "fa", "ps"];
const none = () => {};
const wordsOf = (lang: Lang) =>
  tallyWords(lang, { incoming: workspaceCopy[lang].received, outgoing: workspaceCopy[lang].gave });
const draw = (lang: Lang, form: React.ReactNode) =>
  renderToStaticMarkup(<I18nProvider initial={lang}>{form}</I18nProvider>).replace(
    /[\u2066-\u2069]/g,
    "",
  );
const say = (lang: Lang, key: EditKey, values: Record<string, string> = {}) =>
  Object.entries(values).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, value),
    editCopy[lang][key],
  );

const own = (
  lang: Lang,
  {
    entry = privateRow(),
    facts = NO_FACTS,
    ...props
  }: { entry?: WebEntry; facts?: EntryFacts; again?: boolean; canMove?: boolean } = {},
) =>
  draw(
    lang,
    <TallyEditor
      ledger={book({ entries: [entry] })}
      person={customer()}
      entry={entry}
      live={entry}
      facts={facts}
      canMove
      removal={{
        question: deleteQuestion(privateRecord(entry), facts, { name: "Karim" }, null),
        confirm: async () => {},
      }}
      balanceOf={() => 490_000}
      hideTotals={false}
      words={wordsOf(lang)}
      onMoving={() => none}
      onSaved={none}
      onUnsure={none}
      onClose={none}
      {...props}
    />,
  );
const theirs = (lang: Lang, way: SharedEditWay | null, row: Partial<WebTabEntry> = {}) => {
  const entry = sharedRecord(sharedTab(), sharedRow(row), false);
  return draw(
    lang,
    <SharedTallyEditor
      entry={entry}
      live={entry}
      way={way}
      name="Karim"
      person="Karim Ahmadi"
      balance={490_000}
      counted={row.status !== "pending"}
      removal={{
        label: say(lang, way === "ask" ? "askDelete" : "delete"),
        question: deleteQuestion(entry, NO_FACTS, { name: "Karim" }, null),
        confirm: async () => {},
      }}
      words={wordsOf(lang)}
      problem={() => ({ text: "" })}
      onSave={async () => {}}
      onUnsure={none}
      onClose={none}
    />,
  );
};
/** The button that saves, and whether it takes a press. */
const submit = (html: string) => {
  const button = html.match(/<button type="submit".*?<\/button>/)?.[0] ?? "";
  return [button.replace(/<[^>]+>/g, ""), /disabled/.test(button) ? "off" : "on"];
};

test("editing opens with everything as it was, and saves only what changed", () => {
  for (const lang of langs) {
    const html = own(lang);
    assert.ok(html.includes(say(lang, "editTitle")), lang);
    assert.match(html, /value="5000"/);
    assert.match(html, /2 bags of rice/);
    assert.ok(html.includes("Karim Ahmadi"), lang);
    assert.ok(html.includes(say(lang, "changeCustomer")) || html.includes(say(lang, "change")), lang);
    assert.ok(html.includes(say(lang, "unchanged")), lang);
    assert.ok(html.includes(say(lang, "delete")), lang);
    assert.deepEqual(submit(html), [say(lang, "save"), "off"], lang);
  }
  // Without the right to move it, the customer is not a button.
  assert.ok(!own("en", { canMove: false }).includes(`>${say("en", "change")}<`));
});

test("recording again starts with the old values and can be saved at once", () => {
  for (const lang of langs) {
    const html = own(lang, { again: true });
    assert.ok(html.includes(say(lang, "recordAgain")), lang);
    assert.match(html, /value="5000"/);
    assert.deepEqual(submit(html), [say(lang, "saveNew"), "on"], lang);
    assert.doesNotMatch(html, /footer-remove/);
  }
  const photos = own("en", { again: true, facts: { ...NO_FACTS, photos: 2 } });
  assert.ok(photos.includes(say("en", "againPhotos")));
});

test("a tally with products says why its side and customer stay", () => {
  const facts = { ...NO_FACTS, stock: [{ name: "Rice", unit: "bag", qty_milli: 2_000 }] };
  const html = own("en", { facts });
  assert.ok(html.includes(say("en", "lockBoth")));
  assert.ok(!own("en").includes(say("en", "lockBoth")));
});

test("the shared form says first whether it changes now or has to be asked for", () => {
  for (const lang of langs) {
    const ask = theirs(lang, "ask");
    assert.ok(ask.includes(say(lang, "askCorrect")), lang);
    assert.ok(ask.includes(say(lang, "fixHow", { name: "Karim" })), lang);
    assert.ok(ask.includes(say(lang, "askDelete")), lang);
    assert.deepEqual(submit(ask), [say(lang, "sendRequest"), "off"], lang);

    const direct = theirs(lang, "direct", { status: "pending" });
    assert.ok(direct.includes(say(lang, "editTitle")), lang);
    assert.ok(direct.includes(say(lang, "whyPendingMine", { name: "Karim" })), lang);
    assert.deepEqual(submit(direct), [say(lang, "save"), "off"], lang);

    const again = theirs(lang, "again", { status: "disputed" });
    assert.deepEqual(submit(again), [say(lang, "saveNew"), "on"], lang);
    assert.doesNotMatch(again, /footer-remove/);
  }
  // It can't be changed any more, so nothing can be sent.
  const over = theirs("en", null);
  assert.ok(over.includes(say("en", "changedElsewhere")));
  assert.equal(submit(over)[1], "off");
  assert.doesNotMatch(over, /footer-remove/);
});

test("a correction of a settled tally names the old one in its note", () => {
  for (const lang of langs) {
    const html = draw(
      lang,
      <TallyCorrection
        entry={privateRecord(privateRow({ settled_at: 5 }))}
        name="Karim"
        person="Karim Ahmadi"
        balance={0}
        words={wordsOf(lang)}
        problem={() => ""}
        onSave={async () => {}}
        onUnsure={none}
        onClose={none}
      />,
    );
    assert.ok(html.includes(say(lang, "recordCorrection")), lang);
    assert.match(html, /5,000 AFN/);
    // Nothing is different yet, so there is nothing to record.
    assert.equal(submit(html)[1], "off", lang);
  }
});

test("what went wrong is said in words, also when an old tab holds the store", () => {
  const no = (code: string, status = 409) => new WebApiError("no", status, code);
  for (const lang of langs) {
    const c = workspaceCopy[lang];
    const words = wordsOf(lang);
    const said = (cause: unknown, more = {}) =>
      sharedProblem(words, cause, { name: "Karim", ...more }).text.replace(/[\u2066-\u2069]/g, "");
    // One sentence, wherever the answer comes from.
    const old = Object.assign(new Error("x"), { code: "close_other_tab" });
    for (const text of [said(old), problemText("close_other_tab", lang), mutationError(old, c)])
      assert.equal(text, c.closeOtherTab, lang);
    assert.equal(said(no("stale_review")), say(lang, "tooLate", { name: "Karim" }), lang);
    // My own answer came late: it is not Karim who answered.
    assert.equal(
      said(no("correction_conflict"), { noAnswer: true }),
      say(lang, "changedElsewhere"),
      lang,
    );
    assert.equal(said(no("session_expired", 401)), c.sessionEnded, lang);
    const linked = sharedProblem(words, no("correction_stock"), { name: "Karim" });
    assert.equal(linked.linked, true);
  }
});
