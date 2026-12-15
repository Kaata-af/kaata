import * as Crypto from "expo-crypto";
import { getBackendUrl } from "./api";
import { getAppMeta, setAppMeta } from "./db";

const eventKinds = ["impression", "click", "video_play", "video_complete"] as const;
type BannerEvent = {
  event_id: string;
  tracking_id: string;
  kind: (typeof eventKinds)[number];
  occurred_at: string;
};
type Outbox = { viewer_id: string; events: BannerEvent[] };

// Dedicated to banners. No session, check-in ID, destination URL or ledger data.
// This app_meta key is excluded from personal backups and cleared on a local wipe.
const KEY = "sponsor_events_v1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TRACKING_ID = /^[0-9a-f]{64}$/;
const MAX_EVENTS = 200;
const BATCH_SIZE = 50;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function readOutbox(raw: string | null): Outbox | null {
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw) as Outbox;
    if (typeof saved?.viewer_id !== "string" || !UUID.test(saved.viewer_id)) return null;
    const events: BannerEvent[] = [];
    const cutoff = Date.now() - MAX_AGE_MS;
    // Rebuild only allowed fields. Damaged storage can't add fields to a POST
    // or strand new events behind an invalid batch.
    if (Array.isArray(saved.events)) {
      for (const item of saved.events.slice(-MAX_EVENTS)) {
        if (
          typeof item?.event_id !== "string" ||
          !UUID.test(item.event_id) ||
          typeof item.tracking_id !== "string" ||
          !TRACKING_ID.test(item.tracking_id) ||
          !eventKinds.includes(item.kind) ||
          typeof item.occurred_at !== "string"
        )
          continue;
        const at = Date.parse(item.occurred_at);
        if (at > cutoff && at <= Date.now() + 5 * 60_000) {
          events.push({
            event_id: item.event_id,
            tracking_id: item.tracking_id,
            kind: item.kind,
            occurred_at: new Date(at).toISOString(),
          });
        }
      }
    }
    return { viewer_id: saved.viewer_id, events };
  } catch {
    return null;
  }
}

async function post(batch: Outbox): Promise<void> {
  const backend = (await getBackendUrl()).replace(/\/+$/, "");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_000);
  try {
    const response = await fetch(`${backend}/v1/sponsor-events`, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(batch),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("sponsor_events_unavailable");
  } finally {
    clearTimeout(timeout);
  }
}

let writes = Promise.resolve();
let sending = false;
let retryAt = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

// Serialize local edits only. Persist new taps even during a slow upload and
// acknowledge just the IDs in that request, keeping retries idempotent.
function update(add?: Omit<BannerEvent, "event_id">, sent?: Set<string>) {
  writes = writes
    .then(async () => {
      if (sent) sending = false;
      const raw = await getAppMeta(KEY);
      let outbox = readOutbox(raw);
      if (add) {
        outbox ??= { viewer_id: Crypto.randomUUID(), events: [] };
        outbox.events.push({ event_id: Crypto.randomUUID(), ...add });
        outbox.events = outbox.events.slice(-MAX_EVENTS);
      }
      if (!outbox) return;
      if (sent) outbox.events = outbox.events.filter((event) => !sent.has(event.event_id));
      const encoded = JSON.stringify(outbox);
      if (raw !== encoded) await setAppMeta(KEY, encoded);

      if (sending || !outbox.events.length || Date.now() < retryAt) return;
      // Combine carousel impressions. Clicks and explicit flushes skip the wait.
      if (add?.kind === "impression" && outbox.events.length < BATCH_SIZE) {
        timer ??= setTimeout(() => {
          timer = undefined;
          flushSponsorEvents();
        }, 15_000);
        return;
      }
      clearTimeout(timer);
      timer = undefined;
      sending = true;
      const events = outbox.events.slice(0, BATCH_SIZE);
      void post({ viewer_id: outbox.viewer_id, events }).then(
        () => update(undefined, new Set(events.map((event) => event.event_id))),
        () => {
          sending = false;
          retryAt = Date.now() + 30_000;
        },
      );
    })
    .catch(() => {
      // Storage and native failures must never interrupt Home or opening a link.
    });
}

export function recordSponsorEvent(trackingId: string, kind: BannerEvent["kind"]): void {
  if (typeof trackingId !== "string" || !TRACKING_ID.test(trackingId)) return;
  if (!eventKinds.includes(kind)) return;
  update({ tracking_id: trackingId, kind, occurred_at: new Date().toISOString() });
}

export function flushSponsorEvents(): void {
  update();
}
