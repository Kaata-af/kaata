import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { useEffect, useState } from "react";

export function gravatarUrl(email?: string) {
  const address = email?.trim().toLowerCase();
  if (
    !address ||
    !/^[^\s@]+@[^\s@]+$/.test(address) ||
    address.endsWith("@privaterelay.appleid.com")
  )
    return null;
  // Request a single image size for both profile surfaces so they share a cache key.
  const hash = bytesToHex(sha256(utf8ToBytes(address)));
  return `https://gravatar.com/avatar/${hash}?s=320&d=404&r=g`;
}

// Photos this run of the app has already drawn come back from memory at once.
const loadedPhotos = new Set<string>();

// Only mounted portraits with an actual load failure need another attempt.
const retryListeners = new Set<() => void>();
export function retryFailedProfilePhotos() {
  for (const retry of retryListeners) retry();
}

export function useProfilePhoto(gravatar?: string | null, picture?: string | null) {
  const [failed, setFailed] = useState<string[]>([]);
  const [retryUrl, setRetryUrl] = useState<string | null>(null);
  const [, setLoaded] = useState<string | null>(null);
  const photo = [picture, gravatar].find(
    (url): url is string => !!url && /^https:\/\/\S+$/i.test(url) && !failed.includes(url),
  );
  const failedPicture = picture && failed.includes(picture) ? picture : null;
  const failedGravatar = !!gravatar && failed.includes(gravatar);
  useEffect(() => {
    if (!failedPicture && !failedGravatar) return;
    const retry = () => {
      setRetryUrl(failedPicture);
      setFailed([]);
    };
    // A cached error or a transient CDN failure can occur while online.
    // Try once more, then wait for a foreground or connectivity event.
    const timer = failedPicture && retryUrl !== failedPicture ? setTimeout(retry, 5000) : undefined;
    retryListeners.add(retry);
    return () => {
      clearTimeout(timer);
      retryListeners.delete(retry);
    };
  }, [failedPicture, failedGravatar, retryUrl]);
  const onLoad = () => {
    if (!photo) return;
    loadedPhotos.add(photo);
    setLoaded(photo);
  };
  const onError = () => {
    if (!photo) return;
    loadedPhotos.delete(photo);
    setFailed((previous) => {
      if (previous.includes(photo)) return previous;
      const active = previous.filter((url) => url === gravatar || url === picture);
      const recent = previous.filter((url) => url !== gravatar && url !== picture).slice(-2);
      return [...recent, ...active, photo];
    });
  };
  // Reuse Google's cached image offline. Bypass failed cache entries on retry.
  const sourceOf = (uri?: string) =>
    ({
      uri,
      cache:
        uri === retryUrl
          ? "reload"
          : uri && /^https:\/\/[\w.-]+\.googleusercontent\.com\//i.test(uri)
            ? "force-cache"
            : "default",
    }) as const;
  /** Until a photo is here, the initial stands in its place. */
  const loaded = !!photo && loadedPhotos.has(photo);
  // While the account's own picture is tried again, the other photo stays.
  const behind =
    !loaded && gravatar && gravatar !== photo && loadedPhotos.has(gravatar) ? gravatar : null;
  return { photo, source: sourceOf(photo), loaded, behind, sourceOf, onLoad, onError };
}
