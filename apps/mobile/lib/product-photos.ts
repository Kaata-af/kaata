import { File } from "expo-file-system";
import { captureCurrentSession, type SessionSnapshot } from "./auth";
import { getActiveVaultIdSyncMaybe, getSessionAccountIdSync, isLimitedVault } from "./db-tx";
import { cachedProductPhoto, evictProductPhoto, keepProductPhoto } from "./product-photo-cache";
import {
  discardPreview,
  MediaError,
  previewTallyMedia,
  queryTallyMedia,
  queuedTallyMedia,
  type MediaDraft,
  type MediaItem,
  type MediaTarget,
} from "./tally-media";

export const productTarget = (id: string): MediaTarget => ({ scope: "product", entry_id: id });
export const productPhotoDenied = (error: unknown) =>
  error instanceof MediaError && [401, 403, 404].includes(error.status);

type Cached = NonNullable<ReturnType<typeof cachedProductPhoto>>;
type Photo = { session: SessionSnapshot; item?: MediaItem; uri?: string };
type PhotoOptions = {
  force?: boolean;
  onCached?: (photo: Cached) => void;
};
type Lookup = {
  id: string;
  options: PhotoOptions;
  current: () => boolean;
  resolve: (value: Photo) => void;
  reject: (error: unknown) => void;
};

// Coalesce mounted rows and reuse recent catalog results, including products without photos.
const CHECK_INTERVAL = 60_000;
const RETRY_INTERVAL = 15_000;
const recent = new Map<string, { item?: MediaItem; expires: number; request: number }>();
let sequence = 0;
const photoKey = (session: SessionSnapshot, vault: string, id: string) =>
  JSON.stringify([session.accountId, session.bindingVersion, vault, id]);
const batches = new Map<string, Lookup[]>();
export function productPhoto(
  vault: string,
  id: string,
  current: () => boolean,
  options: PhotoOptions = {},
) {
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
    batch.push({ id, options, current, resolve, reject });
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
  const remaining = new Map<string, Lookup[]>();
  for (const row of rows) {
    if (!row.current() || local.has(row.id)) continue;
    const group = remaining.get(row.id) ?? [];
    group.push(row);
    remaining.set(row.id, group);
  }
  const missing = new Map<string, { group: Lookup[]; cached?: Cached }>();
  const finish = (group: Lookup[], item?: MediaItem, uri?: string) => {
    for (const row of group)
      if (row.current()) row.resolve({ session, item, uri });
      else row.reject(new MediaError(403));
  };
  for (const [id, group] of remaining) {
    const known = recent.get(photoKey(session, vault, id));
    const cached = cachedProductPhoto(account, vault, id);
    if (!session.jwt) {
      finish(group, cached?.item, cached?.uri);
    } else if (
      known &&
      known.expires > Date.now() &&
      (!cached || cached.item.id === known.item?.id) &&
      !group.some((row) => row.options.force)
    ) {
      const uri = cached?.item.byte_size === known.item?.byte_size ? cached?.uri : undefined;
      finish(group, known.item, uri);
    } else {
      if (cached) for (const row of group) row.options.onCached?.(cached);
      missing.set(id, { group, cached });
    }
  }
  if (!missing.size) return;

  const request = ++sequence;
  let saved: Map<string, MediaItem> | undefined;
  let failure: unknown;
  try {
    const catalog = await queryTallyMedia(session, vault, [...missing.keys()].map(productTarget));
    saved = new Map(catalog.attachments.map((item) => [item.entry_id, item]));
  } catch (error) {
    failure = error;
  }
  if (!authorized(vault, session)) throw new MediaError(403);
  const denied = productPhotoDenied(failure);
  for (const [id, { group, cached }] of missing) {
    if (!group.some((row) => row.current())) {
      finish(group);
      continue;
    }
    const key = photoKey(session, vault, id);
    const newer = recent.get(key);
    if (newer && newer.request > request) {
      const file = newer.item && cachedProductPhoto(account, vault, id, newer.item);
      finish(group, newer.item, file?.uri);
      continue;
    }
    if (!saved && !denied && !cached) {
      for (const row of group) row.reject(failure);
      continue;
    }
    const item = saved ? saved.get(id) : denied ? undefined : cached?.item;
    if (!item) evictProductPhoto(account, vault, id);
    recent.delete(key);
    recent.set(key, {
      item,
      expires: Date.now() + (saved ? CHECK_INTERVAL : RETRY_INTERVAL),
      request,
    });
    if (recent.size > 1024) recent.delete(recent.keys().next().value!);
    const file = item && cachedProductPhoto(account, vault, id, item);
    finish(group, item, file?.uri);
  }
}

// Limit transient JPEG buffers while scrolling through a large shop.
const workers = Array.from({ length: 3 }, () => Promise.resolve());
const downloads = new Map<string, Promise<MediaDraft>>();
export async function productPreview(
  vault: string,
  session: SessionSnapshot,
  item: MediaItem,
  current: () => boolean,
) {
  const account = session.accountId;
  if (
    !account ||
    !current() ||
    !authorized(vault, session) ||
    item.scope !== "product" ||
    item.kind !== "image" ||
    item.content_type !== "image/jpeg"
  )
    throw new MediaError(403);
  const key = photoKey(session, vault, item.entry_id);
  const downloadKey = JSON.stringify([key, item.id]);
  const existing = !item.local && downloads.get(downloadKey);
  if (existing) {
    const result = await existing;
    if (!current() || !authorized(vault, session)) throw new MediaError(403);
    return result;
  }
  const next = workers.shift()!.then(async () => {
    if (!authorized(vault, session) || (item.local && !current())) throw new MediaError(403);
    const confirmed = () => recent.get(key)?.item?.id === item.id;
    const previous = item.local ? undefined : cachedProductPhoto(account, vault, item.entry_id);
    if (!item.local) {
      if (!confirmed()) throw new MediaError(409);
      const cached = cachedProductPhoto(account, vault, item.entry_id, item);
      if (cached) return { ...item, uri: cached.uri };
    }
    const preview = await previewTallyMedia(session, vault, item).catch((error) => {
      if (!item.local && confirmed() && authorized(vault, session) && productPhotoDenied(error)) {
        recent.delete(key);
        const cached = cachedProductPhoto(account, vault, item.entry_id);
        if (error.status !== 404 || cached?.item.id === previous?.item.id)
          evictProductPhoto(account, vault, item.entry_id);
      }
      throw error;
    });
    if (item.local && current() && authorized(vault, session)) return preview;
    try {
      if (!authorized(vault, session) || item.local) throw new MediaError(403);
      if (!confirmed()) throw new MediaError(409);
      const cached = cachedProductPhoto(account, vault, item.entry_id);
      if (cached && cached.item.id !== item.id && cached.item.id !== previous?.item.id)
        throw new MediaError(409);
      const uri = keepProductPhoto(account, vault, item, new File(preview.uri));
      return { ...preview, uri };
    } finally {
      discardPreview(preview.uri);
    }
  });
  if (!item.local) downloads.set(downloadKey, next);
  workers.push(
    next.then(
      () => {},
      () => {},
    ),
  );
  try {
    const result = await next;
    if (!current() || !authorized(vault, session)) {
      if (item.local) discardPreview(result.uri);
      throw new MediaError(403);
    }
    return result;
  } finally {
    if (downloads.get(downloadKey) === next) downloads.delete(downloadKey);
  }
}
