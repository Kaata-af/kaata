import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { useState } from "react";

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

export function useProfilePhoto(gravatar?: string | null, picture?: string | null) {
  const [failed, setFailed] = useState<string[]>([]);
  const photo = [gravatar, picture].find(
    (url): url is string => !!url && /^https:\/\/\S+$/i.test(url) && !failed.includes(url),
  );
  const onError = () => {
    if (!photo) return;
    setFailed((previous) => {
      if (previous.includes(photo)) return previous;
      const active = previous.filter((url) => url === gravatar || url === picture);
      const recent = previous.filter((url) => url !== gravatar && url !== picture).slice(-2);
      return [...recent, ...active, photo];
    });
  };
  return { photo, onError };
}
