import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import {
  activityQuery,
  AdminTokenContext,
  dayComparisonQuery,
  fetchAdmin,
  retryAdminRead,
} from "./api";
import { comparisonSelection } from "./DayComparison";
import { parseComparisonPreferences } from "./day-comparison-model";
import { Overview, OverviewReport, overviewReport } from "./Overview";

function render(report?: ReturnType<typeof overviewReport>, client = new QueryClient()) {
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AdminTokenContext.Provider value="test">
        {report ? <OverviewReport report={report} /> : <Overview />}
      </AdminTokenContext.Provider>
    </QueryClientProvider>,
  );
  const keys = client
    .getQueryCache()
    .getAll()
    .map((query) => query.queryKey);
  client.clear();
  return { html, keys };
}

function activityData() {
  return {
    bucket: "day",
    points: 30,
    series: Array.from({ length: 30 }, (_, i) => ({
      t: new Date(Date.UTC(2026, 10, 18 + i)).toISOString().slice(0, 10),
      installs: 0,
      active: 0,
    })),
    generated_at: "2026-12-17T10:00:00Z",
  };
}

test("Activity opens on Daily and loads business insights only on Summary", () => {
  const { html, keys } = render();
  assert.match(html, /App activity &amp; device history/);
  assert.match(html, /aria-pressed="true"[^>]*>Daily<\/button>/);
  assert.doesNotMatch(html, /Latest app setups|Weekly activity|Loading feature usage/);
  assert.doesNotMatch(html, /href="\/revenue"|href="\/big-networks"/);
  assert.deepEqual(keys, [["admin", "activity", "test", 30, "day"]]);
  const summary = render("summary").html;
  assert.match(summary, /href="\/revenue"/);
  assert.match(summary, /href="\/big-networks"/);
  assert.equal(overviewReport("/"), "activity");
  assert.equal(overviewReport("/overview?report=unknown"), "activity");
  assert.equal(overviewReport("/users?report=features"), "activity");
  assert.equal(overviewReport("/overview?report=devices"), "devices");
  for (const [id, reports] of [
    ["summary", ["big-networks", "revenue", "stats"]],
    ["growth", ["growth", "stats"]],
    ["devices", ["stats"]],
    ["web", ["stats", "web-usage"]],
    ["features", ["feature-usage"]],
  ] as const) {
    const href = `/overview?report=${id}`;
    assert.ok(html.includes(`href="${href}"`));
    assert.equal(overviewReport(href), id);
    assert.deepEqual(
      render(id)
        .keys.map((key) => key[1])
        .sort(),
      reports,
    );
  }
});

test("Daily and saved Compare reuse independent cache entries when switching", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, retry: false } },
  });
  const selection = comparisonSelection(
    parseComparisonPreferences({
      preset: "custom",
      customDates: ["2026-12-16", "2026-12-15"],
    }),
  );
  const daily = activityQuery("test", 30, "day");
  const compare = dayComparisonQuery("test", selection);
  const requests: URL[] = [];
  const original = globalThis.fetch;
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requests.push(new URL(String(input), "https://example.test"));
      return Response.json(
        requests.length === 1 ? activityData() : { generated_at: "2026-12-17T10:00:00Z" },
      );
    }) as typeof fetch;
    await client.fetchQuery(daily);
    await client.prefetchQuery(compare);
    for (let n = 0; n < 3; n++) {
      const compareObserver = new QueryObserver(client, dayComparisonQuery("test", selection));
      const stopCompare = compareObserver.subscribe(() => {});
      assert.equal(compareObserver.getCurrentResult().isSuccess, true);
      stopCompare();
      const dailyObserver = new QueryObserver(client, daily);
      const stopDaily = dailyObserver.subscribe(() => {});
      assert.equal(dailyObserver.getCurrentResult().isSuccess, true);
      stopDaily();
    }
    assert.equal(requests.length, 2);
    assert.equal(requests[0].searchParams.get("scope"), "activity");
    assert.equal(requests[1].searchParams.get("days"), "2026-12-16,2026-12-15");
    assert.equal(client.getQueryData(["admin", "stats", "test", 30, "day"]), undefined);
    assert.equal(client.getQueryData(activityQuery("test", 30, "hour").queryKey), undefined);
    assert.equal(client.getQueryData(dayComparisonQuery("other", selection).queryKey), undefined);
    assert.equal(
      client.getQueryData(dayComparisonQuery("test", { preset: "last7" }).queryKey),
      undefined,
    );
  } finally {
    globalThis.fetch = original;
    client.clear();
  }
});

