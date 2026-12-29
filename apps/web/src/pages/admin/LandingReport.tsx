import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { fetchAdmin, useAdminToken } from "./api";
import { reportingDay } from "./dates";
import { count, dayFromNow, plural } from "./format";
import { TimeChart } from "./kit/chart";
import { Loading, Segments } from "./kit/parts";
import { changesPage, changeTime, LANDING_CHANGES } from "./landing-changes";
import {
  addUp,
  breakdown,
  comparesInstalls,
  COUNTRIES_SINCE,
  DAY,
  judgeArrivals,
  judgeShare,
  kabulHour,
  landingAnswer,
  MIN_POINT,
  mixMoved,
  moment,
  pageName,
  MIN_SHARE,
  percent,
  PHONE_NAMES,
  placeOnChart,
  pointNames,
  pointShare,
  share,
  sharedAdLink,
  sourceRows,
  type Dimension,
  type LandingReportData,
  type Outcome,
  type Row,
  type Sides,
} from "./landing-model";
import { channelName, countryName } from "./link-names";
import { ReportHelp } from "./report-ui";
import { ErrorCard } from "./ui";
import "./landing.css";

const hourTime = (hour: string) => Date.parse(hour + ":00:00+04:30");
const RANGES = [
  { value: 7, label: "7 days" },
  { value: 30, label: "30 days" },
  { value: 90, label: "90 days" },
] as const;
const OUTCOMES = [
  { value: "store", label: "Tapped" },
  { value: "installs", label: "Installed" },
  { value: "signups", label: "Signed up" },
] as const;
const DIMENSIONS = [
  { value: "source", label: "Source" },
  { value: "page", label: "Page" },
  { value: "phone", label: "Phone" },
  { value: "country", label: "Country" },
] as const;
const WHO = [
  { value: "all", label: "Everybody" },
  { value: "ads", label: "Ads" },
  { value: "other", label: "Others" },
] as const;

export function LandingReport() {
  const token = useAdminToken();
  // Without a choice the server takes as many days as show the compared moment.
  const [days, setDays] = useState<number | null>(null);
  const [page, setPage] = useState("");
  const [around, setAround] = useState<Around>({ from: "", at: "" });
  const shownPage = around.page ?? page;
  const report = useQuery({
    queryKey: ["admin", "landing", token, days, shownPage, around.at],
    enabled: !!token,
    queryFn: ({ signal }) =>
      fetchAdmin<LandingReportData>(
        "/v1/admin/landing?" +
          new URLSearchParams({
            ...(days ? { days: String(days) } : {}),
            ...(shownPage ? { page: shownPage } : {}),
            ...(around.at ? { at: around.at } : {}),
          }),
        token,
        { signal, unavailable: [404] },
      ),
  });
  // The last answer stays while a choice loads or fails, and with it the way back.
  const [last, setLast] = useState(report.data);
  if (report.data && report.data !== last) setLast(report.data);
  const data = report.data ?? last;
  if (!data && report.isPending) return <Loading />;
  if (!data)
    return (
      <ErrorCard
        message={
          report.isError
            ? "Landing pages couldn’t be loaded."
            : "The server doesn’t have this report yet. Try again in a few minutes."
        }
        onRetry={() => void report.refetch()}
      />
    );
  return (
    <div className="ka-stack">
      {report.isError && (
        <ErrorCard
          message={`${report.data ? "Refresh failed." : "This choice couldn’t be loaded."} Showing the last numbers.`}
          onRetry={() => void report.refetch()}
        />
      )}
      <div className={report.data ? "ka-stack" : "ka-stack ka-stale"}>
        <Answer
          data={data}
          page={shownPage}
          around={around}
          onPage={(next) => {
            setPage(next);
            setAround(({ from, at }) => ({ from, at }));
          }}
          onAround={setAround}
        />
        <SharedLink data={data} />
        <Numbers data={data} />
        <Days data={data} days={days ?? data.days} onDays={setDays} />
        <Breakdown data={data} />
        <Help data={data} />
      </div>
    </div>
  );
}

/** The hour to compare around, which entry of the list chose it, and the only
 * page of that change. */
type Around = { from: string; at: string; page?: string };

