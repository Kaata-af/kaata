import { addNetworkStateListener } from "expo-network";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState, Image } from "react-native";
import { getBackendUrl } from "./api";
import { renewSponsorArtwork } from "./sponsor-artwork-cache";

// Hide unavailable artwork while Home keeps its space for this visit.
type Pictures = { drawn: ReadonlySet<string>; broken: ReadonlySet<string> };
type Pictured = readonly { image_url: string }[];

let pictures: Pictures = { drawn: new Set(), broken: new Set() };
const listeners = new Set<() => void>();
const checks = new Map<string, Promise<void>>();
const failures = new Map<string, number>();
// A picture that measures well and still fails to draw is not tried forever.
const MAX_FAILURES = 3;

const read = () => pictures;
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function know(url: string, drawn: boolean) {
  if ((drawn ? pictures.drawn : pictures.broken).has(url)) return;
  const next = { drawn: new Set(pictures.drawn), broken: new Set(pictures.broken) };
  next[drawn ? "drawn" : "broken"].add(url);
  next[drawn ? "broken" : "drawn"].delete(url);
  pictures = next;
  for (const listener of [...listeners]) listener();
}

export const pictureDrawn = (url: string) => know(url, true);
export function pictureFailed(url: string) {
  failures.set(url, (failures.get(url) ?? 0) + 1);
  know(url, false);
}

const canDraw = (url: string) =>
  Image.getSize(url).then(
    ({ width, height }) => width > 0 && height > 0,
    () => false,
  );

/** Try a picture out of sight, and fetch its file again when that fails. */
function check(url: string) {
  const failed = failures.get(url) ?? 0;
  if (checks.has(url) || failed >= MAX_FAILURES) return;
  const result = (async () => {
    // Memory can be short once. The second time the file itself is suspect.
    if (failed < 2 && (await canDraw(url))) return know(url, true);
    know(url, false);
    await renewSponsorArtwork((await getBackendUrl()).replace(/\/+$/, ""), url);
    if (await canDraw(url)) know(url, true);
  })()
    .catch(() => {}) // Offline. The next chance is a connection or a visit.
    .finally(() => checks.delete(url));
  checks.set(url, result);
}

const drawable = (slides: Pictured, standing: boolean) => {
  const first = slides.find(({ image_url }) => !pictures.broken.has(image_url));
  return !!first && (standing || pictures.drawn.has(first.image_url));
};

/** Whether these ads can stand in Home on its first frame. A saved picture is
 * trusted until it fails. */
export const canStand = (slides?: Pictured) => !slides || drawable(slides, true);

/** Whether these ads can be shown now. One that would only just come in is
 * tried first. Broken pictures are tried again when Home or the app is opened
 * and when there is internet again. */
export function useDrawable(slides: Pictured | undefined, standing: boolean) {
  const { drawn, broken } = useSyncExternalStore(subscribe, read, read);
  const urls = slides?.map(({ image_url }) => image_url).join("\n") ?? "";
  const unknown = standing
    ? ""
    : urls
        .split("\n")
        .filter((url) => url && !drawn.has(url) && !broken.has(url))
        .join("\n");
  useEffect(() => {
    if (unknown) unknown.split("\n").forEach(check);
  }, [unknown]);
  useFocusEffect(
    useCallback(() => {
      if (!urls) return;
      const again = () => {
        if (AppState.currentState !== "active") return;
        for (const url of urls.split("\n")) if (pictures.broken.has(url)) check(url);
      };
      again();
      const network = addNetworkStateListener((state) => {
        if (state.isInternetReachable ?? state.isConnected) again();
      });
      const app = AppState.addEventListener("change", again);
      return () => {
        network.remove();
        app.remove();
      };
    }, [urls]),
  );
  return !slides || drawable(slides, standing);
}

/** The pictures that cannot be drawn at the moment. */
export const useBrokenPictures = () => useSyncExternalStore(subscribe, read, read).broken;