test("a failed initial report offers retry, a failed refresh keeps only that range's last chart", async () => {
  const original = globalThis.fetch;
  // Render the settled observer state without starting a new mount-time fetch.
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: retryAdminRead, retryOnMount: false, refetchOnMount: false },
    },
  });
  const daily = activityQuery("test", 30, "day");
  let reads = 0;
  try {
    globalThis.fetch = (async (_url, init) => {
      reads++;
      assert.equal(init?.cache, "no-store");
      return new Response(null, { status: 500 });
    }) as typeof fetch;
    await assert.rejects(client.fetchQuery(daily), /Server error \(500\)/);
    assert.equal(reads, 1);
    const empty = render("activity", client).html;
    assert.match(empty, /Retry/);
    assert.doesNotMatch(empty, /No activity|last successful chart/);

    client.setQueryData(daily.queryKey, activityData());
    await assert.rejects(client.fetchQuery(daily), /Server error \(500\)/);
    const retained = render("activity", client).html;
    assert.match(retained, /Retry/);
    assert.match(retained, /Showing the last successful chart/);
    assert.match(retained, /No activity in these 30 days/);
  } finally {
    globalThis.fetch = original;
    client.clear();
  }
});

test("an incomplete or mismatched activity response is never shown as zero activity", async () => {
  const original = globalThis.fetch;
  try {
    for (const patch of [{ series: [] }, { bucket: "hour" }, { points: 7 }]) {
      globalThis.fetch = (async () =>
        Response.json({ ...activityData(), ...patch })) as typeof fetch;
      await assert.rejects(activityQuery("test", 30, "day").queryFn({}), /incomplete/);
    }
  } finally {
    globalThis.fetch = original;
  }
});

test("dashboard reads expire, abort when unmounted, and can load again on return", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: retryAdminRead } } });
  const original = globalThis.fetch;
  const daily = activityQuery("test", 30, "day");
  let signal: AbortSignal | null | undefined;
  try {
    globalThis.fetch = (async (_url, init) => {
      signal = init?.signal;
      assert.ok(signal);
      const observed = signal;
      return new Promise<Response>((_resolve, reject) => {
        const hung = setTimeout(() => reject(new Error("request was not cancelled")), 250);
        observed.addEventListener(
          "abort",
          () => {
            clearTimeout(hung);
            reject(observed.reason);
          },
          { once: true },
        );
      });
    }) as typeof fetch;
    await assert.rejects(
      fetchAdmin("/v1/admin/stats", "test", { timeoutMs: 5 }),
      (error: Error) => error.name === "TimeoutError",
    );
    assert.equal(retryAdminRead(0, new DOMException("Timed out", "TimeoutError")), false);
    const observer = new QueryObserver(client, daily);
    const stop = observer.subscribe(() => {});
    assert.equal(signal?.aborted, false);
    stop();
    assert.equal(signal?.aborted, true);
    assert.equal(client.getQueryState(daily.queryKey)?.fetchStatus, "idle");

    globalThis.fetch = (async () => Response.json(activityData())) as typeof fetch;
    const updated = await client.fetchQuery(daily);
    assert.equal(updated.series.length, 30);
  } finally {
    globalThis.fetch = original;
    client.clear();
  }
});
