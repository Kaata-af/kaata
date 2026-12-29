import { File, Paths } from "expo-file-system";
import { randomUUID } from "expo-crypto";
import { getBackendUrl } from "./api";
import { currencyRequestHeaders } from "./currency-sync";
import {
  applyForCurrentSession,
  applyForUnchangedLocalSession,
  captureCurrentSession,
  type SessionSnapshot,
} from "./auth";
import { getDb, getInstallIdSync, isLimitedVault, type SQLiteTx } from "./db-tx";
import { cachedProductPhoto, evictProductPhoto, keepProductPhoto } from "./product-photo-cache";
import type { TabLink } from "./tabs/types";
import { isTallyPdf, MAX_TALLY_MEDIA_BYTES as MAX_BYTES } from "./tally-media-format";
import { Mutex } from "./util/mutex";

export type MediaDraft = {
  id: string;
  kind: "image" | "voice" | "pdf";
  uri: string;
  content_type: "image/jpeg" | "audio/mp4" | "audio/webm" | "application/pdf";
};
export type MediaTarget = { entry_id: string; scope: "private" | "shared" | "bill" | "product" };
export type MediaItem = Omit<MediaDraft, "uri"> &
  MediaTarget & {
    byte_size: number;
    can_delete: boolean;
    local?: "waiting" | "blocked";
    failure?: MediaFailure;
  };
