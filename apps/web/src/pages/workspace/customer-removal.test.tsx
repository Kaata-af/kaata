import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider, type Lang } from "../../lib/i18n";
import { editCopy } from "../../lib/mobile-domain";
import type { WebPerson } from "../../lib/web-ledger";
import { workspaceCopy } from "./copy";
import { leaveWay, needsQuestion, removalQuestion } from "./customer-removal";
import { CustomerEditor } from "./CustomerEditor";
import { book, customer, privateRow } from "./tally-fixture";
import { tallyWords } from "./tally-words";

const langs: Lang[] = ["en", "fa", "ps"];
const wordsOf = (lang: Lang) =>
  tallyWords(lang, { incoming: workspaceCopy[lang].received, outgoing: workspaceCopy[lang].gave });
const plain = (text: string) => text.replace(/[\u2066-\u2069]/g, "");

const karim = customer();
const zahra = customer({ relationship_id: "zahra", user_id: "z", name: "Zahra Amiri" });
const shared = customer({
  relationship_id: "farid",
  user_id: "f",
  name: "Farid Noori",
  read_only: true,
  read_only_reason: "shared_tab",
});
const ledger = book({
  observed_lifecycle: true,
  people: [karim, zahra, shared],
  entries: [privateRow()],
});

test("what this person may do with a customer decides the button", () => {
  assert.equal(leaveWay(ledger, karim), "remove");
  assert.equal(leaveWay(ledger, shared), "hide");
  assert.equal(leaveWay(ledger, { ...karim, archived_at: 5 }), null);
  assert.equal(leaveWay({ ...ledger, archived_at_ms: 5 }, karim), null);
  // Hiding changes only the own list, so everybody may.
  assert.equal(leaveWay({ ...ledger, role: "viewer" }, karim), null);
  assert.equal(leaveWay({ ...ledger, role: "viewer" }, shared), "hide");
  // A server from before removing sends no word of it.
  assert.equal(leaveWay({ ...ledger, observed_lifecycle: undefined }, karim), null);
});

test("only a customer with tallies who is not shared is asked about", () => {
  assert.equal(needsQuestion(ledger, [zahra]), false);
  assert.equal(needsQuestion(ledger, [shared]), false);
  assert.equal(needsQuestion(ledger, [zahra, karim]), true);
  // Every tally with them is deleted, so nothing is left to ask about. A note is.
  const cleared = { ...ledger, entries: [privateRow({ is_deleted: true })] };
  assert.equal(needsQuestion(cleared, [karim]), false);
  assert.equal(needsQuestion(cleared, [{ ...karim, note: "Pays on Friday" }]), true);
});

test("the question names what is open in every currency, and that the tallies stay", () => {
  const open = () => [
    { currency: "AFN", balance: 500_050n },
    { currency: "USD", balance: -1_200n },
    { currency: "PKR", balance: 0n },
  ];
  const { title, lines, confirm } = removalQuestion([karim], open, wordsOf("en"));
  assert.equal(plain(title), "Remove Karim from your list?");
  assert.deepEqual(lines.slice(0, 2).map(plain), ["To collect · 5,000.50 AFN", "To pay · 12 USD"]);
  assert.match(plain(lines[2]), /tallies stay/);
  assert.equal(confirm, editCopy.en.removeFromList);
  // Settled: nothing about money, and no empty line in its place.
  assert.equal(removalQuestion([karim], () => [], wordsOf("en")).lines.length, 1);
});

test("RTL removal keeps each amount and metal on its own line under the right name", () => {
  for (const lang of ["fa", "ps"] as const) {
    const words = wordsOf(lang);
    const open = () => ["AFN", "USD", "AUM", "AGM"].map((currency) => ({ currency, balance: 1250n }));
    const people = [{ ...karim, name: "Omar" }, { ...zahra, name: "زهرا" }];
    const { lines } = removalQuestion(people, open, words);
    for (const [index, person] of people.entries()) {
      assert.equal(plain(lines[index * 5]), person.name);
      for (const [i, { currency }] of open().entries()) {
        const line = lines[index * 5 + i + 1];
        assert.ok(line.endsWith(words.amount(1250, currency)));
        assert.match(line, /\u206612\.50[ \u00a0][^\u2069]+\u2069$/);
      }
    }
  }
});

test("only a released number needs a warning", () => {
  for (const lang of langs) {
    const withPhone = { ...karim, phone_e164: "+93700000071" };
    const words = wordsOf(lang);
    for (const contacts of [[withPhone], [withPhone, zahra]])
      assert.equal(removalQuestion(contacts, () => [], words).lines.at(-1), editCopy[lang].removePhone);
    assert.ok(!removalQuestion([karim, shared], () => [], words).lines.includes(editCopy[lang].removePhone));
  }
});

test("several customers: a few are named, the rest are counted", () => {
  const many = Array.from({ length: 7 }, (_, at) =>
    customer({ relationship_id: `p${at}`, name: `Person${at} X` }),
  );
  const owes = (person: WebPerson) => [
    { currency: "AFN", balance: person.relationship_id === "p6" ? 0n : 1_000n },
  ];
  const { title, lines } = removalQuestion([...many, shared], owes, wordsOf("en"));
  assert.match(title, /8/);
  assert.equal(lines.length, 10);
  assert.equal(lines[8], "+2");
  assert.doesNotMatch(lines.join(" "), /Farid/);
});

test("the form says everything it can do in its first picture, in every language", () => {
  const draw = (lang: Lang, person: WebPerson, leave: "remove" | "hide" | null, canEdit = true) =>
    plain(
      renderToStaticMarkup(
        <I18nProvider initial={lang}>
          <CustomerEditor
            ledger={ledger}
            person={person}
            canEdit={canEdit}
            leave={leave}
            question={null}
            keepSettled={false}
            onKeepSettled={() => true}
            onLeave={async () => {}}
            onSaved={() => {}}
            onUnsure={() => {}}
            onClose={() => {}}
          />
        </I18nProvider>,
      ),
    );
  for (const lang of langs) {
    const own = draw(lang, karim, "remove");
    assert.ok(own.includes(editCopy[lang].removeFromList), lang);
    assert.match(own, /value="Karim Ahmadi"/);
    assert.ok(own.includes(editCopy[lang].unchanged), lang);
    // It can come back, so it is no red bin.
    assert.match(own, /footer-remove" data-quiet="true"/);
    const theirs = draw(lang, shared, "hide", false);
    assert.ok(theirs.includes(editCopy[lang].hide), lang);
    assert.ok(!theirs.includes(editCopy[lang].removeFromList), lang);
    assert.doesNotMatch(theirs, /Farid Noori"/);
    assert.ok(theirs.includes(editCopy[lang].whyShared.replaceAll("{name}", "Farid")), lang);
  }
  assert.doesNotMatch(draw("en", karim, null), /footer-remove/);
});
