// Deleting a kaata and restoring it within 30 days: the real list query, the
// real router, the real page and the switcher's three dots, against synthetic
// in-memory SQLite.
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import * as deletion from "../kaata-deletion";
import { compileUI, deferred, flattenStyle, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const DAY = 86_400_000;
const now = Date.now();
const store = new Database(":memory:");
store.exec(`
  CREATE TABLE vaults(id TEXT PRIMARY KEY,name TEXT,currency TEXT,archived_at INTEGER,updated_at INTEGER,
    registered_with_server_at INTEGER,vault_trust_anchor_pubkey TEXT);
  CREATE TABLE vault_members_mirror(vault_id TEXT,account_id TEXT,role TEXT,revoked_at INTEGER);
`);
const add = store.prepare("INSERT INTO vaults VALUES(?,?,'AFN',?,1,?,?)");
const member = store.prepare("INSERT INTO vault_members_mirror VALUES(?,?,?,NULL)");
const kaata = (id: string, deletedDaysAgo: number | null, uploaded = true, anchor = "anchor") =>
  add.run(
    id,
    id,
    deletedDaysAgo === null ? null : now - deletedDaysAgo * DAY,
    uploaded ? 1 : null,
    anchor,
  );
kaata("open", null);
kaata("today", 0);
kaata("last-day", 29.5);
kaata("erased", 31);
kaata("only-here", 200, false);
kaata("someone-elses", 1);
kaata("transferred-away", 1);
member.run("today", "me", "owner");
member.run("someone-elses", "me", "editor");
member.run("someone-elses", "boss", "owner");
member.run("transferred-away", "my-phone", "editor");

// The kaata whose role can't be read, and a read that waits.
let unreadable = "";
let gate: Promise<void> | null = null;
const sqlite = {
  getAllAsync: async (sql: string, ...args: unknown[]) => {
    if (unreadable && args[0] === unreadable) throw new Error("locked");
    const rows = store.prepare(sql).all(...args);
    await gate;
    return rows;
  },
  getFirstAsync: async (sql: string, ...args: unknown[]) => store.prepare(sql).get(...args) ?? null,
  runAsync: async (sql: string, ...args: unknown[]) => store.prepare(sql).run(...args),
};
let openId: string | null = "open";
let limited = "";
const roles = new Map<string, string>();
const dbTx = {
  isLimitedVault: (id: string) => id === limited,
  getAccountIdSync: () => "me",
  getDb: async () => sqlite,
  getAppMetaInTx: async (_db: unknown, key: string) => roles.get(key) ?? null,
  getActiveVaultId: async () => openId,
  getActiveVaultIdSyncMaybe: () => openId,
  setActiveVaultId: async (id: string) => {
    if (id === limited) throw new Error("limited_vault");
    openId = id;
  },
  clearActiveVaultId: async () => {
    openId = null;
  },
};
const db = compileUI(
  "../db",
  {
    "./kaata-use": require("../kaata-use"),
    "./kaata-deletion": deletion,
    "expo-crypto": {},
    "expo-sqlite": {},
    "./db-tx": dbTx,
    "./effective-account": { resolveAccountIdCandidates: async () => ["me", "my-phone"] },
    "./event-log": {},
    "./vault-initial-currencies": {},
    "./checkin-trigger": {},
    "./db-health": {},
    "./db-backup": {},
    "./shared-tab-bindings-migration": {},
    "./trust/account-id": {},
    "./phone": {},
    "./contacts-sync": {},
    "./uuid-v5": {},
    "./hlc": {},
    "./group-memberships": {},
    "./money-sql": require("../money-sql"),
    "./entry-date": require("../entry-date"),
    "./receipt-method": require("../receipt-method"),
    "./customer-note": require("../customer-note"),
    "./currency-scope": require("../currency-scope"),
    "./tabs/db": {},
    "./tabs/direction": require("../tabs/direction"),
    "./tabs/history": require("../tabs/history"),
    "./tabs/errors": {},
  },
  { __DEV__: false },
) as typeof import("../db");

// What the server answers next, for a kaata without a key.
let answer = () => Response.json({ status: "archived", vault_id: "old" });
const api = compileUI(
  "../vault-api",
  {
    "./api": { getBackendUrl: async () => "https://api.example" },
    "./auth": { getSessionJWT: async () => "token" },
    "./db": {},
    "./db-tx": {},
  },
  {
    fetch: async (url: string) => {
      calls.push("request " + url.split("/vaults/")[1]);
      return answer();
    },
  },
) as typeof import("../vault-api");

const calls: string[] = [];
const router = compileUI("../vault-router", {
  "./auth": {},
  "./db-tx": { getDb: async () => sqlite },
  "./effective-account": {},
  "./event-log": {
    appendVaultSettingSet: async (setting: {
      targetVaultId: string;
      key: string;
      value: string;
    }) => {
      calls.push(
        `event ${setting.targetVaultId} ${setting.key} ${setting.value === "" ? "none" : "time"}`,
      );
      const at = setting.value === "" ? null : Number(setting.value);
      store.prepare("UPDATE vaults SET archived_at=? WHERE id=?").run(at, setting.targetVaultId);
      return { event_id: "event" };
    },
  },
  "./vault-api": api,
  "./ownership-transfer-readiness": {},
}) as typeof import("../vault-router");

const listed = async () => (await db.listRestorableVaults()).map((row) => row.id);
const text = (node: any): string =>
  typeof node === "string"
    ? node
    : Array.isArray(node)
      ? node.map(text).join("")
      : node?.props
        ? text(node.props.children)
        : "";

async function main() {
  // Days count down, today included, and the server's cutoff is the same 30.
  const left = (passed: number) => deletion.restoreDaysLeft(now, now + passed);
  assert.deepEqual([left(0), left(DAY), left(30 * DAY - 1), left(30 * DAY)], [30, 29, 1, 0]);
  assert.equal(deletion.restoreDeadline(deletion.restorableSince(now)), now);

  // Newest first. What the server erased is gone, what only this phone has
  // stays, and other people's kaatas are not mine to restore.
  assert.deepEqual(await listed(), ["today", "last-day", "only-here"]);

  // Most kaatas sign the change, so every phone learns of it.
  assert.deepEqual(await router.unarchiveVault("today"), { kind: "local", eventId: "event" });
  assert.deepEqual(await listed(), ["last-day", "only-here"]);
  assert.equal((await router.archiveVaultRouted("today")).kind, "local");
  assert.deepEqual(calls.splice(0), [
    "event today archived_at none",
    "event today archived_at time",
  ]);

  // An old kaata without a key asks the server, then updates its own row.
  add.run("old", "old", null, 1, null);
  assert.equal((await router.archiveVaultRouted("old")).kind, "server");
  assert.ok((await listed()).includes("old"));
  assert.equal((await router.unarchiveVault("old")).kind, "server");
  assert.ok(!(await listed()).includes("old"));
  assert.deepEqual(calls.splice(0), ["request old/archive", "request old/unarchive"]);

  // The server did it, but its answer got lost. Asking again says so.
  const refuse = (error_code: string) => () => Response.json({ error_code }, { status: 409 });
  answer = refuse("already_archived");
  await router.archiveVaultRouted("old");
  assert.ok((await listed()).includes("old"));
  answer = refuse("not_archived");
  await router.unarchiveVault("old");
  assert.ok(!(await listed()).includes("old"));

  // Anything else changes nothing here: it was refused, other owners have to
  // agree first, or a hotel's sign-in page answered.
  for (const no of [
    () => Response.json({ error: "gone" }, { status: 410 }),
    refuse("last_owner"),
    () => Response.json({ status: "pending" }, { status: 202 }),
    () => new Response("<html>Sign in</html>", { headers: { "Content-Type": "text/html" } }),
  ]) {
    answer = no;
    await assert.rejects(router.archiveVaultRouted("old"));
    assert.ok(!(await listed()).includes("old"));
    store.prepare("UPDATE vaults SET archived_at=? WHERE id='old'").run(now);
    await assert.rejects(router.unarchiveVault("old"));
    assert.ok((await listed()).includes("old"));
    store.prepare("UPDATE vaults SET archived_at=NULL WHERE id='old'").run();
  }
  calls.length = 0;
  store.prepare("DELETE FROM vaults WHERE id='old'").run();

  // The page shows the days left and restores the row that was tapped.
  const ui = uiHooks();
  const toasts: string[] = [];
  const t = (key: string, vars: object = {}) => [key, ...Object.values(vars)].join(" ");
  const screen = compileUI("../../app/vault/archived", {
    react: ui.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "expo-router": { useRouter: () => ({ back() {} }) },
    "react-native": {
      FlatList: "FlatList",
      StyleSheet: { create: (styles: object) => styles, hairlineWidth: 1 },
      Text: "Text",
      View: "View",
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../../components/Button": { Button: "Button" },
    "../../components/EmptyState": { EmptyState: "EmptyState" },
    "../../components/SettingsScreen": { ScreenHeader: "ScreenHeader" },
    "../../components/Toast": {
      useToast: () => ({ push: (message: string) => toasts.push(message) }),
    },
    "../../lib/colors": require("../colors"),
    "../../lib/db": db,
    "../../lib/db-tx": dbTx,
    "../../lib/design-tokens": { SETTINGS_ROW_MIN_HEIGHT: 48, SETTINGS_ROW_PADDING_X: 16 },
    "../../lib/direction": { rowDir: () => null, textDir: () => null, useIsRTL: () => false },
    "../../lib/fonts": { fonts: {} },
    "../../lib/i18n": { t },
    "../../lib/kaata-deletion": deletion,
    "../../lib/tokens": { icon: { row: 20 } },
    "../../lib/vault-router": router,
  }).default;
  const settle = async () => {
    await settleUI();
    ui.render();
  };
  ui.render(() => screen());
  await settle();
  const list = () => nodes(ui.tree).find((node) => node.type === "FlatList")!;
  const row = (id: string) => {
    const item = list().props.data.find((entry: { id: string }) => entry.id === id);
    const element = list().props.renderItem({ item });
    return element.type(element.props);
  };
  assert.equal(text(row("today")), "today" + "vaultArchived.daysLeft 30");
  assert.equal(text(row("last-day")), "last-day" + "vaultArchived.lastDay");
  assert.equal(text(row("only-here")), "only-here" + "vaultArchived.onlyHere");
  nodes(row("last-day"))
    .find((node) => node.type === "Button")!
    .props.onPress();
  await settle();
  assert.deepEqual(toasts, ["vaultArchived.restoredToast last-day"]);
  assert.deepEqual(
    list().props.data.map((entry: { id: string }) => entry.id),
    ["today", "only-here"],
  );
  console.log("PASS deleted kaatas: 30 days, owner only, restore for every kind, and the page");
  await checkSwitcher();
  await checkSettings();
}

const says = (key: string, vars: object = {}) => [key, ...Object.values(vars)].join(" ");
const books = (...ids: string[]) => {
  store.exec("DELETE FROM vaults; DELETE FROM vault_members_mirror");
  roles.clear();
  calls.length = 0;
  openId = ids[0] ?? null;
  for (const id of ids) {
    kaata(id, null, true, id === "Offline" ? (null as unknown as string) : "anchor");
    member.run(id, "me", "owner");
  }
};
const roleIn = (id: string, role: string, account = "me") => {
  store
    .prepare("DELETE FROM vault_members_mirror WHERE vault_id=? AND account_id=?")
    .run(id, account);
  member.run(id, account, role);
};
const archivedAt = (id: string) =>
  (store.prepare("SELECT archived_at at FROM vaults WHERE id=?").get(id) as { at: number | null })
    .at;

// The three dots beside every kaata, over the real roles, router and queries.
async function checkSwitcher() {
  const ui = uiHooks();
  const roleReader = compileUI("../use-vault-role", {
    "expo-router": {},
    react: ui.react,
    "react-native": {},
    "./db-tx": dbTx,
    "./effective-account": { resolveAccountIdCandidates: async (id: string | null) => [id] },
    "./ledger-events": {},
    "./projection/role-gate": {},
    "./tally-note-policy": {},
    "./vault-roles": require("../vault-roles"),
    "./vault-custom-role-policy": {},
  }) as typeof import("../use-vault-role");
  const toasts: string[] = [];
  const synced: string[] = [];
  const edited: string[] = [];
  const picked: string[] = [];
  // The kaata that was open each time Home was asked to read again.
  const reloads: (string | null)[] = [];
  let timers: (() => void)[] = [];
  let rtl = false;
  const Picker = compileUI(
    "../../components/VaultPickerSheet",
    {
      react: ui.react,
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
      "react-native": {
        Animated: { View: "Animated.View" },
        Pressable: "Pressable",
        ScrollView: "ScrollView",
        StyleSheet: { create: (styles: object) => styles, hairlineWidth: 1, absoluteFill: {} },
        Text: "Text",
        View: "View",
      },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "./ProtectedModal": { ProtectedModal: "ProtectedModal" },
      "./BottomSheet": { BottomSheet: "BottomSheet" },
      "./ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
      "./SheetBackdrop": { SheetBackdrop: "SheetBackdrop" },
      "./SheetHandle": { SheetHandle: "SheetHandle" },
      "./SheetSurface": { SheetSurface: "SheetSurface" },
      "./Toast": { useToast: () => ({ push: (text: string) => toasts.push(text) }) },
      "../lib/use-overlay-animation": {
        useOverlayAnimation: (visible: boolean) => ({ rendered: visible }),
      },
      "../lib/use-sheet-drag": { useSheetDrag: () => ({}) },
      "../lib/colors": require("../colors"),
      "../lib/currency": { getCurrencyLabel: (code: string) => code },
      "../lib/db": db,
      "../lib/db-tx": dbTx,
      "../lib/direction": {
        bidiIsolate: (name: string) => name,
        rowDir: (right: boolean) => ({ flexDirection: right ? "row-reverse" : "row" }),
        textDir: () => null,
        trackingSafe: () => null,
        useIsRTL: () => rtl,
      },
      "../lib/fonts": { fonts: {} },
      "../lib/i18n": { t: says },
      "../lib/kaata-deletion": deletion,
      "../lib/sync": {
        syncOnce: async ({ vaultId }: { vaultId: string }) => {
          synced.push(vaultId);
          throw new Error("offline");
        },
      },
      "../lib/tokens": { icon: { row: 22 }, radius: {}, ROW_MIN: 52 },
      "../lib/use-vault-role": roleReader,
      "../lib/vault-custom-role-policy": compileUI("../vault-custom-role-policy", {
        "./db-tx": dbTx,
        "./vault-roles": require("../vault-roles"),
      }),
      "../lib/vault-roles": require("../vault-roles"),
      "../lib/vault-router": router,
    },
    {
      __DEV__: false,
      setTimeout: (run: () => void, ms: number) => {
        assert.equal(ms, 220, "the next sheet waits until this one has closed");
        return timers.push(run);
      },
      clearTimeout: () => {
        timers = [];
      },
    },
  ).VaultPickerSheet as typeof import("../../components/VaultPickerSheet").VaultPickerSheet;
  const props = {
    visible: false,
    activeVaultId: null as string | null,
    accountId: "me" as string | null,
    vaults: [] as Awaited<ReturnType<typeof db.listActiveVaults>>,
    deleted: [] as Awaited<ReturnType<typeof db.listRestorableVaults>>,
    onSelectVault: (id: string) => void picked.push(id),
    onAddVault() {},
    onEdit: (id: string) => void edited.push(id),
    onChanged: () => void reloads.push(openId),
    onDismiss: () => {
      props.visible = false;
    },
  };
  ui.render(() => Picker(props) as any);
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await settleUI();
      ui.render();
    }
  };
  const open = async () => {
    props.visible = false;
    ui.render();
    props.vaults = await db.listActiveVaults();
    props.deleted = await db.listRestorableVaults();
    props.activeVaultId = openId;
    props.visible = true;
    ui.render();
    await settle();
  };
  const rows = () =>
    nodes(ui.tree)
      .filter((node) => typeof node.type === "function")
      .map((node) => node.type(node.props));
  const button = (label: string) =>
    rows()
      .flatMap(nodes)
      .find((node) => node.type === "Pressable" && node.props.accessibilityLabel === label);
  const dots = (name: string) => button("menu.allKaatas.options " + name);
  const only = (type: string) => nodes(ui.tree).find((node) => node.type === type)!.props;
  const menu = async (name: string) => {
    only("BottomSheet").onDismiss();
    await open();
    dots(name)!.props.onPress();
    ui.render();
    assert.equal(props.visible, false);
    assert.equal(only("BottomSheet").visible, false, "the menu waits for the switcher to close");
    timers.splice(0).forEach((run) => run());
    ui.render();
    assert.equal(only("BottomSheet").visible, true);
    assert.equal(only("BottomSheet").title, name);
    return only("BottomSheet").actions.map((action: { label: string }) => action.label);
  };
  const choose = async (label: string) => {
    const { actions, onDismiss } = only("BottomSheet");
    onDismiss();
    actions.find((action: { label: string }) => action.label === label).onPress();
    await settle();
    assert.equal(only("BottomSheet").visible, false);
  };
  const EDIT = "person.sheet.edit";
  const DELETE = "vaultSettings.confirm.archive.cta";
  const RESTORE = "vaultArchived.restoreButton";

  // An owner edits and deletes, a manager edits, everybody else has no dots.
  books("Own", "Managed", "Staff", "Edited", "Viewed", "Limited", "Broken");
  roleIn("Managed", "manager");
  roleIn("Staff", "manager");
  roles.set(
    "vault_custom_role:Staff:me",
    JSON.stringify({ id: "r", name: "Helper", base_role: "manager", permissions: [] }),
  );
  roleIn("Edited", "editor");
  roleIn("Viewed", "viewer");
  limited = "Limited";
  unreadable = "Broken";
  assert.deepEqual(await menu("Own"), [EDIT, DELETE]);
  assert.deepEqual(await menu("Managed"), [EDIT]);
  await open();
  for (const name of ["Staff", "Edited", "Viewed", "Broken"]) {
    assert.ok(button(name + ", AFN"), name + " can still be opened");
    assert.equal(dots(name), undefined, name);
  }
  // Home adds the limited ones to the list itself.
  props.vaults = [...props.vaults, { ...props.vaults[0], id: "Limited", name: "Limited" }];
  await settle();
  assert.ok(button("Limited, AFN"));
  assert.equal(dots("Limited"), undefined);
  unreadable = limited = "";

  // The dots are their own button: 44 or wider, on the far side of the row, and
  // a tap on them opens nothing else.
  for (rtl of [false, true]) {
    await open();
    const row = rows().find((node) =>
      nodes(node).some((n) => n.props.accessibilityLabel === "menu.allKaatas.options Own"),
    )!;
    assert.equal(flattenStyle(row.props.style).flexDirection, rtl ? "row-reverse" : "row");
    const buttons = nodes(row).filter((node) => node.type === "Pressable");
    assert.equal(buttons.length, 2);
    assert.equal(buttons[1].props.accessibilityRole, "button");
    assert.equal(buttons[1].props.hitSlop, undefined);
    assert.ok(flattenStyle(buttons[1].props.style({ pressed: false })).width >= 44);
  }
  rtl = false;
  assert.deepEqual(picked, []);
  button("Managed, AFN")!.props.onPress();
  timers.splice(0).forEach((run) => run());
  assert.deepEqual(picked, ["Managed"]);

  // Edit is Home's to do. Deleting asks first, by name.
  await menu("Managed");
  await choose(EDIT);
  assert.deepEqual(edited, ["Managed"]);
  books("Bazaar", "Shop", "Depot");
  await menu("Shop");
  await choose(DELETE);
  assert.equal(only("ConfirmDialog").visible, true);
  assert.equal(only("ConfirmDialog").title, "vaultSettings.confirm.archive.titleNamed Shop");
  assert.equal(only("ConfirmDialog").destructive, true);
  only("ConfirmDialog").onCancel();
  await settle();
  assert.deepEqual([archivedAt("Shop"), calls, reloads, toasts], [null, [], [], []]);

  const confirm = async () => {
    only("ConfirmDialog").onConfirm();
    await settle();
    // It still takes taps while it fades out.
    assert.equal(only("ConfirmDialog").visible, false);
    only("ConfirmDialog").onConfirm();
    await settle();
  };
  await menu("Shop");
  await choose(DELETE);
  await confirm();
  assert.ok(archivedAt("Shop"));
  assert.deepEqual(calls.splice(0), ["event Shop archived_at time"], "a second tap does nothing");
  assert.equal(openId, "Bazaar", "the open kaata stays open");
  assert.deepEqual(synced.splice(0), ["Shop"]);
  assert.deepEqual(reloads.splice(0), ["Bazaar"]);
  assert.deepEqual(toasts.splice(0), ["vaultSettings.archive.success"]);

  // Deleting the open one: Home reads again when another is already open.
  await menu("Bazaar");
  await choose(DELETE);
  await confirm();
  assert.deepEqual(reloads.splice(0), ["Depot"]);
  assert.deepEqual(toasts.splice(0), ["vaultSettings.archive.successSwitched Bazaar Depot"]);
  await menu("Depot");
  await choose(DELETE);
  await confirm();
  assert.deepEqual(reloads.splice(0), [null], "no kaata is left");
  assert.deepEqual(toasts.splice(0), ["vaultSettings.archive.success"]);

  // Deleted ones stand under their own heading and come back from there.
  store.prepare("UPDATE vaults SET archived_at=? WHERE id='Shop'").run(now - 29.5 * DAY);
  await open();
  assert.ok(
    nodes(ui.tree).some(
      (node) =>
        node.props.accessibilityRole === "header" && node.props.children === "vaultArchived.title",
    ),
  );
  assert.ok(button("Shop, vaultArchived.lastDay"));
  assert.ok(button("Bazaar, vaultArchived.daysLeft 30"));
  assert.deepEqual(await menu("Shop"), [RESTORE]);
  await choose(RESTORE);
  assert.equal(archivedAt("Shop"), null);
  assert.equal(openId, "Shop", "with none open, the restored one opens");
  assert.deepEqual(toasts.splice(0), ["vaultArchived.restoredToast Shop"]);
  await menu("Bazaar");
  await choose(RESTORE);
  assert.equal(openId, "Shop");
  assert.deepEqual(reloads.splice(0), ["Shop", "Shop"]);
  toasts.length = synced.length = 0;

  // A refusal, or no connection for an old kaata, says so and changes nothing.
  answer = () => {
    throw new TypeError("Network request failed");
  };
  books("Offline", "Shop");
  await menu("Offline");
  await choose(DELETE);
  await confirm();
  assert.deepEqual([archivedAt("Offline"), openId], [null, "Offline"]);
  assert.deepEqual(toasts.splice(0), ["vaultSettings.toast.archiveFailed"]);
  add.run("refused", "refused", now, 1, null);
  await menu("refused");
  await choose(RESTORE);
  assert.ok(archivedAt("refused"));
  assert.deepEqual(toasts.splice(0), ["vaultArchived.restoreFailed"]);
  assert.deepEqual([reloads, synced], [[], []]);

  // An answer that comes after the account has changed gives no rights, and an
  // open question goes away with the account.
  books("Shop");
  roleIn("Shop", "viewer", "other");
  const late = deferred<void>();
  props.vaults = await db.listActiveVaults();
  props.deleted = [];
  gate = late.promise;
  props.visible = true;
  ui.render();
  await settle();
  gate = null;
  props.accountId = "other";
  ui.render();
  await settle();
  late.resolve();
  await settle();
  assert.ok(button("Shop, AFN"));
  assert.equal(dots("Shop"), undefined);
  props.accountId = "me";
  await menu("Shop");
  await choose(DELETE);
  props.accountId = "other";
  ui.render();
  assert.equal(only("ConfirmDialog").visible, false);
  assert.equal(archivedAt("Shop"), null);
  console.log("PASS the switcher's three dots: rights, edit, delete, restore and their failures");
}

