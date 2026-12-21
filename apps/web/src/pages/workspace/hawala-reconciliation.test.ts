import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hawalaChangePayloads,
  hawalaInputOf,
  hawalaPayloads,
  type HawalaRecord,
} from "../../lib/mobile-domain";
import { minorUnits } from "../../lib/web-balances";
import {
  allHawalas,
  daybookHawalaCash,
  journalView,
  mergeJournalRows,
} from "./hawala-journal-model";
import { allTransactions, hawalaIncomeRows, transactionsInView } from "./transactions-model";

const today = "2026-12-21";
const time = new Date(2026, 11, 21, 12).getTime();
const uuid = () => crypto.randomUUID();
const id = uuid(),
  sender = uuid(),
  recipient = uuid();

function slip(
  revision: number,
  from: "cash" | "ledger",
  to: "cash" | "ledger",
  payer?: "sender" | "recipient",
  fee = 225,
): HawalaRecord {
  return {
    id,
    revision,
    number: "2107",
    direction: "sent",
    origin: "Kabul",
    destination: "Khost",
    district: "",
    sender: { name: "Sailab", phone: "", relationship_id: sender, settlement: from },
    recipient: { name: "Qamarullah", phone: "", relationship_id: recipient, settlement: to },
    occurred_at_ms: time,
    currency: "AFN",
    amount_minor: 10000,
    ...(payer && { commission_payer: payer, commission_minor: fee }),
  };
}

// The drawer and the change in amounts owed explain the same earnings
// displayed under Other income. Neither report creates an extra posting.
function reconcile(
  heads: HawalaRecord[],
  ledgerNet: bigint,
  cashIn: bigint,
  cashOut: bigint,
  fee: bigint,
) {
  const cash = daybookHawalaCash(heads, allHawalas, today);
  const journal = journalView(heads, allHawalas, "", today);
  const income = transactionsInView(
    hawalaIncomeRows(heads, "en"),
    "AFN",
    allTransactions,
    today,
    "en",
  )!;
  assert.equal(cash.movements.length, cashIn || cashOut ? 1 : 0);
  assert.equal(cash.totals[0]?.cashIn ?? 0n, cashIn);
  assert.equal(cash.totals[0]?.cashOut ?? 0n, cashOut);
  assert.equal(journal.totals[0]?.commission ?? 0n, fee);
  assert.equal(income.rows.length, fee ? 1 : 0);
  assert.equal(income.commission, fee);
  assert.equal(income.moneyIn, fee);
  assert.equal(income.moneyOut, 0n);
  assert.equal(income.net, cashIn - cashOut + ledgerNet);
}

function signedTotal(postings: ReturnType<typeof hawalaPayloads>) {
  return postings.reduce((sum, posting) => {
    const amount = minorUnits(String(posting.amount_afn));
    return sum + (posting.type === "debt" ? amount : -amount);
  }, 0n);
}

test("one commission reconciles to cash plus ledger movements regardless of payer, settlement or direction", () => {
  for (const direction of ["sent", "received"] as const) {
    for (const [from, to, payer, cashIn, cashOut] of [
      ["cash", "cash", "sender", 10225n, 10000n],
      ["cash", "cash", "recipient", 10000n, 9775n],
      ["cash", "ledger", "sender", 10225n, 0n],
      ["cash", "ledger", "recipient", 10000n, 0n],
      ["ledger", "cash", "sender", 0n, 10000n],
      ["ledger", "cash", "recipient", 0n, 9775n],
      ["ledger", "ledger", "sender", 0n, 0n],
      ["ledger", "ledger", "recipient", 0n, 0n],
    ] as const) {
      const row = { ...slip(1, from, to, payer), direction };
      const postings = hawalaPayloads(row, uuid, time);
      assert.equal(postings.length, Number(from === "ledger") + Number(to === "ledger"));
      reconcile([row], signedTotal(postings), cashIn, cashOut, 225n);
    }
  }
});

test("edits replace the fee across reports and removal or cancellation reverses earnings exactly once", () => {
  const first = slip(1, "cash", "cash", "sender");
  const restored = slip(5, "cash", "ledger", "recipient", 375);
  const cancelled: HawalaRecord = { ...restored, revision: 6, cancelled: true };
  let heads = [first];
  let ledgerNet = signedTotal(hawalaPayloads(first, uuid, time));
  reconcile(heads, ledgerNet, 10225n, 10000n, 225n);
  for (const [next, cashIn, cashOut, fee] of [
    [slip(2, "ledger", "cash", "sender"), 0n, 10000n, 225n],
    [slip(3, "ledger", "ledger", "recipient", 129), 0n, 0n, 129n],
    [slip(4, "ledger", "ledger"), 0n, 0n, 0n],
    [restored, 10000n, 0n, 375n],
    [cancelled, 0n, 0n, 0n],
  ] as const) {
    const previous = heads[0];
    const changes = hawalaChangePayloads(
      previous,
      hawalaInputOf(next),
      {
        id: uuid(),
        action: next.cancelled ? "cancel" : "edit",
        expected_revision: previous.revision,
        reason: "Correct fee",
      },
      uuid,
      time + next.revision,
    );
    ledgerNet += signedTotal(changes);
    // A page may repeat a confirmed write or deliver stale rows after it.
    heads = mergeJournalRows(heads, [next, previous, next, first]);
    assert.equal(heads.length, 1);
    assert.equal(heads[0].revision, next.revision);
    reconcile(heads, ledgerNet, cashIn, cashOut, fee);
  }
});
