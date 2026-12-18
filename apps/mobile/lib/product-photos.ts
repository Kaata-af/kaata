import { captureCurrentSession, type SessionSnapshot } from "./auth";
import { getActiveVaultIdSyncMaybe, getSessionAccountIdSync, isLimitedVault } from "./db-tx";
import {
  discardPreview,
  MediaError,
  previewTallyMedia,
  queryTallyMedia,
  queuedTallyMedia,
  type MediaItem,
  type MediaTarget,
} from "./tally-media";

export const productTarget = (id: string): MediaTarget => ({ scope: "product", entry_id: id });

type Photo = { session: SessionSnapshot; item?: MediaItem };
type Lookup = {
  id: string;
  current: () => boolean;
  resolve: (value: Photo) => void;
  reject: (error: unknown) => void;
};

// Coalesce mounted rows into one metadata lookup. No polling or persistent
// cache of private files, and no requests for the free sample catalog.
const batches = new Map<string, Lookup[]>();
export function productPhoto(vault: string, id: string, current: () => boolean) {
  const account = getSessionAccountIdSync();
  if (!account) return Promise.reject<Photo>(new MediaError(403));
  const key = account + ":" + vault;
  return new Promise<Photo>((resolve, reject) => {
    const batch = batches.get(key) ?? [];
    if (!batch.length) {
      batches.set(key, batch);
      setTimeout(() => {
        batches.delete(key);
        const active = batch.filter((request) => {
          if (request.current()) return true;
          request.reject(new MediaError(403));
          return false;
        });
        for (let i = 0; i < active.length; i += 100) {
          const group = active.slice(i, i + 100);
          void lookup(vault, account, group).catch((error) => {
            for (const request of group) request.reject(error);
          });
        }
      }, 16);
    }
    batch.push({ id, current, resolve, reject });
  });
}

function authorized(vault: string, session: SessionSnapshot) {
  return (
    !!session.accountId &&
    session.accountId === getSessionAccountIdSync() &&
    vault === getActiveVaultIdSyncMaybe() &&
    !isLimitedVault(vault)
  );
}

async function lookup(vault: string, account: string, rows: Lookup[]) {
  const session = await captureCurrentSession();
  if (account !== session.accountId || !authorized(vault, session)) throw new MediaError(403);
  const targets = [...new Set(rows.map((row) => row.id))].map(productTarget);
  const queued = await queuedTallyMedia(session, vault, targets);
  if (!authorized(vault, session)) throw new MediaError(403);
  const local = new Map(queued.map((item) => [item.entry_id, item]));
  // A pending replacement must be visible immediately, even offline.
  for (const row of rows) {
    const item = local.get(row.id);
    if (!row.current()) row.reject(new MediaError(403));
    else if (item) row.resolve({ session, item });
  }
  const remaining = rows.filter((row) => row.current() && !local.has(row.id));
  const missing = [...new Set(remaining.map((row) => row.id))].map(productTarget);
  if (!missing.length) return;
  const catalog = await queryTallyMedia(session, vault, missing);
  if (!authorized(vault, session)) throw new MediaError(403);
  const saved = new Map(catalog.attachments.map((item) => [item.entry_id, item]));
  for (const row of remaining)
    if (row.current()) row.resolve({ session, item: saved.get(row.id) });
    else row.reject(new MediaError(403));
}

// Limit transient JPEG buffers while scrolling through a large shop.
const workers = Array.from({ length: 3 }, () => Promise.resolve());
export function productPreview(
  vault: string,
  session: SessionSnapshot,
  item: MediaItem,
  current: () => boolean,
) {
  const next = workers.shift()!.then(async () => {
    if (
      !current() ||
      !authorized(vault, session) ||
      item.scope !== "product" ||
      item.kind !== "image" ||
      item.content_type !== "image/jpeg"
    )
      throw new MediaError(403);
    const preview = await previewTallyMedia(session, vault, item);
    if (!current() || !authorized(vault, session)) {
      discardPreview(preview.uri);
      throw new MediaError(403);
    }
    return preview;
  });
  workers.push(
    next.then(
      () => {},
      () => {},
    ),
  );
  return next;
}
