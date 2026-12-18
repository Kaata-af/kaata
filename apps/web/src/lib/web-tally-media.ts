import {
  getWebSession,
  isSameWebSession,
  webMediaBlob,
  webRequest,
  type WebSession,
} from "./web-auth";
import { isTallyPdf, MAX_TALLY_MEDIA_BYTES } from "./mobile-domain";

export type MediaScope = "private" | "shared" | "bill" | "product";
export type MediaItem = {
  id: string;
  entry_id: string;
  scope: MediaScope;
  kind: "image" | "voice" | "pdf";
  content_type: "image/jpeg" | "audio/mp4" | "audio/webm" | "application/pdf";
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
export type MediaRow = { items: MediaItem[]; writable: boolean; supportsPdf: boolean };
type MediaResult = {
  attachments: MediaItem[];
  writable_private_ids: string[];
  writable_shared_ids: string[];
  writable_bill_ids?: string[];
  writable_product_ids?: string[];
  supports_pdf?: boolean;
};
export const MAX_MEDIA_BYTES = MAX_TALLY_MEDIA_BYTES;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function validType(scope: MediaScope, kind: MediaItem["kind"], mime: string) {
  if (scope === "product") return kind === "image" && mime === "image/jpeg";
  if (kind === "pdf") return mime === "application/pdf";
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
  const allowed = new Set(result[`writable_${scope}_ids`]);
  const rows = new Map<string, MediaRow>();
  for (const id of ids)
    rows.set(id, {
      items: [],
      writable: allowed.has(id),
      supportsPdf: scope !== "product" && result.supports_pdf === true,
    });
  for (const item of result.attachments) {
    if (
      item.scope !== scope ||
      !uuid.test(item.id) ||
      !validType(scope, item.kind, item.content_type) ||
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
  // Product photos and media attached to sales never enter a public statement.
  if (requireComplete && (ctx.scope === "bill" || ctx.scope === "product"))
    throw new Error("Private attachments");
  for (const batch of mediaBatches(ids, requireComplete)) {
    const path = requireComplete || ctx.scope === "product" ? "/query" : "/query?include_pdf=true";
    const result = await webRequest<MediaResult>(base(ctx) + path, {
      method: "POST",
      signal: ctx.signal,
      body: JSON.stringify({
        ...(batch.length > 100 ? { bill_review: true } : {}),
        private_ids: ctx.scope === "private" ? batch : [],
        shared_ids: ctx.scope === "shared" ? batch : [],
        ...(ctx.scope === "bill" ? { bill_ids: batch } : {}),
        ...(ctx.scope === "product" ? { product_ids: batch } : {}),
      }),
    });
    current(ctx);
    const selected = mediaIndex(ctx.scope, batch, result);
    // Ordinary row rendering ignores malformed files. For publication even
    // one skipped file would make the reviewed bill look complete incorrectly.
    if (
      requireComplete &&
      (result.attachments.some((item) => item.kind === "pdf") ||
        [...selected.values()].reduce((total, row) => total + row.items.length, 0) !==
          result.attachments.length)
    )
      throw new Error("Incomplete attachment index");
    for (const [id, row] of selected) rows.set(id, row);
  }
  return rows;
}

export async function readTallyMedia(ctx: MediaContext, item: MediaItem) {
  if (ctx.scope !== item.scope || !validType(ctx.scope, item.kind, item.content_type))
    throw new Error("Attachment scope changed");
  const blob = await webMediaBlob(route(ctx, item.entry_id, item.id), ctx.signal);
  if (
    blob.size !== item.byte_size ||
    blob.type.split(";")[0] !== item.content_type ||
    (item.kind === "pdf" && !isTallyPdf(new Uint8Array(await blob.arrayBuffer())))
  )
    throw new Error("Invalid attachment");
  current(ctx);
  return blob;
}

export async function uploadTallyMedia(ctx: MediaContext, entryID: string, draft: MediaDraft) {
  if (
    !validType(ctx.scope, draft.kind, draft.file.type) ||
    draft.file.size < 1 ||
    draft.file.size > MAX_MEDIA_BYTES ||
    (draft.kind === "pdf" && !isTallyPdf(new Uint8Array(await draft.file.arrayBuffer())))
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
    saved.content_type !== draft.file.type ||
    typeof saved.can_delete !== "boolean" ||
    saved.byte_size !== draft.file.size
  )
    throw new Error("Attachment confirmation missing");
  return saved;
}

export async function preparePdf(file: File): Promise<MediaDraft> {
  if (
    (file.type && file.type !== "application/pdf") ||
    file.size < 1 ||
    file.size > MAX_MEDIA_BYTES
  )
    throw new Error("Invalid PDF");
  const bytes = await file.arrayBuffer();
  if (!isTallyPdf(new Uint8Array(bytes))) throw new Error("Invalid PDF");
  return {
    id: crypto.randomUUID(),
    kind: "pdf",
    file: new Blob([bytes], { type: "application/pdf" }),
  };
}

export async function deleteTallyMedia(ctx: MediaContext, item: MediaItem) {
  if (
    !item.can_delete ||
    ctx.scope !== item.scope ||
    !validType(ctx.scope, item.kind, item.content_type)
  )
    throw new Error("Cannot delete attachment");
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
