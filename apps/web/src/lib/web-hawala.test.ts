import assert from "node:assert/strict";
import { test } from "node:test";
import {
  draftHawalaFace,
  hawalaAmounts,
  hawalaCashDeltas,
  hawalaChangePayloads,
  hawalaDeltas,
  hawalaEditDraft,
  hawalaHistoryRecord,
  hawalaInputOf,
  hawalaLink,
  hawalaMessage,
  hawalaPayloads,
  hawalaReceipt,
  hawalaRecord,
  hawalaSlip,
  hawalaTotals,
  makeHawala,
  previewHawalaAmounts,
  sameHawalaInput,
  type HawalaDraft,
  type HawalaInput,
} from "./mobile-domain";

const uuid = () => crypto.randomUUID();
const now = Date.now();
const draft: HawalaDraft = {
  id: uuid(),
  number: "1555",
  direction: "sent",
  origin: "خوست",
  destination: "کابل",
  district: "چهار آسیا",
  sender: { name: "احمد", phone: "0700000000", relationship_id: uuid(), settlement: "cash" },
  recipient: { name: "اجمل", phone: "0790000000", relationship_id: uuid(), settlement: "cash" },
  currency: "AFN",
  amount: "۱۵۰۰۰",
  commission: "١٠٠",
  occurred_at_ms: now,
};
const deducted = makeHawala(draft, ["AFN"]);
const separate = makeHawala({ ...draft, deductCommission: false }, ["AFN"]);
const original = { ...deducted, revision: 1 };
const change = {
  id: uuid(),
  action: "edit" as const,
  expected_revision: 1,
  reason: "Fee correction",
};

test("two entered amounts produce the same journal, payout and commission with no extra posting", () => {
  const sides: HawalaDraft = {
    ...draft,
    amountMode: "sides",
    senderAmount: "۱۵۰۰۰",
    recipientAmount: "١٤٩٠٠",
    amount: "",
    commission: "222",
  };
  const row = makeHawala(sides, ["AFN"]);
  assert.deepEqual(row, deducted);
  assert.deepEqual(previewHawalaAmounts(sides), hawalaAmounts(row));
  assert.deepEqual(hawalaPayloads(row, uuid, now), []);
  assert.deepEqual(hawalaCashDeltas(null, row), [
    { currency: "AFN", cash_in: 1500000, cash_out: 1490000 },
  ]);
  assert.equal(hawalaSlip(row).amount, "14900");
  assert.equal(hawalaMessage(row), hawalaMessage(deducted));
  const cents = makeHawala({ ...sides, senderAmount: "500٫30", recipientAmount: "500,29" }, [
    "AFN",
  ]);
  assert.equal(cents.commission_minor, 1);
  const free = { ...sides, recipientAmount: "15000" };
  assert.equal(previewHawalaAmounts(free)?.commission, 0);
  assert.deepEqual(makeHawala(free, ["AFN"]), makeHawala({ ...draft, commission: "" }, ["AFN"]));
  for (const bad of [
    { senderAmount: "" },
    { recipientAmount: "" },
    { senderAmount: "0" },
    { recipientAmount: "-1" },
    { recipientAmount: "0" },
    { recipientAmount: "15000.01" },
    { senderAmount: "15000.001" },
    { senderAmount: "10000000000" },
    { recipientAmount: "wrong" },
  ])
    assert.throws(() => makeHawala({ ...sides, ...bad }, ["AFN"]));
});

