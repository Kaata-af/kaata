import { WebApiError, type WebSession } from "./web-auth";
import type { InventoryChange } from "./web-inventory";
import type { WebLedger } from "./web-ledger";
import { saveStock } from "./web-record-saves";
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
  context: { session: WebSession; ledger: WebLedger; signal: AbortSignal },
  submission: InventorySubmission,
  original?: { mutation_id: string },
  label?: string,
) {
  const { change, photo, confirmed } = submission;
  if (photo && change.kind !== "product") throw new Error("Invalid photo target");
  if (confirmed && (confirmed.id !== change.id || confirmed.mutation_id !== change.mutation_id))
    throw new Error("Different product submission");
  const record = confirmed ?? (await saveStock(context, change, original, label));
  if (!photo) return { record };
  const { session, ledger, signal } = context;
  const ctx = { session, signal, vaultID: ledger.vault_id, scope: "product" as const };
  try {
    // The product still waits in this browser. The photo itself cannot.
    if (record.revision === change.base_revision)
      throw new WebApiError("Product not saved yet", 404, "product_missing");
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