function Answer({
  data,
  page,
  around,
  onPage,
  onAround,
}: {
  data: LandingReportData;
  page: string;
  around: Around;
  onPage: (page: string) => void;
  onAround: (around: Around) => void;
}) {
  const { title, lead, checks } = landingAnswer(data, LANDING_CHANGES);
  const { before, after } = data.compare;
  const now = Date.parse(data.generated_at);
  // Without a full day before it, an hour has nothing to be compared with.
  const first = Date.parse(data.since) + DAY;
  const choices = LANDING_CHANGES.flatMap((change, i) => {
    const at = kabulHour(changeTime(change));
    const time = hourTime(at);
    return time >= first && time <= now ? [{ change, at, from: `change-${i}` }] : [];
  });
  const choose = (from: string) => {
    if (!from) return onAround({ from, at: "" });
    if (from === "own")
      return onAround({ from, at: kabulHour(Math.max(first, Date.parse(data.compare.at) || 0)) });
    const { at, change } = choices.find((one) => one.from === from)!;
    onAround({ from, at, page: change.pages.length === 1 ? change.pages[0] : undefined });
  };
  return (
    <section className="ka-card landing-answer" aria-label="What happened">
      <div className="landing-say" aria-live="polite">
        <h2>{title}</h2>
        <p>{lead}</p>
      </div>
      {checks.length > 0 && (
        <dl className="landing-checks">
          {checks.map(({ question, answer }) => (
            <div key={question}>
              <dt>{question}</dt>
              <dd>{answer}</dd>
            </div>
          ))}
        </dl>
      )}
      <footer className="landing-choose">
        <label className="ka-field">
          <span>Compare before and after</span>
          <select
            className="ka-input"
            value={around.from}
            onChange={(event) => choose(event.target.value)}
          >
            <option value="">The clearest change, if there is one</option>
            {choices.map(({ change, from }) => (
              <option key={from} value={from}>
                {moment(changeTime(change))}: {change.what}
              </option>
            ))}
            {first <= now && <option value="own">Another day and hour</option>}
          </select>
        </label>
        <label className="ka-field">
          <span>Page</span>
          <select
            className="ka-input"
            value={page}
            onChange={(event) => onPage(event.target.value)}
          >
            <option value="">All pages</option>
            {[...new Set([...data.pages, ...(page ? [page] : [])])].map((path) => (
              <option key={path} value={path}>
                {pageName(path)}
              </option>
            ))}
          </select>
        </label>
        {around.from === "own" && (
          <OwnMoment
            at={around.at}
            from={first}
            now={now}
            onChange={(at) => onAround({ from: "own", at })}
          />
        )}
        {before && (
          <p className="ka-muted">
            After: {moment(after.from)} to {moment(after.to)}. Before: {moment(before.from)} to{" "}
            {moment(before.to)}, the same hours of the day.
          </p>
        )}
      </footer>
    </section>
  );
}

/** Any full hour in Kabul that has a counted day before it. */
function OwnMoment({
  at,
  from,
  now,
  onChange,
}: {
  at: string;
  from: number;
  now: number;
  onChange: (at: string) => void;
}) {
  const [day, setDay] = useState(at.slice(0, 10));
  const [hour, setHour] = useState(at.slice(11));
  const known = (value: string) => hourTime(value) >= from && hourTime(value) <= now;
  const pick = (nextDay: string, nextHour: string) => {
    setDay(nextDay);
    setHour(nextHour);
    const next = `${nextDay}T${nextHour}`;
    if (known(next)) onChange(next);
  };
  return (
    <fieldset className="landing-own">
      <legend className="sr-only">Day and hour in Kabul</legend>
      <label className="ka-field">
        <span>Day</span>
        <input
          type="date"
          min={reportingDay(from)}
          max={dayFromNow(0, now)}
          value={day}
          onChange={(event) => pick(event.target.value, hour)}
        />
      </label>
      <label className="ka-field">
        <span>Hour in Kabul</span>
        <select
          className="ka-input"
          value={hour}
          onChange={(event) => pick(day, event.target.value)}
        >
          {Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0")).map((value) => (
            <option key={value} value={value}>
              {value}:00
            </option>
          ))}
        </select>
      </label>
      {!known(`${day}T${hour}`) && (
        <p role="alert" className="ka-muted">
          Choose an hour between {moment(from)} and now.
        </p>
      )}
    </fieldset>
  );
}

function SharedLink({ data }: { data: LandingReportData }) {
  const shared = sharedAdLink(data);
  if (!shared) return null;
  return (
    <p className="ka-notice landing-notice" data-tone="plain">
      <span>
        {shared.all ? "All" : "Nearly all"} ad visits came through one link,{" "}
        <bdi>“{shared.name}”</bdi>, so the campaigns can’t be told apart: make a link for each ad in{" "}
        <a className="ka-link" href="/links">
          Links
        </a>{" "}
        and use it in that ad.
      </span>
    </p>
  );
}

