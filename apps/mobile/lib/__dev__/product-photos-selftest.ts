// Real product photo lookup, editor and picker. Only the media store, device
// services and React Native rendering boundary are synthetic.
import assert from "node:assert/strict";
import { inventoryCopy } from "../inventory-copy";
import type { MediaDraft, MediaItem, MediaTarget } from "../tally-media";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const photo = (id: string, entry_id = "tea"): MediaItem => ({
  id,
  entry_id,
  scope: "product",
  kind: "image",
  content_type: "image/jpeg",
  byte_size: 100,
  can_delete: true,
});
const jpeg = (id: string): MediaDraft => ({
  id,
  kind: "image",
  content_type: "image/jpeg",
  uri: "file:///cache/" + id + ".jpg",
});
const vault = "shop";
const session = { accountId: "owner" };
const yes = () => true;

function store() {
  const auth = { captureCurrentSession: async () => session };
  const access = { account: session.accountId, vault, gold: true, limited: false };
  const queries: MediaTarget[][] = [],
    decoded: string[] = [];
  const timers: (() => void)[] = [];
  const media = {
    discardPreview: (_uri: string) => {},
    MediaError: class extends Error {
      constructor(status: number) {
        super(String(status));
      }
    },
    queuedTallyMedia: async (): Promise<MediaItem[]> => [],
    queryTallyMedia: async (_s: unknown, _vault: string, targets: MediaTarget[]) => {
      queries.push(targets);
      return { attachments: targets.map(({ entry_id }) => photo("saved-" + entry_id, entry_id)) };
    },
    previewTallyMedia: async (_s: unknown, _vault: string, item: MediaItem) => {
      decoded.push(item.id);
      return jpeg(item.id);
    },
  };
  const lookup = compileUI(
    "../product-photos",
    {
      "./auth": auth,
      "./db-tx": {
        getSessionAccountIdSync: () => access.account,
        getActiveVaultIdSyncMaybe: () => access.vault,
        isLimitedVault: () => access.limited,
      },
      "./pro": { hasGold: () => access.gold },
      "./tally-media": media,
    },
    { setTimeout: (run: () => void) => timers.push(run) },
  );
  async function flush() {
    await settleUI();
    for (const run of timers.splice(0)) run();
    await settleUI();
  }
  return { access, media, auth, queries, decoded, lookup, flush };
}

async function catalog() {
  const f = store();
  const get = (id: string) => f.lookup.productPhoto(vault, id, yes);
  const pending = { ...photo("local"), local: "waiting" as const };
  f.media.queuedTallyMedia = async () => [pending];
  const batch = Promise.all([get("tea"), get("rice"), get("rice")]);
  await f.flush();
  assert.deepEqual(f.queries, [[{ scope: "product", entry_id: "rice" }]]);
  const [tea, rice, duplicate] = await batch;
  assert.equal(tea.item, pending, "A local replacement takes precedence over the server");
  assert.equal(rice.item.id, "saved-rice");
  assert.deepEqual(duplicate, rice);

  f.media.queuedTallyMedia = async () => [];
  f.queries.length = 0;
  const many = Promise.all(Array.from({ length: 103 }, (_, i) => get("item" + i)));
  await f.flush();
  assert.equal((await many).length, 103);
  assert.deepEqual(
    f.queries.map((batch) => batch.length),
    [100, 3],
  );

  f.queries.length = 0;
  for (const restricted of [{ account: "other" }, { vault: "other" }, { limited: true }]) {
    const before = { ...f.access };
    const unavailable = assert.rejects(get("tea"), /403/);
    Object.assign(f.access, restricted);
    await f.flush();
    await unavailable;
    await assert.rejects(f.lookup.productPreview(vault, session, pending, yes), /403/);
    Object.assign(f.access, before);
  }
  assert.equal(f.queries.length, 0);
  for (const invalid of [
    { scope: "bill" },
    { kind: "voice" },
    { content_type: "application/pdf" },
  ]) {
    await assert.rejects(
      f.lookup.productPreview(vault, session, { ...pending, ...invalid }, yes),
      /403/,
    );
  }
  assert.deepEqual(f.decoded, []);
  const queue = deferred<MediaItem[]>();
  f.media.queuedTallyMedia = () => queue.promise;
  const localRevoked = assert.rejects(get("tea"), /403/);
  await f.flush();
  f.access.limited = true;
  queue.resolve([pending]);
  await localRevoked;
  f.access.limited = false;
  f.media.queuedTallyMedia = async () => [];

  const remote = deferred<{ attachments: MediaItem[] }>();
  f.media.queryTallyMedia = () => remote.promise;
  let permitted = true;
  const revoked = assert.rejects(
    f.lookup.productPhoto(vault, "tea", () => permitted),
    /403/,
  );
  await f.flush();
  permitted = false;
  remote.resolve({ attachments: [photo("saved")] });
  await revoked;

  f.access.gold = true;
  const image = deferred<MediaDraft>();
  const discarded: string[] = [];
  f.media.previewTallyMedia = () => image.promise;
  f.media.discardPreview = (uri) => {
    discarded.push(uri);
  };
  const stale = assert.rejects(f.lookup.productPreview(vault, session, pending, yes), /403/);
  await settleUI();
  f.access.vault = "other";
  image.resolve(jpeg("stale"));
  await stale;
  assert.deepEqual(discarded, [jpeg("stale").uri]);
}