export type MediaCatalog = {
  attachments: MediaItem[];
  supports_pdf?: boolean;
  writable_private_ids: string[];
  writable_shared_ids: string[];
  writable_bill_ids?: string[];
  writable_product_ids?: string[];
};
export type PreparedMedia = (
  tx: SQLiteTx,
  vaultId: string,
  entryId: string,
  link: TabLink | null,
) => Promise<void>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pendingLock = new Mutex();
const listeners = new Set<(vaultId: string) => void>();
export function onMediaChanged(fn: (vaultId: string) => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function notifyTallyMedia(vault: string) {
  for (const listener of listeners) listener(vault);
}
export function mediaTargetKey(target: MediaTarget) {
  return target.scope + ":" + target.entry_id;
}
function validKind(file: Pick<MediaDraft, "content_type" | "kind">) {
  if (file.kind === "pdf") return file.content_type === "application/pdf";
  return file.kind === "image"
    ? file.content_type === "image/jpeg"
    : file.kind === "voice" &&
        (file.content_type === "audio/mp4" || file.content_type === "audio/webm");
}
export function sharedAudience(link?: TabLink | null) {
  return link ? (link.group_id ? "group:" + link.group_id : "tab:" + link.tab_id) : "private";
}
// Zero still means ready and one is a legacy refusal. New nonzero values
// keep an allowlisted reason for the next visit, never server text or paths.
export type MediaFailure = "gold" | "conflict" | number;
function refusalCode(reason: MediaFailure) {
  return reason === "gold" ? 2 : reason === "conflict" ? 3 : reason;
}
function refusalReason(code: number): MediaFailure {
  return code === 2 ? "gold" : code === 3 ? "conflict" : code;
}

export class MediaError extends Error {
  constructor(
    readonly status: number,
    readonly failure: MediaFailure = status,
  ) {
    super("attachment_failure");
  }
}

async function readDraft(draft: MediaDraft) {
  if (!uuid.test(draft.id) || !validKind(draft)) throw new MediaError(415);
  const file = new File(draft.uri);
  if (!file.exists || file.size <= 0) throw new MediaError(404);
  if (file.size > MAX_BYTES) throw new MediaError(413);
  const bytes = await file.bytes();
  if (!bytes.length || bytes.length > MAX_BYTES) throw new MediaError(413);
  if (draft.kind === "pdf" && !isTallyPdf(bytes)) throw new MediaError(415);
  return bytes;
}

// Read before the money write. Only the resulting bounded byte arrays enter
// SQLite, in the same transaction as the locally authored tally or tab op.
export async function prepareTallyMedia(
  drafts: MediaDraft[],
  session: SessionSnapshot,
  vault: string,
  audience: string,
): Promise<PreparedMedia> {
  const save = await prepareMedia(drafts, session, vault);
  return async (tx, vaultId, entryId, link) => {
    if (audience !== sharedAudience(link)) throw new MediaError(403);
    await save(tx, vaultId, entryId, link ? "shared" : "private", null);
  };
}

// A Bill Book receipt belongs to the sale, never its balance entry or a
// customer-facing statement. Keep files private until this mutation syncs.
export async function prepareBillMedia(
  drafts: MediaDraft[],
  session: SessionSnapshot,
  vault: string,
) {
  const save = await prepareMedia(drafts, session, vault);
  return async (tx: SQLiteTx, vaultId: string, id: string, mutation: string) => {
    if (!uuid.test(mutation)) throw new MediaError(400);
    await save(tx, vaultId, id, "bill", mutation);
  };
}

// A new photo supersedes a queued draft only when its product write commits.
// bill_mutation is the existing outbox gate for an unacknowledged parent.
export async function prepareProductPhoto(
  draft: MediaDraft,
  session: SessionSnapshot,
  vault: string,
) {
  if (draft.kind !== "image" || draft.content_type !== "image/jpeg") throw new MediaError(415);
  if (!session.accountId) throw new MediaError(403);
  const save = await prepareMedia([draft], session, vault);
  return async (tx: SQLiteTx, vaultId: string, id: string, mutation: string) => {
    if (!uuid.test(mutation)) throw new MediaError(400);
    await tx.runAsync(
      `DELETE FROM tally_media_outbox WHERE vault_id=? AND scope='product' AND entry_id=? AND ${owned}`,
      vaultId,
      id,
      ...principal(session),
    );
    await save(tx, vaultId, id, "product", mutation);
  };
}

async function prepareMedia(drafts: MediaDraft[], session: SessionSnapshot, vault: string) {
  if (
    !drafts.length ||
    drafts.filter((d) => d.kind === "pdf").length > 1 ||
    drafts.filter((d) => d.kind === "voice").length > 1 ||
    drafts.filter((d) => d.kind === "image").length > 4
  )
    throw new MediaError(409);
  const install = getInstallIdSync();
  const files: { draft: MediaDraft; bytes: Uint8Array }[] = [];
  for (const draft of drafts) {
    files.push({ draft, bytes: await readDraft(draft) });
  }
  return async (
    tx: SQLiteTx,
    vaultId: string,
    entryId: string,
    scope: MediaTarget["scope"],
    mutation: string | null,
  ) => {
    if (
      vaultId !== vault ||
      !uuid.test(entryId) ||
      getInstallIdSync() !== install ||
      isLimitedVault(vaultId)
    )
      throw new MediaError(403);
    for (const { draft, bytes } of files) {
      await tx.runAsync(
        `INSERT INTO tally_media_outbox(id,vault_id,account_id,install_id,entry_id,scope,kind,content_type,data,bill_mutation)
          VALUES(?,?,?,?,?,?,?,?,?,?)`,
        draft.id,
        vaultId,
        session.accountId ?? "",
        install,
        entryId,
        scope,
        draft.kind,
        draft.content_type,
        bytes,
        mutation,
      );
    }
  };
}

function path(target: MediaTarget, id: string) {
  if (!uuid.test(target.entry_id) || !uuid.test(id)) throw new MediaError(400);
  return "/" + target.scope + "/" + target.entry_id + "/" + id;
}

async function request<T>(
  session: SessionSnapshot,
  vault: string,
  suffix: string,
  init: RequestInit,
  read: (response: Response) => Promise<T>,
) {
  if (!uuid.test(vault) || !session.jwt || !session.accountId) throw new MediaError(401);
  const url = (await getBackendUrl()) + "/v1/vaults/" + vault + "/tally-attachments" + suffix;
  await applyForCurrentSession(session, async () => {});
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(url, {
      ...init,
      headers: {
        ...init.headers,
        ...(await currencyRequestHeaders(await getDb(), vault)),
        Authorization: "Bearer " + session.jwt,
        "Cache-Control": "no-store",
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status === 403 || response.status === 409) {
        const code = (await response.json().catch(() => null))?.error_code;
        if (code === "pro_required") throw new MediaError(403, "gold");
        if (code === "attachment_conflict") throw new MediaError(409, "conflict");
      }
      throw new MediaError(response.status);
    }
    const result = await read(response);
    await applyForCurrentSession(session, async () => {});
    return result;
  } finally {
    clearTimeout(timer);
  }
}

// Normal row lookups stay small. A bill can cover up to 5,000 tallies, so
// the review route accepts larger batches of IDs without transferring files.
export const BILL_MEDIA_BATCH = 1000;
export async function queryTallyMedia(
  session: SessionSnapshot,
  vault: string,
  targets: MediaTarget[],
  purpose: "display" | "bill" = "display",
): Promise<MediaCatalog> {
  const private_ids: string[] = [],
    shared_ids: string[] = [],
    product_ids: string[] = [],
    bill_ids: string[] = [];
  for (const row of targets) {
    if (!uuid.test(row.entry_id)) continue;
    if (row.scope === "product") {
      if (purpose === "bill") throw new MediaError(400);
      product_ids.push(row.entry_id);
    } else if (row.scope === "bill") {
      if (purpose === "bill") throw new MediaError(400);
      bill_ids.push(row.entry_id);
    } else (row.scope === "shared" ? shared_ids : private_ids).push(row.entry_id);
  }
  const count = private_ids.length + shared_ids.length + bill_ids.length + product_ids.length;
  if (count > (purpose === "bill" ? BILL_MEDIA_BATCH : 100)) throw new MediaError(400);
  if (!count) return { attachments: [], writable_private_ids: [], writable_shared_ids: [] };
  const catalog = await request<MediaCatalog>(
    session,
    vault,
    // Only PDF-aware clients request documents. Bill links never include PDFs.
    purpose === "display" ? "/query?include_pdf=true" : "/query",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        private_ids,
        shared_ids,
        ...(bill_ids.length && { bill_ids }),
        ...(product_ids.length && { product_ids }),
        ...(count > 100 && { bill_review: true }),
      }),
    },
    (r) => r.json(),
  );
  if (
    !Array.isArray(catalog.attachments) ||
    !Array.isArray(catalog.writable_private_ids) ||
    !Array.isArray(catalog.writable_shared_ids) ||
    (bill_ids.length > 0 && !Array.isArray(catalog.writable_bill_ids)) ||
    (product_ids.length > 0 && !Array.isArray(catalog.writable_product_ids))
  )
    throw new MediaError(502);
  const keys = new Set(targets.map(mediaTargetKey));
  const attachments = catalog.attachments.filter(
    (item) =>
      uuid.test(item.id) &&
      keys.has(mediaTargetKey(item)) &&
      (item.scope !== "product" || item.kind === "image") &&
      validKind(item) &&
      Number.isInteger(item.byte_size) &&
      item.byte_size > 0 &&
      item.byte_size <= MAX_BYTES,
  );
  // A partial preview could lead the sender to approve a misleading bill.
  if (purpose === "bill" && attachments.length !== catalog.attachments.length)
    throw new MediaError(502);
  return {
    ...catalog,
    attachments:
      purpose === "bill" ? attachments.filter((item) => item.kind !== "pdf") : attachments,
  };
}

