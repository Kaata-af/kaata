import assert from "node:assert/strict";
import { test } from "node:test";
import { changeTime, LANDING_CHANGES, type LandingChange } from "./landing-changes.ts";
import {
  addUp,
  breakdown,
  comparesInstalls,
  judgeArrivals,
  judgeShare,
  kabulHour,
  landingAnswer,
  mixMoved,
  percent,
  placeOnChart,
  pointNames,
  pointShare,
  sharedAdLink,
  sourceRows,
  type LandingReportData,
  type LandingSource,
} from "./landing-model.ts";

const link = (key: string, name: string, more: Partial<LandingSource> = {}): LandingSource => ({
  kind: "link",
  name,
  key,
  campaign: "",
  channel: "facebook_ads",
  ads: true,
  followed: true,
  ...more,
});
const ADS = link("facebook_ads", "Facebook ads");
const GOOGLE: LandingSource = {
  kind: "site",
  name: "google.com",
  key: "",
  campaign: "",
  channel: "",
  ads: false,
  followed: false,
};

type Sides = [visits: number, store: number];
/** One comparison around Sunday 3 January 2027, 12:00 in Kabul. */
function report(
  rows: {
    source: LandingSource;
    before: Sides;
    after: Sides;
    phone?: string;
    page?: string;
    country?: string;
  }[],
  change: Partial<LandingReportData> = {},
): LandingReportData {
  const sources = [...new Set(rows.map((row) => row.source))];
  const visits = ([visits, store]: Sides) => ({ visits, store });
  return {
    generated_at: "2027-01-05T09:10:00Z",
    since: "2026-12-25T22:30:00Z",
    days: 7,
    step_hours: 12,
    page: "",
    pages: ["/", "/hawala"],
    points: [],
    compare: {
      at: "2027-01-03T07:30:00Z",
      how: "found",
      before: { from: "2027-01-01T07:30:00Z", to: "2027-01-03T07:30:00Z" },
      after: { from: "2027-01-03T07:30:00Z", to: "2027-01-05T07:30:00Z" },
      latest: null,
    },
    found: [],
    sources,
    cells: rows.map(({ source, before, after, phone = "android", page = "/", country = "AF" }) => ({
      source: sources.indexOf(source),
      page,
      phone,
      country,
      before: visits(before),
      after: visits(after),
    })),
    outcomes: [],
    skipped: { bot: 0, own: 0, repeat: 0, returned: 0, elsewhere: 0, alone: 0 },
    ...change,
  };
}
const say = (data: LandingReportData, changes: readonly LandingChange[] = []) => {
  const { title, lead, checks } = landingAnswer(data, changes);
  return {
    title,
    lead,
    ...Object.fromEntries(checks.map(({ question, answer }) => [question, answer])),
  } as Record<string, string>;
};

test("a drop only in the ads names the ads, the moment and the phones", () => {
  const said = say(
    report([
      { source: ADS, before: [600, 312], after: [590, 224] },
      { source: ADS, before: [400, 208], after: [410, 156], phone: "ios" },
      { source: GOOGLE, before: [500, 210], after: [510, 214] },
    ]),
  );
  assert.equal(said.title, "The ads bring fewer people who tap");
  assert.equal(
    said.lead,
    "Since about Sun 3 Jan, 12:00, 38% of the ad visits lead to a tap on a store button. Before, it was 52%. Other visitors tap about as often as before.",
  );
  assert.equal(
    said["Did fewer people come?"],
    "Ads: about as many, 1,000 visits now and 1,000 before. Others: about as many, 510 visits now and 500 before.",
  );
  assert.equal(
    said["Did fewer of them tap?"],
    "Ads: fewer, 38% instead of 52%. Others: about as often, 42% now and 42% before.",
  );
  assert.match(said["On which phones?"], /^On both\. Ads on Android: fewer, 38% instead of 52%\./);
  assert.match(
    said["Did the page change then?"],
    /^No change is marked within three hours of Sun 3 Jan, 12:00\.$/,
  );
  assert.match(said["Did fewer of them install?"], /Too early to say/);
});

