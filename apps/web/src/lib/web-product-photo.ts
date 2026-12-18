import { WebApiError, type WebSession } from "./web-auth";
import { saveInventory, type InventoryChange } from "./web-inventory";
import type { InventoryRecord } from "./mobile-domain";
import {
  deleteTallyMedia,
  fetchTallyMedia,
  uploadTallyMedia,
  type MediaDraft,
} from "./web-tally-media";

export type ProductPhotoChange =
  | { previousId: string | null; draft: MediaDraft }
  | { previousId: string; draft: null };

export type InventorySubmission = {
  change: InventoryChange;
  photo: ProductPhotoChange | null;
  confirmed?: InventoryRecord;
};

// The server commits the product before it can accept a photo. Keep both
// IDs and the original bytes in memory across ambiguous network failures.
export async function saveInventoryWithPhoto(
  context: { session: WebSession; vaultID: string; signal: AbortSignal },
  submission: InventorySubmission,
) {
  const { change, photo, confirmed } = submission;
  if (photo && change.kind !== "product") throw new Error("Invalid photo target");
  if (confirmed && (confirmed.id !== change.id || confirmed.mutation_id !== change.mutation_id))
    throw new Error("Different product submission");
  const record = confirmed ?? (await saveInventory(context, change));
  if (!photo) return { record };
  const ctx = { ...context, scope: "product" as const };
  try {
    const row = (await fetchTallyMedia(ctx, [record.id])).get(record.id);
    if (!row?.writable) throw new WebApiError("Cannot update product photo", 403, "forbidden");
    const current = row.items[0];
    // A lost upload or delete response may already be reflected in the index.
    if (row.items.length <= 1 && current?.id === photo.draft?.id) return { record };
    if (row.items.length > 1 || (current?.id ?? null) !== photo.previousId)
      throw new WebApiError("Product photo changed", 409, "product_photo_changed");
    // A successful PUT atomically replaces the old photo. Never delete it first.
    if (photo.draft) await uploadTallyMedia(ctx, record.id, photo.draft);
    else await deleteTallyMedia(ctx, current);
    return { record };
  } catch (photoError) {
    if (context.signal.aborted) throw photoError;
    return { record, photoError };
  }
}