export function canAddMedia(catalog: MediaCatalog, target: MediaTarget) {
  if (target.scope === "product") return !!catalog.writable_product_ids?.includes(target.entry_id);
  if (target.scope === "bill") return !!catalog.writable_bill_ids?.includes(target.entry_id);
  return (
    target.scope === "private" ? catalog.writable_private_ids : catalog.writable_shared_ids
  ).includes(target.entry_id);
}

type Pending = Omit<MediaItem, "can_delete" | "local"> & {
  blocked: number;
  attempts: number;
  vault_id: string;
};
const columns =
  "id,vault_id,entry_id,scope,kind,content_type,length(data) AS byte_size,blocked,attempts";
// An anonymous draft may follow this installation's first sign-in. A draft
// already bound to a signed-in account never follows a different account.
const owned = "install_id=? AND (account_id=? OR account_id='')";
function principal(session: SessionSnapshot): [string, string] {
  return [getInstallIdSync(), session.accountId ?? ""];
}

const offline = () => require("./tally-offline") as typeof import("./tally-offline");
const tally = (target: MediaTarget) => target.scope === "private" || target.scope === "shared";

export async function offlineTallyMedia(
  session: SessionSnapshot,
  vault: string,
  target: MediaTarget,
) {
  const account = session.accountId;
  if (!tally(target) || !session.jwt || !account || isLimitedVault(vault)) return null;
  return applyForCurrentSession(session, async () => {
    const access = await offline().localTallyAccess(await getDb(), account, vault, target);
    if (!access) return null;
    return {
      ...access,
      items: offline()
        .cachedTallyFiles(account, vault, target)
        .map((f) => f.item),
    };
  });
}

