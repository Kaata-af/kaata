import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { isTallyPdf } from "../tally-media-format";
import type { MediaDraft } from "../tally-media";
import { compileUI, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

async function picker() {
  const hooks = uiHooks();
  const pro = { ready: true, active: false };
  const pushes: string[] = [];
  const busy: boolean[] = [];
  const viewers: unknown[][] = [];
  const file = {
    uri: "file:///cache/doc.pdf",
    id: "pdf",
    kind: "pdf",
    content_type: "application/pdf",
  };
  const platform = { OS: "android" };
  let locked = false;
  const runtime = (type: any, props: any) =>
    typeof type === "function" ? type(props) : jsx(type, props);
  const shared = {
    "react/jsx-runtime": { jsx: runtime, jsxs: runtime },
    "react-native": {
      AppState: { currentState: "active" },
      Keyboard: { dismiss() {} },
      Platform: platform,
      Pressable: "Pressable",
      StyleSheet: { create: (s: unknown) => s },
      Text: "Text",
      View: "View",
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "../lib/colors": require("../colors"),
    "../lib/direction": { rowDir: () => ({}), textDir: () => ({}), useIsRTL: () => false },
    "../lib/pro-copy": compileUI("../pro-copy", { "./i18n": { getLocale: () => "en" } }),
    "../lib/tokens": { radius: {}, space: {}, TOUCH_MIN: 44, typography: {} },
  };
  const { TallyMediaPicker } = compileUI("../../components/TallyMediaPicker", {
    ...shared,
    react: hooks.react,
    "react-native-safe-area-context": {},
    "react-native-gesture-handler": {},
    "react-native-reanimated": {},
    "expo-file-system": {
      File: class {
        contentUri = "content://cache/doc.pdf";
      },
    },
    "expo-intent-launcher": { startActivityAsync: async (...a: unknown[]) => viewers.push(a) },
    "expo-sharing": { shareAsync: async (...a: unknown[]) => viewers.push(a) },
    "expo-modules-core": { requireOptionalNativeModule: () => true },
    "expo-router": {
      useRouter: () => ({ push: (path: string) => pushes.push(path) }),
      useFocusEffect: (fn: () => void) => hooks.react.useEffect(fn, [fn]),
    },
    "../lib/pro": { usePro: () => pro },
    "../lib/i18n": { getLocale: () => "en", t: (v: string) => v },
    "../lib/tally-media-capture": { pickPdf: async () => [file] },
    "../lib/app-lock-privacy": { getAppLockPrivacy: () => locked },
    "./ProtectedModal": {},
    "./GoldFeatureButton": compileUI("../../components/GoldFeatureButton", shared),
  });
  let drafts: MediaDraft[] = [];
  let allowPdf = false;
  const buttons = () =>
    nodes(
      hooks.render(() =>
        TallyMediaPicker({
          drafts,
          allowPdf,
          onChange: (next: MediaDraft[]) => {
            drafts = next;
          },
          onBusyChange: (flag: boolean) => busy.push(flag),
        }),
      ),
    )
      .filter((node) => node.type === "Pressable")
      .map((n) => n.props);
  const [offer] = buttons();
  assert.match(offer.accessibilityLabel, /Photos, PDF & voice notes · Kaata Gold/);
  offer.onPress();
  assert.deepEqual(pushes, ["/pro"]);
  pro.active = true;
  assert.deepEqual(
    buttons().map((b) => b.accessibilityLabel),
    ["Camera", "Photos", "Audio"],
  );
  allowPdf = true;
  buttons()
    .find((b) => b.accessibilityLabel === "PDF")!
    .onPress();
  await settleUI();
  assert.deepEqual(drafts, [file]);
  assert.deepEqual(busy, [true, false]);
  assert.equal(
    buttons().some((b) => b.accessibilityLabel === "PDF"),
    false,
  );
  const open = () =>
    buttons()
      .find((b) => b.accessibilityLabel === "Open PDF")!
      .onPress();
  locked = true;
  open();
  await settleUI();
  assert.deepEqual(viewers, [], "never hand a document off while locked");
  locked = false;
  open();
  await settleUI();
  assert.deepEqual(viewers.pop(), [
    "android.intent.action.VIEW",
    { type: "application/pdf", data: "content://cache/doc.pdf", flags: 1 },
  ]);
  platform.OS = "ios";
  open();
  await settleUI();
  assert.deepEqual(viewers.pop(), [
    file.uri,
    { mimeType: "application/pdf", UTI: "com.adobe.pdf" },
  ]);
  hooks.unmount();
}

function billEditor() {
  const hooks = uiHooks();
  let account = "owner";
  const discarded: string[] = [];
  const stored = { id: "one", kind: "pdf", local: "waiting" };
  const uploaded = { id: "two", kind: "image" };
  const runtime = (type: any, props: any, key?: string) => {
    if (Array.isArray(props.children)) {
      const keys = props.children.map((n: any) => n?.key).filter(Boolean);
      assert.equal(
        keys.length,
        new Set(keys).size,
        "bill attachment controls must use distinct keys",
      );
    }
    const child = typeof type === "function" ? type(props) : jsx(type, props);
    return child && { ...child, key };
  };
  const { BillAttachments, useBillAttachments } = compileUI("../../components/BillAttachments", {
    react: { ...hooks.react, useSyncExternalStore: () => account },
    "react/jsx-runtime": { jsx: runtime, jsxs: runtime },
    "react-native": {
      Pressable: "Pressable",
      View: "View",
      Text: "Text",
      StyleSheet: { create: (v: any) => v },
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "../lib/db-tx": {},
    "../lib/colors": require("../colors"),
    "../lib/direction": { rowDir: () => ({}), textDir: () => ({}), useIsRTL: () => false },
    "../lib/i18n": { t: (id: string) => id },
    "../lib/tally-media": { mediaTargetKey: (t: any) => t.scope + ":" + t.entry_id },
    "../lib/tally-media-capture": { discardDraft: (uri: string) => discarded.push(uri) },
    "../lib/tokens": { space: {}, TOUCH_MIN: 44, typography: {} },
    "../lib/use-tally-attachments": {
      mediaText: (en: string) => en,
      useMediaCatalog: () => ({
        catalog: new Map([["bill:one", { session: {}, items: [stored, uploaded] }]]),
      }),
    },
    "./Button": { Button: "Button" },
    "./ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
    "./TallyAttachment": { TallyAttachment: "TallyAttachment" },
    "./TallyMediaPicker": { TallyMediaPicker: "Picker" },
  });
  const tree = () =>
    nodes(
      hooks.render(() =>
        BillAttachments({ media: useBillAttachments("shop", "one"), disabled: false }),
      ),
    );
  const control = () => tree().find((node) => node.type === "Picker")!.props;
  assert.equal(control().billBook, true);
  assert.equal(control().imageCount, 1);
  assert.equal(control().allowPdf, false);
  const attached = () => tree().filter((n) => n.type === "TallyAttachment");
  assert.equal(attached().length, 0, "receipt downloads require an explicit tap");
  tree()
    .find((n) => n.type === "Pressable")!
    .props.onPress();
  assert.deepEqual(
    attached().map((n) => n.props.item),
    [stored, uploaded],
  );
  control().onBusyChange(true);
  assert.equal(control().disabled, true);
  control().onBusyChange(false);
  control().onChange([{ uri: "one" }]);
  assert.deepEqual(control().drafts, [{ uri: "one" }]);
  account = "another";
  assert.deepEqual(control().drafts, []);
  assert.deepEqual(discarded, ["one"]);
  control().onChange([{ uri: "two" }]);
  hooks.unmount();
  assert.deepEqual(discarded, ["one", "two"]);
}

async function main() {
  billEditor();
  await picker();
  let supported = false;
  let permission = false;
  let sequence = 0;
  let requests = 0;
  let index = 0;
  const receipt = await PDFDocument.create();
  receipt.addPage();
  const pdf = await receipt.save();
  assert.ok(isTallyPdf(pdf), "xref stream");
  assert.ok(isTallyPdf(await receipt.save({ useObjectStreams: false })), "xref table");
  for (const input of [
    "",
    "%PDF-1.7\n",
    "%PDF-1.7\nxref\nstartxref\n9999\n%%EOF",
    "%PDF-1.7\nxref\nstartxref\n9\n%%EOF\njunk",
    "%PDF-1.7\nwrong\nstartxref\n9\n%%EOF",
  ])
    assert.equal(isTallyPdf(Buffer.from(input)), false);
  let pdfUri = "";
  const sizes = new Map<string, number>([
    ["file:///pictures/photo.heic", 8_000_000],
    ["file:///cache/camera.jpg", 500_000],
    ["file:///cache/voice.m4a", 600_000],
    ["file:///cache/empty.m4a", 0],
    ["file:///cache/large.m4a", 4 * 1024 * 1024 + 1],
  ]);
  const capture = compileUI("../tally-media-capture", {
    "./tally-media-format": require("../tally-media-format"),
    "expo-document-picker": {
      getDocumentAsync: async (options: unknown) => {
        assert.deepEqual(options, {
          type: "application/pdf",
          multiple: false,
          copyToCacheDirectory: true,
        });
        return pdfUri
          ? { canceled: false, assets: [{ uri: pdfUri, name: "Original.pdf" }] }
          : { canceled: true };
      },
    },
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
        async bytes() {
          return this.uri.endsWith("receipt.pdf") ? pdf : new Uint8Array(10);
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
  assert.equal(await capture.pickPdf(current), "update");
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

  assert.deepEqual(await capture.pickPdf(current), [], "cancel returns no drafts");
  pdfUri = "file:///cache/receipt.pdf";
  sizes.set(pdfUri, pdf.length);
  const [draft] = await capture.pickPdf(current);
  assert.deepEqual(draft, {
    id: String(sequence),
    uri: pdfUri,
    kind: "pdf",
    content_type: "application/pdf",
  });
  assert.ok(sizes.has(pdfUri));
  capture.discardDraft(draft.uri);
  assert.ok(!sizes.has(pdfUri));
  pdfUri = "file:///cache/fake.pdf";
  sizes.set(pdfUri, 100);
  assert.equal(await capture.pickPdf(current), "pdf");
  assert.ok(!sizes.has(pdfUri), "invalid picker copy discarded");
  pdfUri = "file:///cache/tooLarge.pdf";
  sizes.set(pdfUri, 4 * 1024 * 1024 + 1);
  assert.equal(await capture.pickPdf(current), "pdfSize");
  assert.ok(!sizes.has(pdfUri), "oversized document discarded");
  pdfUri = "file:///cache/late.pdf";
  sizes.set(pdfUri, 10);
  let live = true;
  const late = capture.pickPdf(() => {
    const allowed = live;
    live = false;
    return allowed;
  });
  assert.deepEqual(await late, []);
  assert.ok(!sizes.has(pdfUri), "a late document is discarded when the editor closes");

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
  console.log(
    "PASS tally media capture guards, PDF validation, JPEG normalization and voice session ownership",
  );
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
