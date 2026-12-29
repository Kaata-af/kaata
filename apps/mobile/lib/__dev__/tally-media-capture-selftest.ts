import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { isTallyPdf } from "../tally-media-format";
import type { MediaDraft } from "../tally-media";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

function pickerFixture(hooks: ReturnType<typeof uiHooks>, capture: Record<string, unknown>) {
  const pro = { ready: true, active: false };
  const pushes: string[] = [];
  const viewers: unknown[][] = [];
  const platform = { OS: "android" };
  const privacy = { locked: false };
  const runtime = (type: any, props: any) =>
    typeof type === "function" ? type(props) : jsx(type, props);
  const shared = {
    "react/jsx-runtime": { jsx: runtime, jsxs: runtime },
    "react-native": {
      AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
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
  const picker = compileUI("../../components/TallyMediaPicker", {
    ...shared,
    react: hooks.react,
    "react-native-safe-area-context": {},
    "react-native-gesture-handler": {},
    "react-native-reanimated": {},
    "react-native-worklets": {},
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
    "../lib/gold-checkout-intent": {
      goldCheckoutRoute: () => ({ pathname: "/pro", params: { checkout: "media-intent" } }),
    },
    "../lib/i18n": { getLocale: () => "en", t: (v: string) => v },
    "../lib/tally-media-capture": capture,
    "../lib/app-lock-privacy": {
      getAppLockPrivacy: () => privacy.locked,
      useAppLockPrivacy: () => privacy.locked,
    },
    "../lib/reduced-motion": { useReducedMotion: () => false },
    "./ProtectedModal": {},
    "./GoldFeatureButton": compileUI("../../components/GoldFeatureButton", shared),
  });
  return { picker, pro, pushes, viewers, platform, privacy };
}

async function picker() {
  const hooks = uiHooks();
  const busy: boolean[] = [];
  const file = {
    uri: "file:///cache/doc.pdf",
    id: "pdf",
    kind: "pdf",
    content_type: "application/pdf",
  };
  const { picker, pro, pushes, viewers, platform, privacy } = pickerFixture(hooks, {
    pickPdf: async () => [file],
  });
  let drafts: MediaDraft[] = [];
  let allowPdf = false;
  let audienceShown = false;
  const buttons = () =>
    nodes(
      hooks.render(() =>
        picker.TallyMediaPicker({
          drafts,
          allowPdf,
          audienceShown,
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
  assert.deepEqual(pushes, [{ pathname: "/pro", params: { checkout: "media-intent" } }]);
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
  assert.match(JSON.stringify(hooks.tree), /PDFs stay/);
  audienceShown = true;
  buttons();
  assert.doesNotMatch(
    JSON.stringify(hooks.tree),
    /PDFs stay/,
    "the page already explains the audience",
  );
  assert.match(picker.mediaFailure("imageSize"), /4 MB/);
  assert.match(picker.mediaFailure("storage"), /space/);
  const open = () =>
    buttons()
      .find((b) => b.accessibilityLabel === "Open PDF")!
      .onPress();
  privacy.locked = true;
  open();
  await settleUI();
  assert.deepEqual(viewers, [], "never hand a document off while locked");
  privacy.locked = false;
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

async function billEditor() {
  const hooks = uiHooks();
  let account = "owner";
  let vault = "shop";
  let bill: string | undefined = "one";
  const discarded: string[] = [];
  let selection = deferred<MediaDraft[]>();
  const capture = {
    photos: () => selection.promise,
    pickPdf: () => selection.promise,
    discardDraft: (uri: string) => discarded.push(uri),
  };
  const owner = pickerFixture(hooks, capture);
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
    "../lib/edit-text": { editText: String },
    "../lib/i18n": { t: (id: string) => id },
    "../lib/tally-media": { mediaTargetKey: (t: any) => t.scope + ":" + t.entry_id },
    "../lib/tally-media-capture": capture,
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
    "./TallyMediaPicker": { ...owner.picker, TallyMediaPicker: "Picker" },
  });
  const tree = () =>
    nodes(
      hooks.render(() =>
        BillAttachments({ media: useBillAttachments(vault, bill), disabled: false }),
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

  // ProtectedModal removes its children while the system picker triggers app lock.
  // Only the bill editor above the modal stays mounted across these selections.
  bill = undefined;
  const choose = (label: "Photos" | "PDF") => {
    const child = uiHooks();
    const sheet = pickerFixture(child, capture);
    sheet.pro.active = true;
    const props = control();
    const buttons = nodes(child.render(() => sheet.picker.TallyMediaPicker(props)));
    const action = buttons.find((n) => n.props.accessibilityLabel === label)!;
    assert.equal(action.props.disabled, false);
    selection = deferred<MediaDraft[]>();
    action.props.onPress();
    child.unmount();
    assert.equal(control().disabled, true, "pending selection still blocks saving after lock");
    return selection;
  };
  const voice: MediaDraft = { id: "v", kind: "voice", content_type: "audio/mp4", uri: "v.m4a" };
  const photo = (id: string): MediaDraft => ({
    id,
    kind: "image",
    content_type: "image/jpeg",
    uri: id + ".jpg",
  });
  const pdf: MediaDraft = { id: "p", kind: "pdf", content_type: "application/pdf", uri: "p.pdf" };
  const images = [photo("tea"), photo("rice")];
  control().onChange([voice]);
  choose("Photos").resolve(images);
  await settleUI();
  assert.deepEqual(control().drafts, [voice, ...images]);
  choose("PDF").resolve([pdf]);
  await settleUI();
  assert.deepEqual(control().drafts, [voice, ...images, pdf]);
  assert.equal(control().disabled, false);

  const oldAccount = choose("Photos");
  account = "new owner";
  assert.deepEqual(control().drafts, []);
  const oldVault = choose("Photos");
  oldAccount.resolve([photo("old-owner")]);
  await settleUI();
  assert.equal(control().disabled, true, "a stale operation cannot release a newer one");
  vault = "other shop";
  assert.deepEqual(control().drafts, []);
  oldVault.resolve([photo("old-vault")]);
  await settleUI();
  assert.deepEqual(control().drafts, []);
  const oldBill = choose("PDF");
  bill = "one";
  assert.deepEqual(control().drafts, []);
  oldBill.resolve([{ ...pdf, uri: "old-bill.pdf" }]);
  await settleUI();
  assert.deepEqual(control().drafts, []);
  const closed = choose("Photos");
  hooks.unmount();
  const writes = hooks.lateWrites;
  closed.resolve([photo("closed")]);
  await settleUI();
  assert.equal(hooks.lateWrites, writes);
  assert.deepEqual(discarded, [
    "one",
    "v.m4a",
    "tea.jpg",
    "rice.jpg",
    "p.pdf",
    "old-owner.jpg",
    "old-vault.jpg",
    "old-bill.pdf",
    "closed.jpg",
  ]);
}

async function savedTallyPage(scenario: string) {
  const hooks = uiHooks();
  const react = {
    ...hooks.react,
    useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
  };
  let request = deferred<any>();
  const choice = deferred<MediaDraft[]>();
  const firstSave = deferred<void>();
  const stored: string[] = [],
    discarded: string[] = [];
  const capture = {
    photos: () => choice.promise,
    pickPdf: () => choice.promise,
    discardDraft: (uri: string) => discarded.push(uri),
  };
  const { picker } = pickerFixture(hooks, capture);
  let foreground!: (state: string) => void;
  const session = { accountId: "me", jwt: "test" };
  const target = { entry_id: "entry", scope: "private" };
  const db = {
    getAccountIdSync: () => "me",
    getSessionAccountIdSync: () => "me",
    getActiveVaultIdSyncMaybe: () => "book",
    getLimitedState: () => ({ books: [] }),
  };
  const router = {
    useIsFocused: () => true,
    useRouter: () => ({}),
    useLocalSearchParams: () => ({ id: "entry", vaultId: "book", scope: "private" }),
  };
  const native = {
    Text: "Text",
    View: "View",
    ScrollView: "ScrollView",
    StyleSheet: { create: (s: any) => s },
    AppState: {
      addEventListener: (_: string, listener: typeof foreground) => {
        foreground = listener;
        return { remove() {} };
      },
    },
  };
  let reconciled = 0;
  let unsent = scenario === "unsent";
  let queued = scenario !== "restricted";
  const media = {
    MediaError: class extends Error {
      constructor(public status: number) {
        super();
      }
    },
    addTallyMedia: async (_s: unknown, _v: string, _t: unknown, file: MediaDraft) => {
      if (!stored.length) await firstSave.promise;
      assert.ok(!discarded.includes(file.uri), "keep draft bytes until saved");
      stored.push(file.id);
    },
    canAddMedia: (answer: any) => answer.writable,
    reconcileTallyCache: () => {
      reconciled++;
    },
    mediaTargetKey: () => "private:entry",
    onMediaChanged: () => () => {},
    queuedTallyMedia: async () =>
      !queued ? [] : [{ ...target, id: "waiting", kind: "voice", local: "waiting" }],
    offlineTallyMedia: async () =>
      scenario === "restricted"
        ? null
        : {
            writable: true,
            unsent,
            items:
              scenario === "pdf"
                ? ["a", "b", "c", "d"].map((id) => ({ ...target, id, kind: "image" }))
                : [{ ...target, id: "saved", kind: "image" }],
          },
    queryTallyMedia: () => request.promise,
  };
  const catalog = compileUI("../use-tally-attachments", {
    react,
    "expo-router": router,
    "react-native": native,
    "./db-tx": db,
    "./auth": { captureCurrentSession: async () => session },
    "./i18n": { getLocale: () => "en" },
    "./tally-media": media,
    "./tally-photos": { rememberPhotoCounts: () => {} },
  });
  let locked = false;
  const { default: Page } = compileUI("../../app/entry/[id]/attachments", {
    react,
    "expo-router": router,
    "react-native": native,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native-safe-area-context": { SafeAreaView: "Safe" },
    "../../../lib/app-lock-privacy": { useAppLockPrivacy: () => locked },
    "../../../lib/use-tally-attachments": catalog,
    "../../../lib/tally-media": media,
    "../../../lib/tally-media-capture": capture,
    "../../../lib/db-tx": db,
    "../../../lib/direction": { rowDir: () => ({}), textDir: () => ({}), useIsRTL: () => false },
    "../../../lib/colors": { colors: {} },
    "../../../lib/tokens": { typography: {} },
    "../../../lib/edit-text": { editText: (key: string) => key },
    "../../../lib/i18n": { t: (key: string) => key },
    "../../../lib/pro": { usePro: () => ({ active: true, ready: true }) },
    "../../../lib/pro-copy": {},
    "../../../lib/gold-checkout-intent": {},
    "../../../components/Button": { Button: "Button" },
    "../../../components/ConfirmDialog": { ConfirmDialog: "Confirm" },
    "../../../components/TallyMediaPicker": { ...picker, TallyMediaPicker: "Picker" },
    "../../../components/TallyAttachment": { TallyAttachment: "File" },
    "../../../components/SettingsScreen": { ScreenHeader: "Header" },
  });
  const editor = nodes(Page()).find((n) => typeof n.type === "function")!;
  const tree = () => nodes(hooks.render(() => editor.type(editor.props)));
  tree();
  await settleUI();
  const controls = () => tree().find((n) => n.type === "Picker")?.props;
  const files = () =>
    tree()
      .filter((n) => n.type === "File")
      .map((n) => n.props.item.id);
  const refresh = async () => {
    request = deferred<any>();
    foreground("active");
    tree();
    await settleUI();
  };
  if (scenario === "404" || scenario === "403") {
    request.reject(new media.MediaError(Number(scenario)));
    await settleUI();
    assert.deepEqual(files(), scenario === "404" ? ["waiting", "saved"] : ["waiting"], scenario);
    assert.equal(reconciled, scenario === "404" ? 0 : 1);
    if (scenario === "403") assert.match(JSON.stringify(tree()), /Only files on this phone/);
    hooks.unmount();
    return;
  }
  if (scenario === "unsent") {
    request.resolve({ attachments: [], writable: false });
    await settleUI();
    assert.ok(controls(), "queue on an unsent tally even with a live server");
    await refresh();
    request.resolve({ attachments: [{ id: "server", kind: "image" }], writable: false });
    await settleUI();
    assert.ok(!controls(), "existing server files prove the parent is known");
    await refresh();
    unsent = false;
    request.resolve({ attachments: [], writable: false });
    await settleUI();
    assert.ok(!controls(), "server decides after the parent syncs");
    hooks.unmount();
    return;
  }
  const photo = (id: string): MediaDraft => ({
    id,
    uri: id,
    kind: "image",
    content_type: "image/jpeg",
  });
  if (scenario === "back") {
    controls()!.onChange([photo("a"), photo("b"), photo("c")]);
    tree()
      .find((n) => n.props.label === "saveNew")!
      .props.onPress();
    hooks.unmount();
    firstSave.resolve();
    await settleUI();
    assert.deepEqual(stored, ["a", "b", "c"], "finish the save after Back");
    assert.deepEqual(discarded, stored);
    assert.equal(hooks.lateWrites, 0);
    return;
  }
  if (["restricted", "pdf", "attached"].includes(scenario)) {
    const attachments =
      scenario === "pdf"
        ? ["a", "b", "c", "d"].map(photo)
        : scenario === "attached"
          ? [{ id: "remote", kind: "pdf" }]
          : [];
    request.resolve({ attachments, writable: true, supports_pdf: true });
    await settleUI();
    const before = controls()!;
    assert.ok(before);
    const pdf = scenario === "pdf";
    const pending =
      scenario === "attached" ? null : before.filePicker.select(pdf ? "pdf" : "camera", 1);
    if (scenario === "attached") queued = false;
    await refresh();
    if (scenario === "attached") {
      assert.deepEqual(
        files(),
        ["remote"],
        "refresh the outbox without remounting the attached PDF",
      );
    } else {
      assert.ok(controls(), scenario + " controls survive foreground refresh");
      assert.ok(pending, "editor owns the file picker");
      request.resolve({ attachments: [], writable: false });
      await settleUI();
      assert.ok(!controls());
      choice.resolve([
        pdf
          ? { id: "new", kind: "pdf", uri: "new", content_type: "application/pdf" }
          : photo("new"),
      ]);
      await pending;
      assert.equal(controls()?.drafts[0]?.id, "new", "selection survives controls unmounting");
      assert.deepEqual(discarded, []);
      assert.match(JSON.stringify(tree()), /permission to make this change/);
    }
    hooks.unmount();
    return;
  }
  assert.equal(
    tree().filter((n) => n.type === "File").length,
    2,
    "both copies before the network replies",
  );
  assert.ok(
    tree().some((n) => n.type === "Picker"),
    "do not wait for a timeout",
  );
  request.reject(new Error("offline"));
  await settleUI();
  assert.ok(tree().some((n) => n.type === "Picker"));
  assert.doesNotMatch(JSON.stringify(tree()), /sign in/i);
  assert.equal(tree().find((n) => n.type === "Picker")!.props.audienceShown, true);
  locked = true;
  assert.ok(!tree().some((n) => n.type === "File"));
  assert.ok(tree().find((n) => n.type === "Picker")!.props.disabled);
  hooks.unmount();
}

async function main() {
  for (const scenario of [
    "offline",
    "restricted",
    "pdf",
    "attached",
    "unsent",
    "403",
    "404",
    "back",
  ]) {
    await savedTallyPage(scenario);
  }
  await billEditor();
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
  const runtime = { IS_EXPO_GO: false };
  const platform = { OS: "android" };
  let copyToCacheDirectory = true;
  let declaredSize: number | undefined;
  let copyGate: Promise<void> | undefined;
  const copies = new Map<string, string>();
  const sizes = new Map<string, number>([
    ["file:///pictures/photo.heic", 8_000_000],
    ["file:///cache/camera.jpg", 500_000],
    ["file:///cache/voice.m4a", 600_000],
    ["file:///cache/empty.m4a", 0],
    ["file:///cache/large.m4a", 4 * 1024 * 1024 + 1],
  ]);
  let failure = "";
  const capture = compileUI("../tally-media-capture", {
    "./tally-media-format": require("../tally-media-format"),
    "./expo-go": runtime,
    "react-native": { Platform: platform },
    "expo-document-picker": {
      getDocumentAsync: async (options: unknown) => {
        assert.deepEqual(options, {
          type: "application/pdf",
          multiple: false,
          copyToCacheDirectory,
        });
        return pdfUri
          ? { canceled: false, assets: [{ uri: pdfUri, name: "Original.pdf", size: declaredSize }] }
          : { canceled: true };
      },
    },
    "expo-crypto": { randomUUID: () => String(++sequence) },
    "expo-file-system": {
      File: class {
        readonly uri: string;
        constructor(base: string | { uri: string }, name?: string) {
          this.uri = typeof base === "string" ? base : base.uri + name;
        }
        async copy(to: { uri: string }) {
          copies.set(to.uri, this.uri);
          await copyGate;
          sizes.set(to.uri, this.size);
        }
        get exists() {
          return sizes.has(this.uri);
        }
        get size() {
          return sizes.get(this.uri) ?? 0;
        }
        async bytes() {
          return (copies.get(this.uri) ?? this.uri).endsWith("receipt.pdf")
            ? pdf
            : new Uint8Array(10);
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
      getRecordingPermissionsAsync: async () => ({ granted: permission }),
      requestRecordingPermissionsAsync: async () => {
        requests++;
        return { granted: permission };
      },
    },
    "expo-image-picker": {
      requestCameraPermissionsAsync: async () => ({ granted: permission }),
      launchCameraAsync: async () => ({ assets: [{ uri: "file:///cache/camera.jpg" }] }),
      launchImageLibraryAsync: async (options: any) => {
        if (failure === "picker") throw new Error("picker unavailable");
        if (failure === "count")
          return { assets: Array(3).fill({ uri: "file:///pictures/photo.heic" }) };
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
                if (failure === "space") throw new Error("ENOSPC");
                assert.equal(format, "jpeg");
                const uri = "file:///cache/jpeg-" + ++index;
                sizes.set(uri, failure === "size" || compress > 0.8 ? 5_000_000 : 1_000_000);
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
  for (const [caseName, expected] of [
    ["space", "storage"],
    ["size", "imageSize"],
    ["picker", "picker"],
    ["count", "imageCount"],
  ]) {
    failure = caseName;
    assert.equal(await capture.photos(false, 2, current), expected);
  }
  failure = "";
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
  assert.equal(copies.size, 0, "installed Android builds use the picker cache");

  runtime.IS_EXPO_GO = true;
  platform.OS = "ios";
  pdfUri = "";
  assert.deepEqual(await capture.pickPdf(current), [], "iOS keeps the picker cache");
  platform.OS = "android";
  copyToCacheDirectory = false;
  assert.deepEqual(await capture.pickPdf(current), [], "cancel before selecting a document");
  pdfUri = "file:///pictures/receipt.pdf";
  sizes.set(pdfUri, pdf.length);
  assert.equal(await capture.pickPdf(current), "pdf");
  assert.ok(sizes.has(pdfUri), "unexpected file URI left untouched");
  pdfUri = "content://documents/receipt.pdf";
  sizes.set(pdfUri, pdf.length);
  declaredSize = 4 * 1024 * 1024 + 1;
  assert.equal(await capture.pickPdf(current), "pdfSize");
  assert.equal(copies.size, 0, "reject advertised oversize before copying");

  declaredSize = undefined;
  const [selected] = await capture.pickPdf(current);
  assert.equal(selected.uri, "file:///cache/" + selected.id + ".pdf");
  assert.equal(copies.get(selected.uri), pdfUri);
  assert.equal(sizes.get(selected.uri), pdf.length);
  capture.discardDraft(selected.uri);
  assert.ok(!sizes.has(selected.uri));
  assert.equal(sizes.get(pdfUri), pdf.length, "discard only the private copy");

  sizes.set(pdfUri, 4 * 1024 * 1024 + 1);
  assert.equal(
    await capture.pickPdf(current),
    "pdfSize",
    "verify size even without provider metadata",
  );
  assert.ok(sizes.has(pdfUri), "oversized source stays with its provider");
  sizes.set(pdfUri, pdf.length);
  const gate = deferred<void>();
  copyGate = gate.promise;
  live = true;
  const pending = capture.pickPdf(() => live);
  await settleUI();
  assert.equal(copies.size, 3, "editor closes mid-copy");
  live = false;
  gate.resolve();
  assert.deepEqual(await pending, []);
  assert.equal(sizes.get(pdfUri), pdf.length);
  for (const uri of copies.keys()) assert.ok(!sizes.has(uri), "no abandoned cache copies");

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