// Only a completed, authorized query can retire previously downloaded files.
export async function reconcileTallyCache(
  session: SessionSnapshot,
  vault: string,
  target: MediaTarget,
  items: MediaItem[],
) {
  if (!session.accountId || !session.jwt || !tally(target)) return;
  await applyForCurrentSession(session, async () => {
    for (const cached of offline().cachedTallyFiles(session.accountId!, vault, target)) {
      if (
        !items.some(
          (item) => item.id === cached.item.id && item.byte_size === cached.item.byte_size,
        )
      )
        cached.file.delete();
    }
  }).catch(() => {});
}

export async function queuedTallyMedia(
  session: SessionSnapshot,
  vault: string,
  targets: MediaTarget[],
): Promise<MediaItem[]> {
  if (!targets.length || isLimitedVault(vault) || (session.accountId && !session.jwt)) return [];
  if (targets.some((t) => t.scope === "bill")) {
    const { transactionAccess } =
      require("./transaction-store") as typeof import("./transaction-store");
    if (!(await transactionAccess(session, vault))) return [];
  }
  const keys = new Set(targets.map(mediaTargetKey));
  return applyForUnchangedLocalSession(session, async () => {
    const db = await getDb();
    const rows = await db.getAllAsync<Pending>(
      `SELECT ${columns} FROM tally_media_outbox WHERE vault_id=? AND ${owned}`,
      vault,
      ...principal(session),
    );
    if (isLimitedVault(vault)) return [];
    return rows
      .filter((row) => keys.has(mediaTargetKey(row)))
      .map((row) => ({
        ...row,
        can_delete: true,
        local: row.blocked ? "blocked" : "waiting",
        failure: row.blocked ? refusalReason(row.blocked) : undefined,
      }));
  });
}

// Read in bounded pieces. A single 4 MiB blob does not fit every Android
// cursor window. Do not hold the session lock while making HTTP requests.
async function localBytes(session: SessionSnapshot, vault: string, item: MediaItem | Pending) {
  return applyForUnchangedLocalSession(session, async () => {
    if (isLimitedVault(vault)) throw new MediaError(403);
    const db = await getDb();
    const bytes = new Uint8Array(item.byte_size);
    for (let offset = 0; offset < bytes.length; offset += 512 * 1024) {
      const row = await db.getFirstAsync<{ part: Uint8Array }>(
        `SELECT substr(data,?,524288) AS part FROM tally_media_outbox
      WHERE id=? AND vault_id=? AND entry_id=? AND scope=? AND ${owned}`,
        offset + 1,
        item.id,
        vault,
        item.entry_id,
        item.scope,
        ...principal(session),
      );
      if (!row?.part?.length) throw new MediaError(404);
      bytes.set(row.part, offset);
    }
    return bytes;
  });
}
async function upload(
  session: SessionSnapshot,
  vault: string,
  item: MediaTarget & Pick<MediaDraft, "content_type" | "id">,
  bytes: Uint8Array,
) {
  if (!bytes.length || bytes.length > MAX_BYTES) throw new MediaError(413);
  const saved = await request<MediaItem>(
    session,
    vault,
    path(item, item.id),
    {
      method: "PUT",
      headers: { "Content-Type": item.content_type },
      body: bytes.buffer as ArrayBuffer,
    },
    (r) => r.json(),
  );
  if (
    saved.id !== item.id ||
    mediaTargetKey(saved) !== mediaTargetKey(item) ||
    saved.content_type !== item.content_type ||
    saved.byte_size !== bytes.length
  )
    throw new MediaError(502);
}

