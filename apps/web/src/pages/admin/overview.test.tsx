import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import {
  activityQuery,
  AdminTokenContext,
  dayComparisonQuery,
  fetchAdmin,
  pastDaysQuery,
  retryAdminRead,
} from "./api";
import { comparisonSelection } from "./DayComparison";
import { parseComparisonPreferences } from "./day-comparison-model";
import { spreadLabels } from "./kit/chart";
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
    ["landing", ["landing"]],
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

// A finished day on which nine tenths had come by 14:30 in Kabul.
function finishedDay(date: string) {
  const points = Array.from({ length: 25 }, (_, hour) => ({
    hour,
    active: hour < 14 ? 0 : hour < 24 ? 900 : 1000,
  }));
  return { date, completed_hours: 24, activity_available: true, points };
}
const THURSDAYS = ["2026-12-10", "2026-12-03", "2026-11-26", "2026-11-19"];

test("the daily chart adds an estimate for the whole day beside what is counted so far", () => {
  const daily = activityData();
  daily.series[29].active = 819;
  daily.series[28].active = 930;
  const draw = (generated_at: string, past?: unknown) => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    client.setQueryData(activityQuery("test", 30, "day").queryKey, { ...daily, generated_at });
    if (past) client.setQueryData(pastDaysQuery("test", "2026-12-17").queryKey, past as never);
    return render("activity", client).html;
  };
  const days = [{ days: THURSDAYS.map(finishedDay) }];
  const html = draw("2026-12-17T10:00:00Z", days);
  assert.match(html, /Estimate for today: about 910, based on the last 4 Thursdays at this time\./);
  assert.match(html, /Whole day, estimated/);
  assert.match(html, /<text class="ka-estimate"[^>]*>≈ 910<\/text>/);
  // What has been counted stays in the chart and in its table.
  assert.match(html, />819<\/text>/);
  assert.match(html, /Dec 17<\/th><td>819<\/td>/);
  // Early in the morning, without past days and with an older chart.
  for (const other of [
    draw("2026-12-17T01:00:00Z", days),
    draw("2026-12-17T10:00:00Z"),
    draw("2026-12-17T10:00:00Z", [null, null]),
    draw("2026-12-18T10:00:00Z", days),
  ]) {
    assert.doesNotMatch(other, /[Ee]stimated?\b(?! appears)|≈/);
    assert.match(other, /Dec 17<\/th><td>819<\/td>/);
  }
});

test("today's new users get an estimate of their own on the same chart", () => {
  const daily = activityData();
  const series = daily.series.map((day, i) => ({
    ...day,
    first_recognized_devices: i === 29 ? 45 : 60,
  }));
  series[29].active = 819;
  const draw = (days: unknown[], newToday = 45) => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    series[29].first_recognized_devices = newToday;
    client.setQueryData(activityQuery("test", 30, "day").queryKey, { ...daily, series });
    client.setQueryData(pastDaysQuery("test", "2026-12-17").queryKey, [{ days }] as never);
    return render("activity", client).html;
  };
  // Three quarters of a day's new devices had come by 14:30 in Kabul.
  const past = THURSDAYS.map(finishedDay).map((day) => ({
    ...day,
    points: day.points.map((point) => ({
      ...point,
      first_recognized_devices: point.hour < 14 ? 0 : point.hour < 24 ? 60 : 80,
    })),
  }));
  const html = draw(past);
  assert.match(
    html,
    /Estimate for today: about 910 active app installs and about 60 new users \(first recognized devices\), based on the last 4 Thursdays at this time\./,
  );
  assert.match(html, />≈ 910<\/text>/);
  assert.match(html, />≈ 60<\/text>/);
  assert.match(html, /Dec 17<\/th><td>819<\/td><td>45<\/td>/);
  // Nine new users are too few to go on, and an older server sends no hours.
  for (const other of [draw(past, 9), draw(THURSDAYS.map(finishedDay))]) {
    assert.match(other, /Estimate for today: about 910, based on/);
    assert.doesNotMatch(other, /new users/);
  }
});

test("the numbers beside today's points make room for each other above the days", () => {
  const labels = spreadLabels([{ y: 206 }, { y: 200 }, { y: 100 }, { y: 104 }], 214);
  assert.deepEqual(
    labels.map(({ y }) => y),
    [100, 115, 199, 214],
  );
});

test("past days come from the same weekday, and from last week only when those are too few", async () => {
  const original = globalThis.fetch;
  const asked: (string | null)[] = [];
  let weekdays = THURSDAYS.map(finishedDay);
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      asked.push(new URL(String(input), "https://example.test").searchParams.get("preset"));
      return Response.json({ days: weekdays });
    }) as typeof fetch;
    assert.equal((await pastDaysQuery("test", "2026-12-17").queryFn({})).length, 1);
    weekdays = weekdays.slice(0, 2);
    assert.equal((await pastDaysQuery("test", "2026-12-17").queryFn({})).length, 2);
    assert.deepEqual(asked, ["same-weekday", "same-weekday", "last7-complete"]);
  } finally {
    globalThis.fetch = original;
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
