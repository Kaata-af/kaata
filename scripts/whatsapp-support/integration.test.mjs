import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { connectDemo } from "./client.mjs";
import { Inbox } from "./inbox.mjs";
import { openPanel } from "./panel.mjs";

test("stdio MCP round trip exposes only the demo tools and rejects changed or repeated replies", async (t) => {
  const { list, call, close } = await connectDemo();
  t.after(close);
  assert.deepEqual((await list()).sort(), [
    "check_inbox",
    "edit_draft",
    "flag_for_matee",
    "get_conversation",
    "get_customer_subscription",
    "list_unanswered_chats",
    "listen_to_voice_note",
    "search_messages",
    "simulate_incoming",
    "simulate_reply",
  ]);
  const { chats } = await call("list_unanswered_chats");
  assert.equal(chats.length, 7);
  assert.equal(chats.filter((c) => c.status === "draft").length, 4);
  const { matches } = await call("search_messages", { query: "صورت حساب" });
  const id = matches[0].id;
  assert.equal((await call("get_customer_subscription", { id })).source, "fictional");
  const { draft } = await call("get_conversation", { id });
  assert.match(draft.text, /PDF/);
  const { draft: edited } = await call("edit_draft", {
    id,
    draftId: draft.id,
    text: "Revised demo",
  });
  await assert.rejects(call("simulate_reply", { id, draftId: draft.id, confirm: true }));
  await assert.rejects(call("simulate_reply", { id, draftId: edited.id }));
  await assert.rejects(call("simulate_reply", { id: "safa", draftId: edited.id, confirm: true }));
  const args = { id, draftId: edited.id, confirm: true };
  assert.equal((await call("simulate_reply", args)).delivered, false);
  await assert.rejects(call("simulate_reply", args));
  assert.equal((await call("get_conversation", { id })).messages.at(-1).text, "Revised demo");
  await call("simulate_incoming", { id, text: "How much is Gold?" });
  assert.deepEqual((await call("check_inbox")).processed, [{ id, status: "draft" }]);
  await call("flag_for_matee", { id });
  assert.equal((await call("get_conversation", { id })).status, "review");
  assert.deepEqual((await call("check_inbox")).processed, []);
  await assert.rejects(call("get_conversation", { id: "outside" }));
  await assert.rejects(call("simulate_incoming", { id, text: "x".repeat(501) }));
  const note = await call("listen_to_voice_note", { id: "atlas", messageId: "v1" });
  assert.match(note.script, /weekly statement/);
  await assert.rejects(call("listen_to_voice_note", { id: "safa", messageId: "v1" }));
});

test("startup rejects live mode, ambiguous settings and network options", () => {
  const path = fileURLToPath(new URL("server.mjs", import.meta.url));
  for (const args of [
    [],
    ["--live"],
    ["--demo", "--codex", "--panel"],
    ["--demo", "--webhook-port", "1234"],
  ]) {
    const result = spawnSync(process.execPath, [path, ...args], {
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Usage:/);
  }
});

test("local panel API shares the inbox and rejects foreign origins and unrecognized input", async (t) => {
  const box = new Inbox();
  await box.check();
  const { url, close } = await openPanel(box);
  t.after(close);
  assert.equal(new URL(url).hostname, "127.0.0.1");
  const post = (body, origin = url) =>
    fetch(url + "/api/action", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify(body),
    });
  const res = await fetch(url + "/api/inbox");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), box.snapshot());
  assert.equal((await post({ action: "flag", id: "safa" }, "https://example.org")).status, 403);
  assert.equal((await post({ action: "send", id: "safa" })).status, 400);
  assert.equal((await post({ action: "receive", id: "unknown", text: "Hi" })).status, 400);
  const id = "safa";
  const draftId = box.get(id).draft.id;
  await post({ action: "edit", id, draftId, text: "Hello there" });
  assert.equal((await post({ action: "reply", id, draftId })).status, 409);
  assert.equal((await post({ action: "reply", id, draftId: box.get(id).draft.id })).status, 200);
  assert.equal(box.get(id).messages.at(-1).text, "Hello there");
  await post({ action: "receive", id, text: "Where is the calculator?" });
  await post({ action: "check" });
  assert.match(box.get(id).draft.text, /amount/);
  await post({ action: "flag", id });
  assert.equal(box.get(id).status, "review");
  const wav = Buffer.from(await (await fetch(url + "/sample.wav")).arrayBuffer());
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
});
