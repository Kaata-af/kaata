import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { compileUI, unansweredCash } from "./ui-fixture";

async function main() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE vaults (id TEXT, name TEXT, account_id TEXT, archived_at INTEGER);
    CREATE TABLE vault_members_mirror (vault_id TEXT, account_id TEXT, accepted_at INTEGER, revoked_at INTEGER, role TEXT);
    CREATE TABLE sync_state (vault_id TEXT, last_push_at INTEGER, last_pull_at INTEGER);
    CREATE TABLE book_transactions (vault_id TEXT, account_id TEXT, pending TEXT, problem TEXT);
    CREATE TABLE book_inventory (vault_id TEXT, account_id TEXT, pending TEXT, problem TEXT);
    CREATE TABLE book_cashbook (vault_id TEXT, account_id TEXT, pending TEXT, problem TEXT, kind TEXT, id TEXT);
    CREATE TABLE tally_media_outbox (vault_id TEXT, account_id TEXT, blocked INTEGER);
    CREATE TABLE tab_entries (id TEXT, tab_id TEXT, status TEXT, local_pending INTEGER, local_action_pending INTEGER);
    CREATE TABLE hawala_outbox (vault_id TEXT, account_id TEXT, status TEXT);
    CREATE TABLE event_log (vault_id TEXT, server_acked_at INTEGER, tombstone_reason TEXT);
    CREATE TABLE tab_links (tab_id TEXT, vault_id TEXT, closed_at INTEGER);
    CREATE TABLE tab_outbox (tab_id TEXT, vault_id TEXT);
    CREATE TABLE tab_failed_ops (tab_id TEXT, vault_id TEXT, op TEXT, payload TEXT);
    CREATE TABLE customer_credit_limits (vault_id TEXT, sync_pending INTEGER);
    CREATE TABLE credit_alert_policies (vault_id TEXT, sync_pending INTEGER);
    CREATE TABLE customer_credit_limit_notifications (vault_id TEXT, sync_pending INTEGER);
    INSERT INTO vaults VALUES
      ('owned', 'Owned', 'me', NULL), ('joined', 'Joined', 'other', NULL),
      ('removed', 'Removed', 'other', NULL), ('foreign', 'Foreign', 'other', NULL);
    INSERT INTO vault_members_mirror VALUES ('joined', 'me', 1, NULL, 'editor'), ('removed', 'me', 1, 2, 'editor');
    INSERT INTO sync_state VALUES ('owned', 10, 20), ('joined', NULL, 30);
    INSERT INTO event_log VALUES ('owned', NULL, NULL);
    INSERT INTO tab_links VALUES ('tab', 'joined', NULL);
    INSERT INTO tab_outbox VALUES ('tab','joined');
  `);
  let account: string | null = "me";
  let personal: Record<string, object> = {};
  let brokenDrives = false;
  let bound: string | null = null;
  let online = true;
  let uploads = false;
  let calls = 0,
    retries = 0;
  const transactionCalls: string[] = [];
  const status = compileUI("../backup-status", {
    "expo-network": { getNetworkStateAsync: async () => ({ isConnected: online }) },
    "./auth": {
      captureCurrentSession: async () => ({ jwt: account ? "fixture" : null, accountId: account }),
      applyForCurrentSession: async (session: { accountId: string }, work: () => unknown) => {
        assert.equal(session.accountId, account);
        return work();
      },
    },
    "./backup-places": compileUI("../backup-places", {
      "./home-safety-words": {},
      "./i18n": {},
      "./direction": {},
    }),
    "./cash-book-store": { unansweredCash },
    "./db": { getAppMeta: async (key: string) => (key === "account_id" ? bound : null) },
    "./db-backup": { listLocalBackups: () => [{ modifiedAt: 123 }] },
    "./db-tx": {
      getSessionAccountIdSync: () => account,
      getDb: async () => ({
        getAllAsync: async (sql: string, ...args: (string | null)[]) =>
          db.prepare(sql).all(...args),
      }),
    },
    "./effective-account": { resolveAccountIdCandidates: async () => [account, "previous-binding"] },
    "./sync": {
      syncOnce: async ({ vaultId }: { vaultId: string }) => {
        calls++;
        if (uploads) {
          db.prepare("UPDATE sync_state SET last_push_at=? WHERE vault_id=?").run(
            Date.now(),
            vaultId,
          );
          db.prepare("DELETE FROM event_log WHERE vault_id=?").run(vaultId);
        }
        return { rejected: 0 };
      },
    },
    "./tabs/sync": {
      syncTab: async () => {
        if (uploads) db.exec("DELETE FROM tab_outbox");
        return { ok: true, failed: 0 };
      },
    },
    "./hawala-sync": { retryHawalas: () => retries++ },
    "./personal-cloud-backup": {
      readPersonalCloudBackupStatuses: async () => {
        if (brokenDrives) throw new Error("no answer");
        return personal;
      },
    },
    "./transaction-sync": {
      syncTransactions: async (vault: string, includeCash: boolean) => {
        if (uploads)
          db.prepare(
            "DELETE FROM hawala_outbox WHERE vault_id=? AND account_id=? AND status<>'refused'",
          ).run(vault, account);
        transactionCalls.push(vault);
        if (uploads && includeCash)
          db.prepare(
            `UPDATE book_cashbook SET pending=NULL
             WHERE vault_id=? AND account_id IN ('',?) AND problem IS NULL`,
          ).run(vault, account);
        if (uploads)
          db.prepare(
            `UPDATE book_transactions SET pending=NULL
             WHERE vault_id=? AND account_id IN ('',?) AND problem IS NULL`,
          ).run(vault, account);
      },
    },
  });
  assert.deepEqual(await status.readBackupStatus(), {
    signedIn: true,
    cloudUpToDate: false,
    localBackupAt: 123,
    vaults: [
      { id: "joined", name: "Joined", lastPushAt: null, pending: true },
      { id: "owned", name: "Owned", lastPushAt: 10, pending: true },
    ],
  });

  assert.deepEqual(await status.readKaataSafety("owned"), { kind: "waiting", copies: [] });
  assert.equal(await status.readKaataSafety("removed"), null, "Only a kaata this member can open");

  online = false;
  await assert.rejects(status.syncBackupNow(), { code: "offline" });
  assert.equal(calls, 0);
  online = true;
  await assert.rejects(status.syncBackupNow(), { code: "incomplete" });
  assert.equal(calls, 2);

  uploads = true;
  await status.syncBackupNow();
  assert.equal(calls, 4);
  assert.equal((await status.readBackupStatus()).cloudUpToDate, true);
  assert.ok(
    (await status.readBackupStatus()).vaults.every(
      (vault: { pending: boolean; lastPushAt: number }) => !vault.pending && vault.lastPushAt > 30,
    ),
  );
  assert.deepEqual(transactionCalls, []);
  const safe = await status.readKaataSafety("owned");
  assert.equal(safe?.kind, "cloud");
  assert.ok(safe?.kind === "cloud" && safe.at > 30);
  db.exec(`INSERT INTO tab_failed_ops VALUES ('tab','joined','proposal','{"account_id":"me"}')`);
  assert.equal(
    (await status.readKaataSafety("joined"))?.kind,
    "cloud",
    "A refused correction leaves nothing unsent",
  );
  assert.equal((await status.readBackupStatus()).cloudUpToDate, true);
  db.exec(
    `INSERT INTO tab_failed_ops VALUES ('tab','joined','append','{"_local":{"account_id":"previous-binding"}}')`,
  );
  assert.equal((await status.readKaataSafety("joined"))?.kind, "cloud");
  assert.equal((await status.readBackupStatus()).cloudUpToDate, true);
  db.exec("INSERT INTO tab_outbox VALUES ('tab','joined')");
  assert.equal((await status.readKaataSafety("joined"))?.kind, "waiting");
  db.exec(`DELETE FROM tab_outbox; INSERT INTO tab_failed_ops VALUES ('tab','joined','append','{"_local":{"account_id":"me"}}')`);
  assert.equal((await status.readKaataSafety("joined"))?.kind, "waiting");
  db.exec("DELETE FROM tab_failed_ops");
  db.exec("UPDATE sync_state SET last_push_at=NULL, last_pull_at=40 WHERE vault_id='joined'");
  assert.deepEqual(
    await status.readKaataSafety("joined"),
    { kind: "cloud", at: 40, copies: [] },
    "A member who only reads has nothing to send",
  );
  db.exec("UPDATE sync_state SET last_push_at=50 WHERE vault_id='joined'");
  db.exec(`INSERT INTO book_transactions VALUES
    ('owned','other','private draft',NULL), ('owned','me',NULL,NULL),
    ('removed','me','purchase',NULL), ('joined','me','sale',NULL)`);
  const waiting = await status.readBackupStatus();
  assert.equal(waiting.cloudUpToDate, false);
  assert.equal(waiting.vaults[0].pending, true);
  assert.equal(waiting.vaults[1].pending, false);
  await status.syncBackupNow();
  assert.deepEqual(transactionCalls, ["joined"]);
  assert.equal((await status.readBackupStatus()).cloudUpToDate, true);
  db.exec(`INSERT INTO book_transactions VALUES
    ('owned','','first sale',NULL), ('owned','me','edit','conflict'), ('owned','me','cost','blocked')`);
  await assert.rejects(status.syncBackupNow(), { code: "incomplete" });
  assert.deepEqual(transactionCalls, ["joined", "owned"]);
  assert.equal((await status.readBackupStatus()).cloudUpToDate, false);
  db.exec("DELETE FROM book_transactions WHERE problem IS NOT NULL");
  assert.equal((await status.readBackupStatus()).cloudUpToDate, true);
  db.exec("INSERT INTO book_inventory VALUES ('owned','me','new product',NULL)");
  assert.equal((await status.readBackupStatus()).cloudUpToDate, false);
  db.exec("DELETE FROM book_inventory");
  db.exec("INSERT INTO book_cashbook VALUES ('owned','me','count',NULL,'day','today')");
  assert.equal((await status.readBackupStatus()).cloudUpToDate, false);
  await status.syncBackupNow();
  assert.equal((await status.readBackupStatus()).cloudUpToDate, true);
  // The server takes a cash mark only after the other side has answered.
  db.exec(`INSERT INTO book_cashbook VALUES ('joined','me','out',NULL,'shared','tally');
    INSERT INTO tab_entries VALUES ('tally','tab','pending',0,0)`);
  assert.equal((await status.readBackupStatus()).cloudUpToDate, true);
  assert.equal((await status.readKaataSafety("joined"))?.kind, "cloud");
  await status.syncBackupNow();
  for (const answer of ["status='accepted'", "status='pending', local_pending=1"]) {
    db.exec("UPDATE tab_entries SET " + answer);
    assert.equal((await status.readKaataSafety("joined"))?.kind, "waiting", answer);
  }
  db.exec("DELETE FROM book_cashbook");
  // A photo on its way, or a hawala that only another account may send, is on
  // this phone alone. No sync from here could finish either of them.
  for (const [table, row, kind] of [
    ["tally_media_outbox", "'me',0", "waiting"],
    ["tally_media_outbox", "'',0", "waiting"],
    ["tally_media_outbox", "'me',1", "waiting"],
    ["hawala_outbox", "'other','waiting'", "waiting"],
  ]) {
    db.exec(`INSERT INTO ${table} VALUES ('owned',${row})`);
    assert.equal((await status.readKaataSafety("owned"))?.kind, kind, `${table}: ${row}`);
    assert.equal((await status.readBackupStatus()).cloudUpToDate, false);
    assert.equal((await status.readSafetyAtBoot(["owned"])).get("owned")?.kind, "waiting");
    await assert.rejects(status.syncBackupNow(), { code: "incomplete" });
    db.exec("DELETE FROM " + table);
  }
  // A hawala that was never sent, or that the server refused, isn't in the cloud.
  db.exec("INSERT INTO hawala_outbox VALUES ('owned','me','waiting'), ('owned','other','waiting')");
  assert.equal((await status.readBackupStatus()).cloudUpToDate, false);
  const tried = retries;
  await assert.rejects(status.syncBackupNow(), { code: "incomplete" });
  assert.equal(retries, tried + 1);
  assert.equal((await status.readBackupStatus()).cloudUpToDate, false);
  db.exec("DELETE FROM hawala_outbox");
  assert.equal((await status.readBackupStatus()).cloudUpToDate, true);
  db.exec("INSERT INTO hawala_outbox VALUES ('owned','me','refused')");
  await assert.rejects(status.syncBackupNow(), { code: "incomplete" });
  db.exec("DELETE FROM hawala_outbox");
  db.exec("INSERT INTO tab_outbox VALUES ('tab','joined')");
  assert.equal((await status.readBackupStatus()).cloudUpToDate, false);

  // The drives, beside Kaata Cloud. They hold only the kaatas this person owns.
  const now = Date.now();
  const day = 24 * 60 * 60_000;
  const copiesOf = async (vault: string, drives: Record<string, object>) => {
    personal = drives;
    const answer = await status.readKaataSafety(vault);
    assert.ok(answer && answer.kind !== "signedOut");
    return answer.copies;
  };
  const confirmed = { at: now, vaults: ["owned"] };
  assert.deepEqual(await copiesOf("owned", { googleDrive: { confirmed } }), [
    { id: "googleDrive", state: "saved", at: now },
  ]);
  assert.deepEqual(await copiesOf("joined", { googleDrive: { confirmed } }), []);
  assert.deepEqual(
    await copiesOf("owned", { googleDrive: { confirmed: { at: now } } }),
    [],
    "An older copy doesn't say what is in it",
  );
  for (const error of [undefined, "reconnect"]) {
    assert.deepEqual(await copiesOf("owned", { googleDrive: {
      confirmed: { at: now, vaults: ["another"] }, error,
    } }), []);
  }
  for (const [drive, state, at] of [
    [{}, "waiting", undefined],
    [{ pending: true, confirmed }, "pending", now],
    [{ changed: true, confirmed }, "pending", now],
    [{ confirmed, error: "reconnect" }, "paused", now],
    [{ confirmed, error: "tooLarge" }, "failing", now],
    [{ confirmed, error: "offline" }, "saved", now],
    [{ confirmed: { at: now - 2 * day, vaults: ["owned"] }, error: "providerFailed" }, "failing", now - 2 * day],
    [{ confirmed: { at: now - 2 * day, vaults: ["owned"] } }, "saved", now - 2 * day],
    [{ error: "offline" }, "waiting", undefined],
  ] as const)
    assert.deepEqual(
      await copiesOf("owned", { icloudDrive: drive }),
      [{ id: "icloudDrive", state, at }],
      JSON.stringify(drive),
    );
  assert.equal(
    (await copiesOf("owned", { googleDrive: { confirmed }, icloudDrive: { confirmed } }))?.length,
    2,
  );
  db.exec("INSERT INTO vault_members_mirror VALUES ('owned','me',1,NULL,'owner')");
  assert.equal((await copiesOf("owned", { googleDrive: { confirmed } }))?.length, 1);
  db.exec("UPDATE vault_members_mirror SET role='viewer' WHERE vault_id='owned'");
  assert.deepEqual(await copiesOf("owned", { googleDrive: { confirmed } }), []);
  db.exec("DELETE FROM vault_members_mirror WHERE vault_id='owned'");
  brokenDrives = true;
  assert.equal(await copiesOf("owned", {}), undefined, "Kaata Cloud's answer doesn't need them");
  brokenDrives = false;
  personal = {};

  account = null;
  assert.deepEqual(await status.readBackupStatus(), {
    signedIn: false,
    cloudUpToDate: false,
    localBackupAt: 123,
    vaults: [],
  });
  assert.deepEqual(await status.readKaataSafety("owned"), { kind: "phone", copies: [] });
  bound = "me";
  assert.deepEqual(await status.readKaataSafety("owned"), { kind: "signedOut" });
  personal = { googleDrive: { confirmed } };
  assert.deepEqual(
    await status.readKaataSafety("owned"),
    { kind: "signedOut" },
    "A copy from before the account isn't kept up to date",
  );
  bound = null;
  assert.deepEqual(await status.readKaataSafety("owned"), {
    kind: "phone",
    copies: [{ id: "googleDrive", state: "saved", at: now }],
  });
  db.close();
  console.log(
    "PASS backup status: account scope, confirmed upload dates, pending queues and offline no-op",
  );
}

void main();