// ---- Numbers ----

function Numbers({ data }: { data: LandingReportData }) {
  const compared = !!data.compare.before;
  const groups = [
    { name: "Ads", sides: addUp(data, ({ source }) => source.ads) },
    { name: "Others", sides: addUp(data, ({ source }) => !source.ads) },
  ].map((group) => ({ ...group, shares: !compared || comparesInstalls(data, group.sides) }));
  return (
    <section className="ka-card" aria-label="Visits and what they led to">
      {groups.map(({ name, sides, shares }) => (
        <div key={name} className="landing-group">
          <h3>{name}</h3>
          <dl>
            <Figure
              label="Visits"
              value={count(sides.after.visits)}
              was={compared ? count(sides.before.visits) : null}
            />
            <Figure
              label="Tapped a store button"
              value={percent(share(sides.after, "store"))}
              was={compared ? percent(share(sides.before, "store")) : null}
              note={sides.after.visits < MIN_SHARE ? "" : plural(sides.after.store, "visit")}
            />
            {!data.page &&
              (["installs", "signups"] as const).map((outcome) => (
                <Figure
                  key={outcome}
                  label={outcome === "installs" ? "Installed" : "Signed up"}
                  value={brought(sides.after, outcome, shares)}
                  was={
                    compared && sides.before.followed
                      ? brought(sides.before, outcome, shares)
                      : null
                  }
                  note={broughtNote(sides.after, outcome, shares)}
                />
              ))}
          </dl>
        </div>
      ))}
      <p className="landing-foot">
        {data.page
          ? "An install names its link, not the page, so installs and sign-ups are only known for all pages together."
          : `${
              groups.every(({ shares }) => shares)
                ? "Installs and sign-ups are a share of the visits through a link."
                : "Installs and sign-ups can come days after their visit. A number without % is how many came in this time, because a share would still mislead."
            } Installs that Google Play did not prove are estimated from the phone’s network.`}
      </p>
    </section>
  );
}

/** A share of the visits through links, or how many there were when a share
 * would mislead. */
function brought(side: Row["after"], outcome: "installs" | "signups", shares: boolean) {
  if (!side.followed && !side[outcome]) return "—";
  return shares ? percent(share(side, outcome)) : count(side[outcome]);
}

function broughtNote(side: Row["after"], outcome: "installs" | "signups", shares: boolean) {
  if (!side.followed && !side[outcome]) return "Only known for links";
  const proven = outcome === "installs" && `${count(side.exact)} proven by Google Play`;
  if (!shares || side.followed < MIN_SHARE) return proven || "";
  // Of all visits only the ones through a link can be followed to an install.
  const number = plural(side[outcome], outcome === "installs" ? "install" : "account");
  const of =
    side.followed < side.visits ? ` from ${count(side.followed)} visits through links` : "";
  return [number + of, proven].filter(Boolean).join(", ");
}

function Figure({
  label,
  value,
  was,
  note,
}: {
  label: string;
  value: string;
  was: string | null;
  note?: string;
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {value}
        {was !== null && <small>was {was}</small>}
      </dd>
      {note && <dd className="landing-note">{note}</dd>}
    </div>
  );
}

// ---- Days ----