test("switching entry mode preserves old amounts and fee basis through corrections", () => {
  for (const saved of [deducted, separate, makeHawala({ ...draft, commission: "0" }, ["AFN"])]) {
    for (const mode of ["sides", "commission"] as const) {
      const edit = hawalaEditDraft(saved, mode);
      assert.deepEqual(makeHawala(edit, ["AFN"]), saved);
    }
  }
  const credit = {
    ...separate,
    sender: { ...separate.sender, settlement: "ledger" as const },
    recipient: { ...separate.recipient, settlement: "ledger" as const },
  };
  const edit = hawalaEditDraft(credit, "sides");
  assert.equal(edit.senderAmount, "15100");
  assert.equal(edit.recipientAmount, "15000");
  const next = makeHawala({ ...edit, senderAmount: "15115.25" }, ["AFN"]);
  assert.equal(next.commission_minor, 11525);
  assert.equal(next.amount_minor, 1500000);
  assert.equal(next.commission_payer, "sender");
  const before = { ...credit, revision: 1 };
  const postings = hawalaChangePayloads(before, next, change, uuid, now);
  assert.deepEqual(
    postings.map((p) => [p.relationship_id, p.type, p.amount_afn]),
    [[credit.sender.relationship_id, "debt", 15.25]],
  );
  assert.deepEqual(hawalaCashDeltas(before, next), []);
});

test("a half-filled form previews exactly what saving records, and stays blank until it can", () => {
  const sides: HawalaDraft = {
    ...draft,
    amountMode: "sides",
    senderAmount: "15000",
    recipientAmount: "14900",
  };
  for (const filled of [
    draft,
    { ...draft, deductCommission: false },
    { ...draft, commission: "" },
    sides,
    { ...sides, deductCommission: false },
    { ...sides, recipientAmount: "15000" },
  ]) {
    const { amount_minor, commission_minor, commission_payer } = makeHawala(filled, ["AFN"]);
    const face = draftHawalaFace(filled);
    assert.ok(face);
    assert.deepEqual(
      [face.amount_minor, face.commission_minor, face.commission_payer],
      [amount_minor, commission_minor, commission_payer],
    );
  }
  for (const unfinished of [
    { ...draft, amount: "" },
    { ...draft, amount: "1.234" },
    { ...draft, commission: "15000" },
    { ...sides, recipientAmount: "" },
    { ...sides, senderAmount: "100" },
  ])
    assert.equal(draftHawalaFace(unfinished), null);
  assert.ok(
    draftHawalaFace({ ...draft, destination: "", recipient: { ...draft.recipient, name: "" } }),
  );
});

test("deduct commission by default, preserving face value and cumulative commission", () => {
  assert.equal(deducted.amount_minor, 1500000);
  assert.deepEqual(hawalaAmounts(deducted), {
    sender: 1500000,
    recipient: 1490000,
    commission: 10000,
  });
  assert.deepEqual(hawalaAmounts(separate), {
    sender: 1510000,
    recipient: 1500000,
    commission: 10000,
  });
  assert.deepEqual(previewHawalaAmounts(draft), hawalaAmounts(deducted));
  assert.equal(sameHawalaInput(deducted, separate), false);
  assert.deepEqual(hawalaInputOf(hawalaRecord(original)), deducted);
  const version = hawalaHistoryRecord({
    ...original,
    action: "create",
    actor: "Owner",
    recorded_at_ms: now,
    reason: "",
  });
  assert.deepEqual(hawalaInputOf(version), deducted);
  assert.deepEqual(hawalaTotals([original, { ...original, id: uuid(), cancelled: true }]), [
    { currency: "AFN", sent: 1500000n, received: 0n, commission: 10000n },
  ]);
  for (const commission of [undefined, "", "  ", "۰٫۰۰", "0,00"]) {
    const old = makeHawala({ ...draft, commission }, ["AFN"]);
    assert.equal("commission_minor" in old, false);
    assert.equal("commission_payer" in old, false);
    assert.deepEqual(hawalaAmounts(old), { sender: 1500000, recipient: 1500000, commission: 0 });
  }
});

