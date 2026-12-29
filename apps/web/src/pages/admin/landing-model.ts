import { fmtDateTimeParts } from "./dates";
import { count, weekDay } from "./format";
import { changesPage, changeTime, type LandingChange } from "./landing-changes";

// Types of internal/admin/landing.go.
export type LandingCounts = {
  visits: number;
  store: number;
  /** Visits through a link whose installs are known. */
  followed: number;
  installs: number;
  signups: number;
};
export type LandingPoint = {
  from: string;
  partial: boolean;
  ads: LandingCounts;
  other: LandingCounts;
};
type Span = { from: string; to: string };
export type LandingSource = {
  kind: "link" | "name" | "site";
  name: string;
  key: string;
  campaign: string;
  channel: string;
  ads: boolean;
  followed: boolean;
};
type Visits = { visits: number; store: number };
type Brought = { installs: number; exact: number; signups: number };
export type LandingCell = {
  source: number;
  page: string;
  phone: string;
  country: string;
  before: Visits;
  after: Visits;
};
/** A clear change of one number, with its own two sides. */
export type LandingFound = {
  at: string;
  /** Where it may have begun. */
  between: Span;
  ads: boolean;
  what: "taps" | "visits";
  before: Visits;
  after: Visits;
};
export type LandingReportData = {
  generated_at: string;
  since: string;
  days: number;
  step_hours: number;
  page: string;
  pages: string[];
  points: LandingPoint[];
  compare: {
    at: string;
    how: "asked" | "found" | "latest";
    before: Span | null;
    after: Span;
    /** The last 24 hours, when the later side ends before them. */
    latest: { ads: Visits; other: Visits } | null;
  };
  found: LandingFound[];
  sources: LandingSource[];
  cells: LandingCell[];
  outcomes: { source: number; phone: string; before: Brought; after: Brought }[];
  skipped: Record<"bot" | "own" | "repeat" | "returned" | "elsewhere" | "alone", number>;
};

const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** The server stores the country of a visit since then, nine hours after it
 * began to count. */
export const COUNTRIES_SINCE = Date.parse("2026-12-26T13:00:00+04:30");

export const PAGE_NAMES: Record<string, string> = {
  "/": "Home",
  "/personal": "Personal",
  "/inventory": "Inventory",
  "/hawala": "Hawala",
  "/download": "Download",
  "/pricing": "Prices",
  "/links": "Links",
};
export const pageName = (page: string) => PAGE_NAMES[page] ?? page;
export const PHONE_NAMES: Record<string, string> = {
  android: "Android",
  ios: "iPhone",
  other: "Computer or unknown",
};

/** "Sun 27 Dec, 12:00", in Kabul. */
export const moment = (at: string | number) => `${weekDay(at)}, ${fmtDateTimeParts(at).time}`;

/** The full Kabul hour that a moment belongs to, as the server wants it. A
 * change in the middle of an hour counts from the next one. */
export const kabulHour = (at: number) =>
  new Date(Math.ceil(at / HOUR - 0.5) * HOUR + HOUR / 2 + 4.5 * HOUR).toISOString().slice(0, 13);

// ---- Adding up ----

export type Tally = LandingCounts & { exact: number };
export type Sides = { before: Tally; after: Tally };
const nothing = (): Tally => ({
  visits: 0,
  store: 0,
  followed: 0,
  installs: 0,
  exact: 0,
  signups: 0,
});

type Part = { source: LandingSource; phone: string; page?: string; country?: string };

/** Both sides of the comparison, for the visits that `keep` picks. Installs and
 * sign-ups know their link and phone, but no page and no country. */
