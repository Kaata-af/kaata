import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import { clearWebSession, type WebSession } from "../../lib/web-auth";
import {
  blankProfileActivity,
  activityWeeks,
  profileActivityThrough,
  untilKabulMidnight,
  refreshProfileActivity,
  savedProfileActivity,
  type ProfileActivityCalendarData,
} from "../../lib/web-profile-activity";
import { keepSavedActivity } from "../../lib/web-saved-activity";
import { OwnProfileActivity } from "./OwnProfileActivity";
import { profileActivityCopy } from "./profile-activity-copy";

const originalWindow = globalThis.window;
const originalFetch = globalThis.fetch;
const token = (claims: object) =>
  `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x`;
const session = (account: string): WebSession => ({
  account_id: account,
  install_id: "browser",
  session_jwt: token({ account_id: account, install_id: "browser", exp: 9_999_999_999 }),
  default_vault_id: null,
  user: { has_password: false },
});
const owner = session("aaaaaaaa-0000-4000-8000-000000000001");
const other = session("aaaaaaaa-0000-4000-8000-000000000002");
const today = blankProfileActivity().end_date;
const calendar: ProfileActivityCalendarData = {
  end_date: today,
  days: [{ date: today, level: 3 }],
};

const store = new Map<string, string>();
function storage(): Storage {
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  } as unknown as Storage;
}
beforeEach(() => {
  store.clear();
  const local = storage();
  globalThis.window = {
    localStorage: local,
    sessionStorage: local,
    addEventListener() {},
    dispatchEvent: () => true,
  } as unknown as Window & typeof globalThis;
  store.set("kaata_web_session_v2", JSON.stringify(owner));
});
after(() => {
  globalThis.window = originalWindow;
  globalThis.fetch = originalFetch;
});

const draw = (signedIn: WebSession, online = true) =>
  renderToStaticMarkup(
    <I18nProvider>
      <OwnProfileActivity session={signedIn} online={online} />
    </I18nProvider>,
  );
/** Every square and month name, in place, without its color. */
const squares = (html: string) =>
  html
    .match(/<div class="activity-half"[\s\S]*?(?=<div class="activity-(?:note|legend))/)![0]
    .replace(/ data-level="\d"/g, "")
    .replace(/<\/?div[^>]*>/g, "");

test("a saved calendar is on the first draw, for its own account only", () => {
  keepSavedActivity(owner.account_id, calendar);
  const html = draw(owner);
  assert.match(html, /role="slider"/);
  assert.match(html, new RegExp(`aria-valuenow="364"`), "it opens on today");
  assert.ok(!html.includes(profileActivityCopy.en.loading), "nothing says it is being refreshed");
  assert.ok(!draw(owner, false).includes(profileActivityCopy.en.offline));

  assert.equal(savedProfileActivity(other), null);
  assert.ok(draw(other).includes(profileActivityCopy.en.loading));
});

test("the card keeps its size before the first answer", () => {
  const waiting = draw(owner);
  const offline = draw(owner, false);
  assert.ok(waiting.includes(profileActivityCopy.en.loading));
  assert.ok(offline.includes(profileActivityCopy.en.offline));
  assert.doesNotMatch(waiting, /role="slider"/, "empty squares can't be read as days");
  assert.match(waiting, /class="activity-held"/, "the line of the count is kept");
  keepSavedActivity(owner.account_id, calendar);
  const shown = draw(owner);
  assert.equal(squares(waiting), squares(shown));
  assert.equal(squares(offline), squares(shown));
  // The words float over the squares and take no room of their own.
  const css = readFileSync(new URL("./ActivityCalendar.css", import.meta.url), "utf8");
  assert.match(css, /\.activity-note \{\s+position: absolute;/);
  assert.match(css, /\.activity-held \{\s+visibility: hidden;/);
});

test("the squares keep one size on every day of the year", () => {
  const css = readFileSync(new URL("./ActivityCalendar.css", import.meta.url), "utf8");
  // Two halves under each other leave room for the longest half there can be.
  const room = Number(css.match(/--square: calc\(\(100cqw - 28 \* var\(--gap\)\) \/ (\d+)\)/)?.[1]);
  let longest = 0;
  for (let day = Date.UTC(2026, 6, 1); day < Date.UTC(2028, 6, 1); day += 86_400_000) {
    const end_date = new Date(day).toISOString().slice(0, 10);
    const halves = activityWeeks({ end_date, days: [] })!.halves.map(({ weeks }) => weeks);
    // Side by side, the year always has the same number of weeks.
    assert.equal(halves[0] + halves[1], 53, end_date);
    longest = Math.max(longest, ...halves);
  }
  assert.equal(longest, room);
});

test("an answer is kept, an unchanged one is the same object, and sign-out drops it", async () => {
  let answer: object = calendar;
  let writes = 0;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ activity_calendar: answer }))) as unknown as typeof fetch;
  const first = await refreshProfileActivity(owner, null);
  assert.deepEqual(savedProfileActivity(owner), calendar);
  const set = window.localStorage.setItem;
  window.localStorage.setItem = (key, value) => {
    if (key.includes("activity")) writes++;
    set(key, value);
  };
  assert.equal(await refreshProfileActivity(owner, first), first);
  assert.equal(writes, 0);
  answer = { end_date: today, days: [] };
  assert.deepEqual(await refreshProfileActivity(owner, first), answer);
  assert.equal(writes, 1);

  // A refresh that fails leaves the copy alone.
  globalThis.fetch = (async () => {
    throw new TypeError("offline");
  }) as unknown as typeof fetch;
  await assert.rejects(refreshProfileActivity(owner, first));
  assert.deepEqual(savedProfileActivity(owner), answer);

  // An answer that arrives after the sign-out can't bring it back.
  let arrive!: (response: Response) => void;
  globalThis.fetch = (() =>
    new Promise<Response>((resolve) => (arrive = resolve))) as unknown as typeof fetch;
  const late = refreshProfileActivity(owner, first);
  await Promise.resolve();
  clearWebSession();
  assert.equal(savedProfileActivity(owner), null);
  arrive(new Response(JSON.stringify({ activity_calendar: calendar })));
  await assert.rejects(late);
  assert.equal(savedProfileActivity(owner), null);
});

