import { Directory, File, Paths } from "expo-file-system";
import { Image, Platform } from "react-native";

const MAX_IMAGE_BYTES = 1_048_576;
const MAX_GIF_BYTES = 2 * MAX_IMAGE_BYTES;
const CACHE_NAME = "sponsor-artwork";
const IMAGE_NAME = /^[a-f0-9]{64}\.(?:img|gif)$/;
const animations = new Map<string, Promise<string>>();
let downloadSequence = 0;

function fileName(path: string): string {
  return `${path.slice(-64)}.img`;
}

function artworkDirectory(): Directory {
  return new Directory(Paths.cache, CACHE_NAME);
}

function usable(file: File, limit = MAX_IMAGE_BYTES): boolean {
  return file.exists && file.size > 0 && file.size <= limit;
}

export function cachedSponsorArtwork(backend: string, path: string): string | null {
  if (Platform.OS === "web") return `${backend}${path}`;
  try {
    const file = new File(artworkDirectory(), fileName(path));
    return usable(file) ? file.uri : null;
  } catch {
    return null;
  }
}

async function download(
  directory: Directory,
  backend: string,
  path: string,
  signal: AbortSignal,
  animated = false,
  renew = false,
): Promise<string> {
  const name = animated ? `${path.slice(-64)}.gif` : fileName(path);
  const limit = animated ? MAX_GIF_BYTES : MAX_IMAGE_BYTES;
  const destination = new File(directory, name);
  if (!renew && usable(destination, limit)) return destination.uri;
  // Only completed downloads become visible. Android may leave a partial
  // file when a request is cancelled.
  const pendingName = `${name}.${Date.now()}-${++downloadSequence}.part`;
  try {
    const pending = new File(directory, pendingName);
    await File.downloadFileAsync(`${backend}${path}`, pending, { signal });
    if (signal.aborted || !usable(pending, limit)) throw new Error("sponsor_artwork_unavailable");
    if (renew || !usable(destination, limit)) pending.moveSync(destination, { overwrite: true });
    return destination.uri;
  } finally {
    const pending = new File(directory, pendingName);
    if (pending.exists) pending.delete();
  }
}

// A slow download can span a rotation. Finish and reuse it next time instead
// of repeatedly downloading the beginning of the same GIF on a slow network.
export async function loadSponsorAnimation({
  backend,
  path,
}: {
  backend: string;
  path: string;
}): Promise<string> {
  const url = backend + path;
  if (Platform.OS === "web") return url;
  const existing = animations.get(url);
  if (existing) return existing;
  const directory = artworkDirectory();
  directory.create({ idempotent: true, intermediates: true });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  const pending = download(directory, backend, path, controller.signal, true).finally(() => {
    clearTimeout(timeout);
    animations.delete(url);
  });
  animations.set(url, pending);
  return pending;
}

/** Fetch a saved picture again because it cannot be drawn, for example a sign-in
 * page that a Wi-Fi network sent in its place. The old file stays until the new
 * one is complete. */
export async function renewSponsorArtwork(backend: string, uri: string): Promise<void> {
  const image = /\/([a-f0-9]{64})\.img$/.exec(uri)?.[1];
  if (Platform.OS === "web" || !image) return;
  const directory = artworkDirectory();
  directory.create({ idempotent: true, intermediates: true });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  try {
    const path = "/v1/sponsor-images/" + image;
    await download(directory, backend, path, controller.signal, false, true);
  } finally {
    clearTimeout(timeout);
  }
}

export async function stageSponsorArtwork(
  backend: string,
  paths: readonly string[],
  retained: readonly string[],
  signal: AbortSignal,
): Promise<void> {
  if (Platform.OS === "web") {
    const results = await Promise.all(
      [...new Set(paths)]
        .filter((path) => !retained.includes(path))
        .map((path) => Image.prefetch(`${backend}${path}`)),
    );
    if (results.includes(false)) throw new Error("sponsor_artwork_unavailable");
    return;
  }
  if (!paths.length && !retained.length) return;
  const directory = artworkDirectory();
  directory.create({ idempotent: true, intermediates: true });
  const keep = new Set([...paths, ...retained].map((path) => path.slice(-64)));
  for (const file of directory.list()) {
    if (IMAGE_NAME.test(file.name) && !keep.has(file.name.slice(0, 64))) file.delete();
  }

  await Promise.all([...new Set(paths)].map((path) => download(directory, backend, path, signal)));
}
