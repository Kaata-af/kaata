import {
  getWebSession,
  isSameWebSession,
  webMediaBlob,
  webRequest,
  type WebSession,
} from "./web-auth";

export type MediaScope = "private" | "shared";
export type MediaItem = {
  id: string;
  entry_id: string;
  scope: MediaScope;
  kind: "image" | "voice";
  content_type: "image/jpeg" | "audio/mp4" | "audio/webm";
  byte_size: number;
  can_delete: boolean;
};

export type MediaContext = {
  vaultID: string;
  scope: MediaScope;
  session: WebSession | null;
  signal: AbortSignal;
};
export type MediaDraft = Pick<MediaItem, "id" | "kind"> & { file: Blob };
export type MediaRow = { items: MediaItem[]; writable: boolean };
type MediaResult = {
  attachments: MediaItem[];
  writable_private_ids: string[];
  writable_shared_ids: string[];
};
export const MAX_MEDIA_BYTES = 4 * 1024 * 1024;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function validType(kind: MediaItem["kind"], mime: string) {
  return kind === "image"
    ? mime === "image/jpeg"
    : kind === "voice" && (mime === "audio/mp4" || mime === "audio/webm");
}
function current(ctx: MediaContext) {
  if (ctx.signal.aborted || !isSameWebSession(getWebSession(), ctx.session))
    throw new DOMException("Session changed", "AbortError");
}
function base(ctx: MediaContext) {
  current(ctx);
  if (!uuid.test(ctx.vaultID)) throw new Error("Invalid book");
  return `/v1/vaults/${ctx.vaultID}/tally-attachments`;
}
function route(ctx: MediaContext, entry: string, id: string) {
  if (!uuid.test(entry) || !uuid.test(id)) throw new Error("Invalid attachment");
  return `${base(ctx)}/${ctx.scope}/${entry}/${id}`;
}

export function mediaBatches(ids: readonly string[], billReview = false) {
  const unique = [...new Set(ids.filter((id) => uuid.test(id)))];
  const batches: string[][] = [];
  const size = billReview ? 1000 : 100;
  for (let i = 0; i < unique.length; i += size) batches.push(unique.slice(i, i + size));
  return batches;
}

export function mediaIndex(scope: MediaScope, ids: readonly string[], result: MediaResult) {
  const allowed = new Set(
    scope === "shared" ? result.writable_shared_ids : result.writable_private_ids,
  );
  const rows = new Map<string, MediaRow>();
  for (const id of ids) rows.set(id, { items: [], writable: allowed.has(id) });
  for (const item of result.attachments) {
    if (
      item.scope !== scope ||
      !uuid.test(item.id) ||
      !validType(item.kind, item.content_type) ||
      !Number.isInteger(item.byte_size) ||
      item.byte_size < 1 ||
      item.byte_size > MAX_MEDIA_BYTES ||
      typeof item.can_delete !== "boolean"
    )
      continue;
    rows.get(item.entry_id)?.items.push(item);
  }
  return rows;
}

export async function fetchTallyMedia(
  ctx: MediaContext,
  ids: readonly string[],
  requireComplete = false,
) {
  const rows = new Map<string, MediaRow>();
  for (const batch of mediaBatches(ids, requireComplete)) {
    const result = await webRequest<MediaResult>(base(ctx) + "/query", {
      method: "POST",
      signal: ctx.signal,
      body: JSON.stringify({
        ...(batch.length > 100 ? { bill_review: true } : {}),
        private_ids: ctx.scope === "private" ? batch : [],
        shared_ids: ctx.scope === "shared" ? batch : [],
      }),
    });
    current(ctx);
    const selected = mediaIndex(ctx.scope, batch, result);
    // Ordinary row rendering ignores malformed files. For publication even
    // one skipped file would make the reviewed bill look complete incorrectly.
    if (
      requireComplete &&
      [...selected.values()].reduce((total, row) => total + row.items.length, 0) !==
        result.attachments.length
    )
      throw new Error("Incomplete attachment index");
    for (const [id, row] of selected) rows.set(id, row);
  }
  return rows;
}

export async function readTallyMedia(ctx: MediaContext, item: MediaItem) {
  if (ctx.scope !== item.scope) throw new Error("Attachment scope changed");
  const blob = await webMediaBlob(route(ctx, item.entry_id, item.id), ctx.signal);
  current(ctx);
  if (blob.size !== item.byte_size || blob.type.split(";")[0] !== item.content_type)
    throw new Error("Invalid attachment");
  return blob;
}

export async function uploadTallyMedia(ctx: MediaContext, entryID: string, draft: MediaDraft) {
  if (
    !validType(draft.kind, draft.file.type) ||
    draft.file.size < 1 ||
    draft.file.size > MAX_MEDIA_BYTES
  )
    throw new Error("Invalid media type or size");
  // A retry uses the same UUID and bytes. Uploads never publish a bill or
  // place attachment data in the browser's pending event storage.
  const saved = await webRequest<MediaItem>(route(ctx, entryID, draft.id), {
    method: "PUT",
    signal: ctx.signal,
    headers: { "Content-Type": draft.file.type },
    body: draft.file,
  });
  current(ctx);
  if (
    saved.id !== draft.id ||
    saved.scope !== ctx.scope ||
    saved.entry_id !== entryID ||
    saved.kind !== draft.kind ||
    saved.byte_size !== draft.file.size
  )
    throw new Error("Attachment confirmation missing");
  return saved;
}

export async function deleteTallyMedia(ctx: MediaContext, item: MediaItem) {
  if (!item.can_delete || ctx.scope !== item.scope) throw new Error("Cannot delete attachment");
  await webRequest<void>(route(ctx, item.entry_id, item.id), {
    method: "DELETE",
    signal: ctx.signal,
  });
  current(ctx);
}

// Re-encode photos before upload so the original file name, EXIF and GPS
// metadata never leave this browser. Reduce to a readable receipt-sized JPEG.
export async function preparePhoto(file: File): Promise<MediaDraft> {
  if (!/^image\/(png|jpe?g|webp|heic|heif|avif)$/i.test(file.type) || file.size > 30 * 1024 * 1024)
    throw new Error("Unsupported image");
  const source = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 2048 / Math.max(source.width, source.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const brush = canvas.getContext("2d");
    if (!brush) throw new Error("Cannot read image");
    brush.fillStyle = "#fff";
    brush.fillRect(0, 0, canvas.width, canvas.height);
    brush.drawImage(source, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.88, 0.72]) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", quality),
      );
      if (blob && blob.size > 0 && blob.size <= MAX_MEDIA_BYTES && blob.type === "image/jpeg")
        return { id: crypto.randomUUID(), kind: "image", file: blob };
    }
    throw new Error("Image too large");
  } finally {
    source.close();
  }
}

export function voiceFormat(supports: (mime: string) => boolean) {
  return ["audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus", "audio/mp4"].find(supports);
}
