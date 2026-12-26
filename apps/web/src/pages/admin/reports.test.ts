import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { derived, fetchAdmin, forgetReports } from "./api.ts";

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
  forgetReports();
});

test("an unchanged report comes back from memory as the same object", async () => {
  const asked: (string | null)[] = [];
  let body = { total: 1 };
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const mark = new Headers(init.headers).get("If-None-Match");
    asked.push(mark);
    const etag = `W/"${body.total}"`;
    if (mark === etag) return new Response(null, { status: 304 });
    return new Response(JSON.stringify(body), { headers: { ETag: etag } });
  }) as typeof fetch;
  const first = await fetchAdmin("/v1/admin/links", "key");
  assert.equal(await fetchAdmin("/v1/admin/links", "key"), first);
  assert.deepEqual(asked, [null, 'W/"1"']);
  body = { total: 2 };
  assert.deepEqual(await fetchAdmin("/v1/admin/links", "key"), { total: 2 });
  // Another report, another key and a sign-out all start without a memory.
  await fetchAdmin("/v1/admin/links?days=7", "key");
  await fetchAdmin("/v1/admin/links", "another key");
  forgetReports();
  await fetchAdmin("/v1/admin/links", "key");
  assert.deepEqual(asked.slice(3), [null, null, null]);
});

test("work on a report is done once per answer", () => {
  let runs = 0;
  const size = derived((report: { rows: number[] }) => (runs++, report.rows.length));
  const report = { rows: [1, 2] };
  assert.equal(size(report) + size(report), 4);
  assert.equal(size({ rows: [1] }), 1);
  assert.equal(runs, 2);
});
