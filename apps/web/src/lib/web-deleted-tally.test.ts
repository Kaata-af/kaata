import assert from "node:assert/strict";
import { test } from "node:test";
import { readWebDeletedTally } from "./web-deleted-tally";
import type { WebLedger } from "./web-ledger";

test("deleted tally reads the server's private evidence and preserves exact decimal text", () => {
  const row = { id: "private", type: "debt", amount_afn: "100.01", note: null, currency: "AFN",
    created_at: 10, is_deleted: true, deletion_history: {
      edited_by_account_id: "editor", edited_at_ms: 20, deleted_by_account_id: "deleter", deleted_at_ms: 30,
    } };
  const ledger = { entries: [row] } as unknown as WebLedger;
  assert.deepEqual(readWebDeletedTally(ledger, row.id), {
    amount: "100.01", type: "debt", currency: "AFN", note: null, occurredAtMs: 10, receiptMethod: null,
    editedByAccountId: "editor", editedAtMs: 20, deletedByAccountId: "deleter", deletedAtMs: 30,
  });
  assert.equal(readWebDeletedTally({ ...ledger, entries: [], shared_private_entries: ledger.entries }, row.id), null);
  assert.equal(readWebDeletedTally({ ...ledger, entries: [{ ...ledger.entries[0], is_deleted: false }] }, row.id), null);
  assert.equal(readWebDeletedTally({ ...ledger,
    visibility: { hide_members: true, hide_totals: false, own_entries_only: false },
  }, row.id), null);
});
