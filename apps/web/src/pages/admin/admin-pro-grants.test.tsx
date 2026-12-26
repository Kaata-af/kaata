import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { AdminProGrants, grantChangeNotice, grantEffect } from "./AdminProGrants";
import { AdminProPayments } from "./AdminProPayments";
import { adminProKey, type AdminProStatus } from "./admin-pro";
import {
  AdminProGrantError,
  changeAdminProGrant,
  parseAdminProGrant,
  proGrantEndDay,
  proGrantExpiry,
  type AdminProGrantAction,
} from "./admin-pro-grants";
import { AdminTokenContext, AuthError } from "./api";

const ACCOUNT = "00000000-0000-4000-8000-000000000001";
const GRANT = "00000000-0000-4000-8000-000000000002";
const REVOKE = "00000000-0000-4000-8000-000000000003";
const TOKEN = "test-operator-key";
const GRANTED = "2026-11-07T09:30:00Z";
const EXPIRES = "2026-12-07T19:29:59Z";
const PAID = "2026-12-08T12:30:00Z";
const grant = { id: GRANT, granted_at: GRANTED, expires_at: EXPIRES };
const revoked = { ...grant, revoked_at: "2026-11-10T12:00:00Z" };
const grantAction: AdminProGrantAction = {
  kind: "grant",
  operation_id: GRANT,
  expires_at: EXPIRES,
};
const revokeAction: AdminProGrantAction = {
  kind: "revoke",
  operation_id: REVOKE,
  grant_id: GRANT,
};

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("complimentary access end dates are interpreted in Kabul and calendar rollover is rejected", () => {
  const now = Date.parse("2026-12-07T05:00:00Z");
  assert.equal(proGrantExpiry("2026-12-07", now), "2026-12-07T19:29:59.000Z");
  assert.equal(proGrantExpiry("2026-12-06", now), null);
  assert.equal(proGrantExpiry("2027-02-29", now), null);
  assert.equal(proGrantExpiry("2028-02-29", now), "2028-02-29T19:29:59.000Z");
  assert.equal(proGrantExpiry("2026-12-07", Date.parse(EXPIRES)), null);
});

test("calendar shortcuts match the paid period in Kabul across short months and leap years", () => {
  const jan31 = Date.parse("2027-01-30T19:30:00Z");
  assert.equal(proGrantEndDay({ months: 1 }, jan31), "2027-02-28");
  assert.equal(proGrantEndDay({ days: 30 }, jan31), "2027-03-02");
  const newYear = Date.parse("2027-12-31T19:30:00Z");
  assert.equal(proGrantEndDay({ days: 7 }, newYear), "2028-01-08");
  assert.equal(proGrantEndDay({ years: 1 }, newYear), "2029-01-01");
  assert.equal(proGrantEndDay({ years: 2 }, newYear), "2030-01-01");
  assert.equal(proGrantEndDay({ years: 5 }, newYear), "2033-01-01");

  const leapDay = Date.parse("2028-02-28T19:30:00Z");
  const endDay = proGrantEndDay({ years: 5 }, leapDay);
  assert.equal(endDay, "2033-02-28");
  assert.equal(proGrantExpiry(endDay, leapDay), "2033-02-28T19:29:59.000Z");
});

test("history accepts missing reasons and validates older notes when present", () => {
  assert.deepEqual(parseAdminProGrant(grant), grant);
  assert.deepEqual(parseAdminProGrant(revoked), revoked);
  const legacy = { ...revoked, reason: "Support trial", revoke_reason: "Trial ended" };
  assert.deepEqual(parseAdminProGrant(legacy), legacy);
  assert.deepEqual(parseAdminProGrant({ ...revoked, reason: legacy.reason }), {
    ...revoked,
    reason: legacy.reason,
  });
  assert.throws(() => parseAdminProGrant({ ...grant, revoke_reason: "Trial ended" }));
  assert.throws(() => parseAdminProGrant({ ...grant, reason: "Support\ntrial" }));
  assert.throws(() => parseAdminProGrant({ ...revoked, revoke_reason: "ص".repeat(241) }));
});

test("a grant request can be retried with the same operation ID after a lost response", async () => {
  const writes: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, `/v1/admin/users/${ACCOUNT}/pro/grants`);
    assert.equal(url.search, "");
    assert.equal(init?.method, "POST");
    assert.equal(new Headers(init?.headers).get("Authorization"), `Bearer ${TOKEN}`);
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.cache, "no-store");
    writes.push(String(init?.body));
    if (writes.length === 1) throw new TypeError("Connection dropped");
    return Response.json({ grant, duplicate: true });
  };
  await assert.rejects(
    () => changeAdminProGrant(TOKEN, ACCOUNT, grantAction),
    (error: unknown) => error instanceof AdminProGrantError && error.kind === "unconfirmed",
  );
  assert.deepEqual(await changeAdminProGrant(TOKEN, ACCOUNT, grantAction), {
    grant,
    duplicate: true,
  });
  assert.equal(writes.length, 2);
  assert.equal(writes[0], writes[1]);
  assert.deepEqual(JSON.parse(writes[0]), {
    operation_id: GRANT,
    expires_at: EXPIRES,
  });
});

