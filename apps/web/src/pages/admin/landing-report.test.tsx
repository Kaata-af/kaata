import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { AdminTokenContext } from "./api";
import type { LandingReportData } from "./landing-model";
import { LandingReport } from "./LandingReport";

const none = { visits: 0, store: 0, followed: 0, installs: 0, signups: 0 };
const data: LandingReportData = {
  generated_at: "2026-12-30T11:10:00Z",
  since: "2026-12-25T22:30:00Z",
  days: 7,
  step_hours: 12,
  page: "",
  pages: ["/", "/hawala"],
  points: [
    // From midnight on 26 December, three hours before counting began.
    {
      from: "2026-12-25T19:30:00Z",
      partial: true,
      ads: { ...none, visits: 90, store: 45 },
      other: none,
    },
    {
      from: "2026-12-26T07:30:00Z",
      partial: true,
      ads: { ...none, visits: 100, store: 38 },
      other: none,
    },
  ],
  compare: {
    at: "2026-12-28T07:30:00Z",
    how: "found",
    before: { from: "2026-12-26T07:30:00Z", to: "2026-12-28T07:30:00Z" },
    after: { from: "2026-12-28T07:30:00Z", to: "2026-12-30T07:30:00Z" },
    latest: null,
  },
  found: [],
  sources: [
    {
      kind: "link",
      name: "Facebook ads",
      key: "facebook_ads",
      campaign: "",
      channel: "facebook_ads",
      ads: true,
      followed: true,
    },
    {
      kind: "site",
      name: "google.com",
      key: "",
      campaign: "",
      channel: "",
      ads: false,
      followed: false,
    },
  ],
  cells: [
    {
      source: 0,
      page: "/",
      phone: "android",
      country: "AF",
      before: { visits: 1000, store: 520 },
      after: { visits: 1000, store: 380 },
    },
    {
      source: 1,
      page: "/hawala",
      phone: "ios",
      country: "DE",
      before: { visits: 500, store: 210 },
      after: { visits: 500, store: 212 },
    },
  ],
  outcomes: [
    {
      source: 0,
      phone: "android",
      before: { installs: 260, exact: 200, signups: 150 },
      after: { installs: 170, exact: 120, signups: 100 },
    },
  ],
  skipped: { bot: 12, own: 3, repeat: 1, returned: 4, elsewhere: 5, alone: 2 },
};

function render(report: LandingReportData | undefined) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  if (report !== undefined) client.setQueryData(["admin", "landing", "test", null, "", ""], report);
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AdminTokenContext.Provider value="test">
        <LandingReport />
      </AdminTokenContext.Provider>
    </QueryClientProvider>,
  );
  client.clear();
  return html.replace(/<!-- -->/g, "");
}

test("the answer comes first, then the numbers, the chart and the breakdown", () => {
  const html = render(data);
  const order = [
    "The ads bring fewer people who tap",
    "<h3>Ads</h3>",
    "Share that tapped a store button",
    "Broken down by",
  ];
  const places = order.map((text) => html.indexOf(text));
  assert.ok(
    places.every((place, i) => place > (places[i - 1] ?? -1)),
    String(places),
  );
  assert.match(html, /38%<small>was 52%<\/small>/);
  // Two days are too short for a share of installs, but not for their number.
  assert.match(
    html,
    /170<small>was 260<\/small><\/dd><dd class="landing-note">120 proven by Google Play/,
  );
  // No link, so nobody knows how many of them installed.
  assert.match(html, /<dd>—<\/dd><dd class="landing-note">Only known for links<\/dd>/);
  assert.match(html, /All ad visits came through one link, <bdi>“Facebook ads”<\/bdi>/);
  assert.match(
    html,
    /Not counted from Mon 28 Dec, 12:00 to Wed 30 Dec, 12:00: 12 robots, 1 reload, 3 visits from your own devices, 4 visits of browsers that came back later without their link, 5 visits to other pages, 2 store taps without a visit before it\./,
  );
  assert.match(
    html,
    /Visits are counted since Sat 26 Dec, 03:00, so the first bar is not a full one\./,
  );
  assert.doesNotMatch(html, /[Rr]egion|NaN|undefined|Infinity/);
});

test("the compared moment stands in front of the bars, page changes behind them", () => {
  const html = render({
    ...data,
    points: ["2026-12-27T19:30:00Z", "2026-12-28T07:30:00Z"].map((from) => ({
      ...data.points[0],
      from,
    })),
  });
  const chart = html.slice(html.indexOf('aria-label="Visits.'));
  const bar = chart.indexOf("fill-opacity=");
  assert.ok(chart.indexOf('stroke-dasharray="2 3"') < bar);
  assert.ok(chart.indexOf('stroke-width="4.5"') > bar);
  assert.match(html, /The solid line is Mon 28 Dec, 12:00, the compared moment\./);
});

test("only changes with a counted day before them can be compared around", () => {
  const html = render(data);
  const options = [...html.matchAll(/<option value="change-\d+"[^>]*>([^<]*)/g)].map(
    ([, text]) => text,
  );
  assert.ok(options.length >= 3);
  assert.ok(options.every((text) => !text.startsWith("Sat 26 Dec")));
  // The numbers in the chart are explained below it.
  assert.match(
    html,
    /Pages open in Dari or Pashto, no longer in English<small>All pages · Sat 26 Dec, 02:39/,
  );
});

test("installs are a share once their time is long enough, and only of visits through links", () => {
  const [ads, google] = data.sources;
  const html = render({
    ...data,
    sources: [{ ...ads, followed: false }, google, { ...ads, key: "video", name: "Video" }],
    cells: [
      ...data.cells,
      {
        ...data.cells[0],
        source: 2,
        before: { visits: 400, store: 200 },
        after: { visits: 400, store: 200 },
      },
    ],
    outcomes: [
      {
        source: 2,
        phone: "android",
        before: { installs: 60, exact: 40, signups: 30 },
        after: { installs: 64, exact: 40, signups: 32 },
      },
    ],
    compare: {
      ...data.compare,
      before: { from: "2026-12-26T07:30:00Z", to: "2026-12-29T07:30:00Z" },
      after: { from: "2026-12-29T07:30:00Z", to: "2027-01-01T07:30:00Z" },
    },
  });
  assert.match(
    html,
    /16%<small>was 15%<\/small><\/dd><dd class="landing-note">64 installs from 400 visits through links, 40 proven by Google Play/,
  );
});

test("one page has visits and taps, and says why it has no installs", () => {
  const html = render({ ...data, page: "/", outcomes: [] });
  assert.match(html, /Home: the ads bring fewer people who tap/);
  assert.match(html, /An install names its link, not the page/);
  assert.doesNotMatch(html, /<dt>Installed<\/dt>|<dt>Signed up<\/dt>/);
});

test("the first day shows its own numbers and compares them with nothing", () => {
  const html = render({
    ...data,
    compare: {
      at: "",
      how: "latest",
      before: null,
      after: { from: data.since, to: "2026-12-26T12:30:00Z" },
      latest: null,
    },
  });
  assert.match(html, /There is nothing to compare with yet/);
  assert.doesNotMatch(html, /was \d|Fewer tap|the compared moment/);
});

test("a moment before the drawn days is still named", () => {
  const html = render({ ...data, compare: { ...data.compare, at: "2026-12-24T07:30:00Z" } });
  assert.match(html, /The compared moment, Thu 24 Dec, 12:00, is before these days\./);
});

test("an older server and a missing report are said in words", () => {
  assert.match(render(undefined), /Loading/);
  assert.match(render(null as never), /The server doesn’t have this report yet/);
});