test("when the other visitors are too few to judge, nothing is said about them in the lead", () => {
  const said = say(
    report([
      { source: ADS, before: [1000, 520], after: [1000, 380] },
      { source: GOOGLE, before: [40, 18], after: [38, 15] },
    ]),
  );
  assert.equal(said.title, "The ads bring fewer people who tap");
  assert.doesNotMatch(said.lead, /Other visitors/);
  assert.match(
    said["Did fewer of them tap?"],
    /Others: too few to say, 15 of 38 now and 18 of 40 before\.$/,
  );
});

test("a headline about numbers is only used when the numbers agree with it", () => {
  const more = say(report([{ source: ADS, before: [1000, 520], after: [2000, 760] }]));
  assert.equal(more.title, "The ads bring more people, but a smaller share of them taps");
  // 15% more visits is no clear rise, and yet more of them tapped in number.
  const hidden = say(report([{ source: ADS, before: [2000, 1040], after: [2300, 1052] }]));
  assert.equal(hidden.title, "A smaller share of the ad visitors taps a store button");
  const both = say(report([{ source: ADS, before: [1000, 520], after: [500, 175] }]));
  assert.equal(both.title, "The ads bring fewer people, and fewer of them tap");
  const everybody = say(
    report([
      { source: ADS, before: [1000, 520], after: [1000, 380] },
      { source: GOOGLE, before: [1000, 420], after: [1000, 300] },
    ]),
  );
  assert.equal(everybody.title, "Fewer visitors tap a store button");
  assert.match(
    everybody.lead,
    /38% of the ad visits and 30% of the other visits .* it was 52% and 42%\.$/,
  );
  const others = say(
    report([
      { source: ADS, before: [2000, 1040], after: [2000, 1050] },
      { source: GOOGLE, before: [1000, 420], after: [1000, 300] },
    ]),
  );
  assert.equal(others.title, "Fewer of the other visitors tap a store button");
  assert.match(others.lead, /Ad visitors tap about as often as before\.$/);
});

test("fewer visitors with the same share is not a worse page", () => {
  const said = say(
    report([
      { source: ADS, before: [1900, 988], after: [950, 494] },
      { source: GOOGLE, before: [1100, 460], after: [560, 235] },
    ]),
  );
  assert.equal(said.title, "Fewer people come, and they tap about as often as before");
  assert.equal(
    said.lead,
    "Since about Sun 3 Jan, 12:00, there were 1,510 visits. In as much time before, there were 3,000.",
  );
  // Too few others to judge their taps: the headline leaves taps out.
  const mostly = say(
    report([
      { source: ADS, before: [1900, 988], after: [950, 494] },
      { source: GOOGLE, before: [200, 84], after: [100, 40] },
    ]),
  );
  assert.equal(mostly.title, "Fewer people come");
  assert.match(mostly.lead, /there were 2,100\. Ad visitors tap about as often as before\.$/);
  // Only the ads: nobody reads that all visitors became fewer.
  const ads = say(
    report([
      { source: ADS, before: [1900, 988], after: [950, 494] },
      { source: GOOGLE, before: [1100, 460], after: [1090, 455] },
    ]),
  );
  assert.equal(ads.title, "The ads bring fewer people, and they tap about as often as before");
  assert.match(ads["On which phones?"], /Ads on Android: fewer, 950 visits instead of 1,900\./);
});

test("little data is called little, and no change is called no change", () => {
  const few = say(report([{ source: ADS, before: [17, 4], after: [17, 11] }]));
  assert.equal(few.title, "Too few visits to compare");
  assert.match(
    few["Did fewer of them tap?"],
    /Ads: too few to say, 11 of 17 now and 4 of 17 before\./,
  );
  assert.doesNotMatch(JSON.stringify(few), /%/);
  const steady = report([{ source: ADS, before: [3000, 1560], after: [2950, 1532] }]);
  assert.equal(say(steady).title, "About as many people come and tap as before");
  const unsure = say(report([{ source: ADS, before: [200, 104], after: [200, 84] }]));
  assert.equal(unsure.title, "No clear change");
  assert.match(
    unsure["Did fewer of them tap?"],
    /Ads: 42% now and 52% before, which can be chance\./,
  );
});