function screen(mode: "editor" | "list" | "detail", id?: string) {
  const f = store(),
    hooks = uiHooks();
  const disposed: string[] = [],
    removed: string[] = [],
    retried: string[] = [];
  f.media.discardPreview = (uri) => {
    disposed.push(uri);
  };
  const captures: [boolean, number, number][] = [];
  const listeners = new Set<(vault: string) => void>();
  const inventory = {
    vaultId: vault,
    ready: true,
    refreshing: false,
    canManage: true,
    isCurrent: () => f.access.gold && f.access.vault === vault && !f.access.limited,
  };
  const capture = {
    discardDraft: (uri: string) => disposed.push(uri),
    photos: async (camera: boolean, count: number, _valid: () => boolean, size: number) => {
      captures.push([camera, count, size]);
      return [jpeg("pick-" + captures.length)];
    },
  };
  const shared = {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "expo-router": { useFocusEffect: (fn: () => void) => hooks.react.useEffect(fn, [fn]) },
    "react-native": {
      Keyboard: { dismiss() {} },
      Image: "Image",
      Pressable: "Pressable",
      StyleSheet: { create: (styles: object) => styles },
      View: "View",
      Text: "Text",
    },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "../lib/colors": require("../colors"),
    "../lib/direction": { useIsRTL: () => false, rowDir: () => ({}), textDir: () => ({}) },
    "../lib/i18n": { getLocale: () => "en", t: (key: string) => key },
    "../lib/tokens": { radius: {}, space: {}, typography: {}, TOUCH_MIN: 44 },
    "../lib/tally-media-capture": capture,
  };
  const picker = compileUI("../../components/TallyMediaPicker", {
    ...shared,
    "react-native-safe-area-context": {},
    "react-native-gesture-handler": {},
    "react-native-reanimated": {},
    "expo-file-system": {},
    "expo-modules-core": {},
    "../lib/app-lock-privacy": {},
    "../lib/pro": {},
    "../lib/pro-copy": {},
    "./GoldFeatureButton": {},
    "./ProtectedModal": {},
  });
  const ui = compileUI("../../components/ProductPhoto", {
    ...shared,
    "../lib/auth": f.auth,
    "../lib/db-tx": { getSessionAccountIdSync: () => f.access.account },
    "../lib/inventory-copy": { inventoryCopy },
    "../lib/product-photos": f.lookup,
    "../lib/tally-media": {
      discardPreview: f.media.discardPreview,
      onMediaChanged: (fn: (vault: string) => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      removeTallyMedia: async (_s: unknown, _v: string, item: MediaItem) => removed.push(item.id),
      retryTallyMedia: async (_s: unknown, _v: string, item: MediaItem) => retried.push(item.id),
    },
    "./ConfirmDialog": { ConfirmDialog: "Dialog" },
    "./TallyMediaPicker": { ...picker, PhotoPreview: "Preview" },
  });
  const state = { id, disabled: false, add: false };
  let editor: { draft?: MediaDraft; busy: boolean } | undefined;
  const render = () =>
    hooks.render(() => {
      if (mode !== "editor")
        return ui.ProductThumbnail({
          inventory,
          id: state.id,
          detail: mode === "detail",
          onAdd: () => {
            state.add = true;
          },
        });
      const result = ui.useProductPhotoEditor(inventory, state.id, state.disabled);
      editor = result;
      return result.controls;
    });
  const all = () => nodes(hooks.tree);
  const find = (type: string) => all().find((n) => n.type === type)?.props;
  const action = (key: string) =>
    all().find(
      (n) => n.props.testID === "product-photo-" + key || n.props.accessibilityLabel === key,
    )!.props;
  const retry = () =>
    all()
      .find(
        (n) =>
          n.type === "Pressable" && nodes(n).some((text) => text.props.children === "common.retry"),
      )!
      .props.onPress();
  async function reload() {
    render();
    await f.flush();
    render();
  }
  return {
    ...f,
    hooks,
    inventory,
    state,
    disposed,
    removed,
    retried,
    captures,
    capture,
    render,
    reload,
    action,
    retry,
    find,
    editor: () => editor!,
    notify: (book: string) => listeners.forEach((fn) => fn(book)),
  };
}

async function thumbnails() {
  const f = screen("list", "tea");
  await f.reload();
  assert.equal(f.find("Image")?.source.uri, jpeg("saved-tea").uri);
  f.notify("another");
  await f.reload();
  assert.equal(f.queries.length, 1);
  f.notify(vault);
  await f.reload();
  assert.deepEqual(f.decoded, ["saved-tea"], "The same attachment reuses its preview");
  const delayed = deferred<MediaDraft>();
  f.media.previewTallyMedia = async () => delayed.promise;
  f.state.id = "rice";
  await f.reload();
  assert.equal(f.find("Image"), undefined, "A recycled row cannot show another product's image");
  assert.equal(f.find("Icon")?.name, "cube-outline");
  assert.deepEqual(f.disposed, [jpeg("saved-tea").uri]);
  f.hooks.unmount();
  delayed.resolve(jpeg("saved-rice"));
  await f.flush();
  assert.deepEqual(f.disposed, [jpeg("saved-tea").uri, jpeg("saved-rice").uri]);

  const detail = screen("detail", "tea");
  detail.media.queuedTallyMedia = async () => [{ ...photo("pending"), local: "waiting" }];
  await detail.reload();
  assert.equal(detail.find("Preview")?.uri, jpeg("pending").uri);
  assert.equal(detail.find("Icon")?.name, "time-outline");
  assert.equal(detail.queries.length, 0, "Offline preview does not need a server read");
  detail.media.queuedTallyMedia = async () => [];
  detail.media.queryTallyMedia = async () => ({ attachments: [] });
  detail.notify(vault);
  await detail.reload();
  detail.action(inventoryCopy.en.photo).onPress();
  assert.equal(detail.state.add, true);
  assert.deepEqual(detail.disposed, [jpeg("pending").uri]);
  detail.hooks.unmount();
}

async function editor() {
  const f = screen("editor");
  f.inventory.canManage = false;
  await f.reload();
  assert.equal(f.action("camera").disabled, true);
  f.action("gallery").onPress();
  assert.equal(f.captures.length, 0);
  f.inventory.canManage = true;
  f.render();
  f.action("gallery").onPress();
  await f.reload();
  assert.deepEqual(f.editor().draft, jpeg("pick-1"));
  f.action("camera").onPress();
  await f.reload();
  assert.deepEqual(f.captures, [
    [false, 1, 768],
    [true, 1, 768],
  ]);
  assert.deepEqual(f.editor().draft, jpeg("pick-2"));
  assert.deepEqual(f.disposed, [jpeg("pick-1").uri]);
  f.action(inventoryCopy.en.cancelPhoto).onPress();
  f.render();
  assert.equal(f.editor().draft, undefined);
  assert.deepEqual(f.disposed, [jpeg("pick-1").uri, jpeg("pick-2").uri]);
  assert.equal(f.queries.length, 0);

  const late = deferred<MediaDraft[]>();
  f.capture.photos = () => late.promise;
  f.action("camera").onPress();
  f.render();
  assert.equal(f.editor().busy, true);
  f.access.gold = false;
  late.resolve([jpeg("expired")]);
  await f.reload();
  assert.equal(f.editor().draft, undefined);
  assert.equal(f.disposed.at(-1), jpeg("expired").uri);
  f.hooks.unmount();

  const switched = screen("editor", "tea");
  await switched.reload();
  switched.action("gallery").onPress();
  await switched.reload();
  switched.state.id = "rice";
  await switched.reload();
  assert.equal(switched.editor().draft, undefined);
  assert.ok(switched.disposed.includes(jpeg("pick-1").uri));
  assert.equal(switched.find("Preview")?.uri, jpeg("saved-rice").uri);
  switched.access.account = "other";
  await switched.reload();
  assert.equal(switched.find("Preview"), undefined);
  assert.ok(switched.disposed.includes(jpeg("saved-rice").uri));
  switched.hooks.unmount();

  const e = screen("editor", "tea");
  const preview = e.media.previewTallyMedia;
  e.media.previewTallyMedia = async () => {
    throw new Error("Offline");
  };
  await e.reload();
  assert.equal(e.find("Preview"), undefined);
  e.media.previewTallyMedia = preview;
  e.retry();
  await e.reload();
  const saved = jpeg("saved-tea").uri;
  assert.equal(e.find("Preview")?.uri, saved);
  e.action("gallery").onPress();
  await e.reload();
  assert.equal(e.find("Preview")?.uri, jpeg("pick-1").uri);
  e.action(inventoryCopy.en.cancelPhoto).onPress();
  e.render();
  assert.equal(e.find("Preview")?.uri, saved, "Discarding a draft preserves the saved photo");
  assert.deepEqual(e.removed, []);
  e.action(inventoryCopy.en.removePhoto).onPress();
  e.render();
  assert.equal(e.find("Dialog")?.visible, true);
  e.find("Dialog")!.onCancel();
  e.render();
  assert.deepEqual(e.removed, []);
  e.action(inventoryCopy.en.removePhoto).onPress();
  e.render();
  e.media.queryTallyMedia = async () => ({ attachments: [] });
  e.find("Dialog")!.onConfirm();
  await settleUI();
  await e.reload();
  assert.deepEqual(e.removed, ["saved-tea"]);
  assert.equal(e.find("Preview"), undefined);
  assert.ok(e.disposed.includes(saved));
  e.hooks.unmount();

  const blocked = screen("editor", "tea");
  blocked.media.queuedTallyMedia = async () => [{ ...photo("pending"), local: "blocked" }];
  await blocked.reload();
  blocked.retry();
  await settleUI();
  assert.deepEqual(blocked.retried, ["pending"]);
  blocked.hooks.unmount();
}

async function main() {
  await catalog();
  await thumbnails();
  await editor();
  console.log(
    "PASS product photos: scoped batch lookup, private previews, offline drafts, camera, gallery, retry, removal and cleanup",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
