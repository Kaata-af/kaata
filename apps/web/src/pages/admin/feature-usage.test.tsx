import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AuthError } from "./api";
import { FeatureUsageCard } from "./FeatureUsageCard";
import { fetchFeatureUsage, parseFeatureUsage, type FeatureUsage } from "./feature-usage";

const report: FeatureUsage = {
  generated_at: "2026-11-17T10:30:00Z",
  timezone: "Asia/Kabul",
  window_days: 7,
  period_start: "2026-11-10T19:30:00Z",
  eligible_accounts: 24,
  friends: { accounts: 12, connections: 7, pending_requests: 3, new_connections: 2 },
  shared_tallies: {
    accounts: 9,
    tallies: 5,
    pending_invites: 1,
    recording_accounts: 4,
    entries: 13,
  },
  shared_kaatas: { accounts: 6, kaatas: 2, pending_invites: 3 },
  tally_notes: { accounts: 3, notes: 8, kaatas: 4 },
};

test("collaboration separates current account adoption from recent actions", () => {
  const html = renderToStaticMarkup(<FeatureUsageCard usage={report} days={7} />);
  assert.match(html, /Friends &amp; collaboration/);
  assert.match(html, /Friends<\/h3><p[^>]*>12<\/p>/);
  assert.match(html, /Shared tallies<\/h3><p[^>]*>9<\/p>/);
  assert.match(html, /Shared kaatas<\/h3><p[^>]*>6<\/p>/);
  assert.match(html, /Tally notes<\/h3><p[^>]*>3<\/p>/);
  assert.match(html, /Signed-in accounts · connected now/);
  assert.match(html, /Accepted in last 7 days · still connected<\/dt><dd[^>]*>2<\/dd>/);
  assert.match(html, /Accounts recording · last 7 days<\/dt><dd[^>]*>4<\/dd>/);
  assert.match(html, /Entries added · last 7 days<\/dt><dd[^>]*>13<\/dd>/);
  assert.match(html, /Pending invitations · all kaatas/);
  assert.match(html, /today and the previous 6 Kabul days, through Nov 17, 2026, 15:00 Kabul time/);
  assert.match(html, /multi-currency shared tally counts once/);
  assert.match(html, /Operator and test data are excluded/);
  assert.match(html, /Screen views and time spent are not measured/);
  assert.match(html, /aria-pressed="true"[^>]*>7 days/);
});

test("a genuine empty report keeps all zeroes visible without pretending it is unavailable", () => {
  const empty: FeatureUsage = {
    ...report,
    eligible_accounts: 0,
    friends: { accounts: 0, connections: 0, pending_requests: 0, new_connections: 0 },
    shared_tallies: {
      accounts: 0,
      tallies: 0,
      pending_invites: 0,
      recording_accounts: 0,
      entries: 0,
    },
    shared_kaatas: { accounts: 0, kaatas: 0, pending_invites: 0 },
    tally_notes: { accounts: 0, notes: 0, kaatas: 0 },
  };
  assert.deepEqual(parseFeatureUsage(empty), empty);
  const html = renderToStaticMarkup(<FeatureUsageCard usage={empty} days={7} />);
  assert.match(html, /Friends<\/h3><p[^>]*>0<\/p>/);
  assert.match(html, /Notes added<\/dt><dd[^>]*>0<\/dd>/);
  assert.doesNotMatch(html, /unavailable|NaN|Infinity/);
});

test("missing reports and another period's cached report do not invent zero usage", () => {
  for (const usage of [null, undefined, report]) {
    const html = renderToStaticMarkup(<FeatureUsageCard usage={usage} days={30} />);
    assert.match(html, /Feature usage is currently unavailable/);
    assert.doesNotMatch(html, /Accepted connections|Accounts recording|>0<\/dd>/);
  }
  const html = renderToStaticMarkup(
    <FeatureUsageCard
      usage={report}
      days={30}
      status={<p role="status">Loading feature usage…</p>}
    />,
  );
  assert.match(html, /Loading feature usage/);
  assert.doesNotMatch(html, /currently unavailable|Accepted connections/);
});

test("report validation rejects unknown units, missing counts, and a mismatched period", () => {
  assert.deepEqual(parseFeatureUsage(report, 7), report);
  for (const value of [
    null,
    [],
    {},
    { ...report, timezone: "UTC" },
    { ...report, window_days: 14 },
    { ...report, generated_at: "2026-11-17" },
    { ...report, period_start: "bad date" },
    { ...report, period_start: "2026-11-18T00:00:00Z" },
    { ...report, eligible_accounts: undefined },
    { ...report, friends: null },
    { ...report, friends: { ...report.friends, accounts: -1 } },
    { ...report, shared_tallies: { ...report.shared_tallies, entries: 1.5 } },
    { ...report, shared_kaatas: { ...report.shared_kaatas, pending_invites: "3" } },
    { ...report, tally_notes: { ...report.tally_notes, accounts: Number.MAX_SAFE_INTEGER + 1 } },
  ]) {
    assert.throws(() => parseFeatureUsage(value), /report was incomplete/);
  }
  assert.throws(() => parseFeatureUsage(report, 30), /report was incomplete/);
});

test("transport preserves authorization errors and distinguishes unsupported reports from failures", async () => {
  const original = globalThis.fetch;
  const controller = new AbortController();
  try {
    globalThis.fetch = (async (input, init) => {
      assert.match(String(input), /\/v1\/admin\/feature-usage\?days=7$/);
      assert.deepEqual(init?.headers, { Authorization: "Bearer test-admin-key" });
      assert.equal(init?.signal?.aborted, false);
      assert.equal(init?.cache, "no-store");
      return new Response(JSON.stringify(report), { status: 200 });
    }) as typeof fetch;
    assert.deepEqual(await fetchFeatureUsage("test-admin-key", 7, controller.signal), report);

    for (const status of [404, 501]) {
      globalThis.fetch = (async () => new Response(null, { status })) as typeof fetch;
      assert.equal(await fetchFeatureUsage("test", 7), null);
    }
    globalThis.fetch = (async () => new Response(null, { status: 401 })) as typeof fetch;
    await assert.rejects(() => fetchFeatureUsage("test", 7), AuthError);
    globalThis.fetch = (async () => new Response(null, { status: 500 })) as typeof fetch;
    await assert.rejects(() => fetchFeatureUsage("test", 7), /Server error \(500\)/);
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ...report, friends: {} }), { status: 200 })) as typeof fetch;
    await assert.rejects(() => fetchFeatureUsage("test", 7), /report was incomplete/);
  } finally {
    globalThis.fetch = original;
  }
});