test("before counting began there is nothing to compare with, and no zero", () => {
  const first = report([{ source: ADS, before: [0, 0], after: [400, 180] }], {
    compare: {
      at: "",
      how: "latest",
      before: null,
      after: { from: "2026-12-25T22:30:00Z", to: "2026-12-26T12:30:00Z" },
      latest: null,
    },
  });
  const said = say(first);
  assert.equal(said.title, "There is nothing to compare with yet");
  assert.match(said.lead, /^Every visit is counted since Sat 26 Dec, 03:00\./);
  assert.match(
    said.lead,
    /400 visits between .*, and 45% of them led to a tap on a store button\.$/,
  );
  assert.equal(landingAnswer(first, []).checks.length, 0);
  // Somebody asked for the hour that is still running.
  first.compare = { ...first.compare, at: "2027-01-05T08:30:00Z", how: "asked" };
  assert.equal(say(first).title, "Too early to compare");
  // Or for one without a full day before it, which waiting doesn't change.
  first.compare = { ...first.compare, at: "2026-12-26T08:30:00Z" };
  assert.equal(say(first).title, "This hour is too early to compare");
  assert.match(say(first).lead, /^The first hour with a full day .* is Sun 27 Dec, 03:00\./);
});

test("installs are only judged once a side is three days long", () => {
  const days = (to: string) =>
    report([{ source: ADS, before: [3000, 1560], after: [3000, 1555] }], {
      outcomes: [
        {
          source: 0,
          phone: "android",
          before: { installs: 600, exact: 500, signups: 300 },
          after: { installs: 420, exact: 300, signups: 220 },
        },
      ],
      compare: {
        at: "2027-01-03T07:30:00Z",
        how: "asked",
        before: { from: "2026-12-30T07:30:00Z", to: "2027-01-02T07:30:00Z" },
        after: { from: "2027-01-03T07:30:00Z", to },
        latest: null,
      },
    });
  const early = say(days("2027-01-05T07:30:00Z"));
  assert.equal(early.title, "About as many people come and tap as before");
  const known = say(days("2027-01-06T07:30:00Z"));
  assert.equal(
    known.title,
    "Ad visitors tap about as often as before, but a smaller share installs",
  );
  assert.match(
    known.lead,
    /^Since Sun 3 Jan, 12:00, there is an install for 14% of the ad visits\. Before, it was 20%\.$/,
  );
});

test("installs are not judged after the visits became many more or fewer", () => {
  // The same people install as always, days after their visit.
  const data = report([{ source: ADS, before: [6000, 2700], after: [600, 270] }], {
    outcomes: [
      {
        source: 0,
        phone: "android",
        before: { installs: 1200, exact: 900, signups: 600 },
        after: { installs: 300, exact: 200, signups: 150 },
      },
    ],
    compare: {
      at: "2027-01-03T07:30:00Z",
      how: "found",
      before: { from: "2026-12-29T07:30:00Z", to: "2027-01-03T07:30:00Z" },
      after: { from: "2027-01-03T07:30:00Z", to: "2027-01-08T07:30:00Z" },
      latest: null,
    },
  });
  assert.equal(comparesInstalls(data, addUp(data)), false);
  assert.match(say(data)["Did fewer of them install?"], /^Not clear\. The number of ad visits/);
});

test("a later side that ended says so, and what happens now", () => {
  const cut = report([{ source: ADS, before: [2000, 1040], after: [2000, 760] }]);
  cut.compare.latest = { ads: { visits: 1010, store: 500 }, other: { visits: 0, store: 0 } };
  const said = say(cut);
  assert.equal(said.title, "The ads bring fewer people who tap");
  assert.match(
    said.lead,
    /^It began about Sun 3 Jan, 12:00\. In the 2 days after it, 38% of the ad visits led to/,
  );
  assert.equal(
    said["How is it now?"],
    "Ads: 1,010 visits in the last 24 hours, 50% tapped. Before: 1,000 a day, 52% tapped.",
  );
  assert.doesNotMatch(said["Did fewer of them tap?"], /now/);
  // Asked about old days, the headline names them.
  cut.compare.how = "asked";
  assert.equal(
    say(cut).title,
    "Sun 3 Jan, 12:00 to Tue 5 Jan, 12:00: the ads bring fewer people who tap",
  );
});