async function forget(session: SessionSnapshot, vault: string, item: MediaItem | Pending) {
  await applyForUnchangedLocalSession(session, async () => {
    await (
      await getDb()
    ).runAsync(
      `DELETE FROM tally_media_outbox WHERE id=? AND vault_id=? AND scope=? AND entry_id=? AND ${owned}`,
      item.id,
      vault,
      item.scope,
      item.entry_id,
      ...principal(session),
    );
  });
}

let flushing: Promise<void> | null = null;
export function flushTallyMedia(): Promise<void> {
  if (!flushing)
    flushing = pendingLock.runExclusive(drain).finally(() => {
      flushing = null;
    });
  return flushing;
}
async function drain() {
  const session = await captureCurrentSession();
  if (!session.accountId || !session.jwt) return;
  const db = await getDb();
  const pending = await applyForCurrentSession(session, async () => {
    if (!(await db.getFirstAsync("SELECT 1 FROM tally_media_outbox LIMIT 1"))) return [];
    // Never resurrect a cancelled or permanently refused tally's attachments.
    // Leave unconfirmed operations intact, including credit holds.
    await db.runAsync(
      `DELETE FROM tally_media_outbox AS m WHERE ${owned} AND (
      (scope='private' AND (
        EXISTS (SELECT 1 FROM entries e WHERE e.id=m.entry_id AND e.vault_id=m.vault_id AND e.deleted_at IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM app_meta d JOIN event_log ev ON ev.event_id=e.current_event_id
            WHERE d.key='deletion_undo_ref:'||e.current_event_id AND ev.server_acked_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM event_log ev WHERE ev.event_id=e.current_event_id AND ev.server_acked_at IS NULL
            AND ev.rejected_at IS NULL AND json_extract(ev.payload_json,'$.entry_move_id')=ev.event_id))
        OR (EXISTS (SELECT 1 FROM event_log ev WHERE ev.target_id=m.entry_id AND ev.vault_id=m.vault_id
          AND ev.event_type='entry_created' AND ev.rejected_at IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM event_log correction WHERE correction.vault_id=m.vault_id
            AND correction.target_id=m.entry_id AND correction.rejected_at IS NOT NULL
            AND json_extract(correction.payload_json,'$.entry_move_id') IS NOT NULL))))
      OR (scope='shared' AND (
        EXISTS (SELECT 1 FROM tab_failed_ops f WHERE f.id=m.entry_id AND f.vault_id=m.vault_id AND f.op='append')
        OR EXISTS (SELECT 1 FROM tab_entries e JOIN tab_links l ON l.tab_id=e.tab_id WHERE e.id=m.entry_id
          AND l.vault_id=m.vault_id AND e.voided_by_entry_id IS NOT NULL AND e.local_action_pending=0)))
    )`,
      ...principal(session),
    );
    return db.getAllAsync<Pending>(
      `SELECT ${columns} FROM tally_media_outbox AS m WHERE ${owned} AND blocked=0 AND next_at<=?
      AND bill_mutation IS NULL AND (scope<>'private' OR NOT EXISTS
        (SELECT 1 FROM event_log ev WHERE ev.vault_id=m.vault_id AND ev.target_id=m.entry_id
          AND ev.event_type='entry_created' AND ev.rejected_at IS NOT NULL))
      AND (scope<>'private' OR NOT EXISTS (SELECT 1 FROM entries e
        WHERE e.id=m.entry_id AND e.vault_id=m.vault_id AND e.deleted_at IS NOT NULL))
      AND (scope<>'shared' OR NOT EXISTS (SELECT 1 FROM tab_entries e
        WHERE e.id=m.entry_id AND (e.local_action_pending=1 OR e.voided_by_entry_id IS NOT NULL)))
      ORDER BY next_at,rowid LIMIT 10`,
      ...principal(session),
      Date.now(),
    );
  });
  // A pre-Bill Book server may reject bill_ids. Keep those queries separate
  // so it can still accept ordinary tally photos and recordings.
  const byBook = new Map<string, Pending[]>();
  for (const item of pending) {
    const key =
      item.vault_id + (item.scope === "bill" || item.scope === "product" ? ":" + item.scope : "");
    const list = byBook.get(key) ?? [];
    list.push(item);
    byBook.set(key, list);
  }
  for (const rows of byBook.values()) {
    const vault = rows[0].vault_id;
    let catalog: MediaCatalog | undefined;
    // Probe the parent before sending any bytes. Old servers and offline or
    // pending-credit tallies will not appear as writable.
    if (!isLimitedVault(vault)) {
      const unique = new Map(rows.map((row) => [mediaTargetKey(row), row]));
      catalog = await queryTallyMedia(session, vault, [...unique.values()]).catch(() => undefined);
    }
    let refresh = false;
    for (const item of rows) {
      try {
        if (!catalog || isLimitedVault(vault)) throw new MediaError(404);
        let confirmedBytes: Uint8Array | undefined;
        const existing = catalog.attachments.find(
          (file) => file.id === item.id && mediaTargetKey(file) === mediaTargetKey(item),
        );
        if (existing) {
          // A PUT reply may have been lost. Metadata alone cannot prove that
          // the object is readable or that it's safe to drop our local copy.
          if (existing.content_type !== item.content_type || existing.byte_size !== item.byte_size)
            throw new MediaError(409, "conflict");
          const stored = await request(
            session,
            vault,
            path(item, item.id),
            {},
            async (r) => new Uint8Array(await r.arrayBuffer()),
          );
          const local = await localBytes(session, vault, item);
          if (stored.length !== local.length) throw new MediaError(502);
          for (let i = 0; i < local.length; i++) {
            if (stored[i] !== local[i]) throw new MediaError(502);
          }
          confirmedBytes = local;
        } else {
          if (!canAddMedia(catalog, item)) {
            // Missing from a successful query can mean the creation hasn't
            // arrived yet. Stop retrying only when both sides deny a saved tally.
            if (tally(item)) {
              const access = await applyForCurrentSession(session, () =>
                offline().localTallyAccess(db, session.accountId!, vault, item),
              );
              if (access && !access.unsent && !access.writable) throw new MediaError(403);
            }
            throw new MediaError(404);
          }
          // Leave a PDF queued when talking to a pre-PDF server. Never send
          // document bytes to a server that hasn't advertised support.
          if (item.kind === "pdf" && catalog.supports_pdf !== true) throw new MediaError(404);
          const bytes = await localBytes(session, vault, item);
          // Remember an uncertain PUT before it can reach the server. This
          // also binds a pre-sign-in save to the first authorized account.
          const ready = await applyForCurrentSession(session, () =>
            db.runAsync(
              `UPDATE tally_media_outbox AS m SET sent=1,account_id=? WHERE id=? AND vault_id=? AND ${owned}
                AND entry_id=? AND scope=?
                AND (scope<>'private' OR NOT EXISTS (SELECT 1 FROM entries e WHERE e.id=m.entry_id
                  AND e.vault_id=m.vault_id AND e.deleted_at IS NOT NULL))
                AND (scope<>'shared' OR NOT EXISTS (SELECT 1 FROM tab_entries e WHERE e.id=m.entry_id
                  AND (e.local_action_pending=1 OR e.voided_by_entry_id IS NOT NULL)))`,
              session.accountId!,
              item.id,
              vault,
              ...principal(session),
              item.entry_id,
              item.scope,
            ),
          );
          if (!ready.changes) continue;
          if (isLimitedVault(vault)) throw new MediaError(403);
          await upload(session, vault, item, bytes);
          confirmedBytes = bytes;
        }
        if (tally(item) && item.kind !== "pdf") {
          const bytes = confirmedBytes;
          await applyForCurrentSession(session, async () => {
            if (!isLimitedVault(vault))
              offline().keepTallyFile(session.accountId!, vault, item, bytes);
          });
        }
        if (item.scope === "product" && confirmedBytes) {
          const bytes = confirmedBytes;
          // Seed offline reads before dropping the acknowledged outbox bytes.
          await applyForCurrentSession(session, async () => {
            if (isLimitedVault(vault)) return;
            const file = new File(Paths.cache, "tally-preview-" + randomUUID() + ".jpg");
            try {
              await file.write(bytes);
              keepProductPhoto(session.accountId!, vault, { ...item, can_delete: true }, file);
            } finally {
              discardPreview(file.uri);
            }
          }).catch(() => {});
        }
        await forget(session, vault, item);
        refresh = true;
      } catch (err) {
        const blocked =
          err instanceof MediaError && [400, 403, 409, 413, 415, 422, 507].includes(err.status);
        const retry = Date.now() + Math.min(300000, 5000 * 2 ** Math.min(item.attempts, 6));
        await applyForCurrentSession(session, () =>
          db.runAsync(
            `UPDATE tally_media_outbox SET attempts=attempts+1,next_at=?,blocked=? WHERE id=? AND vault_id=? AND ${owned} AND entry_id=?`,
            retry,
            blocked ? (tally(item) ? refusalCode(err.failure) : 1) : 0,
            item.id,
            vault,
            ...principal(session),
            item.entry_id,
          ),
        );
        if (blocked) refresh = true;
      }
    }
    if (refresh) notifyTallyMedia(vault);
  }
}