export function addUp(
  report: Pick<LandingReportData, "sources" | "cells" | "outcomes">,
  keep: (part: Part) => boolean = () => true,
): Sides {
  const sum = { before: nothing(), after: nothing() };
  for (const cell of report.cells) {
    const source = report.sources[cell.source];
    if (!keep({ ...cell, source })) continue;
    for (const side of ["before", "after"] as const) {
      sum[side].visits += cell[side].visits;
      sum[side].store += cell[side].store;
      if (source.followed) sum[side].followed += cell[side].visits;
    }
  }
  for (const outcome of report.outcomes) {
    if (!keep({ source: report.sources[outcome.source], phone: outcome.phone })) continue;
    for (const side of ["before", "after"] as const) {
      sum[side].installs += outcome[side].installs;
      sum[side].exact += outcome[side].exact;
      sum[side].signups += outcome[side].signups;
    }
  }
  return sum;
}

// ---- Shares ----

export type Share = { n: number; of: number };
/** Below this a percentage would look like a fact and is only a few people. */
export const MIN_SHARE = 30;

export type Outcome = "store" | "installs" | "signups";
export const share = (tally: LandingCounts, outcome: Outcome): Share => ({
  n: tally[outcome],
  of: outcome === "store" ? tally.visits : tally.followed,
});

export function percent({ n, of }: Share) {
  if (!of) return "—";
  if (of < MIN_SHARE) return `${count(n)} of ${count(of)}`;
  const value = (100 * n) / of;
  return `${value >= 9.95 || value === 0 ? Math.round(value) : value.toFixed(1)}%`;
}

// ---- Judging a difference ----

/** few: not enough to say. unclear: a difference that chance alone can make. */
export type Verdict = "few" | "fewer" | "more" | "same" | "unclear";

export function judgeShare(before: Share, after: Share): Verdict {
  if (before.of < 50 || after.of < 50) return "few";
  const [b, a] = [before.n / before.of, after.n / after.of];
  const all = (before.n + after.n) / (before.of + after.of);
  const least = Math.min(all, 1 - all) * Math.min(before.of, after.of);
  if (least < 5) return "few";
  const error = Math.sqrt(all * (1 - all) * (1 / before.of + 1 / after.of));
  const moved = Math.abs(a - b);
  if (moved >= 3 * error && moved >= 0.08 * all) return a < b ? "fewer" : "more";
  // "As often" is a claim too: even an unlucky sample must be close by.
  const near = Math.max(0.02, 0.2 * all);
  return moved < 2 * error && moved + 2 * error <= near ? "same" : "unclear";
}

export type ArrivalVerdict = "few" | "fewer" | "more" | "same" | "slightly fewer" | "slightly more";

export function judgeArrivals(before: number, after: number): ArrivalVerdict {
  if (before + after < 60) return "few";
  const moved = Math.abs(after - before) >= 3 * Math.sqrt(before + after);
  if (moved && after <= 0.8 * before) return "fewer";
  if (moved && before <= 0.8 * after) return "more";
  if (Math.abs(after - before) <= 0.1 * Math.max(before, after)) return "same";
  return after < before ? "slightly fewer" : "slightly more";
}

const ofAll = ({ n, of }: Share) => (of ? `${count(n)} of ${count(of)}` : "none");
/** `then` is "now" when the later side reaches the present. */
const shareWords = (name: string, before: Share, after: Share, then: string) => {
  const [was, is] = [percent(before), percent(after)];
  switch (judgeShare(before, after)) {
    case "fewer":
      return `${name}: fewer, ${is} instead of ${was}.`;
    case "more":
      return `${name}: more, ${is} instead of ${was}.`;
    case "same":
      return `${name}: about as often, ${is} ${then} and ${was} before.`;
    case "unclear":
      return `${name}: ${is} ${then} and ${was} before, which can be chance.`;
    case "few":
      return before.of + after.of
        ? `${name}: too few to say, ${ofAll(after)} ${then} and ${ofAll(before)} before.`
        : `${name}: no visits.`;
  }
};
const arrivalWords = (name: string, before: number, after: number, then: string) => {
  const verdict = judgeArrivals(before, after);
  if (!before && !after) return `${name}: no visits.`;
  if (verdict === "few")
    return `${name}: too few to say, ${count(after)} visits ${then} and ${count(before)} before.`;
  if (verdict === "same")
    return `${name}: about as many, ${count(after)} visits ${then} and ${count(before)} before.`;
  return `${name}: ${verdict}, ${count(after)} visits instead of ${count(before)}.`;
};

