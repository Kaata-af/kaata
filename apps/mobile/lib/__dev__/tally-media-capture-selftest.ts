import assert from "node:assert/strict";
import { compileUI } from "./ui-fixture";

async function main() {
  let supported = false;
  let permission = false;
  let sequence = 0;
  let requests = 0;
  let index = 0;
  const sizes = new Map<string, number>([
    ["file:///pictures/photo.heic", 8_000_000],
    ["file:///cache/camera.jpg", 500_000],
    ["file:///cache/voice.m4a", 600_000],
    ["file:///cache/empty.m4a", 0],
    ["file:///cache/large.m4a", 4 * 1024 * 1024 + 1],
  ]);
  const capture = compileUI("../tally-media-capture", {
    "expo-crypto": { randomUUID: () => String(++sequence) },
    "expo-file-system": {
      File: class {
        constructor(readonly uri: string) {}
        get exists() {
          return sizes.has(this.uri);
        }
        get size() {
          return sizes.get(this.uri) ?? 0;
        }
        delete() {
          sizes.delete(this.uri);
        }
      },
      Paths: { cache: { uri: "file:///cache/" } },
    },
    "expo-modules-core": { requireOptionalNativeModule: () => supported },
    "./foreground-notification-cue": { setTallyVoiceActive: () => {} },
    "expo-audio": {
      requestRecordingPermissionsAsync: async () => {
        requests++;
        return { granted: permission };
      },
    },
    "expo-image-picker": {
      requestCameraPermissionsAsync: async () => ({ granted: permission }),
      launchCameraAsync: async () => ({ assets: [{ uri: "file:///cache/camera.jpg" }] }),
      launchImageLibraryAsync: async (options: any) => {
        assert.deepEqual(options.mediaTypes, ["images"]);
        assert.equal(options.selectionLimit, 2);
        return { assets: [{ uri: "file:///pictures/photo.heic" }] };
      },
    },
    "expo-image-manipulator": {
      SaveFormat: { JPEG: "jpeg" },
      ImageManipulator: {
        manipulate(_source: string, options: any) {
          assert.deepEqual(options, { maxWidth: 2048, maxHeight: 2048 });
          return {
            release() {},
            renderAsync: async () => ({
              release() {},
              saveAsync: async ({ format, compress }: any) => {
                assert.equal(format, "jpeg");
                const uri = "file:///cache/jpeg-" + ++index;
                sizes.set(uri, compress > 0.8 ? 5_000_000 : 1_000_000);
                return { uri };
              },
            }),
          };
        },
      },
    },
  });
  const current = () => true;
  assert.equal(await capture.microphone(), "update");
  assert.equal(requests, 0, "An old iOS build has no mic purpose string");
  assert.equal(await capture.photos(false, 2, current), "update");
  supported = true;
  assert.equal(await capture.microphone(), "microphone");
  assert.equal(await capture.photos(true, 1, current), "camera");
  permission = true;
  assert.deepEqual(await capture.photos(false, 2, () => false), []);
  assert.deepEqual(await capture.photos(false, 2, current), [
    {
      id: "1",
      kind: "image",
      content_type: "image/jpeg",
      uri: "file:///cache/jpeg-2",
    },
  ]);
  assert.ok(!sizes.has("file:///cache/jpeg-1"), "oversized attempt discarded");
  assert.ok(sizes.has("file:///pictures/photo.heic"), "source library asset untouched");
  const [photo] = await capture.photos(true, 1, current);
  assert.ok(!sizes.has("file:///cache/camera.jpg"));
  capture.discardDraft(photo.uri);
  assert.ok(!sizes.has(photo.uri));
  assert.equal(capture.voiceDraft("file:///cache/voice.m4a").content_type, "audio/mp4");
  for (const name of ["missing", "empty", "large"])
    assert.throws(() => capture.voiceDraft("file:///cache/" + name + ".m4a"));

  const modes: boolean[] = [];
  const audio = {
    setAudioModeAsync: async ({ allowsRecording }: any) => modes.push(allowsRecording),
  };
  let interrupted = false;
  const playback = () => {
    interrupted = true;
  };
  const recording = () => {};
  await capture.startVoice(audio, playback, false);
  await capture.startVoice(audio, recording, true);
  assert.ok(interrupted);
  capture.endVoice(audio, playback);
  assert.deepEqual(modes, [false, true], "a stale player cannot reset the recording mode");
  capture.endVoice(audio, recording);
  assert.deepEqual(modes, [false, true, false]);
  console.log("PASS tally media capture guards, JPEG normalization and voice session ownership");
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