test("a second change is told next to the clearest one", () => {
  const change = (at: string, what: "taps" | "visits", before: Sides, after: Sides) => ({
    at,
    between: { from: at, to: at },
    ads: true,
    what,
    before: { visits: before[0], store: before[1] },
    after: { visits: after[0], store: after[1] },
  });
  const data = report([{ source: ADS, before: [3600, 1500], after: [360, 150] }], {
    found: [
      change("2027-01-03T07:30:00Z", "visits", [3600, 1500], [360, 150]),
      change("2026-12-30T07:30:00Z", "taps", [2000, 1000], [2000, 840]),
    ],
  });
  assert.match(
    say(data).lead,
    /there were 3,600\. Also, since about Wed 30 Dec, 12:00, 42% of the ad visits lead to a tap instead of 50%\.$/,
  );
});

test("ads and others that moved differently are both in the headline", () => {
  const said = say(
    report([
      { source: ADS, before: [1000, 520], after: [1000, 380] },
      { source: GOOGLE, before: [1000, 420], after: [400, 168] },
    ]),
  );
  assert.equal(said.title, "The ads bring fewer people who tap. Fewer other visitors come");
});

test("the one page, link or phone that a change comes from is named", () => {
  const spring = link("spring", "Spring video");
  const page = say(
    report([
      { source: ADS, before: [1000, 520], after: [1000, 520] },
      { source: ADS, before: [1000, 520], after: [1000, 300], page: "/hawala" },
    ]),
  );
  assert.equal(page.title, "The ads bring fewer people who tap, only on the page Hawala");
  assert.equal(page["On which page or link?"], "Only on the page Hawala: 30% instead of 52%.");
  const begun = say(
    report([
      { source: ADS, before: [2000, 1040], after: [2000, 1040] },
      { source: spring, before: [0, 0], after: [2000, 1040] },
    ]),
  );
  assert.equal(begun.title, "The ads bring more people, only through “Spring video”");
  // Every phone taps as before, but iPhones always tapped less and are more now.
  const mix = say(
    report([
      { source: ADS, before: [1600, 880], after: [800, 440] },
      { source: ADS, before: [400, 80], after: [1200, 240], phone: "ios" },
    ]),
  );
  assert.equal(mix.title, "The ads bring fewer people who tap, because more of them use an iPhone");
  assert.match(
    mix["On which phones?"],
    /^More of them use an iPhone: 60% of the visits, before 20%\. Ads on Android: about as often/,
  );
  // Everywhere the same drop: no place is blamed.
  const all = say(
    report([
      { source: ADS, before: [1000, 520], after: [1000, 380] },
      { source: spring, before: [1000, 520], after: [1000, 380], page: "/hawala" },
    ]),
  );
  assert.equal(all.title, "The ads bring fewer people who tap");
  assert.equal(all["On which page or link?"], undefined);
});

test("without a moment nobody is asked what changed then", () => {
  const data = report([{ source: ADS, before: [3000, 1560], after: [2950, 1532] }]);
  data.compare = { ...data.compare, at: "2027-01-03T07:30:00Z", how: "latest" };
  const said = say(data);
  assert.match(said.lead, /^In the latest 2 days, there were 2,950 visits\./);
  assert.equal(said["Did the page change then?"], undefined);
  assert.equal(said["On which phones?"], undefined);
});