export async function retryTallyMedia(
  session: SessionSnapshot,
  vault: string,
  target: MediaTarget,
) {
  await applyForCurrentSession(session, async () => {
    await (
      await getDb()
    ).runAsync(
      `UPDATE tally_media_outbox SET blocked=0,attempts=0,next_at=0
      WHERE entry_id=? AND vault_id=? AND scope=? AND ${owned}`,
      target.entry_id,
      vault,
      target.scope,
      ...principal(session),
    );
  });
  await flushTallyMedia();
}

export async function addTallyMedia(
  session: SessionSnapshot,
  vault: string,
  target: MediaTarget,
  draft: MediaDraft,
) {
  const { hasGold } = require("./pro") as typeof import("./pro");
  const { getAppLockPrivacy } =
    require("./app-lock-privacy") as typeof import("./app-lock-privacy");
  const { getActiveVaultIdSyncMaybe } = require("./db-tx") as typeof import("./db-tx");
  const account = session.accountId;
  if (!hasGold()) throw new MediaError(403, "gold");
  if (!account || !session.jwt || !tally(target) || getAppLockPrivacy()) throw new MediaError(403);
  if (isLimitedVault(vault)) {
    // Restricted helpers only see the live server projection.
    await upload(session, vault, { ...target, ...draft }, await readDraft(draft));
  } else {
    const save = await prepareMedia([draft], session, vault);
    const { applyEventMutex } = require("./projection") as typeof import("./projection");
    await applyForCurrentSession(session, () =>
      applyEventMutex.runExclusive(async () => {
        const db = await getDb();
        const access = await offline().localTallyAccess(db, account, vault, target);
        if (
          !access?.writable ||
          getActiveVaultIdSyncMaybe() !== vault ||
          !hasGold() ||
          getAppLockPrivacy()
        )
          throw new MediaError(403);
        const waiting = await db.getAllAsync<{ id: string }>(
          `SELECT id FROM tally_media_outbox WHERE vault_id=? AND entry_id=? AND scope=? AND kind=? AND ${owned}`,
          vault,
          target.entry_id,
          target.scope,
          draft.kind,
          ...principal(session),
        );
        const ids = new Set(waiting.map((row) => row.id));
        for (const { item } of offline().cachedTallyFiles(account, vault, target))
          if (item.kind === draft.kind) ids.add(item.id);
        if (ids.size >= (draft.kind === "image" ? 4 : 1)) throw new MediaError(409);
        await save(db, vault, target.entry_id, target.scope, null);
      }),
    );
    void flushTallyMedia().catch(() => {});
  }
  notifyTallyMedia(vault);
}

