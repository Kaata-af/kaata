// One real SQLite file across six released migration chains and today's boot.
// Only native services and HTTP are replaced. No checkout or production data.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { transformSync } from "esbuild";
import { database, databaseErrors, keychain, lib, phone, signIn, startApp } from "./headless-phone";
import type { WireEntry } from "../tabs/types";

const versions = [
  ["8937cd52", "2.3.0", 50],
  ["d6153bdb", "2.3.6", 55],
  ["08fd8f44", "3.0.1", 64],
  ["db0bfcb3", "3.1.1", 68],
  ["9c37abbf", "3.2.0", 72],
  ["fbc0f0c7", "3.2.1", 72],
] as const;
const account = "11111111-1111-4111-8111-111111111111";
const jwtKey = "kaata.session.jwt";
const [, , dir, revision] = process.argv;
const scalar = (sql: string) => database.prepare(sql).pluck().get();
const rows = () =>
  database.prepare("SELECT kind,status,amount_minor FROM tab_entries ORDER BY seq").raw().all();
const original = [
  ["opening", "recorded", 12345],
  ["entry", "recorded", 2222],
];

async function historicalBoot() {
  const [commit, version, through] = versions.find(([id]) => id === revision)!;
  const source = (name: string) =>
    execFileSync("git", ["show", commit + ":apps/mobile/" + name], {
      cwd: __dirname,
      encoding: "utf8",
      maxBuffer: 2_000_000,
    });
  assert.equal(JSON.parse(source("app.json")).expo.version, version);
  // Run the actual initDb and migration helpers at that revision, resolving
  // their imports through the same SQLite/native adapter as headless-phone.
  const compile = require.extensions[".ts"]!;
  require.extensions[".ts"] = (module, file) => {
    const name = path.relative(path.resolve(__dirname, "../.."), file).replaceAll("\\", "/");
    if (
      !/^lib\/(db|db-tx|event-log|shared-tab-bindings-migration|customer-reminders|hawala-recovery)\.ts$/.test(
        name,
      )
    )
      return compile(module, file);
    const { code } = transformSync(source(name), {
      loader: "ts",
      format: "cjs",
      target: "node22",
      supported: { "dynamic-import": false },
    });
    (module as any)._compile(code, file);
  };
  phone.dir = dir;
  const tx = lib("db-tx");
  const db = lib("db");
  const installId = await lib("install-id").ensureInstallId();
  tx.setInstallIdCache(installId);
  await db.initDb({ installId });
  assert.equal(
    scalar("SELECT max(CAST(substr(name,1,3) AS INTEGER)) FROM schema_migrations"),
    through,
  );
  if (version.startsWith("3.")) {
    const markers = database.prepare("SELECT name FROM schema_migrations").pluck().all();
    assert.equal(await lib("db-schema").missingSchemaObject(await tx.getDb(), markers), undefined, version);
  }
  if (version === "2.3.0") {
    await tx.primeActiveVaultId();
    await signIn(account, installId);
    await db.createSelfProfile("Owner", "Shop", null, "AFN", ["AFN"]);
    tx.setLocalSelfUserIdCache((await db.getLocalSelf()).user_id);
    for (const name of ["Shared", "Private"])
      assert.equal((await db.createPerson(name, null, null)).ok, true);
    const vault = tx.getActiveVaultIdSync();
    const relationship = scalar(
      "SELECT r.id FROM relationships r JOIN users u ON u.id=r.user_b_id WHERE u.display_name='Shared'",
    );
    const tab = randomUUID();
    const ms = Date.now() - 60000;
    database
      .prepare(
        `INSERT INTO tab_links(tab_id,vault_id,relationship_id,role,currency,
      recording_mode,recording_mode_known,other_joined_at,unjoined_invitation,linked_at,last_synced_at,rev)
      VALUES (?,?,?,'a','AFN','notify_one_way',1,?,0,?,?,2)`,
      )
      .run(tab, vault, relationship, ms, ms, ms);
    for (const [index, [kind, status, minor]] of original.entries()) {
      database
        .prepare(
          `INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,
        kind,occurred_at,created_at,status,author_account_id) VALUES (?,?,?,?,'a','a_to_b',?,?,?,?,?,?)`,
        )
        .run(
          randomUUID(),
          tab,
          index + 1,
          index + 1,
          minor,
          kind,
          ms + index,
          ms + index,
          status,
          account,
        );
    }
  }
  assert.deepEqual(rows(), original);
  assert.equal(scalar("SELECT recording_mode FROM tab_links"), "notify_one_way");
  console.log(version, "through", through);
}