test("a page change near the moment is named, one that is not on the page is left out", () => {
  const changes: LandingChange[] = [
    { at: "2027-01-03 10:20", pages: ["/"], what: "A shorter first line" },
    { at: "2027-01-02 09:00", pages: ["/hawala"], what: "Another picture" },
    { at: "2026-12-28 09:00", pages: [], what: "Long before" },
  ];
  const data = report([{ source: ADS, before: [1000, 520], after: [1000, 380] }]);
  assert.equal(
    say(data, changes)["Did the page change then?"],
    "Yes. Home, Sun 3 Jan, 10:20: A shorter first line. Other changes in the compared time: Hawala, Sat 2 Jan, 09:00.",
  );
  // The hour is only known roughly, so changes are named for all of that time.
  const [at, from] = ["2027-01-03T07:30:00Z", "2027-01-02T06:30:00Z"];
  const roughly = { at, between: { from, to: at }, ads: true, what: "taps" as const };
  const sides = { before: { visits: 1000, store: 520 }, after: { visits: 1000, store: 380 } };
  assert.match(
    say({ ...data, found: [{ ...roughly, ...sides }] }, changes)["Did the page change then?"],
    /^Yes\. Home, .*\. Hawala, Sat 2 Jan, 09:00: Another picture\.$/,
  );
  const hawala = say({ ...data, page: "/hawala" }, changes);
  assert.equal(hawala.title, "Hawala: the ads bring fewer people who tap");
  assert.match(hawala["Did the page change then?"], /^No change is marked/);
  assert.equal(hawala["Did fewer of them install?"], undefined);
});

test("the list of page changes is in order and names known pages", () => {
  const times = LANDING_CHANGES.map(changeTime);
  assert.ok(times.every(Number.isFinite));
  assert.deepEqual(
    times,
    [...times].sort((a, b) => a - b),
  );
  for (const { pages, what } of LANDING_CHANGES) {
    assert.ok(pages.every((page) => page === "/" || /^\/[a-z]+$/.test(page)));
    assert.ok(what.length < 90 && !what.endsWith("."));
  }
  // A change in the middle of an hour counts from the next full one in Kabul.
  assert.equal(kabulHour(Date.parse("2026-12-28T23:21:00+04:30")), "2026-12-29T00");
  assert.equal(kabulHour(Date.parse("2026-12-28T12:00:00+04:30")), "2026-12-28T12");
});

test("shares and arrivals are judged with room for chance", () => {
  const share = (n: number, of: number) => ({ n, of });
  assert.equal(judgeShare(share(52, 100), share(38, 100)), "unclear");
  assert.equal(judgeShare(share(520, 1000), share(380, 1000)), "fewer");
  assert.equal(judgeShare(share(380, 1000), share(520, 1000)), "more");
  assert.equal(judgeShare(share(520, 1000), share(510, 1000)), "same");
  assert.equal(judgeShare(share(1, 400), share(0, 400)), "few");
  assert.equal(judgeShare(share(20, 40), share(10, 400)), "few");
  // Nothing at all and everybody are shares like any other.
  assert.equal(judgeShare(share(100, 200), share(0, 200)), "fewer");
  assert.equal(judgeArrivals(1000, 500), "fewer");
  assert.equal(judgeArrivals(500, 1000), "more");
  assert.equal(judgeArrivals(1000, 950), "same");
  assert.equal(judgeArrivals(1000, 860), "slightly fewer");
  assert.equal(judgeArrivals(20, 30), "few");
  assert.equal(judgeArrivals(100, 0), "fewer");
  assert.equal(percent(share(0, 0)), "—");
  assert.equal(percent(share(3, 12)), "3 of 12");
  assert.equal(percent(share(0, 40)), "0%");
  assert.equal(percent(share(3, 40)), "7.5%");
  assert.equal(percent(share(999, 10_000)), "10%");
});