test("a revoke requires confirmation that the targeted grant was revoked", async () => {
  globalThis.fetch = async (input, init) => {
    assert.equal(
      new URL(String(input)).pathname,
      `/v1/admin/users/${ACCOUNT}/pro/grants/${GRANT}/revoke`,
    );
    assert.deepEqual(JSON.parse(String(init?.body)), { operation_id: REVOKE });
    return Response.json({ grant: revoked, duplicate: false });
  };
  assert.deepEqual(await changeAdminProGrant(TOKEN, ACCOUNT, revokeAction), {
    grant: revoked,
    duplicate: false,
  });
  for (const invalid of [grant, { ...revoked, id: REVOKE }, { ...grant, revoked_at: "bad" }]) {
    globalThis.fetch = async () => Response.json({ grant: invalid, duplicate: false });
    await assert.rejects(
      () => changeAdminProGrant(TOKEN, ACCOUNT, revokeAction),
      (error: unknown) => error instanceof AdminProGrantError && error.kind === "unconfirmed",
    );
  }
});

test("a grant retry after revocation cannot claim restored Gold, and a new grant can", async () => {
  const replacement = { ...grant, id: "00000000-0000-4000-8000-000000000004" };
  const operations: string[] = [];
  globalThis.fetch = async (_, init) => {
    const { operation_id } = JSON.parse(String(init?.body));
    operations.push(operation_id);
    const duplicate = operation_id === GRANT;
    return Response.json({ grant: duplicate ? revoked : replacement, duplicate });
  };
  const prior = await changeAdminProGrant(TOKEN, ACCOUNT, grantAction);
  assert.match(grantChangeNotice("grant", prior.grant.id, null), /no longer active/);
  const restored = await changeAdminProGrant(TOKEN, ACCOUNT, {
    ...grantAction,
    operation_id: replacement.id,
  });
  assert.deepEqual(operations, [GRANT, replacement.id]);
  assert.match(
    grantChangeNotice("grant", restored.grant.id, replacement),
    /Gold is active through Dec 7, 2026, 23:59 Kabul time/,
  );
  assert.match(grantChangeNotice("revoke", GRANT, replacement), /different complimentary grant/);
});

test("outdated access and operator authentication failures remain distinct", async () => {
  globalThis.fetch = async () => Response.json({}, { status: 409 });
  await assert.rejects(
    () => changeAdminProGrant(TOKEN, ACCOUNT, revokeAction),
    (error: unknown) => error instanceof AdminProGrantError && error.kind === "conflict",
  );
  globalThis.fetch = async () => Response.json({}, { status: 401 });
  await assert.rejects(() => changeAdminProGrant(TOKEN, ACCOUNT, grantAction), AuthError);
});

test("a grant review explains overlapping paid time and whether revoking returns to free", () => {
  assert.match(grantEffect(grantAction, PAID), /already covers this period/);
  assert.match(
    grantEffect(revokeAction, PAID, Date.parse(GRANTED)),
    /Dec 8, 2026, 17:00 Kabul time/,
  );
  assert.match(grantEffect(revokeAction, PAID, Date.parse(PAID)), /free plan/);
  assert.match(grantEffect(revokeAction, null), /free plan/);
});

test("admin shows paid time separately and offers grant or revoke according to the current grant", () => {
  const status: AdminProStatus = {
    account_id: ACCOUNT,
    status: "active",
    subscription_expires_at: PAID,
    plans: [],
    payments: [],
    pending_checkout: false,
    grants_available: true,
    paid_expires_at: PAID,
    manual_grant: grant,
    grant_history: [grant],
  };
  const client = new QueryClient();
  const render = (data: AdminProStatus, accountPage = false) => {
    client.setQueryData(adminProKey(TOKEN, ACCOUNT), data);
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <AdminTokenContext.Provider value={TOKEN}>
          {accountPage ? (
            <AdminProPayments
              accountID={ACCOUNT}
              accountName="Customer"
              accountContact="+93700111222"
              firstActiveOn="2026-10-11"
              initialAction="grant"
            />
          ) : (
            <AdminProGrants accountID={ACCOUNT} accountName="Customer" status={data} />
          )}
        </AdminTokenContext.Provider>
      </QueryClientProvider>,
    );
  };
  const active = render(status, true);
  assert.match(active, /\+93700111222[\s\S]*Active since <time dateTime="2026-10-11">Oct 11, 2026<\/time>/);
  assert.match(active, /Paid through/);
  assert.match(active, /Dec 8, 2026, 17:00 Kabul time/);
  assert.match(active, /Through Dec 7, 2026, 23:59 Kabul time/);
  assert.match(active, /Revoke manual grant/);
  assert.doesNotMatch(active, /Grant Gold/);
  const past = { ...status, manual_grant: null, grant_history: [revoked] };
  const history = render(past);
  assert.match(history, /Grant Gold/);
  assert.match(history, /No active grant/);
  assert.match(history, /Complimentary access history/);
  assert.match(history, /Revoked Nov 10, 2026, 16:30 Kabul time/);
  assert.doesNotMatch(history, /Kabul time ·/);
  const legacy = render({
    ...past,
    grant_history: [{ ...revoked, reason: "Support trial", revoke_reason: "Trial ended" }],
  });
  assert.match(legacy, /Support trial/);
  assert.match(legacy, /Trial ended/);
  assert.match(render(past, true), /Dec 8, 2026, 17:00 Kabul time/);
  assert.doesNotMatch(history, /Revoke manual grant/);
  client.clear();
});
