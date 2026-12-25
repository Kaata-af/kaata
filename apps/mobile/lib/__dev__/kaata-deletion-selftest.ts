// Deleting a kaata and restoring it within 30 days: the real list query, the
// real router and the real page, against synthetic in-memory SQLite.
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import * as deletion from "../kaata-deletion";
import { compileUI, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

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

const sqlite = {
  getAllAsync: async (sql: string, ...args: unknown[]) => store.prepare(sql).all(...args),
  getFirstAsync: async (sql: string, ...args: unknown[]) => store.prepare(sql).get(...args) ?? null,
  runAsync: async (sql: string, ...args: unknown[]) => store.prepare(sql).run(...args),
};
const db = compileUI("../db", {
  "./kaata-use": require("../kaata-use"),
  "./kaata-deletion": deletion,
  "expo-crypto": {},
  "expo-sqlite": {},
  "./db-tx": {
    isLimitedVault: () => false,
    getAccountIdSync: () => "me",
    getDb: async () => sqlite,
  },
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
}) as typeof import("../db");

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
  "./vault-api": {
    archiveVault: async (id: string) => void calls.push("request archive " + id),
    unarchiveVault: async (id: string) => {
      calls.push("request unarchive " + id);
      if (id === "refused") throw new Error("410");
    },
  },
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
  assert.deepEqual(calls.splice(0), ["request archive old", "request unarchive old"]);
  add.run("refused", "refused", now, 1, null);
  await assert.rejects(router.unarchiveVault("refused"));
  assert.ok((await listed()).includes("refused"), "a refused restore changes nothing here");
  store.prepare("DELETE FROM vaults WHERE id IN ('old','refused')").run();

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
    "../../lib/db-tx": {
      getActiveVaultIdSyncMaybe: () => "open",
      setActiveVaultId: async () => {},
    },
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
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
