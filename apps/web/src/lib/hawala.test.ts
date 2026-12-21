import assert from "node:assert/strict";
import { test } from "node:test";
import {
  filterHawalas,
  hawalaCashDeltas,
  hawalaChangePayloads,
  hawalaChatLink,
  hawalaDate,
  hawalaDeltas,
  hawalaHistoryRecord,
  hawalaInputOf,
  hawalaNumber,
  hawalaNumberTaken,
  hawalaLink,
  hawalaMessage,
  hawalaMethod,
  hawalaNativeLink,
  hawalaPayloads,
  hawalaReceipt,
  hawalaRecord,
  hawalaRoute,
  hawalaSample,
  hawalaSettings,
  hawalaSlip,
  hawalaSettlement,
  hawalaTotals,
  hawalaWhatsAppPhone,
  makeHawala,
  sameHawalaInput,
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

test("old slip numbers stay searchable and reserved in the original direction", () => {
  const row = hawalaRecord({
    ...record,
    number: "2",
    revision: 3,
    previous_numbers: [
      { direction: "sent", number: "2107" },
      { direction: "received", number: "0029" },
    ],
  });
  const different = { ...input, id: crypto.randomUUID() };
  assert.deepEqual(filterHawalas([row], "۲۱۰۷", "", "all"), [row]);
  assert.equal(hawalaNumberTaken([row], different), true);
  assert.equal(hawalaNumberTaken([row], input), false);
  assert.equal(hawalaNumberTaken([row], { ...different, direction: "received" }), false);
  assert.equal(hawalaNumber([row], "sent"), "2108");
  assert.equal(hawalaNumber([row], "received"), "0030");
  assert.equal("previous_numbers" in hawalaInputOf(row), false);
  assert.throws(() =>
    hawalaRecord({ ...row, previous_numbers: [{ direction: "sent", number: "bad number" }] }),
  );
});

test("a Dari hawala omits missing fields, withholds contacts without settings and escapes print markup", () => {
  const message = [
    "2107 نمبر حواله",
    "تاریخ: " + hawalaDate(input, "fa") + " شمسی",
    "از طرف: سیلاب",
    "برای: قمرالله",
    "مبلغ 28030 /افغانی",
    "از کابل",
    "ولایت خوست",
  ].join("\n");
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
    /0\.29 \/افغانی\nاز کابل\nولایت خوست \/ ولسوالی متون$/,
  );
  const printed = hawalaReceipt({
    ...input,
    origin: "<script>",
    recipient: { ...input.recipient, name: "<img src=x>" },
  });
  assert.doesNotMatch(printed, /<img|<script|000000/);
  assert.match(printed, /&lt;img src=x&gt;/);
});

test("the sample slip, printed copy and text link share the chosen calendar and public details", () => {
  const settings = hawalaSettings({ revision: 0 }, "shamsi");
  assert.equal(settings.format, "image");
  assert.equal(settings.include_contacts, true);
  const row = {
    ...hawalaSample,
    sender: {
      ...hawalaSample.sender,
      phone: "0701234567",
      relationship_id: crypto.randomUUID(),
      settlement: "ledger" as const,
    },
    recipient: { ...hawalaSample.recipient, phone: "0791234567" },
  };
  const branded = hawalaSettings(
    {
      ...settings,
      format: "text",
      company: "  صرافی نمونه  ",
      phones: "0701111111 / 0702222222",
      office: "کابل",
      note: "اصل تذکره",
    },
    "miladi",
  );
  const text = hawalaMessage(row, branded);
  assert.equal(
    text,
    [
      "صرافی نمونه",
      "1555 نمبر حواله",
      "تاریخ: ۳۰ قوس ۱۴۰۵ شمسی",
      "از طرف: احمد / نام پدر محمود / شماره 0701234567",
      "برای: اجمل / نام پدر محمد / شماره 0791234567",
      "مبلغ 15000 /افغانی",
      "از خوست",
      "ولایت کابل / ولسوالی چهار آسیا",
      "آدرس تحویل: ستانکزی مارکیت، منزل ۱، دوکان نمبر ۲۵",
      "تماس: 0701111111 / 0702222222",
      "آدرس دفتر: کابل",
      "اصل تذکره",
    ].join("\n"),
  );
  for (const link of [hawalaLink, hawalaNativeLink]) {
    for (const app of ["whatsapp", "telegram"] as const) {
      const url = new URL(link(row, app, "recipient", branded));
      assert.deepEqual(url.searchParams.getAll("text"), [text]);
    }
  }
  assert.equal(hawalaChatLink(row), "https://wa.me/93791234567");
  assert.equal(hawalaChatLink(row, "sender"), "https://wa.me/93701234567");
  const published = hawalaSlip(row, branded);
  assert.equal(published.displayAmount, "15,000");
  assert.ok(!JSON.stringify(published).includes(row.sender.relationship_id));
  assert.doesNotMatch(text, /ledger|settlement/);
  assert.match(hawalaReceipt(row, branded), /محمود/);
  const privateSettings = { ...branded, include_contacts: false };
  for (const x of [
    hawalaMessage(row, privateSettings),
    hawalaReceipt(row, privateSettings),
    JSON.stringify(hawalaSlip(row, privateSettings)),
  ]) {
    assert.doesNotMatch(x, /محمود|محمد|0701234567|0791234567/);
    assert.match(x, /0702222222/);
  }
  assert.throws(() => hawalaSlip({ ...row, cancelled: true } as typeof row, branded));
});

