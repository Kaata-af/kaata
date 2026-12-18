import { Directory, File, Paths } from "expo-file-system";
import type { MediaItem } from "./tally-media";
import { MAX_TALLY_MEDIA_BYTES } from "./tally-media-format";

const identifier = /^[a-z0-9-]{1,64}$/i;
const photoName = /^([a-z0-9-]{1,64})\.jpg$/i;
const root = () => new Directory(Paths.cache, "kaata-product-photos");
const folder = (account: string, vault: string, product: string) =>
  [account, vault, product].every((id) => identifier.test(id))
    ? new Directory(root(), account, vault, product)
    : undefined;

export function cachedProductPhoto(
  account: string,
  vault: string,
  product: string,
  expected?: MediaItem,
) {
  try {
    const directory = folder(account, vault, product);
    if (!directory?.exists) return;
    const file = expected
      ? identifier.test(expected.id) && new File(directory, expected.id + ".jpg")
      : directory
          .list()
          .filter((entry): entry is File => entry instanceof File && photoName.test(entry.name))
          .sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0))[0];
    if (!file || !file.exists) return;
    const size = file.size;
    if (size <= 0 || size > MAX_TALLY_MEDIA_BYTES || (expected && size !== expected.byte_size))
      return;
    const item: MediaItem = expected ?? {
      entry_id: product,
      id: file.name.slice(0, -4),
      scope: "product",
      kind: "image",
      content_type: "image/jpeg",
      byte_size: size,
      can_delete: false,
    };
    return { item, uri: file.uri };
  } catch {
    // Eviction or a filesystem error leaves a regular cache miss.
  }
}

export function keepProductPhoto(account: string, vault: string, item: MediaItem, source: File) {
  const directory = folder(account, vault, item.entry_id);
  if (!directory || !identifier.test(item.id)) throw new Error("Invalid product photo path");
  directory.create({ intermediates: true, idempotent: true });
  const destination = new File(directory, item.id + ".jpg");
  if (!cachedProductPhoto(account, vault, item.entry_id, item))
    source.moveSync(destination, { overwrite: true });
  // Install the new JPEG before retiring the previous copy.
  try {
    for (const entry of directory.list())
      if (photoName.test(entry.name) && entry.name !== destination.name) entry.delete();
  } catch {
    // Pruning can be retried the next time the product photo changes.
  }
  return destination.uri;
}

export function evictProductPhoto(account: string, vault: string, product: string) {
  try {
    const directory = folder(account, vault, product);
    if (directory?.exists) directory.delete();
  } catch {
    // The OS can reclaim these files too.
  }
}

export function clearProductPhotoCache() {
  try {
    const directory = root();
    if (directory.exists) directory.delete();
  } catch {
    // A disposable preview must not prevent the ledger from resetting.
  }
}
