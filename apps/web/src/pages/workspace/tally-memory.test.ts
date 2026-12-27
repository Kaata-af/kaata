import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { NO_FACTS } from "../../lib/mobile-domain";
import type { WebDeletionUndoToken } from "../../lib/web-entry-corrections";
import { leftBeside, parsePairs } from "./tally-again";
import {
  changeKept,
  dropKept,
  forgetKept,
  keepTallies,
  keptFor,
  keptTally,
  openUndo,
  withKept,
  type KeptTally,
} from "./tally-deletions";
import { privateRow } from "./tally-fixture";
import { noteTallyChanged, wantsTallyHint } from "./tally-hint";

const visit = Symbol("visit");
const later = Symbol("later");
const place = { account: "me", vault: "book", person: "karim", visit };
const row = (change: Partial<KeptTally> = {}): KeptTally => ({
  account: "me",
  vault: "book",
  entry: privateRow(),
  facts: NO_FACTS,
  way: "undo",
  visit,
  ...change,
});
const token = (undoUntil: number): WebDeletionUndoToken => ({
  groupId: "g1",
  vaultId: "book",
  accountId: "me",
  installId: "here",
  undoUntil,
  entryIds: ["e1"],
});

afterEach(forgetKept);

test("a deleted tally keeps its place until the next visit, and longer while Undo is open", () => {
  const ids = (all: KeptTally[], at = place, live = [] as ReturnType<typeof privateRow>[]) => [
    ...keptFor(all, at, live).keys(),
  ];
  assert.deepEqual(ids([row()]), ["e1"]);
  assert.deepEqual(ids([row()], { ...place, visit: later }), ["e1"]);
  assert.deepEqual(ids([row({ way: "gone" })], { ...place, visit: later }), []);
  // Nobody else in this browser, no other book and no other customer sees it.
  for (const other of [{ account: "you" }, { vault: "other" }, { person: "farid" }])
    assert.deepEqual(ids([row()], { ...place, ...other }), []);
});

test("one that stands in the list again is a living tally", () => {
  const live = [privateRow()];
  assert.equal(keptFor([row()], place, live).size, 0);
  // The deletion is saved, and only the list on the screen is older than that.
  assert.equal(keptFor([row({ saved: true })], place, live).size, 1);
  // Somebody changed or restored it after that.
  assert.equal(
    keptFor([row({ saved: true })], place, [privateRow({ current_event_id: "newer" })]).size,
    0,
  );
});

test("the list has each tally once, also while both know of it", () => {
  const live = [privateRow(), privateRow({ id: "e2" })];
  assert.equal(withKept(live, new Map()), live);
  const rows = withKept(live, keptFor([row({ saved: true })], place, live));
  assert.deepEqual(rows.map(({ id }) => id).sort(), ["e1", "e2"]);
});

test("Undo ends when the deletion says so, and not before", async () => {
  keepTallies([row(), row({ entry: privateRow({ id: "e2" }), way: "again" })]);
  openUndo(token(Date.now() + 40));
  assert.equal(keptTally("book", "e1")?.way, "undo");
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(keptTally("book", "e1")?.way, "gone");
  // Another way out of the list has no time.
  assert.equal(keptTally("book", "e2")?.way, "again");
  dropKept("book", ["e1"]);
  assert.equal(keptTally("book", "e1"), undefined);
});

test("the next deletion clears what earlier visits left, and nothing that can still come back", () => {
  keepTallies([row({ way: "gone" })]);
  keepTallies([row({ entry: privateRow({ id: "e2" }) })]);
  const next = (id: string) => row({ entry: privateRow({ id }), visit: later });
  keepTallies([next("e3")]);
  assert.deepEqual(
    ["e1", "e2", "e3"].map((id) => !!keptTally("book", id)),
    [false, true, true],
  );
  changeKept("book", ["e2"], { way: "gone" });
  keepTallies([next("e4")]);
  assert.equal(keptTally("book", "e2"), undefined);
});

test("a tally that was recorded again and its old one are a pair only while both stand", () => {
  const known = [{ vault: "book", old: "e1", new: "e2" }];
  const both = [privateRow(), privateRow({ id: "e2" })];
  assert.deepEqual([...leftBeside(known, "book", both)], [["e1", "e2"]]);
  assert.equal(leftBeside(known, "other", both).size, 0);
  // The new one never came, or the old one is deleted: there is nothing to say.
  assert.equal(leftBeside(known, "book", [privateRow()]).size, 0);
  assert.equal(leftBeside(known, "book", [privateRow({ is_deleted: true }), both[1]]).size, 0);
});

test("what this browser remembers is read with care", () => {
  const pair = { vault: "book", old: "e1", new: "e2" };
  assert.deepEqual(parsePairs(JSON.stringify([pair, { vault: "book" }, null, 7])), [pair]);
  for (const text of [null, "", "{", "{}", "7"]) assert.deepEqual(parsePairs(text), []);
});

const original = Object.getOwnPropertyDescriptor(globalThis, "window");
const stored = new Map<string, string>();
beforeEach(() => {
  stored.clear();
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: Object.assign(new EventTarget(), { localStorage: storage, sessionStorage: storage }),
  });
});
afterEach(() => {
  if (original) Object.defineProperty(globalThis, "window", original);
  else Reflect.deleteProperty(globalThis, "window");
});

test("the hint goes after three different days on which something was edited or deleted", () => {
  assert.equal(wantsTallyHint(), true);
  for (const day of ["2026-12-25", "2026-12-25", "2026-12-26"]) noteTallyChanged(day);
  assert.equal(wantsTallyHint(), true);
  noteTallyChanged("2026-12-27");
  assert.equal(wantsTallyHint(), false);
  stored.set("kaata_tally_hint_days_v1", "broken");
  assert.equal(wantsTallyHint(), true);
});