test("calendar selection and address changes never change the business day, drawer or ledger", () => {
  const original = {
    ...record,
    occurred_at_ms: new Date(2024, 2, 20, 16, 20).getTime(),
    calendar: "shamsi" as const,
  };
  const changed = {
    ...hawalaInputOf(original),
    calendar: "miladi" as const,
    address: "بازار مرکزی",
  };
  assert.equal(hawalaDate(original, "en"), "1 Hamal 1403");
  assert.equal(hawalaDate(changed, "en"), "20 Mar 2024");
  assert.match(
    hawalaMessage(changed, hawalaSettings({ revision: 0 }, "shamsi")),
    /۲۰ مارچ ۲۰۲۴ میلادی/,
  );
  assert.equal(hawalaRecord({ ...changed, revision: 3 }).address, changed.address);
  assert.deepEqual(hawalaCashDeltas(original, changed), []);
  assert.deepEqual(
    hawalaChangePayloads(
      original,
      changed,
      { action: "edit", id: crypto.randomUUID(), reason: "Deliver here", expected_revision: 1 },
      () => crypto.randomUUID(),
      Date.now(),
    ),
    [],
  );
  assert.throws(() => hawalaRecord({ ...record, calendar: "unknown" }));
  assert.throws(() => hawalaRecord({ ...record, address: "A".repeat(241) }));
  assert.throws(() => hawalaRecord({ ...record, address: "hide\nnew line" }));
  assert.equal(filterHawalas([{ ...changed, revision: 2 }], "مرکزی", "", "all").length, 1);
});

test("receipt preferences reject unsupported calendars, external logos and unsafe text", () => {
  const settings = hawalaSettings({ revision: 0 }, "miladi");
  assert.equal(settings.calendar, "miladi");
  for (const change of [
    { calendar: "lunar" },
    { format: "other" },
    { note: "\u202e" },
    { include_contacts: "no" },
    { logo: "https://example.test/icon.png" },
    { logo: "data:image/svg+xml;base64,Zm9v" },
    { logo: "data:image/png;base64," + "a".repeat(180000) },
    { company: "x".repeat(101) },
  ]) {
    assert.throws(() => hawalaSettings({ ...settings, ...change }, "shamsi"));
  }
  assert.throws(() => hawalaSettings({ revision: 1 }, "shamsi"));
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
  assert.equal(payloads({ sender })[0].bill_balance, true);
  assert.equal(payloads({ recipient })[0].bill_balance, true);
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
    assert.equal(p.bill_balance, undefined);
    assert.equal(p.amount_afn, 28030);
    assert.equal(p.note, "حواله #2107");
  }
  assert.throws(() => makeHawala({ ...draft, sender, recipient: sender }, ["AFN"]));
});

