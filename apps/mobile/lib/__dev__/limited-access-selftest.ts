import assert from "node:assert/strict";
import * as hlc from "../hlc";
import * as money from "../money";
import { Mutex } from "../util/mutex";
import { compileUI } from "./ui-fixture";

// Exercise the real access cache, local-pointer guard, ledger filter and write
// journal. Only SQLite, the identity provider, network and signer are mocked.
async function check() {
  const meta = new Map<string, string>();
  const sqlite = {
    execAsync: async () => {},
    getAllAsync: async () => [],
    getFirstAsync: async (_sql: string, key: string) =>
      meta.has(key) ? { value: meta.get(key) } : null,
    runAsync: async (sql: string, key: string, value: string) => {
      if (sql.startsWith("INSERT")) meta.set(key, value);
      else if (sql.startsWith("DELETE")) meta.delete(key);
      else throw new Error(sql);
    },
    withTransactionAsync: async (work: () => Promise<void>) => work(),
  };
  const db = compileUI("../db-tx", {
    "expo-sqlite": { openDatabaseAsync: async () => sqlite },
    "./db-backup": { finishInterruptedRestore: () => {} },
    "./deletion-undo-state": require("../deletion-undo-state"),
    "./projection": { applyEventMutex: new Mutex() },
  });
  const session = { accountId: "account", jwt: "jwt", bindingVersion: 1 };
  const auth = {
    captureCurrentSession: async () => session,
    applyForCurrentSession: async (original: unknown, work: () => Promise<unknown>) => {
      assert.equal(original, session);
      return work();
    },
  };
  const access = compileUI("../limited-access", { "./db-tx": db, "./auth": auth });
  const full = { own_entries_only: false, hide_totals: false, hide_members: false };
  const visibility = { ...full, own_entries_only: true, hide_members: true };
  const row = {
    vault_id: "book",
    name: "Shop",
    currency: "AFN",
    visibility,
    limited_access_active: true,
    members: [{ account_id: "hidden", name: "Private" }],
  };
  const restricted = access.nextLimitedState({ books: [], noMesh: [] }, [row], session.accountId);
  assert.equal(restricted.books[0].active, true);
  assert.deepEqual(restricted.noMesh, ["book"]);
  assert.equal(access.nextLimitedState(restricted, [], session.accountId).books[0].active, false);
  assert.equal(
    access.nextLimitedState(restricted, [{ ...row, visibility: undefined }], session.accountId)
      .books.length,
    1,
  );
  const granted = access.nextLimitedState(
    restricted,
    [{ ...row, visibility: full }],
    session.accountId,
  );
  assert.deepEqual(granted.books, []);
  assert.deepEqual(
    granted.noMesh,
    ["book"],
    "a full reader must not send history to a limited peer",
  );

  db.setInstallIdCache("device");
  await db.setActiveVaultId("book");
  let dismissed = "";
  db.onLimitedAccessChanged((lost: string) => {
    dismissed = lost;
  });
  db.cacheLimitedState(restricted);
  assert.equal(dismissed, "book");
  assert.equal(await db.getActiveVaultId(), null);
  await assert.rejects(db.setActiveVaultId("book"));
  await db.setActiveVaultId("personal");
  assert.equal(await db.getActiveVaultId(), "personal");
  assert.equal(db.isVaultMeshDisabled("book"), true);
  assert.equal(db.isVaultMeshDisabled("personal"), false);
  const stale = access.beginLimitedCheck();
  await access.updateLimitedListings([row], session);
  await access.updateLimitedListings([row], session, stale);
  await assert.rejects(
    access.updateLimitedListings([{ ...row, visibility: full }], session, stale),
    /access changed/,
  );
  assert.equal(db.isLimitedVault("book"), true);
  db.setAccountIdCache("different-owner");
  db.cacheLimitedState(
    access.nextLimitedState(restricted, [{ ...row, visibility: full }], "different-owner"),
  );
  assert.equal(db.isLimitedVault("book"), false);
  await db.setActiveVaultId("book");
  db.setAccountIdCache(session.accountId);
  assert.equal(db.isLimitedVault("book"), true);
  assert.equal(await db.getActiveVaultId(), null);
  db.cacheLimitedState(restricted);

  const readiness: (string|null)[]=[];
  let serial = 0;
  const projected = {
    ...row,
    role: "clerk",
    permissions: ["entry.create", "person.add"],
    people: [{ relationship_id: "person", name: "Ali", read_only: false }],
    entries: [],
    device_registered: true,
    member_registered: true,
    device_pubkey: "key",
    enabled_currencies: ["AFN"],
    default_entry_currency: "AFN",
    hlc_last: { pms: 0, l: 0, did: "device" },
  };
  const versions: (string | undefined)[] = [];
  const posted: any[] = [];
  let dropResponse = true;
  let denied = false;
  const ledger = compileUI(
    "../limited-ledger",
    {
      "expo-crypto": { randomUUID: () => "uuid-" + ++serial },
      "./api": { getBackendUrl: async () => "https://example.invalid" },
      "./auth": auth,
      "./db-tx": db,
      "./event-sig": { signEvent: async () => "signature" },
      "./hlc": hlc,
      "./limited-access": access,
      "./receipt-method": require("../receipt-method"),
      "./mesh/device-key": { ensureDeviceKey: async () => ({ pubkey_b64: "key" }) },
      "./money": money,
      "./vault-api": {
        listVaults: async () => [row],
        fetchMembershipWitness: async () => ({
          server_key_id: "server",
          member_witness: {
            role: "clerk",
            sig_b64: "membership",
            issued_at_ms: 1,
            inviter_account_id: "owner",
          },
          device_witness: { sig_b64: "device", issued_at_ms: 1 },
        }),
      },
    },
    {
      fetch: async (url: string, options: any) => {
        const ok = (body: unknown) => ({ ok: true, text: async () => JSON.stringify(body) });
        if(url.includes("/v1/sync/ledger?vault_id=book")){
          readiness.push(new URL(url).searchParams.get("rial_pending"));
          return ok(projected);
        }
        if (url.endsWith("/v1/devices/register-key")) {
          assert.equal(JSON.parse(options.body).ed25519_pubkey, "key");
          return ok({});
        }
        assert.ok(url.endsWith("/v1/sync/push"));
        const batch = JSON.parse(options.body);
        assert.equal(batch.device_id, "device");
        assert.equal(batch.events[0].hlc.device_id, "device");
        if (!projected.device_registered) {
          assert.deepEqual(
            batch.events.map((event: any) => event.event_type),
            ["vault_member_added", "vault_device_added"],
          );
          assert.equal(batch.events[0].payload.witness.inviter_account_id, "owner");
          assert.equal(batch.events[1].payload.device_pubkey, "key");
          projected.member_registered = projected.device_registered = true;
          return ok({ accepted: batch.events, duplicates: [], rejected: [] });
        }
        versions.push(options.headers["X-Kaata-Book-Version"]);
        posted.push(batch.events[0]);
        if (dropResponse) throw new Error("timeout");
        if (denied)
          return {
            ok: false,
            status: 403,
            json: async () => ({ error_code: "visibility_restricted" }),
          };
        return ok({ accepted: [], duplicates: [batch.events[0].event_id], rejected: [] });
      },
    },
  );
  const entries = [
    { relationship_id: "a", amount_afn: "1.23", currency: "AFN", type: "debt" },
    { relationship_id: "a", amount_afn: "1.21", currency: "AFN", type: "payment" },
    { relationship_id: "b", amount_afn: "3.20", currency: "AFN", type: "payment" },
    { relationship_id: "b", amount_afn: "1", currency: "USD", type: "debt" },
  ];
  assert.equal(ledger.limitedBalances(entries, visibility).size, 0);
  assert.equal(ledger.limitedBalances(entries, { ...full, hide_totals: true }).size, 0);
  const totals = ledger.limitedBalances(entries, { ...full, hide_members: true });
  assert.deepEqual(totals.get("AFN"), { collect: 0.02, pay: 3.2 });
  assert.deepEqual(totals.get("USD"), { collect: 1, pay: 0 });

  const view = await ledger.loadLimitedBook("book");
  assert.equal(readiness.at(-1),"0");
  assert.deepEqual(view.members, []);
  const input = {
    kind: "entry",
    relationship: "person",
    type: "debt",
    amount: "۱۲۳٫۴۵",
    currency: "AFN",
    note: "",
  };
  await assert.rejects(ledger.saveLimitedChange(view, { ...input, amount: "10000000000" }));
  await assert.rejects(ledger.saveLimitedChange(view, { ...input, relationship: "unlisted" }));
  assert.equal(posted.length, 0);
  await assert.rejects(ledger.saveLimitedChange(view, input), /timeout/);
  assert.equal(posted[0].payload.amount_afn, 123.45);
  const pending = await ledger.loadLimitedBook("book");
  assert.equal(readiness.at(-1),"1");
  assert.equal(pending.pending, true);
  dropResponse = false;
  await ledger.saveLimitedChange(pending);
  assert.deepEqual(posted[1], posted[0], "timeout retry must reuse all signed bytes");
  assert.equal(posted[1].payload.receipt_method, undefined);
  await ledger.saveLimitedChange(view, { ...input, type: "payment" });
  assert.equal(posted[2].payload.receipt_method, "cash");
  view.ledger.enabled_currencies.push("XAG");
  await ledger.saveLimitedChange(view, { ...input, type: "payment", currency: "XAG" });
  assert.equal(posted[3].payload.receipt_method, "other", "silver stays noncash");
  assert.equal((await ledger.loadLimitedBook("book")).pending, false);
  let version = 0;
  for (const action of ["other", "person", "accepted", "knownPerson", "undo", "omit"]) {
    const currency = action === "other" ? "AFN" : "IRR";
    Object.assign(projected, { rial_version: version, enabled_currencies: ["IRR", "AFN"] });
    const old = await ledger.loadLimitedBook("book");
    dropResponse = true;
    await assert.rejects(
      ledger.saveLimitedChange(
        old,
        action === "person" || action === "knownPerson"
          ? { kind: "person", name: "New" }
          : { ...input, currency },
      ),
      /timeout/,
    );
    dropResponse = false;
    const signed = posted.at(-1);
    const before: number = posted.length;
    Object.assign(projected, { rial_version: ++version, enabled_currencies: ["IRT", "AFN"] });
    if (action === "accepted") Object.assign(projected, { entries: [{ id: signed.target_id }] });
    if (action === "knownPerson")
      projected.people.push({
        relationship_id: signed.relationship_id,
        name: "New",
        read_only: false,
      });
    let fresh = await ledger.loadLimitedBook("book");
    if (action === "omit" || action === "undo") {
      assert.equal(fresh.held?.currency, "IRR");
      assert.equal(fresh.held?.amount, 123.45);
      assert.equal(fresh.held?.name, projected.people[0].name);
      await assert.rejects(ledger.saveLimitedChange(fresh), /rial_local_work_pending/);
      if (action === "omit") {
        await assert.rejects(
          ledger.omitLimitedChange({ ...fresh, held: { ...fresh.held, id: "stale" } }),
        );
        await ledger.omitLimitedChange(fresh);
      } else {
        Object.assign(projected, { rial_version: ++version, enabled_currencies: ["IRR", "AFN"] });
        fresh = await ledger.loadLimitedBook("book");
      }
    }
    if (action !== "omit") await ledger.saveLimitedChange(fresh);
    if (["accepted", "knownPerson", "omit"].includes(action)) assert.equal(posted.length, before);
    else {
      assert.equal(versions.at(-1), String(version));
      assert.deepEqual(posted.at(-1), signed);
    }
    assert.equal((await ledger.loadLimitedBook("book")).pending, false);
  }
  denied = true;
  await assert.rejects(ledger.saveLimitedChange(view, input), /visibility_restricted/);
  assert.equal((await ledger.loadLimitedBook("book")).pending, false);
  projected.device_registered = projected.member_registered = false;
  const admitted = await ledger.loadLimitedBook("book");
  assert.equal(admitted.ledger.device_registered, true);
  assert.equal(admitted.ledger.member_registered, true);
  projected.visibility = full;
  await assert.rejects(ledger.loadLimitedBook("book"), /limited_access_changed/);
  console.log("PASS limited access, role transitions, hidden totals and signed retry behavior");
}

void check().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
