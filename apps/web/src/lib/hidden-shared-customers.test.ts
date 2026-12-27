import assert from "node:assert/strict";
import { test } from "node:test";
import type { SharedCustomerPreference } from "../../../mobile/lib/vault-preferences-model";

test("personal visibility and invitation withdrawal keep account and issuance scope", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const fetchBefore = globalThis.fetch;
  const cache = new Map<string, string>();
  const storage = {
    getItem: (key: string) => cache.get(key) ?? null,
    setItem: (key: string, value: string) => cache.set(key, value),
    removeItem: (key: string) => cache.delete(key),
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      localStorage: storage,
      sessionStorage: storage,
    }),
  });
  try {
    const auth = await import("./web-auth");
    const client = await import("./hidden-shared-customers");
    const { withdrawMemberInvitation } = await import("./member-invitations");
    const { listWebVaults, getWebLedger } = await import("./web-ledger");
    const account_id = crypto.randomUUID(),
      install_id = crypto.randomUUID();
    function login(account: string) {
      const payload = btoa(
        JSON.stringify({ account_id: account, install_id, exp: Date.now() / 1000 + 600 }),
      );
      storage.setItem(
        "kaata_web_session_v2",
        JSON.stringify({
          account_id: account,
          install_id,
          session_jwt: `x.${payload}.x`,
          default_vault_id: null,
          user: { has_password: false },
        }),
      );
    }
    login(account_id);
    const vault = crypto.randomUUID(),
      rel = crypto.randomUUID(),
      id = crypto.randomUUID();
    const invitation = {
      invite_id: id,
      kind: "account",
      account_id: crypto.randomUUID(),
      role: "clerk",
      invited_at: "2026-12-25T10:20:00Z",
      expires_at: "2027-01-01T10:20:00Z",
      can_withdraw: true,
      name: "Member",
      picture_url: "photo",
    };
    let failure = "";
    let remote: SharedCustomerPreference | undefined;
    const writes: string[] = [];
    globalThis.fetch = (async (url, init) => {
      const path = new URL(String(url)).pathname;
      assert.equal(
        new Headers(init?.headers).get("Authorization"),
        "Bearer " + auth.getWebSession()?.session_jwt,
      );
      if (path === "/v1/sync/ledger") {
        if (new Headers(init?.headers).has("If-None-Match")) return new Response(null, { status: 304 });
        return Response.json({ vault_id: vault, people: [], entries: [] }, { headers: { ETag: '"one"' } });
      }
      if (path === "/v1/vaults")
        return Response.json({
          vaults: [
            {
              vault_id: vault,
              members: [{ account_id, picture_url: "picture", custom_role_name: "My role" }],
              sent_invitations: [invitation, { ...invitation, invite_id: "../bad" }],
            },
          ],
        });
      if (init?.method === "DELETE") {
        assert.equal(path, `/v1/vaults/${vault}/invites/${id}`);
        if (failure)
          return Response.json(
            { error_code: failure },
            { status: failure === "owner_only" ? 403 : 409 },
          );
        return new Response(null, { status: 204 });
      }
      const base = `/v1/vaults/${vault}/shared-customer-list-preferences`;
      if (init?.method === "PUT") {
        assert.equal(path, base + "/" + rel);
        const body = JSON.parse(String(init.body));
        assert.deepEqual(Object.keys(body).sort(), ["changed_at_ms", "hidden", "mutation_id"]);
        writes.push(body.mutation_id);
        remote = { ...body, relationship_id: rel, has_new_activity: false, pending_for_you: false };
        if (failure === "lost") throw new Error("lost response");
        return Response.json(remote);
      }
      assert.equal(path, base);
      return Response.json({ preferences: remote ? [remote] : [] });
    }) as typeof fetch;
    const listed = (await listWebVaults()).vaults[0];
    assert.deepEqual(listed.sent_invitations, [invitation]);
    assert.equal(listed.members?.[0].custom_role_name, "My role");
    assert.deepEqual(await withdrawMemberInvitation(vault, id), { ok: true });
    for (const [code, reason] of [
      ["invite_ended", "already_ended"],
      ["invite_already_accepted", "already_accepted"],
      ["owner_only", "not_allowed"],
    ]) {
      failure = code;
      assert.deepEqual(await withdrawMemberInvitation(vault, id), { ok: false, reason });
    }
    let changes = 0;
    const off = client.subscribeHiddenSharedCustomers(() => changes++);
    failure = "lost";
    await client.hideSharedCustomer(vault, rel);
    assert.ok(client.readHiddenSharedCustomers(vault).has(rel));
    await client.flushHiddenSharedCustomers(null);
    assert.ok(client.hiddenSharedCustomerState(vault).get(rel)?.queued);
    failure = "";
    await client.flushHiddenSharedCustomers(null);
    assert.ok(writes.length >= 2 && new Set(writes).size === 1);
    assert.equal(client.hiddenSharedCustomerState(vault).get(rel)?.queued, false);
    assert.equal(client.readHiddenSharedCustomers(crypto.randomUUID()).size, 0);
    login(crypto.randomUUID());
    assert.equal(client.readHiddenSharedCustomers(vault).size, 0);
    login(account_id);
    await getWebLedger(vault);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(client.readHiddenSharedCustomers(vault).has(rel));
    remote = { ...remote!, has_new_activity: true, pending_for_you: true };
    await getWebLedger(vault);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(client.hiddenSharedCustomerState(vault).get(rel)?.has_new_activity);
    assert.ok(client.readHiddenSharedCustomers(vault).has(rel));
    await client.showSharedCustomer(vault, rel);
    await client.flushHiddenSharedCustomers(vault);
    assert.equal(remote.hidden, false);
    assert.ok(changes >= 4);
    off();
    auth.clearWebSession();
    assert.equal(client.hiddenSharedCustomerState(vault).size, 0);
    assert.ok(!storage.getItem("kaata_hidden_shared_v1"));
  } finally {
    globalThis.fetch = fetchBefore;
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