export async function removeTallyMedia(session: SessionSnapshot, vault: string, item: MediaItem) {
  if (!item.can_delete) throw new MediaError(403);
  await pendingLock.runExclusive(async () => {
    if (item.local) {
      const cancelled = await applyForUnchangedLocalSession(session, async () =>
        (await getDb()).runAsync(
          `DELETE FROM tally_media_outbox WHERE id=? AND vault_id=? AND scope=?
          AND entry_id=? AND sent=0 AND ${owned}`,
          item.id,
          vault,
          item.scope,
          item.entry_id,
          ...principal(session),
        ),
      );
      if (cancelled.changes) {
        notifyTallyMedia(vault);
        return;
      }
    }
    // A lost upload reply may have left the same id on the server. Remove
    // both copies before telling the user the deletion was confirmed.
    if (session.jwt) {
      await request(
        session,
        vault,
        path(item, item.id),
        { method: "DELETE" },
        async () => undefined,
      );
    } else throw new MediaError(401);
    await forget(session, vault, item);
    if (tally(item) && session.accountId) {
      for (const cached of offline().cachedTallyFiles(session.accountId, vault, item))
        if (cached.item.id === item.id) cached.file.delete();
    }
    if (
      item.scope === "product" &&
      session.accountId &&
      cachedProductPhoto(session.accountId, vault, item.entry_id)?.item.id === item.id
    )
      evictProductPhoto(session.accountId, vault, item.entry_id);
    notifyTallyMedia(vault);
  });
}

