import { randomUUID } from "expo-crypto";
import { getBackendUrl } from "../api";
import { applyForCurrentSession, type SessionSnapshot } from "../auth";
import { currencyRequestHeaders } from "../currency-sync";
import { getAppMetaInTx, getDb, getInstallIdSync, setAppMetaInTx } from "../db-tx";
import { stampSignature } from "../event-log";
import { deserializeHLC, serializeHLC, tickLocal } from "../hlc";
import { applyEventMutex } from "../projection";
import { hasRialWork, hasWaitingReview } from "../rial-restore";
import { confirmRoute, reviewedChange, rialRoute, type RialPreview } from "../rial-switch";
import { pullEvents } from "./pull";
import { syncOnce } from "./scheduler";

type Attempt = { path: string; event: { target_id: string; actor_account_id: string } };
const key = (s: SessionSnapshot, v: string) => "rial_attempt:" + s.accountId + ":" + getInstallIdSync() + ":" + v;

export async function pendingChange(s: SessionSnapshot, v: string): Promise<Attempt | null> {
  const raw = await getAppMetaInTx(await getDb(), key(s, v));
  if (!raw) return null;
  const attempt = JSON.parse(raw) as Attempt;
  if (attempt.event.target_id !== v || attempt.event.actor_account_id !== s.accountId ||
      !attempt.path.startsWith("/v1/sync/rial-toman?vault_id=" + v + "&")) throw new Error("book_changed");
  return attempt;
}

async function request<T>(s: SessionSnapshot, v: string, path: string, body?: unknown): Promise<T> {
  const base = await getBackendUrl();
  const headers = await currencyRequestHeaders(await getDb(), v);
  await applyForCurrentSession(s, async () => {});
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(base + path, {
      method: body ? "POST" : "GET", signal: controller.signal,
      headers: { ...headers, Authorization: "Bearer " + s.jwt, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    if (!response.ok) {
      if (body && response.status === 409 && result.error_code === "review_again")
        await clearAttempt(s, v, body);
      throw new Error("review_again");
    }
    return applyForCurrentSession(s, async () => result as T);
  } finally { clearTimeout(timer); }
}

export async function previewChange(s: SessionSnapshot, v: string, from: string) {
  await applyForCurrentSession(s, async () => {});
  const cycle = await syncOnce({ vaultId: v, retryPending: true });
  if (cycle.skipped || cycle.rejected || cycle.pendingApply || cycle.pendingUpload) throw new Error("pending");
  const db = await getDb();
  if (await hasRialWork(db, v)) {
    await (await import("../transaction-sync")).syncTransactions(v, true, true);
  }
  // A pull reports the starting cursor. Report the durable cursor after pushing.
  if ((await pullEvents(v, s, { retryPending: true })).pulled) await pullEvents(v, s);
  const preview = await reviewedChange(from, undo => request<RialPreview>(s, v, rialRoute(v, from, undo)));
  if (await hasRialWork(db, v) || await hasWaitingReview(db, v)) preview.blocks.push({ id: v, reason: "pending" });
  return preview;
}

async function clearAttempt(s: SessionSnapshot, v: string, event: unknown) {
  await applyForCurrentSession(s, () => applyEventMutex.runExclusive(async () => {
    const db = await getDb();
    if (JSON.stringify((await pendingChange(s, v))?.event) === JSON.stringify(event))
      await db.runAsync("DELETE FROM app_meta WHERE key=?", key(s, v));
  }));
}

export async function saveChange(s: SessionSnapshot, v: string, preview: RialPreview | null) {
  const db = await getDb();
  await applyForCurrentSession(s, () => applyEventMutex.runExclusive(async () => {
    if (await pendingChange(s, v)) return;
    if (!preview || preview.blocks.length || !s.accountId) throw new Error("review_again");
    await db.withTransactionAsync(async () => {
      if (Number(await getAppMetaInTx(db, "rial_version:" + v)) !== preview.version ||
          await hasRialWork(db, v) || await hasWaitingReview(db, v)) throw new Error("pending");
      const device = getInstallIdSync();
      const last = await getAppMetaInTx(db, "hlc_last");
      const clock = tickLocal(last ? deserializeHLC(last) : null, Date.now(), device);
      const draft = {
        event_id: randomUUID(), event_type: "rial_toman_switched", target_id: v,
        actor_account_id: s.accountId, relationship_id: null, payload: preview.change,
      };
      const signature = await stampSignature({ ...draft, vault_id: v, device_id: device, hlc: clock, payload_schema: 1 });
      const event = { ...draft, ...signature, schema_version: 1, hlc: { physical_ms: clock.pms, logical: clock.l, device_id: device } };
      await setAppMetaInTx(db, "hlc_last", serializeHLC(clock));
      await setAppMetaInTx(db, key(s, v), JSON.stringify({ path: confirmRoute(v, preview), event }));
    });
  }));
  // Keep the exact signed request until both the receipt and the local snapshot are durable.
  const attempt = await pendingChange(s, v);
  if (!attempt) throw new Error("review_again");
  const { version } = await request<{ version: number }>(s, v, attempt.path, attempt.event);
  if (!Number.isSafeInteger(version) || version <= 0) throw new Error("receipt");
  await pullEvents(v, s, { retryPending: true });
  if (Number(await getAppMetaInTx(db, "rial_version:" + v)) < version) throw new Error("snapshot");
  await clearAttempt(s, v, attempt.event);
}
