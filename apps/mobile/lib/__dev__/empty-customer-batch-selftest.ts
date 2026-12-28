import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { SQLiteTx } from "../db-tx";
import * as groupMemberships from "../group-memberships";
import * as roles from "../vault-roles";
import { compile, fixture } from "./person-currency-selftest";
import { compileUI } from "./ui-fixture";
import { readFileSync } from "node:fs";

async function main() {
  const f = await fixture();
  try {
    const source = readFileSync(require.resolve("../db"), "utf8");
    const sql = source.match(/export const emptyRelationshipSql = [^\n]+`([\s\S]+?)`;/);
    assert.ok(sql);
    const emptyRelationshipSql = compile(
      `import { customerNumberSql } from "./customer-numbers";
       export const emptyRelationshipSql = (r: string) => \`${sql[1]}\`;`,
      () => require("../customer-numbers"),
    ).emptyRelationshipSql;
    f.sql.exec(`CREATE TABLE tally_notes(relationship_id TEXT,removed_at INTEGER);
      CREATE TABLE customer_reminders(vault_id TEXT,person_id TEXT);
      CREATE TABLE hawala_outbox(vault_id TEXT,status TEXT,input TEXT);
      INSERT INTO users VALUES
        ('second','+93700000002','Second',0,NULL,NULL,1,1,NULL,NULL),
        ('unrelated','+93700000003','Unrelated',0,NULL,NULL,1,1,NULL,NULL);
      UPDATE users SET phone_e164='+93700000001' WHERE id='person';
      DELETE FROM entries WHERE id='old-money';
      UPDATE relationships SET archived_at=1 WHERE id='r2';
      UPDATE relationships SET group_id='group-a',group_ids='["group-a","group-b"]'
        WHERE id='r1';
      INSERT INTO relationships(id,vault_id,user_a_id,user_b_id,context,created_at,updated_at,group_id)
        VALUES ('second-rel','v1','self','second','peer',2,2,'group-c'),
               ('existing-archive','v1','self','person','peer',2,2,NULL),
               ('unrelated-rel','v1','self','unrelated','peer',2,2,NULL);
      UPDATE relationships SET archived_at=1 WHERE id='existing-archive';`);
    const hawala = compileUI("../hawala-queue", {
      "./currency-scope": {},
      "./hawala-model": {},
      "./hlc": {},
      "./projection/entries": {},
      "./db-tx": f.dbTx,
    });
    const batch = compileUI("../empty-customer-batch", {
      "expo-crypto": { randomUUID },
      "./auth": f.auth,
      "./db": { emptyRelationshipSql },
      "./db-tx": { ...f.dbTx, isLimitedVault: () => false },
      "./event-log": f.eventLog,
      "./group-memberships": groupMemberships,
      "./hawala-queue": hawala,
      "./limited-access": { restrictedVisibility: () => false },
      "./projection": f.projection,
      "./tally-note-policy": f.tallyNotePolicy,
      "./vault-custom-role-policy": {
        readCachedCustomRole: async (_db: SQLiteTx) => null,
        customRoleAllowsAction: () => true,
      },
      "./vault-roles": roles,
    }) as typeof import("../empty-customer-batch");
    const scope = { vaultId: "v1", accountId: null };
    f.sql.exec("UPDATE relationships SET note='history' WHERE id='second-rel'");
    const rows = () =>
      f.sql
        .prepare<[], { id: string; archived_at: number | null; phone_e164: string | null }>(
          `SELECT r.id,r.archived_at,u.phone_e164
      FROM relationships r JOIN users u ON u.id=r.user_b_id WHERE r.vault_id='v1'
      ORDER BY r.id`,
        )
        .all();
    const initial = rows();
    assert.deepEqual(await batch.removeEmptyCustomers(["person", "second"], scope), {
      ok: false,
      reason: "not_empty",
      personId: "second",
    });
    assert.deepEqual(rows(), initial);
    f.sql.exec("UPDATE relationships SET note=NULL WHERE id='second-rel'");
    f.sql.exec(
      `INSERT INTO hawala_outbox VALUES ('v1','pending','{"sender":{"relationship_id":"second-rel"}}');`,
    );
    assert.deepEqual(await batch.removeEmptyCustomers(["person", "second"], scope), {
      ok: false,
      reason: "hawala_pending",
    });
    assert.deepEqual(rows(), initial);
    f.sql.exec("DELETE FROM hawala_outbox");
    f.failSecondSignature();
    assert.deepEqual(await batch.removeEmptyCustomers(["person", "second"], scope), {
      ok: false,
      reason: "unavailable",
    });
    assert.deepEqual(rows(), initial, "failure after the first event rolls back the whole batch");
    const removed = await batch.removeEmptyCustomers(["second", "person", "person"], scope);
    assert.ok(removed.ok, JSON.stringify(removed));
    assert.deepEqual(
      removed.value.relationships.map((item) => [item.personId, item.groupIds]),
      [
        ["person", ["group-a", "group-b"]],
        ["second", ["group-c"]],
      ],
    );
    const afterRemoval = rows();
    assert.ok(
      afterRemoval
        .filter((row) => row.id === "r1" || row.id === "second-rel")
        .every((row) => row.archived_at && row.phone_e164 === null),
    );
    f.sql.exec("UPDATE users SET phone_e164='+93700000002' WHERE id='unrelated'");
    assert.deepEqual(await batch.restoreEmptyCustomers(removed.value), {
      ok: false,
      reason: "phone_conflict",
      personId: "second",
    });
    f.sql.exec("UPDATE users SET phone_e164='+93700000003' WHERE id='unrelated'");
    assert.deepEqual(rows(), afterRemoval);
    assert.deepEqual(await batch.restoreEmptyCustomers(removed.value), {
      ok: true,
      value: ["person", "second"],
    });
    assert.deepEqual(rows(), initial);
    assert.deepEqual(await batch.restoreEmptyCustomers(removed.value), {
      ok: false,
      reason: "changed",
      personId: "person",
    });
    const again = await batch.removeEmptyCustomers(["person", "second"], scope);
    assert.ok(again.ok);
    assert.deepEqual(await batch.restoreEmptyCustomers(removed.value), {
      ok: false,
      reason: "changed",
      personId: "person",
    });
    assert.ok((await batch.restoreEmptyCustomers(again.value)).ok);
    f.sql.exec("UPDATE relationships SET archived_at=NULL WHERE id='r2'");
    const inTwoBooks = await batch.removeEmptyCustomers(["person"], scope);
    assert.ok(inTwoBooks.ok);
    assert.equal(inTwoBooks.value.phones[0].clearedBy, null);
    assert.deepEqual(f.sql.prepare("SELECT phone_e164 FROM users WHERE id='person'").get(), {
      phone_e164: "+93700000001",
    });
    assert.ok((await batch.restoreEmptyCustomers(inTwoBooks.value)).ok);
    console.log("PASS bulk empty customer archive and exact revision undo with groups and phones");
  } finally {
    f.sql.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
