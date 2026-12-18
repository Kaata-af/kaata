import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { AdminTokenContext } from "./api";
import { Freshness } from "./Freshness";

function render(client: QueryClient, token = "test-key") {
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AdminTokenContext.Provider value={token}>
        <Freshness />
      </AdminTokenContext.Provider>
    </QueryClientProvider>,
  );
}

function watch(client: QueryClient, queryKey: unknown[], data: unknown) {
  client.setQueryData(queryKey, data, { updatedAt: Date.parse("2026-10-10T12:00:00Z") });
  return new QueryObserver(client, { queryKey, staleTime: Infinity }).subscribe(() => {});
}

test("freshness follows only active reports for this operator without starting a stats query", () => {
  const client = new QueryClient();
  assert.equal(render(client), "");
  assert.equal(client.getQueryCache().getAll().length, 0);
  const stopCompare = watch(client, ["admin", "day-comparison", "test-key", "last7", ""], {
    generated_at: "2026-10-10T10:00:00Z",
  });
  const stopOther = watch(client, ["admin", "stats", "other-key", 30, "day"], {
    generated_at: "2026-10-10T11:00:00Z",
    activity_timezone_since: "2026-09-01",
  });
  const html = render(client);
  assert.match(html, /Updated .*Oct 10, 2026, 14:30 Kabul/);
  assert.doesNotMatch(html, /UTC day boundaries/);
  assert.equal(client.getQueryCache().getAll().length, 2);
  stopCompare();
  assert.equal(render(client), "");
  const stopFeature = watch(client, ["admin", "feature-usage", 7, "test-key"], {
    generated_at: "2026-10-10T09:00:00Z",
  });
  assert.match(render(client), /Oct 10, 2026, 13:30 Kabul/);
  assert.match(render(client, "other-key"), /Charts and cohorts before 2026-09-01/);
  stopFeature();
  stopOther();
  client.clear();
});

test("missing server times use a labeled receipt time and refresh failures retain cached data", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const queryKey = ["admin", "sponsor-placement", "test-key"];
  const stop = watch(client, queryKey, { generated_at: "invalid" });
  assert.match(render(client), /Received .*Oct 10, 2026, 16:30 Kabul/);
  await assert.rejects(
    client.fetchQuery({ queryKey, queryFn: () => Promise.reject(new Error("unavailable")) }),
  );
  assert.match(render(client), /Refresh failed .*Received .*16:30 Kabul/);
  stop();
  client.clear();
});

test("a fresh secondary response does not hide an older report on the same page", () => {
  const client = new QueryClient();
  const stopStats = watch(client, ["admin", "stats", "test-key", 30, "day"], {
    generated_at: "2026-10-10T10:00:00Z",
  });
  const stopGrowth = watch(client, ["admin", "growth", "test-key"], {
    generated_at: "2026-10-10T11:30:00Z",
  });
  assert.match(render(client), /Oldest report .*Updated .*Oct 10, 2026, 14:30 Kabul/);
  stopStats();
  assert.match(render(client), /Updated .*Oct 10, 2026, 16:00 Kabul/);
  stopGrowth();
  client.clear();
});