test("settlement on each saved contact controls both books, including every method change", () => {
  const uuid = () => crypto.randomUUID();
  const sender = { ...draft.sender, relationship_id: uuid() };
  const recipient = { ...draft.recipient, relationship_id: uuid() };
  const methods = ["cash", "ledger"] as const;
  const cases = methods.flatMap((s) =>
    methods.map((r) => {
      const row = makeHawala(
        {
          ...draft,
          sender: { ...sender, settlement: s },
          recipient: { ...recipient, settlement: r },
        },
        ["AFN"],
      );
      assert.equal(hawalaMethod(row), s === r ? s : "mixed");
      assert.deepEqual(hawalaInputOf(hawalaRecord({ ...row, revision: 1 })), row);
      assert.equal(hawalaMessage(row), hawalaMessage(input));
      assert.equal(hawalaReceipt(row), hawalaReceipt(input));
      return {
        row,
        balances: [s === "ledger" ? 2803000 : 0, r === "ledger" ? -2803000 : 0],
        cash: [s === "cash" ? 2803000 : 0, r === "cash" ? 2803000 : 0],
      };
    }),
  );
  const ids: string[] = [sender.relationship_id, recipient.relationship_id];
  const amount = (p: { type: string; amount_afn: number }) =>
    p.type === "debt" ? p.amount_afn : -p.amount_afn;
  for (const start of cases) {
    const previous = { ...start.row, revision: 1 };
    const initial = hawalaPayloads(start.row, uuid, Date.now());
    assert.deepEqual(
      initial.map((p) => [p.relationship_id, amount(p)]),
      start.balances.flatMap((n, i) => (n ? [[ids[i], n / 100]] : [])),
    );
    for (const p of initial) {
      assert.equal(p.transfer_id, initial.length === 2 ? start.row.id : undefined);
      assert.equal(p.bill_balance, initial.length === 1 ? true : undefined);
    }
    for (const next of [...cases, null]) {
      if (next === start) continue;
      const postings = hawalaChangePayloads(
        previous,
        next?.row ?? start.row,
        {
          id: uuid(),
          action: next ? "edit" : "cancel",
          expected_revision: 1,
          reason: "Payment method",
        },
        uuid,
        Date.now(),
      );
      const tally = [...start.balances];
      for (const p of postings) {
        assert.ok(ids.includes(p.relationship_id));
        assert.equal(p.bill_balance, true);
        assert.equal(p.hawala_change_count, postings.length);
        tally[ids.indexOf(p.relationship_id)] += amount(p) * 100;
      }
      assert.deepEqual(tally, next?.balances ?? [0, 0]);
      const [drawer] = hawalaCashDeltas(previous, next?.row ?? null);
      assert.deepEqual(
        [start.cash[0] + (drawer?.cash_in ?? 0), start.cash[1] + (drawer?.cash_out ?? 0)],
        next?.cash ?? [0, 0],
      );
    }
  }
});

test("old slips preserve implicit settlement and invalid methods never post", () => {
  const sender = { ...input.sender, relationship_id: crypto.randomUUID() };
  const legacy = { ...input, sender };
  assert.equal(hawalaSettlement(legacy.sender), "ledger");
  assert.equal(hawalaSettlement(legacy.recipient), "cash");
  const explicit = makeHawala(
    {
      ...draft,
      sender: { ...sender, settlement: "ledger" },
      recipient: { ...draft.recipient, settlement: "cash" },
    },
    ["AFN"],
  );
  assert.ok(sameHawalaInput(legacy, explicit));
  assert.ok(!sameHawalaInput(legacy, { ...legacy, sender: { ...sender, settlement: "cash" } }));
  assert.throws(() =>
    makeHawala({ ...draft, sender: { ...draft.sender, settlement: "ledger" } }, ["AFN"]),
  );
  for (const settlement of ["", null, 3, "bank", "Cash"]) {
    assert.throws(() => hawalaRecord({ ...record, sender: { ...sender, settlement } }));
  }
});

