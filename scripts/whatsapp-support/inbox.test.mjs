import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { Inbox, watch } from "./inbox.mjs";

const clock = () => Date.UTC(2026, 0, 1);

test("synthetic WhatsApp events, history, search and plans are scoped to the demo", async () => {
  const box = new Inbox({ clock });
  assert.equal(box.snapshot().chats.length, 8);
  assert.deepEqual(box.subscription("mina"), {
    id: "mina",
    name: "Mina Stationery",
    plan: "Gold",
    source: "fictional",
  });
  assert.throws(() => box.subscription("unknown"));
  assert.throws(() => box.receive("unknown", "Hello"));
  assert.equal(box.search("صورت حساب")[0].id, "mina");
  assert.equal(box.search("CURRENCY")[0].direction, "out");
  assert.equal(box.get("atlas").messages[0].kind, "audio");
  box.flag("omid");
  box.receive("omid", "Hello again");
  assert.match(box.get("omid").reason, /Matee/);
  assert.equal((await box.check()).modelCallsAttempted, 0);
  assert.equal(box.get("sadaf").status, "answered");
  assert.match(box.get("aziz").reason, /payment/);
  assert.match(box.get("atlas").reason, /voice/);
  assert.match(box.get("noor").draft.text, /وړیا/);
  assert.match(box.get("safa").draft.text, /200 AFN/);
  assert.deepEqual((await box.check()).processed, []);
});

test("draft approvals are unique to a chat, edit and latest inbound message", async () => {
  const box = new Inbox({ clock });
  await box.check();
  const { id } = box.get("safa").draft;
  assert.equal(box.receive("safa", "Duplicate", "s2"), false);
  assert.equal(box.get("safa").draft.id, id);
  await assert.rejects(box.reply("mina", id));
  const edited = box.edit("safa", id, "Edited");
  assert.throws(() => {
    edited.text = "Altered outside the editor";
  }, TypeError);
  assert.throws(() => box.edit("safa", id, "Stale"));
  await assert.rejects(box.reply("safa", id));
  assert.equal(box.receive("safa", "Wait", "s3"), true);
  await assert.rejects(box.reply("safa", edited.id));
  await box.check();
  assert.equal(box.get("safa").status, "review");
  assert.equal(box.snapshot().sentCount, 0);
});

test("overlapping replies cannot double spend the last simulated slot", async () => {
  assert.throws(() => new Inbox({ limit: 1001 }));
  const box = new Inbox({ clock, limit: 1 });
  await box.check();
  const a = box.get("safa").draft.id;
  const b = box.get("mina").draft.id;
  const first = box.reply("safa", a);
  await assert.rejects(box.reply("mina", b));
  const result = await first;
  assert.equal(result.simulated, true);
  assert.equal(result.delivered, false);
  assert.equal(box.get("safa").messages.at(-1).id, result.messageId);
  assert.equal(box.get("safa").status, "answered");
  await assert.rejects(box.reply("safa", a));
  await assert.rejects(box.reply("mina", b));
  assert.equal(box.get("mina").status, "review");
  assert.equal(box.snapshot().sentCount, 1);
});

test("reply window ends exactly 24 hours after the customer's last message", async () => {
  let now = clock();
  const box = new Inbox({ clock: () => now });
  await box.check();
  now += 86_400_000 - 60_000 - 1;
  const { id } = box.get("safa").draft;
  now++;
  await assert.rejects(box.reply("safa", id));
  assert.match(box.get("safa").reason, /24-hour/);
  box.receive("safa", "Hello again");
  assert.equal(box.get("safa").status, "new");
});

test("new arrivals and persistent handoffs supersede slow drafting", async () => {
  const pending = Promise.withResolvers();
  const box = new Inbox({ clock, refine: () => pending.promise });
  const checking = box.check();
  await assert.rejects(box.check());
  box.receive("safa", "Already paid");
  box.flag("mina");
  box.receive("mina", "Hello");
  pending.resolve("A stale reply");
  await checking;
  assert.equal(box.get("safa").status, "new");
  assert.equal(box.get("mina").status, "review");
  await box.check();
  assert.match(box.get("safa").reason, /payment/);
  assert.match(box.get("mina").reason, /Matee/);
  const { id } = box.get("gul").draft;
  box.flag("gul");
  await assert.rejects(box.reply("gul", id));
});

test("failed, held, empty and oversized drafts require review with no retries", async () => {
  const responses = [null, " HOLD", "  ", "x".repeat(1001)];
  const box = new Inbox({
    clock,
    refine: () => {
      const text = responses.shift();
      if (!text) throw new Error("private details");
      return text;
    },
  });
  const { processed } = await box.check();
  assert.ok(processed.every((entry) => entry.status === "review"));
  assert.doesNotMatch(JSON.stringify(box.snapshot()), /private details/);
  const idle = await box.check();
  assert.equal(idle.modelCallsAttempted, 0);
  assert.equal(idle.sessionAttempts, 4);
});

test("opt-in refinement sees only fixed copy, skips seeds and stops after ten attempts", async (t) => {
  const refine = t.mock.fn((answer) => answer);
  const box = new Inbox({ clock, refine });
  await box.check({ useModel: false });
  assert.equal(refine.mock.callCount(), 0);
  for (let i = 0; i < 10; i++) {
    box.receive("sadaf", "Hello, how much is Kaata Gold?");
    assert.equal((await box.check()).modelCallsAttempted, 1);
    const { draft } = box.get("sadaf");
    assert.deepEqual(refine.mock.calls[i].arguments, [draft.text]);
    assert.doesNotMatch(draft.text, /hello|sadaf/i);
    await box.reply("sadaf", draft.id);
  }
  box.receive("sadaf", "Gold price?");
  const last = await box.check();
  assert.equal(last.modelCallsAttempted, 0);
  assert.equal(last.sessionAttempts, 10);
  assert.match(box.get("sadaf").reason, /limit/);
});

test("six-minute checks make no idle model calls and stop cleanly", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const refine = t.mock.fn((answer) => answer);
  const box = new Inbox({ clock, refine });
  const check = t.mock.method(box, "check");
  const stop = watch(box, assert.fail);
  t.mock.timers.tick(359_999);
  assert.equal(check.mock.callCount(), 0);
  t.mock.timers.tick(1);
  await setImmediate();
  assert.equal(refine.mock.callCount(), 4);
  t.mock.timers.tick(360_000);
  await setImmediate();
  assert.equal(check.mock.callCount(), 2);
  assert.equal(refine.mock.callCount(), 4);
  stop();
  t.mock.timers.tick(360_000);
  assert.equal(check.mock.callCount(), 2);
});
