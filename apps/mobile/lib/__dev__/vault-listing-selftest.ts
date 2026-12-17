// A fresh install may skip recovery only after a valid empty listing.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { SessionSnapshot } from "../auth";
import type { VaultListing } from "../vault-api";
import { compileUI } from "./ui-fixture";

async function checkListings() {
  const session = { accountId: randomUUID(), jwt: "token", bindingVersion: 1 };
  const live: VaultListing = {
    vault_id: randomUUID(),
    name: "Store",
    role: "owner",
    members_count: 1,
    created_at_ms: 1700000000000,
    vault_epoch: 1,
  };
  const archived = { ...live, vault_id: randomUUID(), archived_at_ms: 1800000000000 };
  const online = {
    ...live,
    role: "editor",
    vault_id: randomUUID(),
    visibility: { own_entries_only: true, hide_totals: true, hide_members: false },
  };
  let body: unknown;
  let status = 200;
  let requests = 0;
  const applied: VaultListing[][] = [];
  const limited: VaultListing[][] = [];
  const api = compileUI(
    "../vault-api",
    {
      "./api": { getBackendUrl: async () => "https://fixture.invalid" },
      "./db": {},
      "./db-tx": {},
      "./auth": {
        captureCurrentSession: async () => session,
        applyForCurrentSession: async (expected: SessionSnapshot, work: () => Promise<void>) => {
          assert.equal(expected, session);
          return work();
        },
      },
      "./limited-access": {
        beginLimitedCheck: () => 1,
        updateLimitedListings: async (rows: VaultListing[]) => limited.push(rows),
      },
      "./transaction-access": {
        beginTransactionCheck: () => 1,
        applyTransactionListings: (_: unknown, __: unknown, rows: VaultListing[]) =>
          applied.push(rows),
      },
    },
    {
      fetch: async (url: string) => {
        assert.equal(url, "https://fixture.invalid/v1/vaults");
        requests++;
        return new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  ) as typeof import("../vault-api");

  body = { vaults: [live, archived, online] };
  assert.deepEqual(await api.listVaults(session), [live, archived, online]);
  assert.deepEqual(applied, [[live, archived, online]]);
  assert.deepEqual(limited, [[live, archived, online]]);
  for (const invalid of [
    null,
    {},
    { vaults: null },
    { vaults: {} },
    { vaults: [null] },
    { vaults: [archived, {}] },
    { vaults: [{ ...live, vault_id: "" }] },
    { vaults: [{ ...live, vault_id: "   " }] },
    { vaults: [{ ...live, vault_id: 1 }] },
    { vaults: [{ ...live, archived_at_ms: "false" }] },
    { vaults: [{ ...online, visibility: {} }] },
  ]) {
    body = invalid;
    await assert.rejects(api.listVaults(session), /Invalid vault listing/);
    assert.deepEqual(applied[applied.length - 1], [], "Invalid rows cannot grant access");
    assert.equal(limited.length, 1, "Bad responses never replace online seats");
  }
  body = { vaults: [] };
  assert.deepEqual(await api.listVaults(), []);
  assert.deepEqual(limited[1], [], "An actual empty listing is authoritative");
  const legacy = { vault_id: "old-book", archived_at_ms: null };
  body = { vaults: [legacy] };
  assert.deepEqual(await api.listVaults(), [legacy], "Older replies can omit optional metadata");

  status = 401;
  const expired = (error: unknown) => error instanceof api.ApiError && error.status === 401;
  await assert.rejects(api.listVaults(session), expired);
  const before = requests;
  await assert.rejects(api.listVaults({ ...session, jwt: null }), expired);
  assert.equal(requests, before, "A missing JWT must not send a request");
}

void checkListings().then(() => console.log("Vault listing validation and session checks passed."));
