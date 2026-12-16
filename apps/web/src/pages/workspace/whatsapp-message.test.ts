import assert from "node:assert/strict";
import { test } from "node:test";
import {
  whatsAppReminderBody,
  whatsAppReminderMessage,
  whatsAppReminderURL,
} from "./whatsapp-message";

const billURL = "https://kaata.af/v2/FixtureToken_123";
const draft = {
  lang: "en",
  person: { name: "Sample Customer & Sons 🧾", phone_e164: "+93 700 000 001" },
  shop: "Test Shop",
  balances: [{ currency: "AUD", balance: -45_900n }],
  bill: { status: "ready", url: billURL },
} as const;

test("a reminder distinguishes fine metal milligrams from ounces", () => {
  const message = whatsAppReminderBody({
    ...draft,
    balances: [
      { currency: "AUM", balance: 21905625n },
      { currency: "AGM", balance: -100n },
      { currency: "XAU", balance: 100n },
    ],
  });
  assert.match(message, /219,056\.25 Au mg/);
  assert.match(message, /1 Ag mg/);
  assert.match(message, /1 XAU/);
});

test("the direct WhatsApp draft retains the green circle, plus sign and bill link", () => {
  const expected = [
    "Salaam Sample Customer & Sons 🧾.",
    "",
    "Our kaata:",
    "\u{1f7e2} I owe you: +459 AUD",
    "",
    "Let me know if you have any questions.",
    "",
    "See the full ledger here:",
    billURL,
  ].join("\n");
  const raw = whatsAppReminderURL(draft);
  const url = new URL(raw);
  assert.equal(url.origin, "https://api.whatsapp.com");
  assert.equal(url.pathname, "/send/");
  assert.equal(url.searchParams.get("phone"), "93700000001");
  assert.match(raw, /%F0%9F%9F%A2/);
  assert.match(raw, /%2B459%20AUD/);
  assert.equal(url.searchParams.get("text"), expected);
  assert.equal(whatsAppReminderMessage(draft), expected);
});

test("the recipient chooser also skips the redirect without changing the draft", () => {
  for (const phone_e164 of [null, "0700000001", "+93700000001 ext. 2"]) {
    const chooser = new URL(
      whatsAppReminderURL({ ...draft, person: { ...draft.person, phone_e164 } }),
    );
    assert.equal(chooser.origin, "https://api.whatsapp.com");
    assert.equal(chooser.pathname, "/send/");
    assert.equal(chooser.searchParams.has("phone"), false);
    assert.equal(chooser.searchParams.get("text"), whatsAppReminderMessage(draft));
  }
});

test("multi-currency reminders distinguish directions and settled balances", () => {
  const message = whatsAppReminderMessage({
    ...draft,
    balances: [
      { currency: "AFN", balance: 123_456n },
      { currency: "AUD", balance: -45_900n },
      { currency: "USD", balance: 0n },
    ],
    bill: { status: "disabled" },
  });
  assert.match(message, /\u{1f534} You owe: −1,234.56 AFN/u);
  assert.match(message, /\u{1f7e2} I owe you: \+459 AUD/u);
  assert.match(message, /\u{1f91d} USD: settled\./u);
  assert.equal(message.split("Let me know if you have any questions.").length, 2);
  assert.match(message, /— Sent via https:\/\/kaata\.af$/);
  assert.doesNotMatch(message, /full ledger|could not be attached|\/v2\//);
});

test("one friendly closing in either direction, with thanks for settled accounts", () => {
  for (const [lang, closing, thanks] of [
    ["en", "Let me know if you have any questions.", "Thank you."],
    ["fa", "اگر سوالی داشتید، خوش می‌شوم کمک کنم.", "تشکر."],
    ["ps", "که کومه پوښتنه لرئ، راته ووایاست.", "مننه."],
  ] as const) {
    for (const balance of [20n, -20n, 0n]) {
      const body = whatsAppReminderBody({
        ...draft,
        lang,
        balances: [{ currency: "AFN", balance }],
      });
      assert.equal(body.split("\n\n").at(-1), balance ? closing : thanks);
      assert.ok(!body.includes("https://"), "the editable draft has no generated link");
    }
  }
});

test("custom text reaches WhatsApp and copy intact, with the automatic bill or footer", () => {
  const body = "سلام و تشکر 👋\nBalance +459 & 2% #custom?phone=000";
  for (const bill of [draft.bill, { status: "disabled" }, { status: "unavailable" }] as const) {
    const input = { ...draft, bill, body };
    const copied = whatsAppReminderMessage(input);
    const url = new URL(whatsAppReminderURL(input));
    assert.equal(url.searchParams.get("phone"), "93700000001");
    assert.equal(url.searchParams.get("text"), copied);
    assert.ok(copied.startsWith(body + "\n\n"));
    assert.ok(!copied.includes("Salaam Sample Customer"));
    assert.equal(copied.includes(billURL), bill.status === "ready");
    assert.equal(copied.includes("could not be attached"), bill.status === "unavailable");
    assert.equal(copied.endsWith("— Sent via https://kaata.af"), bill.status !== "ready");
  }
});

test("bill labels and balance fallback match the message language", () => {
  for (const [lang, link, unavailable, footer] of [
    [
      "en",
      "See the full ledger here:",
      "The full bill could not be attached.",
      "— Sent via https://kaata.af",
    ],
    [
      "fa",
      "کاتای مکمل را اینجا ببینید:",
      "کاتای مکمل ضمیمه نشد.",
      "— فرستاده‌شده از طریق https://kaata.af",
    ],
    [
      "ps",
      "بشپړ حساب کتاب دلته وګورئ:",
      "بشپړ حساب کتاب ورسره ونه نښلول شو.",
      "— د https://kaata.af له لارې لېږل شوی",
    ],
  ] as const) {
    const attached = whatsAppReminderMessage({ ...draft, lang });
    assert.ok(attached.endsWith(link + "\n" + billURL));
    const fallback = whatsAppReminderMessage({ ...draft, lang, bill: { status: "unavailable" } });
    assert.ok(fallback.includes("\n\n" + unavailable));
    assert.ok(fallback.endsWith("\n" + footer));
    assert.ok(fallback.includes("\u{1f7e2}"));
    assert.ok(!fallback.includes("/v2/"));
  }
});