export async function previewTallyMedia(
  session: SessionSnapshot,
  vault: string,
  item: MediaItem,
): Promise<MediaDraft> {
  const reusable =
    tally(item) &&
    item.kind !== "pdf" &&
    !item.local &&
    session.accountId &&
    session.jwt &&
    !isLimitedVault(vault);
  const cached = reusable
    ? await applyForCurrentSession(session, async () => {
        if (!(await offline().localTallyAccess(await getDb(), session.accountId!, vault, item)))
          return;
        return offline()
          .cachedTallyFiles(session.accountId!, vault, item)
          .find(
            (f) =>
              f.item.id === item.id &&
              f.item.content_type === item.content_type &&
              f.item.byte_size === item.byte_size,
          )
          ?.file.bytes()
          .catch(() => undefined);
      })
    : undefined;
  const bytes =
    cached ??
    (item.local
      ? await localBytes(session, vault, item)
      : await request(
          session,
          vault,
          path(item, item.id),
          {},
          async (r) => new Uint8Array(await r.arrayBuffer()),
        ));
  if (bytes.length !== item.byte_size || bytes.length > MAX_BYTES) throw new MediaError(502);
  if (!validKind(item) || (item.kind === "pdf" && !isTallyPdf(bytes))) throw new MediaError(415);
  const ext =
    item.kind === "pdf"
      ? "pdf"
      : item.kind === "image"
        ? "jpg"
        : item.content_type === "audio/mp4"
          ? "m4a"
          : "webm";
  const file = new File(Paths.cache, "tally-preview-" + randomUUID() + "." + ext);
  try {
    await file.write(bytes);
    await applyForUnchangedLocalSession(session, async () => {
      if (reusable && !cached && !isLimitedVault(vault))
        offline().keepTallyFile(session.accountId!, vault, item, bytes);
    });
    return { id: item.id, kind: item.kind, content_type: item.content_type, uri: file.uri };
  } catch (error) {
    if (file.exists) file.delete();
    throw error;
  }
}

export function discardPreview(uri: string) {
  try {
    const file = new File(uri);
    if (file.name.startsWith("tally-preview-") && file.exists) file.delete();
  } catch {
    /* The OS may already have evicted this cache file. */
  }
}
