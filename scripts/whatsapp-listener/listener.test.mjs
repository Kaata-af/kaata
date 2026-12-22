import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Batches, cleanPreview, parseNumbers } from "./listener.mjs";

test("allowlist requires whole numbers, tolerates WhatsApp directional marks", () => {
  assert.deepEqual(parseNumbers("\u202a+1 202 555 0100\u202c, +12025550100"), ["+12025550100"]);
  for (const sample of ["", "1234", "*", "+12025550100 group", "+12025550100,"]) {
    assert.throws(() => parseNumbers(sample));
  }
});

test("withholds secrets, attachment placeholders, empty previews and redacts contact details", () => {
  for (const body of [
    undefined,
    "📷 Photo",
    "Voice message (0:42)",
    "رمز ۱۲۳۴",
    "OTP 1234",
    "😃",
    "someone@example.com",
  ]) {
    assert.equal(cleanPreview(body), null);
  }
  assert.equal(cleanPreview("سلام، ماهانه ۲۰۰ افغانی؟"), "سلام، ماهانه ۲۰۰ افغانی؟");
  assert.equal(
    cleanPreview("Use +1 (202) 555-0100 or x@example.com https://example.org"),
    "Use [private] or [private] [private]",
  );
});

test("idle time costs no calls, duplicates and bursts collapse separately for each buyer", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  const batches = new Batches(2, (...values) => calls.push(values));
  t.mock.timers.tick(3600000);
  batches.push({ key: "a", index: 0, body: "Hello" });
  batches.push({ key: "a", index: 0, body: "duplicate" });
  batches.push({ key: "b", index: 1, body: "سلام" });
  batches.push({ key: "c", index: 2, body: "outside list" });
  t.mock.timers.tick(7000);
  assert.deepEqual(calls, []);
  batches.push({ key: "d", index: 0, body: "Price?" });
  t.mock.timers.tick(1000);
  assert.deepEqual(calls, [[1, ["سلام"]]]);
  t.mock.timers.tick(7000);
  assert.deepEqual(calls[1], [0, ["Hello", "Price?"]]);
  batches.push({ key: "d", index: 0, body: "reappeared" });
  t.mock.timers.tick(60000);
  assert.equal(calls.length, 2);
});

test("missing or sensitive content holds the batch, and shutdown cancels pending work", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const alerts = [];
  const batches = new Batches(1, (_, messages) => alerts.push(messages));
  batches.push({ key: "1", index: 0, body: "Receipt" });
  batches.push({ key: "2", index: 0, body: "OTP 123456" });
  t.mock.timers.tick(8000);
  assert.deepEqual(alerts, [null]);
  batches.push({ key: "3", index: 0, body: "Hello" });
  batches.stop();
  t.mock.timers.tick(8000);
  assert.deepEqual(alerts, [null]);
});

for (const draft of [false, true]) {
  test(
    "simulated Windows snapshots with draft mode " + draft,
    { skip: process.platform !== "win32" },
    () => {
      const file = fileURLToPath(new URL("./windows.test.ps1", import.meta.url));
      const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-File", file], {
        input: JSON.stringify({ numbers: ["+12025550100"], parent: process.pid, draft }) + "\n",
        encoding: "utf8",
        timeout: 12000,
        windowsHide: true,
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stderr, "");
      const [ready, ...lines] = result.stdout.trim().split(/\r?\n/);
      assert.equal(ready, "ready");
      const events = lines.map((line) => JSON.parse(line));
      assert.equal(events.length, 2);
      for (const event of events) {
        assert.equal(event.index, 0);
        assert.match(event.key, /^2-\d+$/);
        assert.ok(!JSON.stringify(event).includes("5550100"));
      }
      assert.notEqual(events[0].key, events[1].key);
      assert.deepEqual(
        events.map((e) => e.body),
        draft ? ["Hello", "Monthly"] : [undefined, undefined],
      );
    },
  );
}
