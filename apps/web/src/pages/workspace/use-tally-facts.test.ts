import assert from "node:assert/strict";
import { test } from "node:test";
import type { InventoryRecord } from "../../lib/mobile-domain";
import type { OutboxItem } from "../../lib/web-outbox";
import { book, customer, privateRow, sharedRow, sharedTab } from "./tally-fixture";
import { lostShared, refusedShared, stockByTally, workOnTallies } from "./use-tally-facts";

let n = 0;
const item = (op: unknown, change: Partial<OutboxItem> = {}): OutboxItem => ({
  n: ++n,
  id: `w${n}`,
  vault: "book",
  vault_name: "Shop",
  made_at_ms: 5,
  op: op as OutboxItem["op"],
  about: { names: [], amounts: [] },
  result: "",
  provides: [],
  needs: [],
  state: "waiting",
  ...change,
});
const farid = customer({ relationship_id: "farid", user_id: "farid-user", name: "Farid Noori" });
const ledger = book({ people: [customer(), farid] });
const move = (change: Partial<OutboxItem> = {}) =>
  item(
    {
      action: "entry-move",
      moveId: "m1",
      entry: privateRow(),
      person: { relationship_id: "farid", user_id: "farid-user" },
      input: {},
    },
    change,
  );

test("products hang on their tally, and those of a cancelled one do not", () => {
  const tally = (change: object) =>
    ({
      kind: "private",
      id: "e1",
      voided: false,
      stock: [{ product_id: "p1", qty_milli: 2_000 }],
      revision: 1,
      mutation_id: "x",
      ...change,
    }) as unknown as InventoryRecord;
  const rice = { kind: "product", id: "p1", name: "Rice", unit: "bag" } as InventoryRecord;
  const stock = stockByTally([
    tally({}),
    tally({ kind: "shared", id: "s1", stock: [{ product_id: "gone", qty_milli: 1 }] }),
    tally({ id: "e2", voided: true }),
    tally({ id: "e3", stock: [] }),
    rice,
  ]);
  assert.deepEqual(stock.get("private:e1"), [{ name: "Rice", unit: "bag", qty_milli: 2_000 }]);
  // The product is not known here, but the tally still counts as one with products.
  assert.deepEqual(stock.get("shared:s1"), [{ name: "", unit: "", qty_milli: 1 }]);
  assert.deepEqual([...stock.keys()], ["private:e1", "shared:s1"]);
});

test("a tally on its way to another customer says to whom, and how far it is", () => {
  const state = (items: OutboxItem[], online = true) => workOnTallies(items, ledger, online);
  assert.deepEqual(state([move()]).moves.get("e1"), {
    name: "Farid Noori",
    personId: "farid",
    state: "going",
    code: null,
  });
  assert.equal(state([move()], false).moves.get("e1")?.state, "later");
  const limit = state([move({ deferred: true })]);
  assert.equal(limit.moves.get("e1")?.state, "later");
  assert.deepEqual([...limit.limited], ["e1"]);
  const no = state([move({ state: "refused", reason: "credit_limit_exceeded" })]);
  assert.equal(no.moves.get("e1")?.state, "failed");
  assert.equal(no.moves.get("e1")?.code, "credit_limit_exceeded");
  // Through at last: nothing is left to say. Work of another book is not told here.
  assert.equal(state([move({ state: "refused" }), move({ state: "sent" })]).moves.size, 0);
  assert.equal(state([move({ vault: "other" })]).moves.size, 0);
});

test("only the newest change counts, so an old no doesn't stay on the tally", () => {
  const edit = (change: Partial<OutboxItem> = {}) =>
    item({ action: "entry-edit", entry: privateRow(), input: {} }, change);
  const drop = (change: Partial<OutboxItem> = {}) =>
    item({ action: "entries-delete", entries: [privateRow(), privateRow({ id: "e2" })] }, change);
  const refused = (items: OutboxItem[]) => [...workOnTallies(items, ledger, true).refused];
  assert.deepEqual(refused([edit({ state: "refused" })]), [["e1", "changeNotSent"]]);
  assert.deepEqual(refused([drop({ state: "refused" })]), [
    ["e1", "deleteNotSent"],
    ["e2", "deleteNotSent"],
  ]);
  assert.deepEqual(refused([edit({ state: "refused" }), edit()]), []);
  assert.deepEqual(refused([edit({ state: "refused" }), edit({ state: "sent" })]), []);
});

test("a change the shared account did not take stands on the tally with its reason", () => {
  const change = (kind: "replace" | "remove", more: Partial<OutboxItem> = {}) =>
    item({ action: "shared", change: { kind, entry: sharedRow(), request_id: "q" } }, more);
  const no = change("remove", { state: "refused", reason: "stale_review", id: "w-no" });
  assert.deepEqual([...refusedShared([no], "book")], [
    ["s1", { refused: "stale_review", refusedDirect: "remove", refusedId: "w-no" }],
  ]);
  assert.equal(refusedShared([no, change("replace")], "book").size, 0);
  assert.equal(refusedShared([no], "other").size, 0);
});

test("a new tally the account did not take is shown as mine, unless it may be there", () => {
  const add = (more: Partial<OutboxItem> = {}, tab = sharedTab()) =>
    item(
      {
        action: "shared",
        person: customer(),
        tab,
        change: {
          kind: "append",
          entry: { id: "n1", direction: "a_to_b", amount: "70", note: null, occurred_at_ms: 3 },
        },
      },
      { state: "refused", reason: "credit_limit_exceeded", id: "w-add", ...more },
    );
  const lost = (items: OutboxItem[]) => lostShared(items, "book", "karim", sharedTab());
  const row = lost([add()]).get("w-add");
  assert.equal(row?.reason, "credit_limit_exceeded");
  assert.deepEqual(
    [row?.entry.id, row?.entry.amount, row?.entry.created_by, row?.entry.rev, row?.entry.seq],
    ["n1", "70", "a", 0, 0],
  );
  assert.equal(lost([add({ reason: "maybe_saved" })]).size, 0);
  assert.equal(lost([add({ state: "waiting" })]).size, 0);
  assert.equal(lost([add({}, sharedTab("review", { currency: "USD" }))]).size, 0);
  assert.equal(lostShared([add()], "book", "farid", sharedTab()).size, 0);
});
