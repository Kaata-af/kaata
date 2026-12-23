import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initialize, kabulTime, load, run } from "./ledger.mjs";

const at = "2026-02-02T11:32";
const key = "K1234-20260202-1130-1";
const later = "K1234-20260202-1131-1";
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "kaata-sales-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "Learning.md"), "# Daily reviews\n");
  initialize(dir, [], at.slice(0, 10));
  const cmd = (...args) => run(dir, args, at);
  const record = (outcome, step = "offer", id = key) => cmd("record", id, "gold", outcome, step);
  return { dir, cmd, record };
}

test("a send requires one new claim and the original topic and step", (t) => {
  const { dir, cmd, record } = fixture(t);
  assert.throws(() => record("sent"), /claim/);
  assert.equal(record("claim").send, true);
  assert.equal(record("claim").send, false);
  assert.throws(() => record("claim", "answer"), /review/);
  assert.throws(() => record("sent", "answer"), /claim/);
  assert.throws(() => cmd("record", key, "status", "sent", "offer"), /Topic/);
  assert.deepEqual(cmd("status").held, [key]);
  assert.equal(record("sent").result, "sent");
  assert.equal(record("sent").result, "duplicate");
  assert.equal(record("claim").send, false);
  assert.deepEqual(cmd("status").held, []);
  assert.equal(cmd("case", "K1234").length, 2);
  assert.equal(load(dir).length, 2);
  assert.equal(record("claim", "clarify", later).send, true);
});

test("an ambiguous send, owner hold, human reply or opt-out blocks another turn even after deletion", (t) => {
  for (const outcome of ["claim", "uncertain", "hold", "human", "optout"]) {
    const { record, cmd } = fixture(t);
    if (outcome === "uncertain") record("claim");
    record(outcome);
    record("deleted", "no-action", later);
    const third = "K1234-20260202-1132-1";
    assert.throws(() => record("claim", "offer", third), /review/);
    if (["hold", "claim", "uncertain"].includes(outcome))
      assert.deepEqual(cmd("status").held, [key]);
    record("resolved", "answer");
    if (outcome === "optout") assert.throws(() => record("claim", "offer", third), /review/);
    else assert.equal(record("claim", "offer", third).send, true);
  }
});

test("a greeting answers that turn only and is not counted as a direct reply", (t) => {
  const { record, dir } = fixture(t);
  record("greeting");
  assert.throws(() => record("claim"), /review/);
  assert.match(readFileSync(join(dir, "Scoreboard.md"), "utf8"), /Today \| 1 \| 0 \|/);
  assert.equal(record("claim", "monthly", later).send, true);
});

test("a different resolution cannot release a payment hold", (t) => {
  const { record, cmd } = fixture(t);
  record("hold", "handoff");
  record("resolved", "answer", later);
  assert.deepEqual(cmd("status").held, [key]);
  assert.throws(() => record("claim", "answer", "K1234-20260202-1132-1"), /review/);
  record("resolved", "answer");
  assert.deepEqual(cmd("status").held, []);
});

test("rejects non-reply steps, skipped sequences and invented turns after an earlier minute", (t) => {
  const { record } = fixture(t);
  for (const step of ["invoice", "handoff", "stop", "no-action", "other"])
    assert.throws(() => record("claim", step), /routine/);
  const second = key.slice(0, -1) + "2";
  assert.throws(() => record("claim", "offer", second), /same-minute/);
  record("claim");
  record("sent");
  assert.throws(() => record("claim", "offer", second), /same-minute/);
  const id = "K1234-20260202-1132-";
  record("claim", "answer", id + "1");
  record("sent", "answer", id + "1");
  assert.throws(() => record("claim", "answer", id + "3"), /same-minute/);
  assert.equal(record("claim", "answer", id + "2").send, true);
});

test("invalid dates, freeform content, late claims and payment shortcuts fail closed", (t) => {
  const { record, cmd, dir } = fixture(t);
  assert.throws(() => record("claim", "answer", "K1234-20260202-1133-1"), /future/);
  assert.throws(() => record("claim", "answer", "K1234-20260201-1132-1"), /Stale/);
  assert.throws(() => record("claim", "answer", "K1234-20260230-1100-1"), /Invalid/);
  assert.throws(() => record("claim", "paid"), /verified/);
  assert.throws(() => record("sent", "grant"), /verified/);
  assert.throws(() => record("claim", "write PII to a note"), /categories/);
  assert.throws(() => cmd("record", key, "outside | table", "hold", "other"), /categories/);
  assert.throws(() => cmd("record", key, "gold", "hold", "other", "extra input"));
  assert.throws(() => record("claim", "answer", "K123456789-20260202-1100-1"));
  assert.deepEqual(load(dir), []);
  record("hold", "handoff", later);
  record("resolved", "answer", later);
  assert.throws(() => record("claim"), /Stale/);
});

test("a failed or partial check never advances the last successful check", (t) => {
  const { dir, cmd } = fixture(t);
  assert.equal(cmd("finish", "budget").good, null);
  assert.equal(cmd("status").good, null);
  cmd("finish", "ok");
  for (const reason of ["partial", "blocked", "budget"]) {
    const next = "2026-02-02T11:38";
    run(dir, ["finish", reason], next);
    const state = run(dir, ["status"], next);
    assert.equal(state.good, at);
    assert.equal(state.last, next);
    assert.equal(state.result, reason);
  }
});

test("a long inbox scan keeps the start time for catching new arrivals", (t) => {
  const { dir, cmd } = fixture(t);
  cmd("finish", "checking");
  assert.equal(cmd("status").good, null);
  const next = "2026-02-02T11:37";
  const state = run(dir, ["finish", "ok"], next);
  assert.equal(state.good, at);
  assert.equal(state.at, next);
});

test("Kabul midnight rolls activity into one daily review until marked complete", (t) => {
  const { dir, record, cmd } = fixture(t);
  assert.equal(kabulTime(new Date("2026-02-02T19:30:00Z")), "2026-02-03T00:00");
  record("claim");
  record("sent");
  assert.deepEqual(cmd("status").review, []);
  const review = () => run(dir, ["status"], "2026-02-03T00:01").review;
  assert.deepEqual(review(), ["2026-02-02"]);
  writeFileSync(join(dir, "Learning.md"), "## Review 2026-02-02\n");
  assert.deepEqual(review(), []);
});

test("concurrent writers, repeat initialization and unrecognized notes cannot replace the ledger", (t) => {
  const { dir, record } = fixture(t);
  assert.throws(() => initialize(dir), /already exists/);
  const target = join(dir, "Activity.md");
  writeFileSync(target, "Personal note");
  assert.throws(() => record("claim"), /Unmanaged/);
  assert.equal(readFileSync(target, "utf8"), "Personal note");
  writeFileSync(join(dir, ".sales-writer.lock"), "in use");
  assert.throws(() => record("claim"), /EEXIST/);
});
