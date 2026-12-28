import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { AdminTokenContext, AuthError, sponsorAnalyticsQuery, type SponsorReport } from "./api";
import { SponsorAnalytics } from "./SponsorAnalytics";
import { Sponsorships } from "./Sponsorships";

const zero = { impressions: 0, clicks: 0, unique_viewers: 0, unique_clickers: 0 };
const ad = {
  ...zero,
  tracking_id: "a".repeat(64),
  locale: "fa",
  image_url: "/v1/sponsor-images/first",
  destination_url: "https://example.com/first",
  active: true,
} as const;

function render(report?: SponsorReport) {
  const client = new QueryClient();
  if (report) client.setQueryData(sponsorAnalyticsQuery("test", 30).queryKey, report);
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AdminTokenContext.Provider value="test">
        <Sponsorships />
        <SponsorAnalytics />
      </AdminTokenContext.Provider>
    </QueryClientProvider>,
  );
  client.clear();
  return { html, text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") };
}

test("dashboard shows distinct period totals, a daily trend and ranked banner results", () => {
  const first = { clicks: 2, unique_clickers: 2, impressions: 15, unique_viewers: 7 };
  const second = { clicks: 4, unique_clickers: 3, impressions: 25, unique_viewers: 8 };
  const report: SponsorReport = {
    days: 30,
    totals: { clicks: 6, unique_clickers: 4, impressions: 40, unique_viewers: 12 },
    daily: [
      { date: "2026-12-14", ...first },
      { date: "2026-12-15", ...second },
    ],
    ads: [
      { ...ad, ...first },
      {
        ...ad,
        ...second,
        tracking_id: "b".repeat(64),
        image_url: "/v1/sponsor-images/second",
        poster_url: "/v1/sponsor-images/second-still",
        destination_url: "https://example.com/second",
        locale: "ps",
        active: false,
      },
    ],
  };
  const { html, text } = render(report);
  assert.match(html, /href="\/sponsor-analytics"/);
  assert.match(text, /Today 7 days 30 days 90 days/);
  assert.match(
    text,
    /Unique clickers 4 Clicks 6 Click-through rate 15% Unique viewers 12 Impressions 40/,
  );
  assert.match(text, /anonymous app installation/);
  assert.match(text, /Dec 15, 2026 3 4 16% 8 25 Dec 14, 2026 2 2 13.33% 7 15/);
  assert.match(
    text,
    /Pashto Animated Inactive .*Unique clickers 3 .*Dari Active .*Unique clickers 2/,
  );
  assert.match(html, /src="[^"]*\/v1\/sponsor-images\/second-still"/);
  assert.doesNotMatch(html, /src="[^"]*\/v1\/sponsor-images\/second"/);
  assert.match(html, /href="https:\/\/example.com\/second"/);
  assert.equal(report.ads[0].locale, "fa");
  assert.equal(report.daily[0].date, "2026-12-14");
});

test("video starts and finishes are visible separately from destination clicks", () => {
  const counts = {
    ...zero,
    impressions: 11,
    video_plays: 8,
    unique_video_viewers: 5,
    video_completions: 4,
  };
  const { html, text } = render({
    days: 30,
    totals: counts,
    daily: [
      { date: "2026-12-14", ...zero },
      { date: "2026-12-15", ...counts },
    ],
    ads: [{ ...ad, ...counts, video_url: "/v1/sponsor-videos/example.mp4" }],
  });
  assert.match(text, /Dari Video Active .*Clicks 0 Click-through rate 0%/);
  assert.equal(text.match(/Video plays 8 Unique video viewers 5 Reached the end 4/g)?.length, 2);
  assert.match(html, /Video plays and Reached the end by Kabul date/);
  assert.doesNotMatch(html, /src="[^"]*\.mp4"/);
});

test("loading, zero activity and zero impressions stay distinct", () => {
  assert.match(render().html, /Loading banner analytics/);
  const { html, text } = render({
    days: 30,
    totals: zero,
    daily: [],
    ads: [{ ...ad, destination_url: "javascript:alert(1)" }],
  });
  assert.match(text, /No impressions or clicks recorded/);
  assert.match(text, /Dari Active Unique clickers 0 Clicks 0 Click-through rate —/);
  assert.doesNotMatch(html, /javascript:|NaN|Infinity|Daily breakdown/);
});

test("analytics queries use the admin credential and separate reporting periods", async () => {
  const original = globalThis.fetch;
  try {
    for (const days of [1, 7, 30, 90] as const) {
      const query = sponsorAnalyticsQuery("key", days);
      assert.deepEqual(query.queryKey, ["admin", "sponsor-analytics", "key", days]);
      globalThis.fetch = async (url, init) => {
        const target = new URL(String(url));
        assert.equal(target.pathname, "/v1/admin/sponsor-analytics");
        assert.equal(target.searchParams.get("days"), String(days));
        assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer key");
        return Response.json({ days, totals: zero, ads: [], daily: [] });
      };
      assert.equal((await query.queryFn()).days, days);
    }
    assert.equal(sponsorAnalyticsQuery("", 7).enabled, false);
    globalThis.fetch = async () => new Response(null, { status: 401 });
    await assert.rejects(sponsorAnalyticsQuery("bad", 30).queryFn, AuthError);
  } finally {
    globalThis.fetch = original;
  }
});
