import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setImmediate as settle } from "node:timers/promises";
import ts from "typescript";

const source = ts.transpileModule(readFileSync(require.resolve("../sponsor-analytics"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const ad = "a".repeat(64);
type Batch = {
  viewer_id: string;
  events: { event_id: string; tracking_id: string; kind: string; occurred_at: string }[];
};

function phone(initial: string | null = null) {
  const state = {
    raw: initial,
    broken: false,
    respond: async () => ({ ok: true }),
    requests: [] as { url: string; options: RequestInit; body: Batch }[],
  };
  const mocks: Record<string, unknown> = {
    "expo-crypto": { randomUUID },
    "./api": { getBackendUrl: async () => "https://test.invalid/" },
    "./db": {
      getAppMeta: async () => state.raw,
      setAppMeta: async (_key: string, value: string) => {
        if (state.broken) throw new Error("Synthetic write failure");
        state.raw = value;
      },
    },
  };
  function boot() {
    const api = {} as typeof import("../sponsor-analytics");
    const timers = new Map<number, () => void>();
    new Function("require", "exports", "fetch", "setTimeout", "clearTimeout", source)(
      (name: string) => mocks[name],
      api,
      (url: string, options: RequestInit) => {
        state.requests.push({ url, options, body: JSON.parse(String(options.body)) });
        return state.respond();
      },
      (fn: () => void, delay: number) => {
        timers.set(delay, fn);
        return delay;
      },
      (delay: number) => timers.delete(delay),
    );
    return { ...api, timers };
  }
  return { state, boot, saved: () => JSON.parse(state.raw!) as Batch };
}

async function main() {
  const { state, boot, saved } = phone();
  const api = boot();
  api.flushSponsorEvents();
  api.recordSponsorEvent("https://somewhere.invalid", "click");
  await settle();
  assert.equal(state.raw, null, "no tracking ID until a banner actually qualifies");

  api.recordSponsorEvent(ad, "impression");
  api.recordSponsorEvent("b".repeat(64), "impression");
  await settle();
  const viewer = saved().viewer_id;
  assert.match(viewer, /^[0-9a-f-]{36}$/);
  assert.equal(saved().events.length, 2);
  assert.equal(state.requests.length, 0, "carousel impressions can share a request");
  api.timers.get(15_000)!();
  await settle();
  assert.deepEqual(saved(), { viewer_id: viewer, events: [] });
  const first = state.requests[0];
  assert.equal(first.url, "https://test.invalid/v1/sponsor-events");
  assert.equal(first.options.method, "POST");
  assert.equal(first.options.credentials, "omit");
  assert.deepEqual(first.options.headers, { "Content-Type": "application/json" });
  assert.deepEqual(Object.keys(first.body), ["viewer_id", "events"]);
  assert.equal(first.body.events.length, 2);
  assert.deepEqual(Object.keys(first.body.events[0]), [
    "event_id",
    "tracking_id",
    "kind",
    "occurred_at",
  ]);

  const resumed = boot();
  state.respond = async () => {
    throw new Error("offline");
  };
  resumed.recordSponsorEvent(ad, "impression");
  resumed.recordSponsorEvent(ad, "click");
  await settle();
  assert.equal(resumed.timers.size, 0);
  assert.deepEqual(
    saved().events.map((e) => e.kind),
    ["impression", "click"],
  );
  const failed = state.requests[1].body;
  assert.equal(failed.viewer_id, viewer, "a restart keeps the same anonymous viewer");
  assert.deepEqual(saved(), failed);
  resumed.flushSponsorEvents();
  await settle();
  assert.equal(state.requests.length, 2, "no retry storm offline");

  let acknowledge!: (result: { ok: boolean }) => void;
  state.respond = () =>
    new Promise((resolve) => {
      acknowledge = resolve;
    });
  const retry = boot();
  retry.flushSponsorEvents();
  retry.flushSponsorEvents();
  await settle();
  assert.deepEqual(state.requests[2].body, failed, "identical event IDs on retry");
  retry.recordSponsorEvent(ad, "click");
  await settle();
  assert.equal(state.requests.length, 3, "single in-flight batch");
  assert.equal(saved().events.length, 3, "urgent taps persist while a request is outstanding");
  const last = saved().events[2];
  state.respond = async () => ({ ok: false });
  acknowledge({ ok: true });
  await settle();
  assert.deepEqual(state.requests[3].body, { viewer_id: viewer, events: [last] });
  assert.deepEqual(saved(), state.requests[3].body, "non-2xx response stays queued");
  state.respond = async () => ({ ok: true });
  boot().flushSponsorEvents();
  await settle();
  assert.deepEqual(saved().events, []);

  const video = phone();
  video.state.respond = async () => ({ ok: false });
  const session = video.boot();
  session.recordSponsorEvent(ad, "video_play");
  session.recordSponsorEvent(ad, "video_complete");
  session.recordSponsorEvent(ad, "click");
  await settle();
  video.state.respond = async () => ({ ok: true });
  video.boot().flushSponsorEvents();
  await settle();
  assert.deepEqual(
    video.state.requests.at(-1)?.body.events.map((e) => e.kind),
    ["video_play", "video_complete", "click"],
    "Playback and actual link opens are distinct across offline retries",
  );
  assert.deepEqual(video.saved().events, []);

  const offline = phone("corrupt");
  offline.state.broken = true;
  const burst = offline.boot();
  burst.recordSponsorEvent(ad, "click");
  await settle();
  assert.equal(offline.state.requests.length, 0, "storage failure cannot send unstable IDs");
  offline.state.broken = false;
  offline.state.respond = async () => ({ ok: false });
  for (let i = 0; i < 205; i++) burst.recordSponsorEvent(ad, "click");
  await settle();
  const backlog = offline.saved();
  assert.equal(backlog.events.length, 200);
  backlog.events[0].occurred_at = new Date(Date.now() - 8 * 86_400_000).toISOString();
  backlog.events[1].tracking_id = "invalid";
  Object.assign(backlog.events[2], { extra: "never upload" });
  const restored = phone(JSON.stringify(backlog));
  restored.boot().flushSponsorEvents();
  await settle();
  const batches = restored.state.requests.map((r) => r.body.events);
  assert.deepEqual(
    batches.map((events) => events.length),
    [50, 50, 50, 48],
  );
  assert.ok(!JSON.stringify(batches).includes("never upload"));
  assert.equal(new Set(batches.flat().map((event) => event.event_id)).size, 198);
  assert.deepEqual(restored.saved().events, []);
  console.log("Sponsor event delivery, privacy, batching and retry checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