test("an offline copy follows Kabul midnight without moving activity to a different date", () => {
  const midnight = Date.parse("2026-12-05T19:30:00Z");
  assert.equal(untilKabulMidnight(midnight - 1), 1);
  const previous = blankProfileActivity(midnight - 1);
  previous.days = [{ date: previous.end_date, level: 3 }, {date: "2025-12-06", level: 1}];
  const rolled = profileActivityThrough(previous, blankProfileActivity(midnight).end_date);
  assert.equal(rolled.days.length, 1);
  const days = activityWeeks(rolled)!.days;
  assert.equal(days.at(-1)?.time, Date.parse("2026-12-06T00:00:00Z"));
  assert.deepEqual(days.slice(-2).map(day => day.level), [3, 0]);
  keepSavedActivity(owner.account_id, previous);
  const stale = draw(owner, false);
  keepSavedActivity(owner.account_id, calendar);
  assert.equal(squares(stale), squares(draw(owner, false)));
});

test("out-of-order activity replies never replace a newer saved calendar", async () => {
  let release!: (response: Response) => void;
  globalThis.fetch = (() => new Promise<Response>(resolve => { release = resolve; })) as unknown as typeof fetch;
  const old = refreshProfileActivity(owner, null);
  await Promise.resolve();
  globalThis.fetch = (async () => new Response(JSON.stringify({activity_calendar: calendar}))) as unknown as typeof fetch;
  await refreshProfileActivity(owner, null);
  release(new Response(JSON.stringify({activity_calendar: { end_date: today, days: [] }})));
  await assert.rejects(old);
  assert.deepEqual(savedProfileActivity(owner), calendar);
});

test("the person comes before the calendar", () => {
  const source = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
  const settings = source("./AccountPages.tsx");
  const at = (code: string, part: string) => {
    const index = code.indexOf(part);
    assert.ok(index >= 0, part);
    return index;
  };
  assert.ok(at(settings, "<ProfileForm") < at(settings, "<OwnProfileActivity"));
  assert.ok(at(settings, "<OwnProfileActivity") < at(settings, "<DeleteAccountCard"));
  const person = source("./PersonProfile.tsx");
  assert.ok(at(person, "<PersonPhoto") < at(person, "<ActivityCalendar"));
});
