import assert from "node:assert/strict";
import { test } from "node:test";
import {
  filterHawalas,
  hawalaNumber,
  hawalaLink,
  hawalaMessage,
  hawalaNativeLink,
  hawalaPayloads,
  hawalaReceipt,
  hawalaRecord,
  hawalaRoute,
  hawalaTotals,
  hawalaWhatsAppPhone,
  makeHawala,
  type HawalaDraft,
} from "./mobile-domain";

const draft: HawalaDraft = {
  id: crypto.randomUUID(),
  direction: "sent",
  number: "۲۱۰۷",
  origin: "کابل",
  destination: "خوست",
  district: "",
  sender: { name: "سیلاب", phone: "۰۷۰۰۰۰۰۰۰۰" },
  recipient: { name: "قمرالله", phone: "+93 000000000" },
  amount: "٢٨٠٣٠",
  currency: "AFN",
  occurred_at_ms: Date.now(),
};
const input = makeHawala(draft, ["AFN"]);
const record = hawalaRecord({ ...input, revision: 1 });

test("a Dari hawala shares the saraf's exact two lines with neither contact's phone", () => {
  const message = "2107 حواله نمبر\nسیلاب برای قمرالله مبلغ 28030/افغانی خوست";
  assert.equal(hawalaMessage(input), message);
  for (const app of ["whatsapp", "telegram"] as const) {
    const url = new URL(hawalaLink(input, app));
    assert.equal(url.hostname, app === "whatsapp" ? "wa.me" : "t.me");
    assert.equal(url.searchParams.get("text"), message);
    assert.doesNotMatch(url.href, /000000/);
  }
  assert.equal(input.sender.phone, "0700000000");
  assert.match(
    hawalaMessage({ ...input, amount_minor: 29, district: "متون" }),
    /0\.29\/افغانی خوست، متون$/,
  );
  const printed = hawalaReceipt({
    ...input,
    origin: "<script>",
    recipient: { ...input.recipient, name: "<img src=x>" },
  });
  assert.doesNotMatch(printed, /<img|<script|000000/);
  assert.match(printed, /&lt;img src=x&gt;/);
});

test("WhatsApp recognizes local Afghan mobiles and explicit international numbers", () => {
  for (const phone of [
    "۰۷۹۱ ۲۳۴ ۵۶۷",
    "٧٩١٢٣٤٥٦٧",
    "93791234567",
    "+93 (791) 234-567",
    "0093 791.234.567",
  ]) {
    assert.equal(hawalaWhatsAppPhone(phone), "93791234567");
  }
  assert.equal(hawalaWhatsAppPhone("+44 7700 900123"), "447700900123");
  assert.equal(hawalaWhatsAppPhone("۰۰۳۹ ۰۶ ۱۲۳۴۵۶۷۸"), "390612345678");
  for (const phone of [
    "",
    "123",
    "070123",
    "07700900123",
    "447700900123",
    "+93 000000000",
    "+93 0791234567",
    "+93 79123",
    "++93791234567",
    "79+1234567",
    "+1234567890123456",
    "0791234567 ext 1",
    "+93791234567&text=other",
  ]) {
    assert.equal(hawalaWhatsAppPhone(phone), null, phone);
  }
});