test("commission remains exact through all cash and ledger combinations, edits and reversals", () => {
  for (const direction of ["sent", "received"] as const) {
    for (const sideA of ["cash", "ledger"] as const) {
      for (const sideB of ["cash", "ledger"] as const) {
        const parties = {
          direction,
          sender: { ...draft.sender, settlement: sideA },
          recipient: { ...draft.recipient, settlement: sideB },
        };
        const start = { ...original, ...parties };
        const next = { ...separate, ...parties };
        const entries = hawalaPayloads(start, uuid, now);
        const adjustments = hawalaChangePayloads(start, next, change, uuid, now);
        const reversals = hawalaChangePayloads(
          { ...next, revision: 2 },
          next,
          { ...change, id: uuid(), expected_revision: 2, action: "cancel" },
          uuid,
          now,
        );
        for (const side of ["sender", "recipient"] as const) {
          const account = parties[side].relationship_id;
          const ledger = parties[side].settlement === "ledger";
          const sender = side === "sender";
          const sum = (rows: typeof entries) =>
            rows
              .filter((e) => e.relationship_id === account)
              .reduce((total, e) => total + (e.type === "debt" ? e.amount_afn : -e.amount_afn), 0);
          assert.equal(sum(entries), ledger ? (sender ? 15000 : -14900) : 0);
          assert.equal(sum(adjustments), ledger ? (sender ? 100 : -100) : 0);
          assert.equal(sum(reversals) + sum(entries) + sum(adjustments), 0);
          const key = sender ? "cash_in" : "cash_out";
          assert.equal(
            hawalaCashDeltas(null, start)[0]?.[key] ?? 0,
            ledger ? 0 : sender ? 1500000 : 1490000,
          );
          assert.equal(hawalaCashDeltas(start, next)[0]?.[key] ?? 0, ledger ? 0 : 10000);
          assert.equal(
            hawalaCashDeltas({ ...next, revision: 2 }, null)[0]?.[key] ?? 0,
            ledger ? 0 : sender ? -1510000 : -1500000,
          );
        }
        assert.equal(adjustments.length, hawalaDeltas(start, next).length);
      }
    }
  }
});

test("only net payouts appear in text, WhatsApp, Telegram, images and printed slips", () => {
  for (const [input, amount] of [
    [deducted, "14900"],
    [separate, "15000"],
  ] as const) {
    const message = hawalaMessage(input);
    assert.ok(message.includes(amount + " /"));
    assert.equal(hawalaSlip(input).amount, amount);
    assert.ok(hawalaReceipt(input).includes(hawalaSlip(input).displayAmount + " AFN"));
    assert.doesNotMatch(message, /commission|کمیشن|15100/i);
    for (const app of ["whatsapp", "telegram"] as const) {
      assert.equal(new URL(hawalaLink(input, app)).searchParams.get("text"), message);
    }
  }
});

test("reject invalid or unmatched fees, zero payouts and overflow without rounding", () => {
  for (const commission of ["-1", "0.001", "-0", "22e1", "15000", "15001", "۱.۲۳۴", "1,234"]) {
    assert.throws(() => makeHawala({ ...draft, commission }, ["AFN"]));
  }
  const cents = makeHawala({ ...draft, amount: "۰٫۳۰", commission: "0,29" }, ["AFN"]);
  assert.deepEqual(hawalaAmounts(cents), { sender: 30, recipient: 1, commission: 29 });
  assert.throws(() =>
    makeHawala({ ...draft, amount: "9999999999.99", commission: "0.01", deductCommission: false }, [
      "AFN",
    ]),
  );
  for (const bad of [
    { commission_minor: undefined },
    { commission_minor: null },
    { commission_minor: 0 },
    { commission_minor: 1.2 },
    { commission_minor: -5 },
    { commission_minor: 1500000 },
    { commission_payer: undefined },
    { commission_payer: "bogus" },
  ]) {
    assert.throws(() => hawalaRecord({ ...original, ...bad }));
  }
  const waived: HawalaInput = makeHawala({ ...draft, commission: "" }, ["AFN"]);
  assert.deepEqual(hawalaCashDeltas(original, waived), [
    { currency: "AFN", cash_in: 0, cash_out: 10000 },
  ]);
  assert.throws(() =>
    hawalaChangePayloads(original, waived, { ...change, action: "cancel" }, uuid, now),
  );
});