const changed = (verdict: string) => verdict === "fewer" || verdict === "more";
const taps = ({ before, after }: Sides) =>
  judgeShare(share(before, "store"), share(after, "store"));
const arrivals = ({ before, after }: Sides) => judgeArrivals(before.visits, after.visits);
const JUDGE = { taps, visits: arrivals };
type What = keyof typeof JUDGE;

const hoursOf = ({ from, to }: Span) => (Date.parse(to) - Date.parse(from)) / HOUR;

/** Installs count when they happen, up to days after their visit. So their share
 * is unfinished on a short side, and wrong for days after the visits became many
 * more or fewer. */
export const comparesInstalls = ({ page, compare }: LandingReportData, sides: Sides) =>
  !page && !!compare.before && hoursOf(compare.after) >= 72 && !changed(arrivals(sides));

// ---- Where a change comes from ----

type Group = "ads" | "other" | "all";
const inGroup = (group: Group) => (part: Part) =>
  group === "all" || part.source.ads === (group === "ads");

/** Ads and others tap differently. When one of them became many more or fewer,
 * the share of both together moves although nobody taps differently. */
export const mixMoved = (report: LandingReportData) =>
  (["ads", "other"] as const).some((group) => changed(arrivals(addUp(report, inGroup(group)))));

const PLACES = {
  page: {
    of: (part: Part) => part.page,
    only: ({ page }: Part) => `on the page ${pageName(page!)}`,
    more: ({ page }: Part) => `open the page ${pageName(page!)}`,
  },
  source: {
    of: ({ source }: Part) => source,
    only: ({ source }: Part) => sourceWords(source),
    more: ({ source }: Part) => `come ${sourceWords(source)}`,
  },
  phone: {
    of: (part: Part) => part.phone,
    only: ({ phone }: Part) =>
      `on ${phone === "ios" ? "iPhones" : phone === "android" ? "Android" : "computers"}`,
    more: ({ phone }: Part) =>
      `use ${phone === "ios" ? "an iPhone" : phone === "android" ? "Android" : "a computer"}`,
  },
};
type Place = keyof typeof PLACES;

const sourceWords = ({ kind, name, key }: LandingSource) =>
  kind === "site"
    ? name
      ? `from ${name}`
      : "without a link"
    : `through “${name || key.replace("*", "other names")}”`;

type Reason = {
  /** Nothing else changed. Otherwise more visits are of this kind. */
  only: boolean;
  /** The end of a headline: "only on the page Hawala". */
  title: string;
  /** The same with its numbers. */
  words: string;
};

/** The one page, link or phone that a change comes from: either only it changed,
 * or nothing did and more of the visits are of a kind that always tapped less. */
function reasonFor(report: LandingReportData, group: Group, what: What, by: Place): Reason | null {
  const { of, only, more } = PLACES[by];
  const parts = report.cells
    .map((cell): Part => ({ ...cell, source: report.sources[cell.source] }))
    .filter(inGroup(group))
    .filter((part, i, all) => all.findIndex((other) => of(other) === of(part)) === i)
    .map((part) => ({
      part,
      ...addUp(report, (other) => inGroup(group)(other) && of(other) === of(part)),
    }));
  const total = addUp(report, inGroup(group));
  const verdict = JUDGE[what](total);
  const moved = parts.filter((sides) => JUDGE[what](sides) === verdict);
  if (moved.length === 1) {
    const [{ part, before, after }] = moved;
    const rest = addUp(report, (other) => inGroup(group)(other) && of(other) !== of(part));
    if (JUDGE[what](rest) !== "same") return null;
    const numbers =
      what === "taps"
        ? `${percent(share(after, "store"))} instead of ${percent(share(before, "store"))}`
        : `${count(after.visits)} visits instead of ${count(before.visits)}`;
    return { only: true, title: `only ${only(part)}`, words: `Only ${only(part)}: ${numbers}.` };
  }
  if (moved.length || what === "visits") return null;

  const rate = ({ store, visits }: Tally) => (visits ? store / visits : 0);
  const was = rate(total.before);
  // How each part taps when it does not change. A new part has no other share.
  const usual = ({ before, after }: Sides) => rate(before.visits < 50 ? after : before);
  const part = (sides: Sides, side: "before" | "after") => sides[side].visits / total[side].visits;
  const pulls = parts
    .map((one) => ({
      ...one,
      pull:
        ((part(one, "after") - part(one, "before")) * (usual(one) - was)) /
        (rate(total.after) - was),
    }))
    .filter((one) => part(one, "after") > part(one, "before"))
    .sort((a, b) => b.pull - a.pull);
  if (!pulls.length || pulls[0].pull < 0.6) return null;
  const top = pulls[0];
  const of100 = (side: "before" | "after") => `${Math.round(100 * part(top, side))}%`;
  return {
    only: false,
    title: `because more of them ${more(top.part)}`,
    words: `More of them ${more(top.part)}: ${of100("after")} of the visits, before ${of100("before")}.`,
  };
}

