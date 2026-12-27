import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { I18nProvider, type Lang } from "../../lib/i18n";
import {
  deleteQuestion,
  editCopy,
  isRedAction,
  NO_FACTS,
  requestDeleteQuestion,
  type RecordAction,
} from "../../lib/mobile-domain";
import { ARM_MS, tooEarly } from "./armed-press";
import { ConfirmDelete, RecordQuestion } from "./ConfirmDelete";
import { workspaceCopy } from "./copy";
import { QuestionStep } from "./QuestionStep";
import { RecordActions, recordBarButton, recordIcons } from "./RecordActions";
import { privateRecord, sharedRecord } from "./tally-entry";
import { privateRow, sharedRow, sharedTab } from "./tally-fixture";
import { tallyWords } from "./tally-words";

const langs: Lang[] = ["en", "fa", "ps"];
const none = () => {};
const later = async () => {};
const wordsOf = (lang: Lang) =>
  tallyWords(lang, { incoming: workspaceCopy[lang].received, outgoing: workspaceCopy[lang].gave });
const mark = (node: ReactNode, lang: Lang = "en") =>
  renderToStaticMarkup(<I18nProvider initial={lang}>{node}</I18nProvider>).replace(
    /[\u2066-\u2069]/g,
    "",
  );
const button = (action: RecordAction, more = {}) =>
  recordBarButton({ action }, wordsOf("en"), none, more);

test("a press that began right after the button appeared does nothing", () => {
  assert.equal(tooEarly(1000, 1000), true);
  assert.equal(tooEarly(1000, 1000 + ARM_MS - 1), true);
  assert.equal(tooEarly(1000, 1000 + ARM_MS), false);
  // A clock that went back never leaves a button dead.
  assert.equal(tooEarly(1000, 400), false);
});

test("only what makes something disappear is red, and it has the bin", () => {
  for (const action of Object.keys(recordIcons) as RecordAction[]) {
    const { red, icon } = button(action);
    assert.equal(red, isRedAction(action), action);
    assert.equal(icon === "trash", isRedAction(action), action);
  }
  assert.equal(button("accept").strong, true);
  assert.equal(button("useNew").strong, true);
});

test("without anything to do there is no bar, not even an empty one", () => {
  assert.equal(mark(<RecordActions start={null} end={null} />), "");
});

test("the word after a deletion is seen once and read out once", () => {
  const html = mark(<RecordActions start={button("undo")} end={{ word: "Deleted" }} />);
  assert.match(html, /<span class="record-word" aria-hidden="true">Deleted<\/span>/);
  assert.match(html, /<span class="sr-only" role="status">Deleted<\/span>/);
  assert.doesNotMatch(html, /data-alone/);
});

const question = deleteQuestion(
  privateRecord(privateRow()),
  { ...NO_FACTS, photos: 0 },
  { name: "Karim" },
  { minor: 1240000, currency: "AFN" },
);

test("the question: what it is, what happens, a quiet way back and a filled red Delete", () => {
  assert.equal(question.undo, true);
  const html = mark(
    <RecordQuestion question={question} words={wordsOf("en")} onConfirm={later} onClose={none} />,
  );
  assert.match(html, /<dialog[^>]*aria-labelledby/);
  assert.match(html, /Delete “I gave 5,000 AFN”\?/);
  assert.match(html, /<p>27 Dec 2026, 2 bags of rice\.<\/p>/);
  assert.match(html, /<p>Then Karim owes you 7,400 AFN\. You can undo it for a moment\.<\/p>/);
  assert.match(html, /<button type="button" class="workspace-button">Keep it<\/button>/);
  assert.match(html, /<button type="submit" class="workspace-button danger">Delete<\/button>/);
  for (const lang of langs) {
    const text = mark(
      <RecordQuestion question={question} words={wordsOf(lang)} onConfirm={later} onClose={none} />,
      lang,
    );
    assert.ok(text.includes(`>${editCopy[lang].keep}</button>`), lang);
    assert.ok(text.includes(`>${editCopy[lang].delete}</button>`), lang);
    assert.doesNotMatch(text, /[{}]/);
  }
});

test("a request to delete is not red, because somebody else decides", () => {
  const asked = requestDeleteQuestion(
    sharedRecord(sharedTab(), sharedRow(), false),
    { name: "Karim" },
    null,
  );
  const html = mark(
    <RecordQuestion question={asked} words={wordsOf("en")} onConfirm={later} onClose={none} />,
  );
  assert.match(html, /class="workspace-button primary">Send request</);
  assert.doesNotMatch(html, /danger/);
});

test("in a form that is open the question takes its place, without a second dialog", () => {
  const step = (more = {}) =>
    mark(
      <QuestionStep
        question={question}
        words={wordsOf("en")}
        titleId="title"
        onKeep={none}
        onConfirm={none}
        {...more}
      />,
    );
  const html = step();
  assert.doesNotMatch(html, /<dialog|<form/);
  assert.match(html, /<h2 id="title">Delete “I gave 5,000 AFN”\?<\/h2>/);
  assert.match(html, />Keep it<\/button>/);
  assert.match(html, /class="workspace-button danger">Delete<\/button>/);
  const busy = step({ busy: true, error: "That didn’t work." });
  assert.match(busy, /aria-busy="true"/);
  assert.equal(busy.match(/disabled=""/g)!.length, 2);
  assert.match(busy, /role="alert">That didn’t work\.</);
});

test("the questions that were there before keep working, with the same quiet word", () => {
  const html = mark(
    <ConfirmDelete
      title="Remove Karim?"
      body="The tallies stay."
      note="Not sent yet."
      confirm="Remove"
      onConfirm={later}
      onClose={none}
    />,
  );
  assert.match(html, /<p>The tallies stay\.<\/p>/);
  assert.match(html, /Not sent yet\./);
  assert.match(html, /<button type="button" class="workspace-button">Keep it<\/button>/);
  assert.match(html, /class="workspace-button danger">Remove<\/button>/);
});