test("amount corrections post the difference and cancellation reverses only the latest version", () => {
  const rel = crypto.randomUUID();
  const original = { ...record, sender: { ...record.sender, relationship_id: rel } };
  const corrected = { ...hawalaInputOf(original), amount_minor: 2830000 };
  const change = {
    id: crypto.randomUUID(),
    action: "edit" as const,
    expected_revision: 1,
    reason: "مبلغ اشتباه بود",
  };
  const uuid = () => crypto.randomUUID();
  const [adjustment] = hawalaChangePayloads(original, corrected, change, uuid, Date.now());
  assert.equal(adjustment.amount_afn, 270);
  assert.equal(adjustment.type, "debt");
  assert.equal(adjustment.hawala_change_id, change.id);
  assert.equal(adjustment.hawala_change_count, 1);
  assert.equal(adjustment.bill_balance, true);
  assert.deepEqual(hawalaCashDeltas(original, corrected), [
    { currency: "AFN", cash_in: 0, cash_out: 27000 },
  ]);
  const latest = { ...corrected, revision: 3 };
  const cancellation = { ...change, id: uuid(), expected_revision: 3, action: "cancel" as const };
  const [reversal] = hawalaChangePayloads(latest, corrected, cancellation, uuid, Date.now());
  assert.equal(reversal.amount_afn, 28300);
  assert.equal(reversal.bill_balance, true);
  assert.equal(reversal.type, "payment");
  assert.deepEqual(hawalaCashDeltas(latest, null), [
    { currency: "AFN", cash_in: 0, cash_out: -2830000 },
  ]);
  const cancelled = hawalaHistoryRecord({
    ...latest,
    revision: 4,
    action: "cancel",
    cancelled: true,
    reason: "Duplicate",
    actor: "Owner",
    recorded_at_ms: Date.now(),
  });
  assert.deepEqual(hawalaTotals([cancelled]), []);
  assert.throws(() => hawalaChangePayloads(cancelled, corrected, cancellation, uuid, Date.now()));
  assert.throws(() => hawalaChangePayloads(latest, corrected, change, uuid, Date.now()));
  assert.throws(() =>
    hawalaChangePayloads(original, corrected, { ...change, reason: " " }, uuid, Date.now()),
  );
  assert.throws(() =>
    hawalaChangePayloads(latest, { ...corrected, amount_minor: 1 }, cancellation, uuid, Date.now()),
  );
  assert.deepEqual(
    hawalaChangePayloads(
      original,
      { ...corrected, amount_minor: original.amount_minor, district: "مرکز" },
      change,
      uuid,
      Date.now(),
    ),
    [],
  );
});

test("switching accounts or currencies groups every correction and preserves each denomination", () => {
  const uuid = () => crypto.randomUUID();
  const first = {
    ...record,
    sender: { ...record.sender, relationship_id: uuid() },
    recipient: { ...record.recipient, relationship_id: uuid() },
  };
  const next = { ...hawalaInputOf(first), currency: "USD", amount_minor: 10000 };
  const change = {
    id: uuid(),
    action: "edit" as const,
    expected_revision: first.revision,
    reason: "Currency correction",
  };
  const postings = hawalaChangePayloads(first, next, change, uuid, Date.now());
  assert.equal(postings.length, 4);
  for (const p of postings) {
    assert.equal(p.hawala_change_count, 4);
    assert.equal(p.hawala_change_id, change.id);
    assert.equal(p.hawala_id, first.id);
    assert.equal(p.transfer_id, undefined);
    assert.equal(p.note, "اصلاح حواله #2107");
  }
  assert.deepEqual(
    postings.map((p) => [p.currency, p.type, p.amount_afn]),
    [
      ["AFN", "payment", 28030],
      ["AFN", "debt", 28030],
      ["USD", "debt", 100],
      ["USD", "payment", 100],
    ],
  );
  const swapped = { ...first, sender: first.recipient, recipient: first.sender };
  assert.deepEqual(
    hawalaDeltas(first, swapped).map((p) => p.amount_minor),
    [-5606000, 5606000],
  );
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
    { currency: "AFN", sent: 2803000n, received: 0n, commission: 0n },
    { currency: "USD", sent: 0n, received: 29n, commission: 0n },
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