test("WhatsApp opens the chosen chat with only the exact Dari slip in the composer", () => {
  const row = {
    ...input,
    sender: { ...input.sender, name: "سیلاب & علی", father_name: "رحیم" },
    recipient: { ...input.recipient, phone: "0791234567", father_name: "حبیب" },
    district: "متون + مرکز",
  };
  const message = hawalaMessage(row);
  for (const [target, phone] of [
    [undefined, "93791234567"],
    ["recipient", "93791234567"],
    ["sender", "93700000000"],
    ["choose", null],
  ] as const) {
    const web = new URL(hawalaLink(row, "whatsapp", target));
    const native = new URL(hawalaNativeLink(row, "whatsapp", target));
    assert.equal(web.origin, "https://wa.me");
    assert.equal(web.pathname, "/" + (phone ?? ""));
    assert.equal(native.protocol, "whatsapp:");
    assert.equal(native.hostname, "send");
    assert.equal(native.searchParams.get("phone"), phone);
    for (const url of [web, native]) {
      assert.deepEqual(url.searchParams.getAll("text"), [message]);
      assert.doesNotMatch(decodeURIComponent(url.href), /رحیم|حبیب/);
    }
  }
  assert.equal(new URL(hawalaLink(input, "whatsapp")).pathname, "/");
  assert.ok(!new URL(hawalaNativeLink(input, "whatsapp")).searchParams.has("phone"));
  for (const link of [hawalaLink, hawalaNativeLink]) {
    const telegram = new URL(link(row, "telegram", "sender"));
    assert.equal(telegram.searchParams.get("text"), message);
    assert.doesNotMatch(telegram.href, /791234567|700000000/);
  }
  assert.doesNotMatch(hawalaReceipt(row), /رحیم|حبیب|791234567|700000000/);
});

test("cash never creates a customer balance and each account has a single correct side", () => {
  const sender = { ...input.sender, relationship_id: crypto.randomUUID() };
  const recipient = { ...input.recipient, relationship_id: crypto.randomUUID() };
  const payloads = (parties: Partial<typeof input>) =>
    hawalaPayloads({ ...input, ...parties }, () => crypto.randomUUID(), Date.now());
  assert.deepEqual(payloads({}), []);
  assert.equal(payloads({ sender })[0].type, "debt");
  assert.equal(payloads({ recipient })[0].type, "payment");
  assert.equal(payloads({ recipient })[0].transfer_id, undefined);
  const both = payloads({ sender, recipient });
  assert.deepEqual(
    both.map((p) => p.transfer_side),
    ["from", "to"],
  );
  for (const p of both) {
    assert.equal(p.hawala_id, input.id);
    assert.equal(p.transfer_id, input.id);
    assert.equal(p.amount_afn, 28030);
    assert.equal(p.note, "حواله #2107");
  }
  assert.throws(() => makeHawala({ ...draft, sender, recipient: sender }, ["AFN"]));
});

test("routes include reverse journeys and totals stay separate by currency", () => {
  const incoming = {
    ...record,
    direction: "received" as const,
    origin: "خوست",
    destination: "كابل",
    currency: "USD",
    number: "005",
    amount_minor: 29,
  };
  const rows = [record, incoming];
  assert.deepEqual(filterHawalas(rows, "", hawalaRoute(record), "all"), rows);
  assert.deepEqual(filterHawalas(rows, "۲۱۰۷ سيلاب 070", "", "sent"), [record]);
  assert.deepEqual(filterHawalas(rows, "۰۰۵", "", "received"), [incoming]);
  assert.deepEqual(hawalaTotals(rows), [
    { currency: "AFN", sent: 2803000n, received: 0n },
    { currency: "USD", sent: 0n, received: 29n },
  ]);
  assert.equal(hawalaNumber(rows, "sent"), "2108");
  assert.equal(hawalaNumber(rows, "received"), "006");
});

test("invalid amounts, fields and unsafe control characters fail before posting", () => {
  for (const override of [
    { amount: "0" },
    { amount: "0.001" },
    { amount: "10000000000" },
    { number: "!" },
    { destination: " " },
    { number: "A".repeat(33) },
    { origin: "Kabul\nKhost" },
    { district: "\u202e" },
    { sender: { name: "", phone: "" } },
    { recipient: { name: "test", phone: "invalid" } },
    { currency: "EUR" },
    { currency: "AUM" },
  ])
    assert.throws(() => makeHawala({ ...draft, ...override }, ["AFN", "AUM"]));
  assert.throws(() => hawalaRecord({ ...record, revision: 0 }));
  assert.throws(() => hawalaRecord({ ...record, amount_minor: 1.5 }));
});