function Days({
  data,
  days,
  onDays,
}: {
  data: LandingReportData;
  days: number;
  onDays: (days: number) => void;
}) {
  const [chosen, setOutcome] = useState<Outcome>("store");
  const outcome = data.page ? "store" : chosen;
  const { points } = data;
  const names = pointNames(data);
  const shares = (["ads", "other"] as const).map((group) =>
    points.map((point) => pointShare(point[group], outcome)),
  );
  const since = Date.parse(data.since);
  const changes = LANDING_CHANGES.filter((change) => changesPage(change, data.page)).flatMap(
    (change, i) => {
      const at = placeOnChart(data, changeTime(change));
      return at === null ? [] : [{ change, at, label: String(i + 1) }];
    },
  );
  const compared = data.compare.at ? placeOnChart(data, Date.parse(data.compare.at)) : null;
  const marks = [
    ...changes.map(({ at, label }) => ({ at, label })),
    ...(compared === null ? [] : [{ at: compared, strong: true }]),
  ];
  const chart = {
    points: names.map(({ short }) => short),
    titles: names.map(({ full }) => full),
    partial: true,
    slots: true,
    gutter: 47, // "1,000" and "12.5K" fit
  };
  const began = points.length > 0 && Date.parse(points[0].from) <= since;
  return (
    <section className="ka-card" aria-label="Day by day">
      <header className="ka-list-head landing-head">
        <h2>Visits</h2>
        <Segments label="Period" value={days} options={RANGES} onChange={onDays} />
      </header>
      <div className="landing-chart">
        <TimeChart
          {...chart}
          label="Visits"
          kind="bars"
          height={200}
          marks={marks}
          series={[
            { label: "Ads", values: points.map(({ ads }) => ads.visits) },
            { label: "Others", values: points.map(({ other }) => other.visits), tone: "gray" },
          ]}
        />
      </div>
      <header className="ka-list-head landing-head">
        <h2>{SHARE_TITLES[outcome]}</h2>
        {!data.page && (
          <Segments label="Result" value={outcome} options={OUTCOMES} onChange={setOutcome} />
        )}
      </header>
      <div className="landing-chart">
        {shares.flat().every((value) => value === null) ? (
          <p className="ka-empty ka-muted">Too few visits for a share.</p>
        ) : (
          <TimeChart
            {...chart}
            label={SHARE_TITLES[outcome]}
            height={200}
            marks={marks}
            format={(value) =>
              `${value < 9.95 && value > 0 ? value.toFixed(1) : Math.round(value)}%`
            }
            axis={(value) => `${value}%`}
            series={[
              { label: "Ads", values: shares[0] },
              { label: "Others", values: shares[1], tone: "gray" },
            ]}
          />
        )}
      </div>
      {changes.length > 0 && (
        <ol className="landing-changes" aria-label="Page changes in the chart">
          {changes.map(({ change, label }) => (
            <li key={label}>
              <span aria-hidden>{label}</span>
              <p>
                {change.what}
                <small>
                  {change.pages.length ? change.pages.map(pageName).join(", ") : "All pages"} ·{" "}
                  {moment(changeTime(change))}
                </small>
              </p>
            </li>
          ))}
        </ol>
      )}
      <p className="landing-foot">
        {[
          data.compare.at &&
            (compared === null
              ? `The compared moment, ${moment(data.compare.at)}, is before these days.`
              : `The solid line is ${moment(data.compare.at)}, the compared moment.`),
          began && `Visits are counted since ${moment(since)}, so the first bar is not a full one.`,
          `A share is drawn from ${MIN_POINT} visits on, and the last point is still growing.`,
          outcome !== "store" &&
            "It counts when somebody installs or signs up, up to days after the visit. So it jumps for a while when many more or fewer people come.",
        ]
          .filter(Boolean)
          .join(" ")}
      </p>
    </section>
  );
}

const SHARE_TITLES: Record<Outcome, string> = {
  store: "Share that tapped a store button",
  installs: "Share that installed",
  signups: "Share that signed up",
};

// ---- Breakdown ----

function Breakdown({ data }: { data: LandingReportData }) {
  const [by, setBy] = useState<Dimension>("source");
  const [who, setWho] = useState<(typeof WHO)[number]["value"]>("all");
  const rows =
    by === "source"
      ? sourceRows(data, channelName)
      : breakdown(
          data,
          by,
          ({ source }) => who === "all" || source.ads === (who === "ads"),
          by === "page"
            ? pageName
            : by === "phone"
              ? (id) => PHONE_NAMES[id] ?? "Other"
              : countryName,
        );
  const inBrowser = addUp(
    data,
    ({ source, phone }) => phone === "web" && (who === "all" || source.ads === (who === "ads")),
  ).after.signups;
  // Nobody knows on which page or in which country an installation began.
  const outcomes = !data.page && (by === "source" || by === "phone");
  const { before } = data.compare;
  const groups = [true, false].map((ads) => addUp(data, ({ source }) => source.ads === ads));
  const shares = !before || groups.every((sides) => comparesInstalls(data, sides));
  const mixed = by !== "source" && who === "all" && mixMoved(data);
  const compared = !!before && (by !== "country" || Date.parse(before.from) >= COUNTRIES_SINCE);
  return (
    <section className="ka-list" aria-label="Where it changed">
      <header className="ka-list-head landing-head">
        <h2>Broken down by</h2>
        <Segments label="By" value={by} options={DIMENSIONS} onChange={setBy} />
        {by !== "source" && (
          <Segments label="Whose visits" value={who} options={WHO} onChange={setWho} />
        )}
      </header>
      {!rows.length && <p className="ka-empty">No visits here in this time.</p>}
      <ul className="ka-rows">
        {rows.map((row) => (
          <BreakdownRow
            key={row.id}
            row={row}
            compared={compared}
            mixed={mixed}
            outcomes={outcomes}
            shares={shares}
          />
        ))}
      </ul>
      {by === "phone" && inBrowser > 0 && (
        <p className="landing-foot">
          {plural(inBrowser, "more account")} {inBrowser === 1 ? "was" : "were"} opened in a
          browser, on any phone or computer.
        </p>
      )}
      {mixed && compared && (
        <p className="landing-foot">
          Ads and others tap differently, and their numbers changed. Choose one of them to see
          whether fewer tap.
        </p>
      )}
      {by === "phone" && outcomes && shares && (
        <p className="landing-foot">
          Installed and signed up are shares of the visits through a link, not of all visits.
        </p>
      )}
      {!data.page && !outcomes && (
        <p className="landing-foot">
          An install names its link and its phone, not the {by === "page" ? "page" : "country"} of
          the visit.
        </p>
      )}
      {before && !compared && (
        <p className="landing-foot">
          Countries are known since {moment(COUNTRIES_SINCE)}, so there is nothing to compare them
          with here.
        </p>
      )}
    </section>
  );
}

