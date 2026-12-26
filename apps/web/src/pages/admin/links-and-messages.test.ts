import assert from "node:assert/strict";
import { test } from "node:test";
import { afghani, dayFromNow, dayWords, daysBetween } from "./format";
import {
  fillMessage,
  MESSAGE_KINDS,
  MESSAGE_LANGS,
  messageLang,
  messageTemplate,
} from "./messages";
import { searchable, searchFor } from "./search";

test("days are counted at Kabul midnight", () => {
  const lateEvening = Date.parse("2026-12-26T19:29:00Z"); // 23:59 in Kabul
  assert.equal(dayFromNow(1, lateEvening), "2026-12-27");
  assert.equal(dayWords("2026-12-27", lateEvening), "tomorrow");
  assert.equal(dayWords("2026-12-27", lateEvening + 120_000), "today");
  assert.equal(daysBetween("2026-12-26", "2027-01-02"), 7);
  assert.equal(afghani(20_050), "200.5 AFN");
});

test("every message can be written in each language without a leftover placeholder", () => {
  for (const { id } of MESSAGE_KINDS)
    for (const { value } of MESSAGE_LANGS) {
      const text = fillMessage(messageTemplate(id, value), {}, value);
      assert.ok(text && !/[{}]|undefined/.test(text), `${id} ${value}: ${text}`);
    }
  assert.equal(fillMessage("Salaam {name}.", {}, "en"), "Salaam.");
  assert.equal(messageTemplate("hello", "en", { "message.hello.en": "Hi" }), "Hi");
  assert.equal(messageLang("ps-AF"), "ps");
  assert.equal(messageLang(""), "fa");
});

test("a person is found by part of a name or by a phone number", () => {
  const row = searchable(["Ahmad Karimi", "Kabul Mart"], "+93700123456");
  for (const query of ["", "karimi ahmad", "mart", "0700 123", "+93 700"])
    assert.ok(searchFor(query)(row), query);
  assert.ok(!searchFor("wali")(row));
});
