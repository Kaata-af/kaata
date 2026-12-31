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
      assert.doesNotMatch(text, /·|:\s*$|\n{3,}/m);
      assert.ok(text && !/[{}]|undefined/.test(text), `${id} ${value}: ${text}`);
    }
  assert.equal(fillMessage("Salaam {name}.", {}, "en"), "Salaam.");
  assert.equal(messageTemplate("hello", "en", { "message.hello.en": "Hi" }), "Hi");
  assert.equal(messageLang("ps-AF"), "ps");
  assert.equal(messageLang(""), "fa");
});

test("payment reminders keep the plan, total and credit rates readable on separate lines", () => {
  for (const [lang, plan, amount, hawala, date] of [
    ["en", "1 year", "2,000.5\u00a0AFN", "M-Hawala", "1 Apr 2026"],
    ["fa", "۱ سال", "\u20662,000.5\u2069\u00a0افغانی", "ام‌حواله", "۱۲ حمل ۱۴۰۵"],
    ["ps", "۱ کال", "\u20662,000.5\u2069\u00a0افغانۍ", "ام‌حواله", "۱۲ وری ۱۴۰۵"],
  ] as const) {
    const facts = { plan: "web_pro_yearly", amount_minor: 200050, day: "2026-03-31T19:30:00Z" };
    for (const kind of ["invoice", "checkout"] as const) {
      const template = messageTemplate(kind, lang);
      const text = fillMessage(template, facts, lang);
      const lines = text.split("\n");
      assert.doesNotMatch(text, /·|<[^>]*>/);
      assert.match(text, lang === "en" ? /Sarai Shahzada/ : /سرای شهزاده/);
      assert.ok(lines[2].endsWith(": " + plan));
      assert.ok(lines[3].endsWith(": " + amount));
      assert.ok(!text.includes(date)); // A follow-up time is not a due date.
      const noPlan = fillMessage(template, { amount_minor: facts.amount_minor }, lang);
      assert.ok(noPlan.split("\n")[2].endsWith(": " + amount));
      if (kind === "checkout") {
        assert.ok(text.includes(hawala));
        assert.match(text, /220/);
        assert.match(text, /2,200/);
      }
    }
    assert.equal(fillMessage("{day}", facts, lang), date);
  }
});

test("a person is found by part of a name or by a phone number", () => {
  const row = searchable(["Ahmad Karimi", "Kabul Mart"], "+93700123456");
  for (const query of ["", "karimi ahmad", "mart", "0700 123", "+93 700"])
    assert.ok(searchFor(query)(row), query);
  assert.ok(!searchFor("wali")(row));
});