// ---- The answer ----

export type LandingAnswer = {
  title: string;
  lead: string;
  checks: { question: string; answer: string }[];
};

function fridayHours({ from, to }: Span) {
  let hours = 0;
  for (let at = Date.parse(from); at < Date.parse(to); at += HOUR)
    if (new Date(at + 4.5 * HOUR).getUTCDay() === 5) hours++;
  return hours;
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const PEOPLE: Record<Group, { come: (what: string) => string; visitors: string; visits: string }> =
  {
    ads: {
      come: (what) => `The ads bring ${what} people`,
      visitors: "ad visitors",
      visits: "ad visits",
    },
    other: {
      come: (what) => `${upperFirst(what)} other visitors come`,
      visitors: "other visitors",
      visits: "other visits",
    },
    all: {
      come: (what) => `${upperFirst(what)} people come`,
      visitors: "visitors",
      visits: "visits",
    },
  };

/** The headline for a group whose share of taps moved. "Fewer tap" is only said
 * when fewer did, and not when more visits hide a smaller share. */
function tapTitle(group: Group, sides: Sides, verdict: string, came: string) {
  const { come, visitors } = PEOPLE[group];
  const size = verdict === "fewer" ? "smaller" : "larger";
  if (changed(came))
    return came === verdict
      ? `${come(came)}, and ${came} of them tap`
      : `${come(came)}, but a ${size} share of them taps`;
  const number = sides.after.store - sides.before.store;
  if (verdict === "fewer" ? number >= 0 : number <= 0)
    return `A ${size} share of the ${visitors} taps a store button`;
  return group === "ads"
    ? `The ads bring ${verdict} people who tap`
    : `${upperFirst(verdict)} ${group === "other" ? "of the " : ""}${visitors} tap a store button`;
}

/** What happened, in words. Each sentence is worked out from the numbers that
 * stand below it. */
export function landingAnswer(
  report: LandingReportData,
  changes: readonly LandingChange[],
): LandingAnswer {
  const { compare, page } = report;
  const current = !compare.latest;
  const scope = (title: string) => {
    const only = [
      page && pageName(page),
      // Somebody asked about old days, and they say nothing about today.
      compare.how === "asked" &&
        !current &&
        `${moment(compare.after.from)} to ${moment(compare.after.to)}`,
    ].filter(Boolean);
    return only.length ? `${only.join(", ")}: ${lowerFirst(title)}` : title;
  };
  if (!compare.before) return withoutComparison(report, scope);

  const groups = {
    ads: addUp(report, inGroup("ads")),
    other: addUp(report, inGroup("other")),
    all: addUp(report),
  };
  const verdicts = (group: Group) => ({
    tapped: taps(groups[group === "all" ? "ads" : group]),
    came: arrivals(groups[group === "all" ? "ads" : group]),
  });
  const kind = (group: Group) =>
    Object.values(verdicts(group)).map((verdict) => (changed(verdict) ? verdict : ""));
  let topics = (["ads", "other"] as Group[]).filter((group) => kind(group).some(Boolean));
  if (topics.length === 2 && String(kind("ads")) === String(kind("other"))) topics = ["all"];

  const tapped = (group: Group, side: "before" | "after") =>
    (group === "all" ? (["ads", "other"] as const) : [group]).map((one) =>
      percent(share(groups[one][side], "store")),
    );
  const same = (["ads", "other"] as const).filter((group) => taps(groups[group]) === "same");

  const hours = hoursOf(compare.after);
  const length = hours < 48 ? `${hours} hours` : `${Math.round(hours / 24)} days`;
  const since =
    compare.how === "latest"
      ? `In the latest ${length}`
      : compare.how === "found"
        ? // Nothing changed again since then, or a later hour would have been found.
          current
          ? `Since about ${moment(compare.at)}`
          : `It began about ${moment(compare.at)}. In the ${length} after it`
        : current
          ? `Since ${moment(compare.at)}`
          : `From ${moment(compare.after.from)} to ${moment(compare.after.to)}`;
  const visitsFact = (group: Group) =>
    `there were ${count(groups[group].after.visits)} ${PEOPLE[group].visits}. In as much time before, there were ${count(groups[group].before.visits)}.`;

  const reasons = new Map<Place, Reason>();
  const [topic] = topics;
  const what: What = topic && changed(verdicts(topic).tapped) ? "taps" : "visits";
  if (topics.length === 1)
    for (const by of ["page", "source", "phone"] as const) {
      const reason = reasonFor(report, topic, what, by);
      if (reason) reasons.set(by, reason);
    }
  // That only one place changed says more than that more people went to it.
  const reason =
    [...reasons.values()].find(({ only }) => only) ??
    reasons.get("phone") ??
    [...reasons.values()][0];

  const adInstalls = [
    share(groups.ads.before, "installs"),
    share(groups.ads.after, "installs"),
  ] as const;
  const installsKnown = comparesInstalls(report, groups.ads);
  const installed = installsKnown ? judgeShare(...adInstalls) : "few";

  let title: string;
  const facts: string[] = [];
  if (topics.length) {
    title = topics
      .map((group) => {
        const { tapped: share, came } = verdicts(group);
        if (changed(share)) return tapTitle(group, groups[group], share, came);
        const still = group === "all" ? same.length === 2 : share === "same";
        return `${PEOPLE[group].come(came)}${still && !reason && topics.length === 1 ? ", and they tap about as often as before" : ""}`;
      })
      .join(". ");
    if (reason) title += `, ${reason.title}`;
    for (const group of topics) {
      const verdict = verdicts(group);
      if (changed(verdict.tapped)) {
        const names = group === "all" ? (["ads", "other"] as const) : [group];
        const [is, was] = [tapped(group, "after"), tapped(group, "before")];
        facts.push(
          `${is.map((value, i) => `${value} of the ${PEOPLE[names[i]].visits}`).join(" and ")} ${current ? "lead" : "led"} to a tap on a store button. Before, it was ${was.join(" and ")}.`,
        );
      }
      if (changed(verdict.came)) facts.push(visitsFact(group));
    }
    if (what === "taps" || (topic === "all" && same.length === 1))
      for (const group of same)
        if (!topics.includes(group))
          facts.push(`${group === "ads" ? "Ad" : "Other"} visitors tap about as often as before.`);
  } else if (taps(groups.ads) === "same" && changed(installed)) {
    title = `Ad visitors tap about as often as before, but a ${installed === "fewer" ? "smaller" : "larger"} share installs`;
    facts.push(
      `there is an install for ${percent(adInstalls[1])} of the ad visits. Before, it was ${percent(adInstalls[0])}.`,
    );
  } else {
    title =
      Math.min(groups.all.before.visits, groups.all.after.visits) < 50
        ? "Too few visits to compare"
        : arrivals(groups.all) === "same" && taps(groups.all) === "same"
          ? "About as many people come and tap as before"
          : "No clear change";
    facts.push(visitsFact("all"));
  }
  const also = report.found
    .filter((change) => Math.abs(Date.parse(change.at) - Date.parse(compare.at)) > DAY / 2)
    .map(alsoWords);
  const lead = [`${since}, ${facts[0]}`, ...facts.slice(1).map(upperFirst), ...also].join(" ");

  const then = current ? "now" : "then";
  const checks = [
    ...(compare.latest
      ? [{ question: "How is it now?", answer: latestWords(report, groups) }]
      : []),
    {
      question: "Did fewer people come?",
      answer: [
        arrivalWords("Ads", groups.ads.before.visits, groups.ads.after.visits, then),
        arrivalWords("Others", groups.other.before.visits, groups.other.after.visits, then),
        ...fridayWords(compare.before, compare.after, [
          arrivals(groups.ads),
          arrivals(groups.other),
        ]),
      ].join(" "),
    },
    {
      question: "Did fewer of them tap?",
      answer: (["ads", "other"] as const)
        .map((group) =>
          shareWords(
            group === "ads" ? "Ads" : "Others",
            share(groups[group].before, "store"),
            share(groups[group].after, "store"),
            then,
          ),
        )
        .join(" "),
    },
  ];
  if (!page)
    checks.push({
      question: "Did fewer of them install?",
      answer: installsKnown
        ? [
            shareWords("Installs from ads", ...adInstalls, then),
            shareWords(
              "Sign-ups from ads",
              share(groups.ads.before, "signups"),
              share(groups.ads.after, "signups"),
              then,
            ),
          ].join(" ")
        : hours < 72
          ? "Too early to say, an install can come days after the visit."
          : "Not clear. The number of ad visits changed, and an install can come days after its visit.",
    });
  if (topic)
    checks.push({
      question: "On which phones?",
      answer: phoneWords(report, topic, what, reasons.get("phone"), then),
    });
  const places = (["page", "source"] as const).flatMap((by) => reasons.get(by)?.words ?? []);
  if (places.length) checks.push({ question: "On which page or link?", answer: places.join(" ") });
  if (compare.how !== "latest")
    checks.push({ question: "Did the page change then?", answer: changeWords(report, changes) });
  return { title: scope(title), lead, checks };
}

const alsoWords = ({ at, ads, what, before, after }: LandingFound) => {
  const visits = PEOPLE[ads ? "ads" : "other"].visits;
  const part = ({ store, visits }: Visits) => percent({ n: store, of: visits });
  return `Also, since about ${moment(at)}, ${
    what === "taps"
      ? `${part(after)} of the ${visits} lead to a tap instead of ${part(before)}.`
      : `there were ${count(after.visits)} ${visits} instead of ${count(before.visits)}.`
  }`;
};

function latestWords({ compare }: LandingReportData, groups: Record<Group, Sides>) {
  const days = hoursOf(compare.before!) / 24;
  return (["ads", "other"] as const)
    .filter((group) => compare.latest![group].visits || groups[group].before.visits)
    .map((group) => {
      const { visits, store } = compare.latest![group];
      const { before } = groups[group];
      const now = visits
        ? `${count(visits)} visits in the last 24 hours, ${percent({ n: store, of: visits })} tapped`
        : "no visits in the last 24 hours";
      const was = `${count(Math.round(before.visits / days))} a day${before.visits ? `, ${percent(share(before, "store"))} tapped` : ""}`;
      return `${group === "ads" ? "Ads" : "Others"}: ${now}. Before: ${was}.`;
    })
    .join(" ");
}

function fridayWords(before: Span, after: Span, came: string[]) {
  const [was, is] = [fridayHours(before), fridayHours(after)];
  return Math.abs(was - is) >= 6 && came.some((verdict) => verdict !== "same" && verdict !== "few")
    ? [`The time ${was > is ? "before" : "after"} has more of a Friday in it.`]
    : [];
}

function phoneWords(
  report: LandingReportData,
  group: Group,
  what: What,
  reason: Reason | undefined,
  then: string,
) {
  const phones = ["android", "ios"].map((phone) => {
    const sides = addUp(report, (part) => part.phone === phone && inGroup(group)(part));
    const { before, after } = sides;
    const name = `${group === "all" ? "" : group === "ads" ? "Ads on " : "Others on "}${PHONE_NAMES[phone]}`;
    return {
      verdict: JUDGE[what](sides),
      words:
        what === "visits"
          ? arrivalWords(name, before.visits, after.visits, then)
          : shareWords(name, share(before, "store"), share(after, "store"), then),
    };
  });
  const both = changed(phones[0].verdict) && phones[0].verdict === phones[1].verdict;
  const start = both ? "On both." : reason?.only ? upperFirst(reason.title) + "." : reason?.words;
  return [start, ...phones.map(({ words }) => words)].filter(Boolean).join(" ");
}

const NEAR = 3 * HOUR;

function changeWords(
  { page, compare, found }: LandingReportData,
  changes: readonly LandingChange[],
) {
  const { from, to } = (compare.how === "found" &&
    found.find(({ at }) => at === compare.at)?.between) || { from: compare.at, to: compare.at };
  const [first, last] = [Date.parse(from) - NEAR, Date.parse(to) + NEAR];
  const known = changes.filter((change) => changesPage(change, page));
  const near = known.filter((change) => changeTime(change) >= first && changeTime(change) <= last);
  const within = known.filter(
    (change) =>
      !near.includes(change) &&
      changeTime(change) >= Date.parse(compare.before!.from) &&
      changeTime(change) < Date.parse(compare.after.to),
  );
  const name = (change: LandingChange) =>
    `${change.pages.length ? change.pages.map(pageName).join(", ") : "All pages"}, ${moment(changeTime(change))}`;
  return (
    (near.length
      ? `Yes. ${near.map((change) => `${name(change)}: ${change.what}.`).join(" ")}`
      : from === to
        ? `No change is marked within three hours of ${moment(from)}.`
        : `No change is marked between ${moment(first)} and ${moment(last)}.`) +
    (within.length ? ` Other changes in the compared time: ${within.map(name).join("; ")}.` : "")
  );
}

function withoutComparison(
  report: LandingReportData,
  scope: (title: string) => string,
): LandingAnswer {
  const { compare } = report;
  const since = Date.parse(report.since);
  const { after } = addUp(report);
  const tapped = share(after, "store");
  const time = `between ${moment(compare.after.from)} and ${moment(compare.after.to)}`;
  const numbers = after.visits
    ? `${count(after.visits)} visits ${time}, and ${
        tapped.of < MIN_SHARE ? percent(tapped) : `${percent(tapped)} of them`
      } led to a tap on a store button.`
    : `No visits ${time}.`;
  const [title, reason] =
    compare.how !== "asked"
      ? [
          "There is nothing to compare with yet",
          `Every visit is counted since ${moment(since)}. A comparison needs a full day before its moment.`,
        ]
      : Date.parse(compare.at) < since + DAY
        ? [
            "This hour is too early to compare",
            `The first hour with a full day of visits before it is ${moment(since + DAY)}.`,
          ]
        : ["Too early to compare", `There is no full hour after ${moment(compare.at)} yet.`];
  return { title: scope(title), lead: `${reason} ${numbers}`, checks: [] };
}

// ---- The breakdown ----

export type Dimension = "source" | "page" | "phone" | "country";
export type Row = Sides & {
  id: string;
  name: string;
  note: string;
  /** A row of the group above it. */
  inside: boolean;
};

const weight = ({ before, after }: Sides) => before.visits + after.visits + after.installs;

/** One row per place, page, phone or country, the busiest first. */
export function breakdown(
  report: LandingReportData,
  by: Exclude<Dimension, "source">,
  keep: (part: Part) => boolean,
  name: (id: string) => string,
  most = 8,
): Row[] {
  const ids = [...new Set(report.cells.map((cell) => cell[by]))];
  const rows = ids
    .map((id) => ({
      id,
      name: name(id),
      note: "",
      inside: false,
      ...addUp(report, (part) => part[by] === id && keep(part)),
    }))
    .filter((row) => weight(row) > 0)
    .sort((a, b) => weight(b) - weight(a));
  if (rows.length <= most + 1) return rows;
  const rest = new Set(rows.slice(most).map((row) => row.id));
  return [
    ...rows.slice(0, most),
    {
      id: "*",
      name: `${rest.size} more`,
      note: "",
      inside: false,
      ...addUp(report, (part) => rest.has(part[by] ?? "") && keep(part)),
    },
  ];
}

/** Links under their channel, the ads first. A channel with one link is that link. */
export function sourceRows(report: LandingReportData, channelName: (id: string) => string): Row[] {
  const groupOf = (source: LandingSource) =>
    source.ads ? "facebook_ads" : source.kind === "link" ? source.channel : source.kind;
  const groupName = (id: string) =>
    id === "facebook_ads"
      ? "All ads"
      : id === "name"
        ? "Names that are not saved"
        : id === "site"
          ? "Without a link"
          : channelName(id);
  const groups = [...new Set(report.sources.map(groupOf))]
    .map((id) => ({ id, ...addUp(report, ({ source }) => groupOf(source) === id) }))
    .sort(
      (a, b) =>
        Number(b.id === "facebook_ads") - Number(a.id === "facebook_ads") || weight(b) - weight(a),
    );
  return groups.flatMap((group) => {
    const rows = report.sources
      .filter((source) => groupOf(source) === group.id)
      .map((source) => ({
        id: `${source.kind} ${source.key || source.name}`,
        name:
          source.name ||
          (source.key === "*"
            ? "All others"
            : source.kind === "site"
              ? "No website known"
              : source.key),
        note:
          source.kind === "link" && source.campaign
            ? `Campaign: ${source.campaign}`
            : source.kind === "name" && source.ads
              ? "Not saved as a link"
              : "",
        inside: true,
        ...addUp(report, (part) => part.source === source),
      }))
      .filter((row) => weight(row) > 0)
      .sort((a, b) => weight(b) - weight(a));
    if (rows.length === 1) return [{ ...rows[0], inside: false }];
    return rows.length
      ? [{ ...group, name: groupName(group.id), note: "", inside: false }, ...rows]
      : [];
  });
}

/** The one link that (nearly) all ads share, so that they can't be told apart. */
export function sharedAdLink({ sources, cells }: LandingReportData) {
  const ads = sources
    .map((source, i) => ({
      source,
      visits: cells.reduce((sum, cell) => sum + (cell.source === i ? cell.after.visits : 0), 0),
    }))
    .filter(({ source, visits }) => source.ads && visits > 0)
    .sort((a, b) => b.visits - a.visits);
  const all = ads.reduce((sum, { visits }) => sum + visits, 0);
  if (!all || !ads[0].source.name || ads[0].visits < 0.95 * all) return null;
  return { name: ads[0].source.name, all: ads.length === 1 };
}

// ---- The chart ----

/** A point with fewer visits than this has no share, so the line leaves it out. */
export const MIN_POINT = 20;

export function pointShare(counts: LandingCounts, outcome: Outcome) {
  const { n, of } = share(counts, outcome);
  return of < MIN_POINT ? null : (100 * n) / of;
}

export function pointNames({ points, step_hours }: LandingReportData) {
  return points.map(({ from }) => {
    const { time } = fmtDateTimeParts(from);
    const day = weekDay(from);
    const short = day.slice(4);
    if (step_hours === 24) return { short, full: day };
    return time === "12:00"
      ? { short: `${short} pm`, full: `${day}, 12:00 to 24:00` }
      : { short, full: `${day}, 00:00 to 12:00` };
  });
}

/** Where a moment stands on the chart, or null when it is not on it. */
export function placeOnChart({ points, step_hours }: LandingReportData, at: number) {
  if (!points.length) return null;
  const place = (at - Date.parse(points[0].from)) / (step_hours * HOUR);
  return place >= 0 && place <= points.length ? place : null;
}