// Deleting the open kaata on its settings page lands on one that can be opened,
// even when a limited one was used last.
async function checkSettings() {
  books("Open", "Older", "Recent", "Newest");
  ["Older", "Recent", "Newest"].forEach((id, i) =>
    store.prepare("UPDATE vaults SET updated_at=? WHERE id=?").run(i + 2, id),
  );
  limited = "Newest";
  const ui = uiHooks();
  const toasts: string[] = [];
  const routes: string[] = [];
  const mocks: Record<string, unknown> = Object.fromEntries(
    [
      "BillMessageEditor",
      "Button",
      "ConfirmDialog",
      "CustomerBillLanguages",
      "EnabledCurrenciesSheet",
      "ExportSheet",
      "FormField",
      "OptionSheet",
      "ScreenLoading",
    ].map((name) => [`../../components/${name}`, { [name]: name }]),
  );
  const actions = {
    back() {},
    push() {},
    replace: (path: string) => routes.push(path),
  };
  const Screen = compileUI(
    "../../app/vault/settings",
    {
      ...mocks,
      react: ui.react,
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
      "react-native": {
        KeyboardAvoidingView: "KeyboardAvoidingView",
        Platform: { OS: "android" },
        Pressable: "Pressable",
        ScrollView: "ScrollView",
        StyleSheet: { create: (styles: object) => styles },
        Switch: "Switch",
        Text: "Text",
        View: "View",
      },
      "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "expo-router": {
        useFocusEffect: (effect: () => void) => ui.react.useEffect(effect, []),
        useLocalSearchParams: () => ({}),
        useRouter: () => actions,
      },
      "../../components/SettingsScreen": {
        EmptyHint: "EmptyHint",
        NavRow: "NavRow",
        ScreenHeader: "ScreenHeader",
        SectionGap: "SectionGap",
        SectionHeader: "SectionHeader",
      },
      "../../components/Toast": {
        queuePendingToast: (message: string) => toasts.push(message),
        useToast: () => ({ push: (message: string) => toasts.push(message) }),
      },
      "../../constants/env": { SOLO_STORE_MODE: true },
      "../../lib/auth": { captureCurrentSession: async () => ({ accountId: "me" }) },
      "../../lib/bill-link-settings": {
        getBillLinksEnabled: async () => true,
        getBillPreferences: async () => null,
      },
      "../../lib/colors": require("../colors"),
      "../../lib/credit-policy": {},
      "../../lib/currency": {
        CURRENCIES: [],
        currencyNeedsPrecisionHint: () => false,
        getCurrencyLabel: (code: string) => code,
        getCurrencyName: (code: string) => code,
        getDefaultEntryCurrency: async () => "AFN",
        getEnabledCurrencies: async () => ["AFN"],
      },
      "../../lib/db": { ...db, countArchivedPeople: async () => 0, getAppMeta: async () => "me" },
      "../../lib/db-tx": dbTx,
      "../../lib/design-tokens": require("../design-tokens"),
      "../../lib/direction": {
        bidiIsolate: (value: string) => value,
        rowDir: () => null,
        textDir: () => null,
        useIsRTL: () => false,
      },
      "../../lib/effective-account": {},
      "../../lib/export": {},
      "../../lib/export-feedback": {},
      "../../lib/fonts": { fonts: {} },
      "../../lib/i18n": { getLocale: () => "en", t: says },
      "../../lib/sync": { syncOnce: async () => {} },
      "../../lib/tokens": { icon: { row: 22 } },
      "../../lib/use-vault-role": { useVaultPermission: () => true, useVaultRole: () => "owner" },
      "../../lib/vault-router": router,
    },
    { __DEV__: false },
  ).default;
  ui.render(() => Screen());
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await settleUI();
      ui.render();
    }
  };
  await settle();
  nodes(ui.tree)
    .find((node) => node.type === "ConfirmDialog" && /archive\.title/.test(node.props.title))!
    .props.onConfirm();
  await settle();
  assert.ok(archivedAt("Open"));
  assert.equal(openId, "Recent");
  assert.deepEqual(toasts, ["vaultSettings.archive.successSwitched Open Recent"]);
  assert.deepEqual(routes, ["/"]);
  console.log("PASS deleting the open kaata lands on the last used one that can be opened");
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
