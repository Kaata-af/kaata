import { randomUUID } from "expo-crypto";
import { File, Paths } from "expo-file-system";
import { requireOptionalNativeModule } from "expo-modules-core";
import { Platform } from "react-native";
import { IS_EXPO_GO } from "./expo-go";
import { setTallyVoiceActive } from "./foreground-notification-cue";
import type { MediaDraft } from "./tally-media";
import { isTallyPdf, MAX_TALLY_MEDIA_BYTES as maxBytes } from "./tally-media-format";

export const maxRecordingSeconds = 120;
export type Audio = typeof import("expo-audio");
export type CaptureFailure =
  | "update"
  | "camera"
  | "microphone"
  | "image"
  | "imageSize"
  | "imageCount"
  | "picker"
  | "storage"
  | "voice"
  | "pdf"
  | "pdfSize";

export function discardDraft(uri: string) {
  // Never delete the user's original photo, document or a persistent attachment.
  try {
    const file = new File(uri);
    if (file.uri.startsWith(Paths.cache.uri.replace(/\/?$/, "/")) && file.exists) file.delete();
  } catch {
    // Best effort. The OS can reclaim a cache file at any time.
  }
}

export async function pickPdf(current: () => boolean): Promise<MediaDraft[] | CaptureFailure> {
  if (!requireOptionalNativeModule("ExpoDocumentPicker")) return "update";
  const { getDocumentAsync } = await import("expo-document-picker");
  if (!current()) return [];
  // Android's Expo Go picker caches documents outside the project's readable
  // directory. Copy only the document the user granted into our own cache.
  const copySelected = IS_EXPO_GO && Platform.OS === "android";
  const result = await getDocumentAsync({
    type: "application/pdf",
    multiple: false,
    copyToCacheDirectory: !copySelected,
  });
  if (result.canceled) return [];
  const source = result.assets[0];
  const id = randomUUID();
  const file = copySelected ? new File(Paths.cache, id + ".pdf") : new File(source.uri);
  let keep = false;
  try {
    if (!current()) return [];
    if (copySelected) {
      if (!source.uri.startsWith("content://")) return "pdf";
      if (source.size != null && source.size > maxBytes) return "pdfSize";
      await new File(source.uri).copy(file);
      if (!current()) return [];
    }
    if (file.size > maxBytes) return "pdfSize";
    if (!file.size || !isTallyPdf(await file.bytes())) return "pdf";
    keep = true;
    return [{ id, uri: file.uri, kind: "pdf", content_type: "application/pdf" }];
  } finally {
    if (!keep) discardDraft(file.uri);
  }
}

export function voiceDraft(uri: string): MediaDraft {
  const file = new File(uri);
  if (!file.exists || file.size <= 0 || file.size > maxBytes) throw new Error("invalid recording");
  return { id: randomUUID(), kind: "voice", content_type: "audio/mp4", uri };
}

// Older builds already have ExpoAudio for notification sounds but lack
// microphone usage descriptions. Never ask iOS for a permission on those
// binaries. The two newly bundled photo modules identify the native update.
function captureAvailable() {
  return (
    !!requireOptionalNativeModule("ExponentImagePicker") &&
    !!requireOptionalNativeModule("ExpoImageManipulator")
  );
}

export async function microphone(): Promise<Audio | CaptureFailure> {
  if (!captureAvailable() || !requireOptionalNativeModule("ExpoAudio")) return "update";
  const audio = await import("expo-audio");
  // Up to Android 15 every request opens a window, also for a microphone that is allowed
  // already. That window locks Kaata, so ask only when there is something to ask.
  const allowed =
    (await audio.getRecordingPermissionsAsync()).granted ||
    (await audio.requestRecordingPermissionsAsync()).granted;
  return allowed ? audio : "microphone";
}

function photoFailure(error: unknown, fallback: "picker" | "image"): CaptureFailure {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  if (/ENOSPC|SQLITE_FULL|no space left|disk is full/i.test(code + " " + String(error)))
    return "storage";
  if (/CAMERA_PERMISSION/.test(code)) return "camera";
  if (/FAILED_TO_READ/.test(code)) return "image";
  return fallback;
}

async function jpeg(
  source: string,
  sizeLimit: number,
): Promise<MediaDraft | "imageSize" | "image"> {
  const { ImageManipulator, SaveFormat } = await import("expo-image-manipulator");
  // Downsample at decode time, then re-encode the pixels into a new JPEG.
  // Never send a picker URI, a source filename or the original EXIF data.
  const context = ImageManipulator.manipulate(source, {
    maxWidth: sizeLimit,
    maxHeight: sizeLimit,
  });
  try {
    const image = await context.renderAsync();
    try {
      for (const compress of [0.84, 0.62]) {
        const { uri } = await image.saveAsync({ compress, format: SaveFormat.JPEG });
        const size = new File(uri).size;
        if (size > 0 && size <= maxBytes)
          return { id: randomUUID(), kind: "image", content_type: "image/jpeg", uri };
        discardDraft(uri);
        if (!size) return "image";
      }
      return "imageSize";
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}

export async function photos(
  camera: boolean,
  remaining: number,
  current: () => boolean,
  sizeLimit = 2048,
): Promise<MediaDraft[] | CaptureFailure> {
  if (!captureAvailable()) return "update";
  const picker = await import("expo-image-picker");
  if (camera && !(await picker.requestCameraPermissionsAsync()).granted) return "camera";
  if (!current()) return [];
  // The system photo picker grants access to selected files only.
  let result: import("expo-image-picker").ImagePickerResult;
  try {
    result = camera
      ? await picker.launchCameraAsync({ mediaTypes: ["images"], quality: 1 })
      : await picker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          quality: 1,
          allowsMultipleSelection: remaining > 1,
          selectionLimit: remaining,
        });
  } catch (error) {
    return photoFailure(error, "picker");
  }
  if (result.canceled) return [];
  const drafts: MediaDraft[] = [];
  let keep = false;
  try {
    // Sequential processing caps memory even when selecting four large photos.
    if (result.assets.length > remaining) return "imageCount";
    for (const asset of result.assets) {
      if (!current()) return [];
      const draft = await jpeg(asset.uri, sizeLimit);
      if (typeof draft === "string") return draft;
      drafts.push(draft);
    }
    keep = true;
    return drafts;
  } catch (error) {
    return photoFailure(error, "image");
  } finally {
    if (!keep) for (const draft of drafts) discardDraft(draft.uri);
    for (const asset of result.assets) discardDraft(asset.uri);
  }
}

// One voice session at a time across tally rows and the entry editor. The
// release callback belongs to the session that acquired it, so a delayed
// completion cannot silence a later recording or preview.
let active: (() => void) | undefined;
export async function startVoice(audio: Audio, stop: () => void, record: boolean) {
  if (active === stop) return true;
  active?.();
  active = stop;
  setTallyVoiceActive(true);
  await audio.setAudioModeAsync({
    allowsRecording: record,
    playsInSilentMode: true,
    interruptionMode: "doNotMix",
    shouldPlayInBackground: false,
    allowsBackgroundRecording: false,
    shouldRouteThroughEarpiece: false,
  });
  return active === stop;
}

export function endVoice(audio: Audio, stop: () => void) {
  if (active !== stop) return;
  active = undefined;
  setTallyVoiceActive(false);
  void audio
    .setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: false,
      interruptionMode: "mixWithOthers",
    })
    .catch(() => {});
}