const verdicts = ({ before, after }: Sides, mixed: boolean) => {
  const came = judgeArrivals(before.visits, after.visits);
  const tapped = judgeShare(share(before, "store"), share(after, "store"));
  const found = [
    came === "fewer" ? "Fewer visits" : came === "more" ? "More visits" : "",
    mixed ? "" : tapped === "fewer" ? "Fewer tap" : tapped === "more" ? "More tap" : "",
  ].filter(Boolean);
  if (found.length || mixed) return found.map((text) => ({ text, clear: true }));
  if (came === "few" || tapped === "few") return [{ text: "Too few to say", clear: false }];
  return [{ text: tapped === "same" ? "About the same" : "Can be chance", clear: false }];
};

function BreakdownRow({
  row,
  compared,
  mixed,
  outcomes,
  shares,
}: {
  row: Row;
  compared: boolean;
  mixed: boolean;
  outcomes: boolean;
  shares: boolean;
}) {
  const figures = [
    { label: "Visits", value: ({ visits }: Row["after"]) => count(visits) },
    ...OUTCOMES.filter(({ value }) => value === "store" || outcomes).map(({ value, label }) => ({
      label,
      value: (side: Row["after"]) =>
        value === "store" ? percent(share(side, value)) : brought(side, value, shares),
    })),
  ];
  return (
    <li className="ka-row ka-link-row landing-row" data-inside={row.inside || undefined}>
      <div className="ka-row-main">
        <span className="ka-person-name">
          <bdi>{row.name}</bdi>
          {compared &&
            verdicts(row, mixed).map(({ text, clear }) => (
              <span key={text} className="ka-pill" data-tone={clear ? "dark" : undefined}>
                {text}
              </span>
            ))}
        </span>
        {row.note && <bdi className="ka-person-sub">{row.note}</bdi>}
      </div>
      <dl className="ka-figures">
        {figures.map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {value(row.after)}
              {compared && value(row.before) !== "—" && <small>was {value(row.before)}</small>}
            </dd>
          </div>
        ))}
      </dl>
    </li>
  );
}

function Help({ data }: { data: LandingReportData }) {
  const { bot, own, repeat, returned, elsewhere, alone } = data.skipped;
  return (
    <ReportHelp title="How visits are counted">
      <div className="landing-help">
        <p>
          A visit is one browser that opens a page through one link. If it opens another page or
          reloads within an hour, it stays the same visit. Two people with the same kind of phone on
          the same mobile network can look like one browser, so busy hours show slightly too few
          visits.
        </p>
        <p>
          A visit tapped when a store button followed within an hour. Installs and sign-ups count
          when they happen, and their share is taken from the visits through links in the same time.
          An account counts once, in the app or in the browser. Links that open a store directly
          skip these pages and are only in Links.
        </p>
        <p>
          Google Play names the link of an Android install, or only its kind, such as an ad. iPhones
          and other installs are matched by network and phone, which is an estimate.
        </p>
        <p>
          Not counted from {moment(data.compare.after.from)} to {moment(data.compare.after.to)}:{" "}
          {plural(bot, "robot")}, {plural(repeat, "reload")}, {plural(own, "visit")} from your own
          devices, {plural(returned, "visit")} of browsers that came back later without their link
          {!data.page &&
            `, ${plural(elsewhere, "visit")} to other pages, ${plural(alone, "store tap")} without a visit before it`}
          .
        </p>
      </div>
    </ReportHelp>
  );
}