async function currentBoot() {
  const { installId } = await startApp(dir);
  assert.deepEqual(rows(), original);
  const db = lib("db");
  const tx = lib("db-tx");
  const auth = lib("auth") as typeof import("../auth");
  const access = lib("tabs/write-access") as typeof import("../tabs/write-access");
  const link = lib("tabs/link") as typeof import("../tabs/link");
  const sync = lib("tabs/sync") as typeof import("../tabs/sync");
  const vault = tx.getActiveVaultIdSync();
  const shared = scalar("SELECT id FROM users WHERE display_name='Shared'") as string;
  const other = scalar("SELECT id FROM users WHERE display_name='Private'") as string;
  assert.equal((await db.getPerson(shared, "AFN")).customer_number, null);
  assert.equal((await db.getPerson(other, "AFN")).customer_number, null);
  const current = () => lib("tabs/db").getTabLinkForPerson(shared, "AFN");
  const book = await current();
  assert.equal(book.group_id, null);
  assert.equal(book.recording_mode_known, 1);
  const check = () => access.readSharedWriteAccess(book);
  const roles = lib("use-vault-role") as typeof import("../use-vault-role");
  const peek = () => access.peekSharedWriteAccess(book);
  const compare = async (...args: Parameters<typeof access.readSharedWriteAccess>) => {
    const result = await access.readSharedWriteAccess(...args);
    assert.deepEqual(access.peekSharedWriteAccess(...args), result);
    return result;
  };
  const balance = async () => (await db.getPerson(shared, "AFN")).balance;
  roles.invalidateVaultRoleCache(vault);
  assert.equal(peek(), null, "cold role cannot default to owner");
  assert.deepEqual(access.peekSharedWriteAccess({ ...book, closed_at: 1 }), {
    can: false,
    reason: "closed",
  });
  assert.deepEqual(await compare(book), { can: true });
  roles.invalidateVaultRoleCache(vault);
  assert.equal(peek(), null);
  await roles.readVaultRoles([vault], account);
  assert.deepEqual(peek(), { can: true }, "a batch read also warms the first frame");
  tx.setAccountIdCache(randomUUID());
  assert.deepEqual(peek(), { can: false, reason: "scope_changed" });
  assert.deepEqual(await compare(book), { can: false, reason: "scope_changed" });
  tx.setAccountIdCache(account);
  assert.deepEqual(await compare({ ...book, vault_id: randomUUID() }), {
    can: false,
    reason: "scope_changed",
  });
  assert.equal(await balance(), 145.67);
  const entries: WireEntry[] = database
    .prepare(
      `SELECT id,kind,seq,rev,created_by,direction,
    author_account_id,status,occurred_at AS occurred_at_ms,created_at AS created_at_ms,note,
    dispute_reason,voids_entry_id,voided_by_entry_id,status_at AS status_at_ms FROM tab_entries ORDER BY seq`,
    )
    .all()
    .map((row: any, i) => ({ ...row, amount: i ? "22.22" : "123.45" }));
  const [opening, recorded] = entries;
  const replacement = (entry: WireEntry) => ({
    amount: "33.33",
    direction: "a_to_b" as const,
    note: null,
    occurred_at_ms: entry.occurred_at_ms,
  });
  const correction = (entry: WireEntry) =>
    link.requestCorrection(book, entry.id, entry.rev, replacement(entry));
  const replace = (entry: WireEntry) =>
    link.replaceTallyDirect(book, entry.id, entry.rev, replacement(entry));
  const remove = (entry: WireEntry) => link.removeTallyDirect(book, entry.id, entry.rev);
  const count = () => scalar("SELECT count(*) FROM tab_outbox");
  const denied = (reason: string) => ({ can: false, reason });
  assert.deepEqual(await compare({ ...book, closed_at: 1 }), denied("closed"));
  assert.deepEqual(await compare({ ...book, role: "b" }), denied("one_way_reader"));
  assert.deepEqual(await compare({ ...book, recording_mode: "future" }), denied("update_needed"));
  database.prepare("UPDATE vault_members_mirror SET role='clerk' WHERE vault_id=?").run(vault);
  roles.invalidateVaultRoleCache(vault);
  assert.equal(peek(), null);
  assert.deepEqual(await compare(book), { can: true });
  assert.deepEqual(await compare(book, "entry.amend"), denied("role"));
  assert.deepEqual(await compare(book, "entry.delete"), denied("role"));
  await assert.rejects(link.voidEntry(book, recorded.id), { name: "TabPermissionError" });
  const customKey = lib("vault-custom-role-policy").customRoleCacheKey(vault, account);
  await db.setAppMeta(
    customKey,
    JSON.stringify({
      id: "staff",
      name: "Staff",
      base_role: "clerk",
      permissions: [],
    }),
  );
  roles.invalidateVaultRoleCache(vault);
  await roles.readVaultRole(vault, account);
  assert.equal(peek(), null, "clerk create needs the custom permission too");
  assert.deepEqual(access.peekSharedWriteAccess(book, "entry.delete"), denied("role"));
  assert.deepEqual(await compare(book), denied("role"));
  await assert.rejects(link.assertVaultAction(vault, "entry.create"), {
    name: "TabPermissionError",
  });
  await db.setAppMeta(customKey, "null");
  database.prepare("UPDATE vault_members_mirror SET role='owner' WHERE vault_id=?").run(vault);
  roles.invalidateVaultRoleCache(vault);
  assert.deepEqual(await compare(book, "entry.delete"), { can: true });

  // The original phone has never had network access during the upgrades.
  database.exec("UPDATE tab_links SET recording_mode_known=0");
  const unknown = await current();
  assert.deepEqual(await compare(unknown), denied("mode_unknown"));
  await assert.rejects(db.createEntry(shared, "debt", 1, null), {
    code: "notification_only_unsupported",
  });
  assert.equal(count(), 0);
  database.exec("UPDATE tab_links SET recording_mode_known=1");
  await assert.rejects(correction(recorded), { code: "correction_ineligible" });
  await assert.rejects(correction(opening), { code: "correction_ineligible" });
  await assert.rejects(link.voidEntry(book, opening.id), { name: "TabReviewFinalError" });
  await assert.rejects(link.voidEntry(book, recorded.id), { code: "credit_confirmation_pending" });
  const added = await db.createEntry(shared, "debt", 3.45, "queued");
  assert.equal((await sync.syncTab(book.tab_id, vault)).error, "offline");
  assert.equal(count(), 2);
  assert.equal(await balance(), 145.67, "offline void and pending append are not confirmed");

  const secure = require("expo-secure-store");
  const read = secure.getItemAsync;
  const oldJwt = await auth.getSessionJWT();
  let reads = 0;
  secure.getItemAsync = async (key: string) => {
    reads++;
    if (key === jwtKey) throw new Error("locked");
    return read(key);
  };
  assert.deepEqual(peek(), { can: true });
  assert.equal(reads, 0, "peek never calls SecureStore");
  assert.deepEqual(await compare(book), denied("session_unreadable"));
  await assert.rejects(auth.confirmSessionRefusal(oldJwt), /locked/);
  await assert.rejects(auth.getSessionJWT(), /locked/);
  let transient = true;
  secure.getItemAsync = async (key: string) => {
    if (key === jwtKey && transient) {
      transient = false;
      throw new Error("temporary");
    }
    return read(key);
  };
  assert.equal(
    await auth.getSessionJWT(),
    oldJwt,
    "a transient read never makes check-in anonymous",
  );
  secure.getItemAsync = read;
  assert.equal(await auth.getSessionJWT(), oldJwt);
  assert.deepEqual(peek(), { can: true });
  assert.deepEqual(await compare(book), { can: true });
  // A restored ledger retains the binding and has no SecureStore credentials.
  keychain.write(jwtKey, null);
  assert.deepEqual(await compare(book), denied("signed_out"));
  roles.invalidateVaultRoleCache(vault);
  assert.deepEqual(peek(), denied("signed_out"), "a missing session needs no role lookup");
  const draft = { amount: 4.56, note: "kept" };
  const submit = () => db.createEntry(shared, "debt", draft.amount, draft.note);
  await assert.rejects(submit(), auth.SessionChangedError);
  await assert.rejects(correction(recorded), { name: "TabAuthUnavailableError" });
  for (const entry of [opening, recorded]) {
    await assert.rejects(replace(entry), { name: "TabAuthUnavailableError" });
    await assert.rejects(remove(entry), { name: "TabAuthUnavailableError" });
  }
  await assert.rejects(link.voidEntry(book, recorded.id), { name: "TabAuthUnavailableError" });
  await assert.rejects(link.voidEntry(book, opening.id), { name: "TabReviewFinalError" });
  const privateId = await db.createEntry(other, "debt", 1.03, "private");
  await db.updateEntry(privateId, 2.04, "updated");
  assert.equal((await db.getPerson(other, "AFN")).balance, 2.04);
  await db.softDeleteEntry(privateId);
  assert.equal((await db.getPerson(other, "AFN")).balance, 0);
  require("expo-network").getNetworkStateAsync = async () => ({
    isConnected: true,
    isInternetReachable: true,
  });
  assert.equal((await sync.syncTab(book.tab_id, vault)).error, "auth_unavailable");
  assert.equal(count(), 2);
  assert.equal(await balance(), 145.67);
  database.exec("UPDATE tab_links SET recording_mode_known=0");
  database.prepare("UPDATE tab_outbox SET next_at=?").run(Date.now() + 3600000);
  await db.setAppMeta("account_last_seen_at", "1");

  const token = (ep: number, iat: number) => {
    const claims = {
      account_id: account,
      install_id: installId,
      provider: "email",
      provider_sub: account,
      ep,
      iat,
    };
    return "e30." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".x";
  };
  const jwt = token(2, 10);
  const login = () =>
    auth.emailSignIn("owner@example.test", "test", { onDifferentAccount: auth.sameAccountOnly });
  let answer = "different";
  let listingStatus = 401;
  let probes = 0;
  let attempts = 0;
  let release!: () => void;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  let probe: () => Promise<Response> = async () => Response.json({});
  let rev = 2;
  const party = { label: "Owner", joined_at_ms: book.linked_at, bound: true };
  const tab = () => ({
    id: book.tab_id,
    you: "a",
    currency: "AFN",
    recording_mode: "notify_one_way",
    rev,
    created_at_ms: book.linked_at,
    closed_at_ms: null,
    unjoined_invitation: false,
    parties: { a: party, b: { ...party, label: "Shared" } },
  });
  const url = "/v1/tabs/" + book.tab_id;
  const posted: string[] = [];
  const protectedRequests: Record<string, unknown>[] = [];
  globalThis.fetch = async (input, init) => {
    const target = new URL(String(input));
    const body = JSON.parse(String(init?.body ?? "{}"));
    const path = target.pathname;
    if (path === "/v1/devices/register-key" || path === "/v1/check-in") return Response.json({});
    if (path === "/v1/vaults")
      return Response.json({ error: "Unauthorized, 401" }, { status: listingStatus });
    if (path === "/v1/auth/email/signin") {
      attempts++;
      protectedRequests.push(body);
      if (answer === "different")
        return Response.json({ error_code: "different_account" }, { status: 409 });
      if (answer === "mismatch")
        return Response.json({ account_id: randomUUID(), session_jwt: jwt, user: {} });
      await gate;
      return Response.json({ account_id: account, session_jwt: jwt, user: { name: "Owner" } });
    }
    if (path === "/v1/account/me") {
      probes++;
      return probe();
    }
    if (path === "/v1/sync/capabilities")
      return Response.json({
        multi_currency: true,
        notification_only_tallies: true,
        one_way_tallies: true,
      });
    if (path === "/v1/tabs/mine") return Response.json({ tabs: [] });
    if (path.startsWith(url)) {
      if (new Headers(init?.headers).get("Authorization") !== "Bearer " + jwt)
        return Response.json({}, { status: 401 });
      if (path === url) {
        const after = Number(target.searchParams.get("after_rev"));
        return Response.json({
          tab: tab(),
          full: !after,
          entries: entries.filter((entry) => entry.rev > after),
        });
      }
      const prior = entries.find((e) => path === url + "/entries/" + e.id + "/correction");
      if (prior || path === url + "/entries/" + recorded.id + "/void") {
        const original = prior ?? recorded;
        if (prior && body.expected_rev !== prior.rev) return Response.json({}, { status: 409 });
        posted.push(prior ? body.action : "void");
        const id = randomUUID();
        original.voided_by_entry_id = id;
        original.rev = ++rev;
        const cancel = {
          ...original,
          id,
          seq: entries.length + 1,
          kind: "void" as const,
          voids_entry_id: original.id,
          voided_by_entry_id: null,
          replaces_entry_id: null,
        };
        entries.push(cancel);
        if (!prior) return Response.json({ voided: original, void: cancel });
        const changed = [original, cancel];
        if (body.action === "replace") {
          const successor = {
            ...original,
            ...body.replacement,
            id: randomUUID(),
            seq: entries.length + 1,
            voided_by_entry_id: null,
            replaces_entry_id: original.id,
          };
          original.replaced_by_entry_id = successor.id;
          entries.push(successor);
          changed.push(successor);
        }
        return Response.json({ tab: tab(), entry: original, entries: changed });
      }
      if (path === url + "/entries") {
        posted.push(body.id);
        const entry = { ...opening, ...body, kind: "entry", seq: entries.length + 1, rev: ++rev };
        entries.push(entry);
        return Response.json({ tab: tab(), entry });
      }
    }
    return Response.json({}, { status: 404 });
  };
  await assert.rejects(login(), { reason: "different_account" });
  answer = "mismatch";
  await assert.rejects(login(), { reason: "different_account" });
  assert.equal(await auth.getSessionJWT(), null);
  assert.equal(count(), 2);
  assert.equal(tx.getAccountIdSync(), account);

  // Same identity, same active book. Model AutoSync's identity listener.
  let sweep: Promise<void> | undefined;
  let observed: ReturnType<typeof check> | undefined;
  const stop = access.onSharedWriteAccessChanged(book, () => {
    observed = check();
  });
  const unsubscribe = tx.onAccountIdentityChanged(() => {
    sweep = auth.captureCurrentSession().then(async (session) => {
      if (session.jwt) await sync.syncAllTabs({ discover: true });
    });
  });
  answer = "ok";
  const signingIn = login();
  const deadline = Date.now() + 5000;
  while (attempts !== 3 && Date.now() < deadline) await new Promise((done) => setImmediate(done));
  assert.equal(attempts, 3);
  await assert.rejects(login(), auth.SessionChangedError);
  release();
  assert.deepEqual(await signingIn, { name: "Owner" });
  assert.equal(attempts, 3);
  assert.ok(
    protectedRequests.every((req) => req.current_account_id === account && !req.allow_switch),
  );
  assert.ok(sweep);
  await sweep;
  assert.deepEqual(await observed, { can: true });
  assert.deepEqual(peek(), { can: true });
  assert.deepEqual(await compare(unknown), { can: true }, "pull resolved the old link");
  stop();
  unsubscribe();
  assert.equal((await current()).recording_mode_known, 1);
  assert.equal((await current()).group_id, null);
  assert.deepEqual(posted, ["void", added]);
  assert.equal(count(), 0);
  assert.equal(await balance(), 126.9);
  const saved = await submit();
  assert.deepEqual(posted, ["void", added, saved]);
  assert.equal(entries.at(-1)?.note, draft.note);
  assert.equal(await balance(), 131.46);
  assert.equal(tx.getActiveVaultIdSync(), vault);
  assert.equal(scalar("SELECT amount_minor FROM tab_entries WHERE kind='opening'"), 12345);
  // The direct-change route is separate from the review proposal and the
  // older void endpoint. It can change an eligible joined opening too.
  const network = require("expo-network");
  const online = network.getNetworkStateAsync;
  network.getNetworkStateAsync = async () => ({ isConnected: false });
  assert.equal((await replace(entries.find((entry) => entry.id === added)!)).status, "waiting");
  assert.equal(count(), 1);
  assert.equal(await balance(), 131.46);
  network.getNetworkStateAsync = online;
  await sync.syncTab(book.tab_id, vault);
  assert.equal(count(), 0);
  assert.equal(await balance(), 161.34);
  assert.equal((await replace(opening)).status, "done");
  assert.equal(await balance(), 71.22);
  assert.equal((await remove(entries.find((e) => e.replaces_entry_id === added)!)).status, "done");
  assert.equal(await balance(), 37.89);
  await remove(entries.find((e) => e.replaces_entry_id === opening.id)!);
  assert.equal(await balance(), 4.56);
  assert.deepEqual(posted.slice(3), ["replace", "replace", "remove", "remove"]);
  assert.equal(count(), 0);
  assert.equal(await auth.confirmSessionRefusal(null), false);
  assert.equal(await auth.confirmSessionRefusal(oldJwt), false);
  assert.equal(probes, 0);
  for (const status of [200, 429, 500, 0]) {
    probe = async () => {
      if (!status) throw new TypeError("offline");
      return Response.json({}, { status });
    };
    assert.equal(await auth.confirmSessionRefusal(jwt), false);
    assert.equal(await auth.getSessionJWT(), jwt);
  }
  assert.equal(probes, 4);
  const recover = () => lib("recovery").recoverAllVaults();
  probe = async () => Response.json({});
  assert.deepEqual((await recover()).failed, [{ vaultId: "*", error: "vault_list_failed" }]);
  assert.equal(probes, 5);
  assert.equal(await auth.getSessionJWT(), jwt);
  listingStatus = 503;
  assert.deepEqual((await recover()).failed, [{ vaultId: "*", error: "vault_list_failed" }]);
  assert.equal(probes, 5, "a proxy error mentioning 401 is not an auth decision");
  probe = async () => {
    await auth.rotateSessionJWT(token(2, 20));
    return Response.json({}, { status: 401 });
  };
  assert.equal(await auth.confirmSessionRefusal(jwt), false);
  await auth.rotateSessionJWT(jwt);
  await auth.rotateSessionJWT(token(1, 30));
  assert.equal(await auth.getSessionJWT(), token(2, 20));
  probe = async () => Response.json({}, { status: 401 });
  listingStatus = 401;
  assert.deepEqual((await recover()).failed, [{ vaultId: "*", error: "session_expired" }]);
  assert.equal(await auth.getSessionJWT(), null);
  await auth.rotateSessionJWT(token(2, 40));
  assert.deepEqual(await check(), denied("signed_out"));
  assert.equal(await balance(), 4.56);
  await login();
  const beforeSignOut = await auth.getSessionJWT();
  let finishRead!: (value: string | null) => void;
  const stale = new Promise<string | null>((resolve) => {
    finishRead = resolve;
  });
  secure.getItemAsync = (key: string) => (key === jwtKey ? stale : read(key));
  const pendingRead = auth.getSessionJWT();
  secure.getItemAsync = read;
  await auth.signOut();
  finishRead(beforeSignOut);
  await pendingRead;
  assert.deepEqual(peek(), denied("signed_out"));
  assert.deepEqual(await compare(book), denied("signed_out"));
  assert.equal(await auth.getSessionJWT(), null);
  assert.equal(await balance(), 4.56);
}

if (revision) {
  (revision === "now" ? currentBoot() : historicalBoot())
    .then(() => {
      assert.deepEqual(databaseErrors, []);
      process.exit(0);
    })
    .catch((err) => {
      console.error(err, databaseErrors);
      process.exit(1);
    });
} else {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-upgrade-"));
  try {
    for (const step of [...versions.map(([commit]) => commit), "now"]) {
      const child = spawnSync(process.execPath, [...process.execArgv, __filename, folder, step], {
        stdio: "inherit",
      });
      assert.equal(child.status, 0, step);
    }
    console.log("PASS signed-out shared account");
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}
