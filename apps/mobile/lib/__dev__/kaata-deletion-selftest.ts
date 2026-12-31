// Deleting a kaata and restoring it within 30 days: the real list query, the
// real router, the real page and the kaata switcher, against synthetic in-memory
// SQLite.
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import * as deletion from "../kaata-deletion";
import { compileUI, deferred, flattenStyle, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const DAY = 86_400_000;
const now = Date.now();
const store = new Database(":memory:");
store.exec(`
  CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT);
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
let customReads = 0, batches = 0;
const sqlite = {
  getAllAsync: async (sql: string, ...args: unknown[]) => {
    if (sql.includes("FROM app_meta WHERE key IN")) customReads++;
    if (sql.includes("FROM vault_members_mirror") && sql.includes("vault_id IN")) batches++;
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
    "./projection/waiting": require("../projection/waiting"),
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
  store.prepare("INSERT INTO app_meta VALUES('vault_restore:open','downloading')").run();
  assert.equal((await db.listActiveVaults()).some((v) => v.id === "open"), false);
  store.prepare("DELETE FROM app_meta WHERE key='vault_restore:open'").run();
  assert.equal((await db.listActiveVaults()).some((v) => v.id === "open"), true);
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
  store.exec("DELETE FROM app_meta WHERE key LIKE 'vault_custom_role:%'");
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

// The switcher: the three dots and what they open, over the real rights, roles,
// router and queries. One window from start to end.
async function checkSwitcher() {
  const ui = uiHooks();
  const react = { ...ui.react, memo: (component: unknown) => component };
  const policy = compileUI("../vault-custom-role-policy", {
    "./db-tx": dbTx,
    "./vault-roles": require("../vault-roles"),
  });
  const roleReader = compileUI("../use-vault-role", {
    "expo-router": {},
    react,
    "react-native": {},
    "./db-tx": dbTx,
    "./effective-account": { resolveAccountIdCandidates: async (id: string | null) => [id] },
    "./keep-same": require("../keep-same"),
    "./ledger-events": {},
    "./projection/role-gate": { invalidateRoleGateCache() {} },
    "./tally-note-policy": {},
    "./vault-roles": require("../vault-roles"),
    "./vault-custom-role-policy": {},
  }) as typeof import("../use-vault-role");
  const rightsReader = compileUI(
    "../use-kaata-rights",
    {
      react,
      "./db": db,
      "./db-tx": dbTx,
      "./use-vault-role": roleReader,
      "./vault-custom-role-policy": policy,
      "./vault-roles": require("../vault-roles"),
    },
    { __DEV__: false },
  );
  type ToastPush = { message: string; kind: string; action?: { label: string; run: () => void } };
  const toasts: ToastPush[] = [];
  const said = () => toasts.splice(0).map((toast) => toast.message);
  const synced: string[] = [];
  const edited: string[] = [];
  const picked: string[] = [];
  let added = 0;
  // The kaata that was open each time Home was asked to read again.
  const reloads: (string | null)[] = [];
  const timers = new Map<number, () => void>();
  let timerId = 0;
  const runTimers = () => {
    const due = [...timers.values()];
    timers.clear();
    due.forEach((run) => run());
  };
  let clock = now;
  let binding = 1;
  let rtl = false;
  let screen = { width: 390, fontScale: 1 };
  // A window that stays until the busy phone has taken it away.
  let windowStays = false;
  const scrolls: number[] = [];
  const Picker = compileUI(
    "../../components/VaultPickerSheet",
    {
      react,
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
      "react-native": {
        AccessibilityInfo: { announceForAccessibility() {} },
        Animated: { View: "Animated.View" },
        Pressable: "Pressable",
        ScrollView: "ScrollView",
        StyleSheet: { create: (styles: object) => styles, hairlineWidth: 1, absoluteFill: {} },
        Text: "Text",
        View: "View",
        useWindowDimensions: () => screen,
      },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "./ProtectedModal": { ProtectedModal: "ProtectedModal" },
      "./ConfirmDialog": { DESTRUCTIVE_ARM_MS: 350 },
      "./LoadingIndicator": { LoadingIndicator: "LoadingIndicator" },
      "./SheetBackdrop": {
        SheetBackdrop: "SheetBackdrop",
        useSheetMotionPreference: () => false,
      },
      "./SheetHandle": { SheetHandle: "SheetHandle" },
      "./SheetSurface": { SheetSurface: "SheetSurface" },
      "./Toast": {
        useToast: () => ({
          push: (message: string, kind: string, action?: ToastPush["action"]) =>
            toasts.push({ message, kind, action }),
        }),
      },
      "../lib/use-overlay-animation": {
        useOverlayAnimation: (visible: boolean) => ({ rendered: visible || windowStays }),
      },
      "../lib/use-sheet-drag": {
        useSheetDrag: (_visible: boolean, _position: unknown, dismiss: () => void) => ({
          dismiss,
          scrollProps: { ref() {}, onScroll() {} },
        }),
      },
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
      "../lib/i18n": { t: says },
      "../lib/kaata-deletion": deletion,
      "../lib/sync": {
        syncOnce: async ({ vaultId }: { vaultId: string }) => {
          synced.push(vaultId);
          throw new Error("offline");
        },
      },
      "../lib/tokens": compileUI("../tokens", {
        "./fonts": {
          fonts: {},
          sansLineHeight: (_size: number, height: number) => height,
          monoLineHeight: (_size: number, height: number) => height,
        },
      }),
      "../lib/auth": { getSessionBindingVersion: () => binding },
      "../lib/use-kaata-rights": rightsReader,
      "../lib/vault-router": router,
    },
    {
      __DEV__: false,
      Date: { now: () => clock },
      setTimeout: (run: () => void) => {
        timers.set(++timerId, run);
        return timerId;
      },
      clearTimeout: (id: number) => timers.delete(id),
    },
  ).VaultPickerSheet as typeof import("../../components/VaultPickerSheet").VaultPickerSheet;
  const props = {
    visible: false,
    prepared: null as import("../use-kaata-rights").PreparedRights | null,
    activeVaultId: null as string | null,
    accountId: "me" as string | null,
    vaults: [] as Awaited<ReturnType<typeof db.listActiveVaults>>,
    deleted: [] as Awaited<ReturnType<typeof db.listRestorableVaults>>,
    onSelectVault: (id: string) => void picked.push(id),
    onAddVault: () => void added++,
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
  // Home has read its kaatas, and the switcher is still closed.
  const home = async () => {
    props.visible = false;
    ui.render();
    runTimers();
    props.vaults = await db.listActiveVaults();
    props.deleted = await db.listRestorableVaults();
    props.activeVaultId = openId;
    ui.render();
    await settle();
  };
  const show = () => {
    clock += 1000;
    props.visible = true;
    ui.render();
  };
  const open = async () => {
    await home();
    show();
  };
  // The rows as they are drawn, without the one part that has its own hooks.
  const drawn = (node: any): any[] =>
    Array.isArray(node)
      ? node.flatMap(drawn)
      : !node || typeof node !== "object"
        ? []
        : typeof node.type === "function" && node.type.name !== "Appear"
          ? drawn(node.type(node.props))
          : [node, ...drawn(node.props?.children)];
  const all = () => drawn(ui.tree);
  const button = (label: string) =>
    all().find((node) => node.type === "Pressable" && node.props.accessibilityLabel === label);
  const labels = () =>
    all()
      .filter((node) => node.type === "Pressable")
      .map((node) => node.props.accessibilityLabel);
  const shows = (words: string) =>
    all().some((node) => node.type === "Text" && node.props.children === words);
  const dots = (name: string) => button("menu.allKaatas.options " + name);
  // A press that starts now, as a finger does.
  const press = (label: string) => {
    const target = button(label);
    assert.ok(target, `no button ${label} in ${labels().join(" | ")}`);
    assert.ok(!target.props.disabled, label + " is off");
    target.props.onPressIn?.();
    target.props.onPress();
    ui.render();
  };
  const read = () => (clock += 1000);
  const EDIT = "person.sheet.edit";
  const DELETE = "vaultSettings.confirm.archive.cta";
  const RESTORE = "vaultArchived.restoreButton";
  const OPTIONS = "menu.allKaatas.options ";
  const HINT = "menu.allKaatas.deleteHint";
  const OWNER_ONLY = "menu.allKaatas.deleteOwnerOnly";
  const question = (name: string) => shows("vaultSettings.confirm.archive.titleNamed " + name);
  const oneWindow = () =>
    assert.equal(all().filter((node) => node.type === "ProtectedModal").length, 1);
  const menuOf = (name: string) =>
    labels().filter((label) => label === `${EDIT}, ${name}` || label === `${DELETE}, ${name}`);
  const ask = async (name: string) => {
    await open();
    press(OPTIONS + name);
    read();
    press(`${DELETE}, ${name}`);
    assert.ok(question(name));
    read();
  };

  const many = Array.from({length: 30}, (_, i) => "Manager" + i);
  books(...many);
  for (const id of many) roleIn(id, "manager");
  props.vaults = await db.listActiveVaults();
  const ids = props.vaults.map(v => v.id);
  const slowFirst = deferred<void>();
  gate = slowFirst.promise;
  batches = customReads = 0;
  props.prepared = rightsReader.prepareKaataRights(null, ids, "me");
  assert.equal(rightsReader.prepareKaataRights(props.prepared, ids, "me"), props.prepared);
  show();
  assert.equal(ui.tree, null, "No incomplete native window while the first rights read is running");
  await settleUI();
  gate = null;
  slowFirst.resolve();
  await settle();
  oneWindow();
  assert.equal(labels().filter(label => label?.startsWith(OPTIONS)).length, 30);
  assert.deepEqual([batches, customReads], [1, 1]);
  props.prepared = null;
  books("Open");
  kaata("expiring", 29.99);
  kaata("local", 31, false);
  await open();
  assert.ok(button(RESTORE + ", expiring"));
  const priorClock = clock;
  clock += DAY;
  runTimers();
  ui.render();
  assert.equal(button(RESTORE + ", expiring"), undefined);
  assert.ok(button(RESTORE + ", local"));
  clock = priorClock;

  // An owner edits and deletes, a manager edits, everybody else has no dots.
  // They are there in the first frame, without waiting for anything.
  books("Own", "Managed", "Staff", "Edited", "Viewed", "Limited");
  roleIn("Managed", "manager");
  roleIn("Staff", "manager");
  roles.set(
    "vault_custom_role:Staff:me",
    JSON.stringify({ id: "r", name: "Helper", base_role: "manager", permissions: [] }),
  );
  for (const [key, value] of roles) store.prepare("INSERT INTO app_meta VALUES(?,?)").run(key, value);
  roleIn("Edited", "editor");
  roleIn("Viewed", "viewer");
  limited = "Limited";
  await home();
  // Home adds the limited ones to the list itself.
  props.vaults = [...props.vaults, { ...props.vaults[0], id: "Limited", name: "Limited" }];
  await settle();
  gate = new Promise(() => {});
  show();
  oneWindow();
  assert.deepEqual(
    labels().filter((label) => label?.startsWith(OPTIONS)),
    [OPTIONS + "Managed", OPTIONS + "Own"],
    "the dots are part of the first frame, also while a new read hangs",
  );
  for (const name of ["Staff", "Edited", "Viewed", "Limited"])
    assert.ok(button(name + ", AFN"), name + " can still be opened");
  gate = null;
  limited = "";

  // One tap opens the row in place, in the same window, and one row at a time.
  await open();
  assert.deepEqual(menuOf("Own"), []);
  press(OPTIONS + "Own");
  oneWindow();
  assert.equal(props.visible, true, "the switcher stays");
  assert.deepEqual(menuOf("Own"), [`${EDIT}, Own`, `${DELETE}, Own`], "Edit first, Delete last");
  assert.equal(dots("Own")!.props.accessibilityState.expanded, true);
  press(OPTIONS + "Managed");
  assert.deepEqual(menuOf("Own"), []);
  assert.deepEqual(menuOf("Managed"), [`${EDIT}, Managed`]);
  assert.ok(button(`Managed, ${OWNER_ONLY}`), "a manager reads why Delete is missing");
  read();
  press(OPTIONS + "Managed");
  assert.deepEqual(menuOf("Managed"), [], "the same place closes it");

  // The second tap of a double tap does not close what the first one opened.
  press(OPTIONS + "Own");
  clock += 200;
  press(OPTIONS + "Own");
  assert.equal(menuOf("Own").length, 2);

  // Back closes the row, then the sheet. A tap on another kaata only closes too.
  const back = () => {
    all()
      .find((node) => node.type === "ProtectedModal")!
      .props.onRequestClose();
    ui.render();
  };
  back();
  assert.deepEqual([menuOf("Own").length, props.visible], [0, true]);
  press(OPTIONS + "Own");
  press("Managed, AFN");
  assert.deepEqual([menuOf("Own").length, props.visible], [0, true]);
  press(OPTIONS + "Own");
  all()
    .find((node) => node.type === "SheetBackdrop")!
    .props.onDismiss();
  ui.render();
  assert.equal(props.visible, false, "a tap outside closes the sheet at once");
  show();
  assert.deepEqual(menuOf("Own"), [], "it opens closed again");
  back();
  assert.equal(props.visible, false);
  assert.deepEqual([picked, edited, calls], [[], [], []]);

  // Every target is 44 or more, in both directions and on a narrow phone.
  for (rtl of [false, true])
    for (screen of [
      { width: 390, fontScale: 1 },
      { width: 320, fontScale: 1 },
      { width: 390, fontScale: 1.6 },
    ]) {
      await open();
      press(OPTIONS + "Own");
      const beside = all().find(
        (node) =>
          node.type === "View" &&
          nodes(node.props.children).some((n) => n.props.accessibilityLabel === OPTIONS + "Own") &&
          flattenStyle(node.props.style).flexDirection,
      )!;
      assert.equal(flattenStyle(beside.props.style).flexDirection, rtl ? "row-reverse" : "row");
      const below = screen.width < 360 * screen.fontScale;
      assert.equal(
        drawn(beside).some((n) => n.props.accessibilityLabel === `${DELETE}, Own`),
        !below,
      );
      for (const target of all().filter((node) => node.type === "Pressable")) {
        const style = flattenStyle(target.props.style({ pressed: false }));
        const name = target.props.accessibilityLabel;
        assert.equal(target.props.hitSlop, undefined, name);
        // The dots are as tall as their row.
        if (name.startsWith(OPTIONS)) assert.ok(style.width >= 44);
        else assert.ok(style.minHeight >= 44, name);
      }
      // Below the name, Delete stands where the dots were: the second tap waits.
      if (below) {
        press(`${DELETE}, Own`);
        assert.ok(!question("Own"));
      }
      read();
      press(`${DELETE}, Own`);
      assert.ok(question("Own"));
    }
  rtl = false;
  screen = { width: 390, fontScale: 1 };

  // A row that grows below the edge of a long list scrolls into view.
  await ask("Own");
  const list = () => all().find((node) => node.type === "ScrollView")!;
  list().props.ref({ scrollTo: ({ y }: { y: number }) => scrolls.push(y) });
  list().props.onLayout({ nativeEvent: { layout: { height: 400 } } });
  const asked = () =>
    all().find(
      (node) =>
        node.type === "View" &&
        node.props.onLayout &&
        nodes(node.props.children).some((n) => n.props.children === HINT),
    )!;
  asked().props.onLayout({ nativeEvent: { layout: { y: 100, height: 130 } } });
  assert.deepEqual(scrolls, []);
  asked().props.onLayout({ nativeEvent: { layout: { y: 360, height: 130 } } });
  assert.deepEqual(scrolls, [90]);

  // What leads out waits until the window is really gone, however long that takes,
  // and happens once. Until then a tap on the leaving sheet does nothing.
  await open();
  windowStays = true;
  const managed = button("Managed, AFN")!;
  managed.props.onPress();
  managed.props.onPress();
  ui.render();
  managed.props.onPress();
  runTimers();
  assert.deepEqual([picked, props.visible], [[], false], "the window still stands");
  windowStays = false;
  ui.render();
  assert.deepEqual(picked, []);
  runTimers();
  assert.deepEqual(picked, ["Managed"]);
  await open();
  press("Own, AFN");
  runTimers();
  assert.deepEqual([picked, props.visible], [["Managed"], false], "the open one only closes");
  await open();
  press("menu.allKaatas.add");
  runTimers();
  assert.equal(added, 1);
  await open();
  press(OPTIONS + "Managed");
  press(`${EDIT}, Managed`);
  runTimers();
  assert.deepEqual(edited, ["Managed"]);

  // Closed and opened again in one go: nothing of before is left or comes later.
  await open();
  press(OPTIONS + "Own");
  windowStays = true;
  props.onDismiss();
  ui.render();
  show();
  windowStays = false;
  ui.render();
  runTimers();
  oneWindow();
  assert.deepEqual(menuOf("Own"), []);
  assert.ok(dots("Own"), "the dots stay");
  press(OPTIONS + "Own");
  assert.equal(menuOf("Own").length, 2);
  assert.deepEqual([picked, edited, added], [["Managed"], ["Managed"], 1]);

  // Deleting asks once, by name, and says that it can come back.
  books("Bazaar", "Shop", "Depot");
  await ask("Shop");
  oneWindow();
  assert.ok(shows(HINT));
  assert.equal(dots("Shop"), undefined, "the question takes the whole row");
  const cancelled = button(DELETE)!.props.onPress;
  press("common.cancel");
  read();
  cancelled();
  await settle();
  assert.ok(!question("Shop"));
  assert.deepEqual([archivedAt("Shop"), calls, reloads, toasts], [null, [], [], []]);

  // The second tap of a double tap on Delete lands on the question's own Delete.
  press(OPTIONS + "Shop");
  read();
  press(`${DELETE}, Shop`);
  button(DELETE)!.props.onPressIn();
  clock += 500;
  button(DELETE)!.props.onPress();
  await settle();
  assert.ok(question("Shop"), "a press that began too early confirms nothing");
  assert.deepEqual(calls, []);

  const confirm = async () => {
    const yes = button(DELETE)!;
    yes.props.onPressIn();
    yes.props.onPress();
    yes.props.onPress();
    ui.render();
    assert.equal(button(DELETE)!.props.accessibilityState.busy, true, "it answers at once");
    assert.equal(button("common.cancel")!.props.disabled, true);
    await settle();
  };
  await confirm();
  assert.ok(archivedAt("Shop"));
  assert.equal(props.visible, false);
  assert.deepEqual([reloads, toasts], [[], []], "Home reads again once the window is gone");
  runTimers();
  assert.deepEqual(calls.splice(0), ["event Shop archived_at time"], "a second tap does nothing");
  assert.equal(openId, "Bazaar", "the open kaata stays open");
  assert.deepEqual(synced.splice(0), ["Shop"]);
  assert.deepEqual(reloads.splice(0), ["Bazaar"]);
  const undoOf = () => {
    const { action } = toasts.at(-1)!;
    assert.equal(action?.label, "common.undo");
    return action!.run;
  };
  let undo = undoOf();
  assert.deepEqual(said(), ["vaultSettings.archive.success"]);

  // Undo brings it back and leaves the open one alone.
  undo();
  await settle();
  assert.equal(archivedAt("Shop"), null);
  assert.equal(openId, "Bazaar");
  assert.deepEqual(said(), ["vaultArchived.restoredToast Shop"]);
  await ask("Shop");
  await confirm();
  runTimers();
  reloads.length = toasts.length = 0;

  // Deleting the open one: Home reads again when another is already open, and
  // Undo opens it again.
  await ask("Bazaar");
  await confirm();
  runTimers();
  assert.deepEqual(reloads.splice(0), ["Depot"]);
  undo = undoOf();
  assert.deepEqual(said(), ["vaultSettings.archive.successSwitched Bazaar Depot"]);
  undo();
  await settle();
  assert.equal(openId, "Bazaar");
  assert.equal(archivedAt("Bazaar"), null);
  reloads.length = toasts.length = 0;
  await ask("Bazaar");
  await confirm();
  runTimers();
  await ask("Depot");
  await confirm();
  runTimers();
  assert.deepEqual(reloads.splice(0), ["Depot", null], "no kaata is left");
  assert.equal(said().at(-1), "vaultSettings.archive.success");

  // Deleted ones stand under their own heading with Restore beside them.
  store.prepare("UPDATE vaults SET archived_at=? WHERE id='Shop'").run(now - 29.5 * DAY);
  await open();
  assert.ok(
    all().some(
      (node) =>
        node.props.accessibilityRole === "header" && node.props.children === "vaultArchived.title",
    ),
  );
  assert.ok(shows("vaultArchived.lastDay"));
  assert.ok(shows("vaultArchived.daysLeft 30"));
  assert.ok(!labels().some((label) => label?.startsWith(OPTIONS)));
  press(`${RESTORE}, Shop`);
  assert.equal(button(`${RESTORE}, Bazaar`)!.props.disabled, true, "one at a time");
  await settle();
  runTimers();
  assert.equal(archivedAt("Shop"), null);
  assert.equal(openId, "Shop", "with none open, the restored one opens");
  assert.deepEqual(said(), ["vaultArchived.restoredToast Shop"]);
  await open();
  press(`${RESTORE}, Bazaar`);
  await settle();
  runTimers();
  assert.equal(openId, "Shop");
  assert.deepEqual(reloads.splice(0), ["Shop", "Shop"]);
  toasts.length = synced.length = 0;

  // A refusal, or no connection for an old kaata, says so in the row, changes
  // nothing and can be tried again.
  answer = () => {
    throw new TypeError("Network request failed");
  };
  books("Offline", "Shop");
  await ask("Offline");
  await confirm();
  assert.deepEqual([archivedAt("Offline"), openId, props.visible], [null, "Offline", true]);
  assert.ok(question("Offline") && shows("vaultSettings.toast.archiveFailed"));
  assert.equal(button(DELETE)!.props.disabled, false);
  add.run("refused", "refused", now, 1, null);
  await open();
  assert.ok(!shows("vaultSettings.toast.archiveFailed"));
  press(`${RESTORE}, refused`);
  await settle();
  assert.ok(archivedAt("refused"));
  assert.ok(shows("vaultArchived.restoreFailed"));
  assert.deepEqual([reloads, synced, toasts], [[], [], []]);

  // Closed, or closed and opened again, before the answer: a message says it,
  // and the new sheet stays as the person has it.
  for (const again of [false, true]) {
    const slow = deferred<void>();
    answer = (() => slow.promise.then(() => Response.json({}, { status: 410 }))) as any;
    await ask("Offline");
    button(DELETE)!.props.onPress();
    await settle();
    props.onDismiss();
    ui.render();
    if (again) show();
    slow.resolve();
    await settle();
    assert.deepEqual(said(), ["vaultSettings.toast.archiveFailed"]);
    assert.equal(props.visible, again);
    assert.equal(archivedAt("Offline"), null);
  }

  books("Shop");
  kaata("Old", 1);
  await open();
  const priorRestore = button(RESTORE + ", Old")!.props.onPress;
  const waitRestore = deferred<void>();
  gate = waitRestore.promise;
  priorRestore();
  await settle();
  props.onDismiss();
  ui.render();
  show();
  gate = null;
  waitRestore.resolve();
  await settle();
  priorRestore();
  await settle();
  assert.ok(archivedAt("Old"), "A restore belongs to its original opening");
  assert.deepEqual(calls, []);

  for (const stop of ["close", "account", "session"]) {
    books("Shop", "Other");
    await ask("Shop");
    const held = deferred<void>();
    gate = held.promise;
    button(DELETE)!.props.onPress();
    await settle();
    button("Other, AFN")!.props.onPress();
    button("menu.allKaatas.add")!.props.onPress();
    assert.equal(props.visible, true);
    if (stop === "close") props.onDismiss();
    if (stop === "account") props.accountId = "other";
    if (stop === "session") binding++;
    ui.render();
    gate = null;
    held.resolve();
    await settle();
    assert.equal(archivedAt("Shop"), null, stop);
    assert.deepEqual(calls, []);
    props.accountId = "me";
  }
  books("Shop", "Other");
  await ask("Shop");
  await confirm();
  runTimers();
  const obsolete = undoOf();
  binding++;
  obsolete();
  await settle();
  assert.ok(archivedAt("Shop"), "Undo is bound to the session that issued it");
  toasts.length = synced.length = reloads.length = 0;

  // The remembered rights only draw the buttons. Whoever lost them meanwhile
  // deletes nothing and reads why, and the dots go.
  books("Shop");
  await ask("Shop");
  roleIn("Shop", "clerk");
  await confirm();
  assert.deepEqual([archivedAt("Shop"), calls, toasts], [null, [], []]);
  assert.ok(shows(OWNER_ONLY));
  assert.equal(dots("Shop"), undefined);
  roleIn("Shop", "owner");
  roleReader.invalidateVaultRoleCache("Shop");
  await settle();
  assert.ok(dots("Shop"), "a changed role shows while the sheet is open");
  // A read that fails keeps what was known, and never lets a delete through.
  unreadable = "Shop";
  await ask("Shop");
  await confirm();
  unreadable = "";
  assert.equal(archivedAt("Shop"), null);
  assert.ok(shows("vaultSettings.toast.archiveFailed"));

  // An answer that comes after the account has changed gives no rights, and an
  // open question goes away with the account.
  roleIn("Shop", "viewer", "other");
  await ask("Shop");
  const late = deferred<void>();
  gate = late.promise;
  roleReader.invalidateVaultRoleCache("Shop");
  await settle();
  gate = null;
  props.accountId = "other";
  ui.render();
  assert.ok(!question("Shop"));
  assert.equal(dots("Shop"), undefined);
  late.resolve();
  await settle();
  assert.ok(button("Shop, AFN"));
  assert.equal(dots("Shop"), undefined);
  assert.equal(archivedAt("Shop"), null);
  props.accountId = "me";
  books("Shop");
  await ask("Shop");
  const last = deferred<void>();
  gate = last.promise;
  button(DELETE)!.props.onPress();
  await settle();
  ui.unmount();
  gate = null;
  last.resolve();
  await settleUI();
  assert.deepEqual([calls, reloads, toasts, ui.lateWrites], [[], [], [], 0]);
  console.log(
    "PASS the switcher: one window, dots in the first frame, the question in its row, undo, double taps, quick reopening and refusals",
  );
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
      "RialSettings",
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
      "../../lib/members-store": { warmMembers: () => {} },
      "../../lib/home-scope": { customerScope: () => null },
      "../../lib/removed-people": { readRemovedList: async () => null },
      "../../lib/sync": { syncOnce: async () => {} },
      "../../lib/tokens": { icon: { row: 22 } },
      "../../lib/use-leave-kaata": { useLeaveKaata: () => ({ ask: () => {}, dialogs: null }) },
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