test("sources are grouped by channel and every row adds up", () => {
  const video = link("hawala-slip", "Hawala slip video", { campaign: "Sarrafs" });
  const tour = link("tour", "Shop tour", { channel: "tiktok", ads: false });
  const typed = {
    ...GOOGLE,
    kind: "name" as const,
    name: "fb-gold",
    key: "fb-gold",
    ads: true,
    followed: true,
  };
  const data = report([
    { source: ADS, before: [100, 40], after: [90, 40] },
    { source: video, before: [50, 20], after: [60, 30], country: "PK", page: "/hawala" },
    { source: typed, before: [0, 0], after: [5, 1] },
    { source: tour, before: [300, 100], after: [310, 90] },
    { source: GOOGLE, before: [30, 10], after: [31, 11] },
  ]);
  const rows = sourceRows(data, (id) => (id === "tiktok" ? "TikTok" : "Other"));
  assert.deepEqual(
    rows.map(({ name, note, inside, after }) => [name, note, inside, after.visits]),
    [
      ["All ads", "", false, 155],
      ["Facebook ads", "", true, 90],
      ["Hawala slip video", "Campaign: Sarrafs", true, 60],
      ["fb-gold", "Not saved as a link", true, 5],
      ["Shop tour", "", false, 310],
      ["google.com", "", false, 31],
    ],
  );
  const pages = breakdown(
    data,
    "page",
    ({ source }) => source.ads,
    (page) => page,
  );
  assert.deepEqual(
    pages.map(({ id, after }) => [id, after.visits]),
    [
      ["/", 95],
      ["/hawala", 60],
    ],
  );
  const all = addUp(data).after.visits;
  const countries = breakdown(
    data,
    "country",
    () => true,
    (id) => id,
    0,
  );
  assert.equal(
    countries.reduce((sum, row) => sum + row.after.visits, 0),
    all,
  );
  // Visits of a website without a link have no installs to be a share of.
  assert.equal(addUp(data).after.followed, 465);
});

test("fewer ads do not make everybody tap less", () => {
  const data = report([
    { source: ADS, before: [4000, 2000], after: [1000, 500] },
    { source: GOOGLE, before: [4000, 1200], after: [4000, 1200] },
  ]);
  const { before, after } = addUp(data);
  // 40% became 34% for both together, and each of them taps as before.
  assert.equal(
    judgeShare({ n: before.store, of: before.visits }, { n: after.store, of: after.visits }),
    "fewer",
  );
  assert.equal(mixMoved(data), true);
  assert.match(say(data).title, /^The ads bring fewer people, and they tap about as often/);
  assert.equal(mixMoved(report([{ source: ADS, before: [900, 400], after: [880, 300] }])), false);
});

test("ads on one link are pointed out, ads that can be told apart are not", () => {
  const video = link("hawala-slip", "Hawala slip video");
  const one = report([{ source: ADS, before: [10, 5], after: [100, 50] }]);
  assert.deepEqual(sharedAdLink(one), { name: "Facebook ads", all: true });
  const nearly = report([
    { source: ADS, before: [10, 5], after: [97, 50] },
    { source: video, before: [0, 0], after: [3, 1] },
  ]);
  assert.deepEqual(sharedAdLink(nearly), { name: "Facebook ads", all: false });
  const apart = report([
    { source: ADS, before: [10, 5], after: [60, 30] },
    { source: video, before: [0, 0], after: [40, 20] },
  ]);
  assert.equal(sharedAdLink(apart), null);
  assert.equal(sharedAdLink(report([{ source: GOOGLE, before: [9, 1], after: [9, 1] }])), null);
});

test("the chart leaves out a share of few visits and knows where a moment stands", () => {
  const counts = (visits: number, store: number) => ({
    visits,
    store,
    followed: 0,
    installs: 0,
    signups: 0,
  });
  assert.equal(pointShare(counts(19, 10), "store"), null);
  assert.equal(pointShare(counts(20, 10), "store"), 50);
  assert.equal(pointShare(counts(500, 10), "installs"), null);
  const data = report([], {
    points: ["2027-01-02T19:30:00Z", "2027-01-03T07:30:00Z"].map((from) => ({
      from,
      partial: false,
      ads: counts(0, 0),
      other: counts(0, 0),
    })),
  });
  assert.deepEqual(pointNames(data), [
    { short: "3 Jan", full: "Sun 3 Jan, 00:00 to 12:00" },
    { short: "3 Jan pm", full: "Sun 3 Jan, 12:00 to 24:00" },
  ]);
  assert.equal(placeOnChart(data, Date.parse("2027-01-03T18:00:00+04:30")), 1.5);
  assert.equal(placeOnChart(data, Date.parse("2027-01-02T18:00:00+04:30")), null);
});
