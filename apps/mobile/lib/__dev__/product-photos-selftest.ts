// Real product photo lookup, editor and picker. Only the media store, device
// services and React Native rendering boundary are synthetic.
import assert from "node:assert/strict";
import { inventoryCopy } from "../inventory-copy";
import type { MediaDraft, MediaItem, MediaTarget } from "../tally-media";
import { editWords } from "./edit-words-fixture";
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
const session = { accountId: "owner", jwt: "token", bindingVersion: 1 };
const yes = () => true;
const root = "file:///cache";
const savedUri = (product: string, id: string) =>
  `${root}/kaata-product-photos/owner/${vault}/${product}/${id}.jpg`;

function store(files = new Map<string, number>()) {
  class Directory {
    uri: string;
    constructor(base: Directory | string, ...segments: string[]) {
      this.uri = [typeof base === "string" ? base : base.uri, ...segments].join("/");
    }
    get exists() {
      return [...files.keys()].some((name) => name.startsWith(this.uri + "/"));
    }
    create() {}
    list() {
      return [...files.keys()]
        .filter((name) => name.startsWith(this.uri + "/"))
        .map((name) => new File(name));
    }
    delete() {
      for (const name of files.keys()) if (name.startsWith(this.uri + "/")) files.delete(name);
    }
  }
  class File {
    uri: string;
    constructor(base: Directory | string, name?: string) {
      this.uri = typeof base === "string" ? base : base.uri + "/" + name;
    }
    get exists() {
      return files.has(this.uri);
    }
    get size() {
      return files.get(this.uri) ?? 0;
    }
    get name() {
      return this.uri.split("/").at(-1)!;
    }
    delete() {
      files.delete(this.uri);
    }
    moveSync(destination: File) {
      assert.ok(this.exists);
      files.set(destination.uri, this.size);
      this.delete();
      this.uri = destination.uri;
    }
  }
  const fs = { File, Directory, Paths: { cache: root } };
  const cache = compileUI("../product-photo-cache", {
    "expo-file-system": fs,
    "./tally-media-format": require("../tally-media-format"),
  });
  const auth = { captureCurrentSession: async () => session };
  const access = { account: session.accountId, vault, gold: true, limited: false };
  const queries: MediaTarget[][] = [],
    decoded: string[] = [];
  const timers: (() => void)[] = [];
  const media = {
    discardPreview: (uri: string) => {
      files.delete(uri);
    },
    MediaError: class extends Error {
      constructor(readonly status: number) {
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
      const draft = jpeg(item.id);
      files.set(draft.uri, item.byte_size);
      return draft;
    },
  };
  const lookup = compileUI(
    "../product-photos",
    {
      "./auth": auth,
      "expo-file-system": fs,
      "./product-photo-cache": cache,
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
  return { access, media, auth, queries, decoded, lookup, flush, files, cache };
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

function screen(mode: "editor" | "list" | "detail", id?: string, files?: Map<string, number>) {
  const f = store(files),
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
    "react-native-worklets": {},
    "expo-file-system": {},
    "expo-modules-core": {},
    "../lib/app-lock-privacy": {},
    "../lib/reduced-motion": { useReducedMotion: () => false },
    "../lib/pro": {},
    "../lib/gold-checkout-intent": {},
    "../lib/pro-copy": {},
    "./GoldFeatureButton": {},
    "./ProtectedModal": {},
  });
  const ui = compileUI("../../components/ProductPhoto", {
    ...shared,
    "../lib/auth": f.auth,
    "../lib/db-tx": { getSessionAccountIdSync: () => f.access.account },
    "../lib/edit-text": editWords("en"),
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
    "../lib/stock-copy": require("../stock-copy"),
    "./BottomSheet": { BottomSheet: "Choices" },
    "./ConfirmDialog": { ConfirmDialog: "Dialog" },
    "./TallyMediaPicker": { ...picker, PhotoPreview: "Preview" },
  });
  const state = { id, disabled: false, add: false };
  let editor: { draft?: MediaDraft; busy: boolean } | undefined;
  const render = () =>
    hooks.render(() => {
      if (mode === "list" || mode === "detail")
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
      return jsx("Editor", { children: [result.tile, result.notice] });
    });
  const all = () => nodes(hooks.tree);
  const find = (type: string) => all().find((n) => n.type === type)?.props;
  /** A choice behind the photo, or a button beside it. */
  const action = (key: string) =>
    find("Choices")?.actions.find((choice: { label: string }) => choice.label === key) ??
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
  assert.equal(f.find("Image")?.source.uri, savedUri("tea", "saved-tea"));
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
  assert.deepEqual(f.disposed, [jpeg("saved-tea").uri], "Only the temporary download is disposed");
  assert.ok(f.files.has(savedUri("tea", "saved-tea")), "Recycling keeps the confirmed file");
  f.hooks.unmount();
  f.files.set(jpeg("saved-rice").uri, 100);
  delayed.resolve(jpeg("saved-rice"));
  await f.flush();
  assert.ok(f.files.has(savedUri("rice", "saved-rice")), "A completed download can warm the cache");
  assert.equal(f.hooks.lateWrites, 0);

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

async function offlineCache() {
  const first = screen("list", "tea");
  await first.reload();
  const saved = savedUri("tea", "saved-tea");
  assert.equal(first.find("Image")?.source.uri, saved);
  first.inventory.refreshing = true;
  first.render();
  assert.equal(
    first.find("Image")?.source.uri,
    saved,
    "Pull-to-refresh keeps the same image on screen",
  );
  first.inventory.refreshing = false;
  await first.reload();
  assert.deepEqual(first.decoded, ["saved-tea"]);
  first.hooks.unmount();

  const again = screen("list", "tea", first.files);
  const request = deferred<{ attachments: MediaItem[] }>();
  again.media.queryTallyMedia = () => request.promise;
  await again.reload();
  assert.equal(
    again.find("Image")?.source.uri,
    saved,
    "A cold screen renders its disk copy before HTTP",
  );
  request.reject(new Error("Offline"));
  await again.reload();
  assert.equal(again.find("Image")?.source.uri, saved);
  assert.deepEqual(again.decoded, []);

  const online = screen("list", "tea", first.files);
  const replacement = photo("replacement");
  online.media.queryTallyMedia = async () => ({ attachments: [replacement] });
  await online.reload();
  const replaced = savedUri("tea", "replacement");
  assert.equal(online.find("Image")?.source.uri, replaced);
  assert.equal(online.files.has(saved), false);
  assert.deepEqual(online.decoded, ["replacement"]);
  online.media.queryTallyMedia = async () => {
    throw new online.media.MediaError(403);
  };
  online.notify(vault);
  await online.reload();
  assert.equal(online.find("Image"), undefined, "An explicit denial hides the photo");
  assert.equal(online.files.has(replaced), false, "An explicit denial evicts the scoped cache");
  online.hooks.unmount();
  again.hooks.unmount();

  const parallel = store();
  const lookup = parallel.lookup.productPhoto(vault, "tea", yes);
  await parallel.flush();
  const { item } = await lookup;
  const shared = await Promise.all([
    parallel.lookup.productPreview(vault, session, item, yes),
    parallel.lookup.productPreview(vault, session, item, yes),
  ]);
  assert.deepEqual(
    shared.map((draft: MediaDraft) => draft.uri),
    [saved, saved],
  );
  assert.deepEqual(parallel.decoded, ["saved-tea"], "Concurrent views share the download");
  assert.equal(parallel.cache.cachedProductPhoto("different-user", vault, "tea"), undefined);
  assert.equal(
    parallel.cache.cachedProductPhoto(session.accountId, "different-shop", "tea"),
    undefined,
  );
  const uploaded = savedUri("tea", "upload-confirmed");
  parallel.files.set(uploaded, 100);
  parallel.files.delete(saved);
  parallel.media.queryTallyMedia = async () => {
    throw new Error("Offline after upload");
  };
  const afterUpload = parallel.lookup.productPhoto(vault, "tea", yes);
  await parallel.flush();
  assert.equal((await afterUpload).uri, uploaded, "An acknowledged upload supersedes old metadata");
  parallel.cache.clearProductPhotoCache();
  assert.equal(parallel.files.size, 0, "Reset removes cached product photos");
}

async function editor() {
  const f = screen("editor");
  f.inventory.canManage = false;
  await f.reload();
  assert.equal(f.action(inventoryCopy.en.photo).disabled, true);
  f.action(inventoryCopy.en.gallery).onPress();
  assert.equal(f.captures.length, 0);
  f.inventory.canManage = true;
  f.render();
  f.action(inventoryCopy.en.gallery).onPress();
  await f.reload();
  assert.deepEqual(f.editor().draft, jpeg("pick-1"));
  f.action(inventoryCopy.en.camera).onPress();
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
  f.action(inventoryCopy.en.camera).onPress();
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
  switched.action(inventoryCopy.en.gallery).onPress();
  await switched.reload();
  switched.state.id = "rice";
  await switched.reload();
  assert.equal(switched.editor().draft, undefined);
  assert.ok(switched.disposed.includes(jpeg("pick-1").uri));
  assert.equal(switched.find("Image")?.source.uri, savedUri("rice", "saved-rice"));
  switched.access.account = "other";
  await switched.reload();
  assert.equal(switched.find("Image"), undefined);
  assert.ok(switched.files.has(savedUri("rice", "saved-rice")));
  switched.hooks.unmount();

  const e = screen("editor", "tea");
  const preview = e.media.previewTallyMedia;
  e.media.previewTallyMedia = async () => {
    throw new Error("Offline");
  };
  await e.reload();
  assert.equal(e.find("Image"), undefined);
  e.media.previewTallyMedia = preview;
  e.retry();
  await e.reload();
  const saved = savedUri("tea", "saved-tea");
  assert.equal(e.find("Image")?.source.uri, saved);
  e.action(inventoryCopy.en.gallery).onPress();
  await e.reload();
  assert.equal(e.find("Image")?.source.uri, jpeg("pick-1").uri);
  e.action(inventoryCopy.en.cancelPhoto).onPress();
  e.render();
  assert.equal(e.find("Image")?.source.uri, saved, "Discarding a draft preserves the saved photo");
  assert.deepEqual(e.removed, []);
  const { editText: words } = editWords("en");
  e.action(words("delete")).onPress();
  e.render();
  assert.equal(e.find("Dialog")?.visible, true);
  assert.equal(e.find("Dialog")!.title, words("askDeletePhoto"));
  assert.equal(e.find("Dialog")!.description, inventoryCopy.en.photoConfirm);
  assert.deepEqual(
    [e.find("Dialog")!.cancelLabel, e.find("Dialog")!.confirmLabel],
    [words("keep"), words("delete")],
  );
  e.find("Dialog")!.onCancel();
  e.render();
  assert.deepEqual(e.removed, []);
  e.action(words("delete")).onPress();
  e.render();
  e.media.queryTallyMedia = async () => ({ attachments: [] });
  e.find("Dialog")!.onConfirm();
  await settleUI();
  await e.reload();
  assert.deepEqual(e.removed, ["saved-tea"]);
  assert.equal(e.find("Image"), undefined);
  assert.equal(e.files.has(saved), false);
  e.hooks.unmount();

  const blocked = screen("editor", "tea");
  blocked.media.queuedTallyMedia = async () => [{ ...photo("pending"), local: "blocked" }];
  await blocked.reload();
  blocked.retry();
  await settleUI();
  assert.deepEqual(blocked.retried, ["pending"]);
  blocked.hooks.unmount();
}

async function tile() {
  const f = screen("editor", "tea");
  await f.reload();
  const choices = () => f.find("Choices")!;
  const choose = (label: string) => {
    choices()
      .actions.find((action: { label: string }) => action.label === label)!
      .onPress();
    f.render();
  };
  assert.equal(f.find("Image")?.source.uri, savedUri("tea", "saved-tea"));
  assert.equal(choices().visible, false);
  f.action(inventoryCopy.en.photo).onPress();
  f.render();
  assert.equal(choices().visible, true);
  choose(inventoryCopy.en.camera);
  await f.reload();
  assert.deepEqual(f.captures, [[true, 1, 768]]);
  assert.equal(f.find("Image")?.source.uri, jpeg("pick-1").uri);
  choose(inventoryCopy.en.cancelPhoto);
  assert.equal(f.find("Image")?.source.uri, savedUri("tea", "saved-tea"));
  const { editText: words } = editWords("en");
  choose(words("delete"));
  assert.equal(f.find("Dialog")?.visible, true, "deleting a saved photo asks first");
  assert.deepEqual(f.removed, []);
  f.hooks.unmount();
}

async function main() {
  await tile();
  await catalog();
  await thumbnails();
  await offlineCache();
  await editor();
  console.log(
    "PASS product photos: scoped batch lookup, private previews, offline drafts, camera, gallery, retry, removal and cleanup",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
