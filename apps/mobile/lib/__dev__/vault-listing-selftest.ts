// A fresh install may skip recovery only after a valid empty listing.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { SessionSnapshot } from "../auth";
import type { VaultListing } from "../vault-api";
import * as inventory from "../inventory-access";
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
    inventory_access: "manage",
  };
  const archived = { ...live, vault_id: randomUUID(), archived_at_ms: 1800000000000 };
  const online = {
    ...live,
    role: "editor",
    vault_id: randomUUID(),
    visibility: { own_entries_only: true, hide_totals: true, hide_members: false },
  };
  const editor: VaultListing = {
    ...live,
    role: "editor",
    vault_id: randomUUID(),
    inventory_access: "view",
  };
  let body: unknown;
  let status = 200;
  let requests = 0;
  const invitation = {
    invite_id: randomUUID(), account_id: randomUUID(), role: "viewer", kind: "account",
    invited_at: "2026-12-27T07:00:00Z", expires_at: "2027-01-03T07:00:00Z",
    picture_url: "https://example.test/p", can_withdraw: true,
  };
  const applied: VaultListing[][] = [];
  const limited: VaultListing[][] = [];
  const kept: string[][] = [];
  const api = compileUI(
    "../vault-api",
    {
      "./api": { getBackendUrl: async () => "https://fixture.invalid" },
      "./db": {},
      "./db-tx": {
        getActiveVaultIdSyncMaybe: () => live.vault_id,
        getDb: async () => ({
          getFirstAsync: async (_query: string, id: string) => {
            assert.equal(id, live.vault_id);
            return { legacy_currency: "IRR", version: "9" };
          },
        }),
      },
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
      "./inventory-access": inventory,
      "./transaction-store": {
        keepBookGrants: async (
          expected: SessionSnapshot,
          vaults: string[],
          every: string[],
        ) => {
          assert.equal(expected, session);
          kept.push(vaults);
          assert.deepEqual(
            every,
            (body as { vaults: { vault_id: string }[] }).vaults.map((row) => row.vault_id),
          );
        },
      },
    },
    {
      fetch: async (url: string, options: RequestInit) => {
        const version = new Headers(options.headers).get("X-Kaata-Book-Version");
        assert.equal(version, url.endsWith("/v1/vaults") ? null : "9");
        if (options.method === "DELETE") {
          assert.equal(url, `https://fixture.invalid/v1/vaults/${live.vault_id}/invites/${invitation.invite_id}`);
          return status === 204 ? new Response(null, { status }) : Response.json(body, { status });
        }
        if (options.method === "PUT") {
          assert.equal(
            url,
            `https://fixture.invalid/v1/vaults/${live.vault_id}/members/editor/inventory-access`,
          );
          assert.deepEqual(JSON.parse(String(options.body)), { inventory_access: "use" });
        } else assert.equal(url, "https://fixture.invalid/v1/vaults");
        requests++;
        return new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  ) as typeof import("../vault-api");

  const granted = { ...editor, vault_id: randomUUID(), can_access_transactions: true };
  body = { vaults: [live, granted, { ...granted, archived_at_ms: 1800000000000 }] };
  await api.listVaults(session);
  assert.deepEqual(kept, [[granted.vault_id]], "only a listed grant opens the cash book offline");
  applied.length = limited.length = 0;
  body = { vaults: [live, archived, online, editor] };
  assert.deepEqual(await api.listVaults(session), [live, archived, online, editor]);
  assert.deepEqual(applied, [[live, archived, online, editor]]);
  assert.deepEqual(limited, [[live, archived, online, editor]]);
  assert.equal(inventory.getInventoryAccess(session, editor.vault_id, false), "view");
  assert.equal(inventory.getInventoryAccess(session, archived.vault_id, true), "hidden");
  assert.equal(inventory.getInventoryAccess(session, online.vault_id, false), "hidden");
  assert.equal(
    inventory.getInventoryAccess({ ...session, bindingVersion: 2 }, editor.vault_id, false),
    "hidden",
  );
  const stale = inventory.beginInventoryCheck();
  body = { vaults: [{ ...editor, inventory_access: "hidden" }] };
  await api.listVaults(session);
  inventory.applyInventoryListings(session, stale, [editor]);
  assert.equal(inventory.getInventoryAccess(session, editor.vault_id, false), "hidden");
  body = { vaults: [live, archived, online, editor] };
  await api.listVaults(session);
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
    assert.equal(limited.length, 2, "Bad responses never replace online seats");
    assert.equal(kept.length, 4, "Bad responses never end an offline grant");
    assert.equal(inventory.getInventoryAccess(session, editor.vault_id, false), "hidden");
  }
  body = { vaults: [] };
  assert.deepEqual(await api.listVaults(), []);
  assert.deepEqual(limited[2], [], "An actual empty listing is authoritative");
  const legacy = { vault_id: "old-book", archived_at_ms: null };
  body = { vaults: [legacy] };
  assert.deepEqual(await api.listVaults(), [legacy], "Older replies can omit optional metadata");
  body = { account_id: "editor", inventory_access: "use" };
  await api.saveInventoryAccess(live.vault_id, "editor", "use", session);
  body = { account_id: "editor", inventory_access: "view" };
  await assert.rejects(
    api.saveInventoryAccess(live.vault_id, "editor", "use", session),
    /Invalid inventory access response/,
  );

  body = { vaults: [{ ...live, sent_invitations: [invitation, { ...invitation, role: "owner" }] }] };
  assert.deepEqual((await api.listVaults(session))[0].sent_invitations, [invitation]);
  status = 204;
  assert.deepEqual(await api.withdrawMemberInvitation(live.vault_id, invitation.invite_id, session), { ok: true });
  status = 409;
  body = { error_code: "invite_already_accepted" };
  assert.deepEqual(await api.withdrawMemberInvitation(live.vault_id, invitation.invite_id, session), {
    ok: false, reason: "already_accepted",
  });
  status = 401;
  const expired = (error: unknown) => error instanceof api.ApiError && error.status === 401;
  await assert.rejects(api.listVaults(session), expired);
  const before = requests;
  await assert.rejects(api.listVaults({ ...session, jwt: null }), expired);
  assert.equal(requests, before, "A missing JWT must not send a request");
}

void checkListings().then(() => console.log("Vault listing validation and session checks passed."));
