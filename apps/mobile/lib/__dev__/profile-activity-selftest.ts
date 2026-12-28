import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { SessionSnapshot } from "../auth";
import * as activity from "../profile-activity";
import {
  compileUI,
  deferred,
  flattenStyle,
  jsx,
  nodes,
  settleUI,
  uiHooks,
  type UINode,
} from "./ui-fixture";

const end_date = "2024-03-02";
const days = [
  { date: "2023-03-04", level: 4 },
  { date: "2024-02-29", level: 1 },
];
const calendar = activity.readActivityCalendar({ end_date, days })!;
assert.deepEqual(calendar, { end_date, days });
assert.equal(activity.readActivityCalendar({ end_date: "2023-02-29", days: [] }), undefined);
for (const invalid of [
  [{ date: "2023-03-03", level: 1 }],
  [{ date: "2024-03-03", level: 1 }],
  [{ date: "2024-03-02", level: 0 }],
  [{ date: "2024-03-02", level: 5 }],
  [days[0], days[0]],
  [...days].reverse(),
])
  assert.equal(activity.readActivityCalendar({ end_date, days: invalid }), undefined);

const grid = activity.activityGrid(calendar);
assert.equal(grid.cells.length, 365);
assert.equal(grid.columns, 53);
assert.equal(grid.cells[0].date, "2023-03-04");
assert.equal(grid.cells[0].row, 6);
assert.equal(grid.cells[1].row, 0, "Sunday starts a new column");
assert.equal(grid.cells.find((day) => day.date === "2024-02-29")?.level, 1);
assert.equal(grid.cells.at(-1)?.date, end_date);
assert.equal(grid.cells.at(-1)?.level, 0);

assert.ok(
  activity.sameActivity(calendar, { end_date, days: days.map((day) => ({ ...day })) } as never),
);
assert.ok(!activity.sameActivity(calendar, { ...calendar, days: calendar.days.slice(1) }));
assert.ok(!activity.sameActivity(calendar, { ...calendar, end_date: "2024-03-03" }));
assert.ok(
  !activity.sameActivity(calendar, {
    ...calendar,
    days: calendar.days.map((day) => ({ ...day, level: 2 as const })),
  }),
);
// 20:00 UTC is already the next day in Kabul, where the server ends the year.
assert.equal(activity.blankActivity(Date.UTC(2026, 11, 27, 20)).end_date, "2026-12-28");
assert.equal(activity.blankActivity(Date.UTC(2026, 11, 27, 19)).end_date, "2026-12-27");

class SessionChangedError extends Error {}

type ActivityReply = { activity_calendar: activity.ActivityCalendar; enabled?: boolean };

/** The phone's cache folder. Compiling the module again is a new run of the app. */
function phone(broken = false) {
  const disk = new Map<string, string>();
  let writes = 0;
  class File {
    name: string;
    constructor(...parts: string[]) {
      if (broken) throw new Error("no file system");
      this.name = parts.join("/");
    }
    get exists() {
      return disk.has(this.name);
    }
    textSync = () => disk.get(this.name)!;
    writeSync = (text: string) => {
      writes++;
      disk.set(this.name, text);
    };
    delete = () => void disk.delete(this.name);
  }
  return {
    disk,
    writes: () => writes,
    start: () =>
      compileUI("../profile-activity-cache", {
        "expo-file-system": { File, Paths: { cache: "cache" } },
        "./profile-activity": activity,
      }) as typeof import("../profile-activity-cache"),
  };
}

function savedCopies() {
  const device = phone();
  const first = device.start();
  assert.equal(first.savedActivity("a"), null);
  assert.equal(first.saveActivity("a", calendar), calendar);
  assert.equal(first.savedActivity("b"), null, "one account's days are never another's");
  assert.equal(
    first.saveActivity("a", { end_date, days: [...calendar.days] }),
    calendar,
    "an unchanged answer is the calendar already shown",
  );
  assert.equal(device.writes(), 1, "and is not written again");

  const relaunched = device.start();
  assert.deepEqual(relaunched.savedActivity("a"), calendar, "a new run opens with the saved copy");
  assert.equal(relaunched.savedActivity("b"), null);
  relaunched.saveActivity("b", { end_date, days: [] });
  assert.equal(relaunched.savedActivity("a"), null, "only the newest account has a copy");

  relaunched.clearSavedActivity();
  assert.equal(relaunched.savedActivity("b"), null);
  assert.equal(device.disk.size, 0, "clearing removes the file too");
  assert.equal(device.start().savedActivity("b"), null);

  const damaged = phone();
  damaged.start().saveActivity("a", calendar);
  const [name] = damaged.disk.keys();
  for (const text of ["", "null", "{", JSON.stringify({ account: "a", calendar: { end_date } })]) {
    damaged.disk.set(name, text);
    assert.equal(damaged.start().savedActivity("a"), null, "a damaged copy is the same as none");
  }
  const unavailable = phone(true).start();
  assert.equal(unavailable.savedActivity("a"), null);
  unavailable.saveActivity("a", calendar);
  assert.equal(unavailable.savedActivity("a"), calendar, "without a disk it lasts for this run");
  unavailable.clearSavedActivity();
  assert.equal(unavailable.savedActivity("a"), null);
}

// The three ways the copy has to go: sign-out (also when the server ended the
// session), account deletion and "start fresh". The last two share one wipe.
function clearing() {
  const source = (name: string) =>
    readFileSync(require.resolve(name), "utf8").replaceAll("\r\n", "\n");
  const auth = source("../auth");
  const part = (code: string, start: string, end: string) => {
    const from = code.indexOf(start);
    assert.ok(from >= 0, start);
    return code.slice(from, code.indexOf(end, from));
  };
  const ended = part(auth, "async function markSessionEnded", "\n}\n");
  assert.match(ended, /if \(ended\) \{\s+try \{[\s\S]*?clearSavedActivity\(\)/);
  for (const signOut of ["async function endSession", "export async function clearLocalSession"])
    assert.match(part(auth, signOut, "\n}\n"), /markSessionEnded\(true\)/);
  assert.match(part(auth, "async function wipeLocalPhone", "\n}\n"), /resetAllLocalData\(\)/);
  const db = source("../db");
  const reset = part(db, "export function resetAllLocalData", "\n}\n");
  assert.match(reset, /await dropLocalTables\(db, /);
  assert.match(part(db, "async function dropLocalTables", "\n}\n"), /\n  clearSavedActivity\(\);/);
}

function fixture(firstReply?: Promise<ActivityReply>, cache = phone().start()) {
  let account = "owner";
  let bindingVersion = 0;
  let pending = firstReply;
  const ui = uiHooks();
  const dispatched: unknown[][] = [];
  const useOwnProfileActivity = compileUI("../use-own-profile-activity", {
    react: ui.react,
    "react-native": { AppState: { addEventListener: () => ({ remove() {} }) } },
    "./auth": {
      SessionChangedError,
      captureCurrentSession: async () => ({
        accountId: account,
        jwt: "owner-token",
        bindingVersion,
      }),
      applyForCurrentSession: async (session: SessionSnapshot, work: () => Promise<unknown>) => {
        if (session.accountId !== account || session.bindingVersion !== bindingVersion)
          throw new SessionChangedError();
        return work();
      },
      accountRequest: async (method: string, path: string, payload: unknown, token: string) => {
        dispatched.push([method, path, payload, token]);
        const reply = pending;
        pending = undefined;
        return reply ?? { activity_calendar: calendar };
      },
    },
    "./db-tx": { getSessionAccountIdSync: () => account },
    "./profile-activity": activity,
    "./profile-activity-cache": cache,
  })
    .useOwnProfileActivity as (typeof import("../use-own-profile-activity"))["useOwnProfileActivity"];
  return {
    dispatched,
    cache,
    reply(next: Promise<ActivityReply>) {
      pending = next;
    },
    changeSession() {
      bindingVersion++;
      account = "another";
    },
    render: (active = true) =>
      ui.render(() => jsx("Activity", { state: useOwnProfileActivity("owner", active) })).props
        .state as ReturnType<typeof useOwnProfileActivity>,
  };
}

/** Draws the card with every component inside it, on one list of hooks: a
 *  state that mounted different parts would mix them up and fail. */
function card(rtl: boolean) {
  const ui = uiHooks();
  let state: { calendar: activity.ActivityCalendar | null; failed: boolean; load: () => void };
  const chrome = {
    react: { ...ui.react, memo: (component: unknown) => component },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native": {
      AppState: { addEventListener: () => ({ remove() {} }) },
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      Text: "Text",
      View: "View",
      StyleSheet: {
        create: (styles: unknown) => styles,
        hairlineWidth: 0.5,
        absoluteFill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
      },
    },
    "react-native-svg": { __esModule: true, default: "Svg", Path: "Path", Rect: "Rect" },
    "../lib/colors": require("../colors"),
    "../lib/direction": {
      bidiIsolate: (text: string) => text,
      rowDir: () => ({ flexDirection: rtl ? "row-reverse" : "row" }),
      textDir: () => ({ textAlign: rtl ? "right" : "left" }),
      useIsRTL: () => rtl,
    },
    "../lib/i18n": { getLocale: () => (rtl ? "fa" : "en"), t: (key: string) => key },
    "../lib/jalali": require("../jalali"),
    "../lib/profile-activity": activity,
    "../lib/tokens": { ...tokens },
    "../lib/use-own-profile-activity": { useOwnProfileActivity: () => state },
    "./ProfileIdentity": { profileStyles: { group: { borderRadius: 18 } } },
  };
  const { MyProfileActivity } = compileUI("../../components/ProfileActivity", chrome, { setTimeout: () => 1, clearTimeout() {} });
  const expand = (node: any): any =>
    Array.isArray(node)
      ? node.map(expand)
      : !node || typeof node !== "object"
        ? node
        : typeof node.type === "function"
          ? expand(node.type(node.props))
          : { ...node, props: { ...node.props, children: expand(node.props.children) } };
  return {
    show(next: typeof state, active = true): UINode {
      state = next;
      return ui.render(() => expand(MyProfileActivity({ accountId: "owner", active })));
    },
    again: () => ui.render(),
  };
}

const tokens = {
  radius: { md: 12 },
  space: { xs: 4, sm: 8, md: 12 },
  TOUCH_MIN: 44,
  typography: Object.fromEntries(
    ["caption", "hint", "bodySm", "labelBold", "heading"].map((name, index) => [
      name,
      { fontSize: 11 + index, lineHeight: 15 + index * 3 },
    ]),
  ),
};

/** What decides the height of the card. Colors and words are left out, and so
 *  is everything that floats above the layout. A Text has to be one line. */
function outline(node: any): any {
  if (Array.isArray(node)) return node.flatMap(outline).filter(Boolean);
  if (!node || typeof node !== "object") return [];
  const style = flattenStyle(
    typeof node.props.style === "function"
      ? node.props.style({ pressed: false })
      : node.props.style,
  );
  if (node.type === "Svg") return [`Svg ${node.props.width}x${node.props.height}`];
  if (node.type === "Fragment") return outline(node.props.children);
  if (style?.position === "absolute") return [];
  const { opacity, backgroundColor, color, ...layout } = style ?? {};
  if (node.type === "Text") {
    assert.ok(
      node.props.numberOfLines === 1 || node.props.children?.startsWith?.("profileActivity."),
      "a changing text keeps to one line",
    );
    return [["Text", layout]];
  }
  return [[node.type, layout, outline([node.props.children])]];
}

function cardStates() {
  for (const rtl of [false, true]) {
    let retried = 0;
    const load = () => void retried++;
    const waiting = card(rtl).show({ calendar: null, failed: false, load });
    const failed = card(rtl).show({ calendar: null, failed: true, load });
    // The same card goes from its first load to the answer without a new part.
    const live = card(rtl);
    live.show({ calendar: null, failed: false, load });
    const today = activity.blankActivity().end_date;
    const shown = live.show({
      calendar: { end_date: today, days: [{ date: today, level: 3 }] },
      failed: false,
      load,
    });
    assert.deepEqual(outline(waiting), outline(shown), "the first load is as high as the answer");
    assert.deepEqual(outline(failed), outline(shown), "so is a failed or offline one");

    const words = (tree: UINode) =>
      nodes(tree)
        .filter((node) => node.type === "Text")
        .map((node) => node.props.children);
    assert.ok(words(waiting).includes("common.loading"));
    assert.ok(words(failed).includes("profileActivity.loadFailed"));
    assert.ok(!words(shown).includes("common.loading"));
    // The day that only holds the space is read to nobody.
    const held = (tree: UINode) =>
      nodes(tree).find(
        (node) =>
          node.props.importantForAccessibility === "no-hide-descendants" &&
          flattenStyle(node.props.style)?.opacity === 0,
      );
    assert.ok(held(waiting) && held(failed) && !held(shown));
    nodes(failed)
      .find((node) => node.props.accessibilityLabel === "profileActivity.loadFailed common.retry")!
      .props.onPress();
    assert.equal(retried, 1);

    // First position. Offset 0 of a mirrored chart is its right end, today, so
    // nothing has to be measured or scrolled after the first frame.
    for (const tree of [waiting, failed, shown]) {
      const chart = nodes(tree).find((node) => node.type === "ScrollView")!;
      const mirrored = [{ scaleX: -1 }];
      assert.deepEqual(flattenStyle(chart.props.style).transform, mirrored);
      assert.deepEqual(flattenStyle(chart.props.children.props.style).transform, mirrored);
      assert.equal(chart.props.onContentSizeChange, undefined);
      assert.equal(chart.props.contentOffset, undefined);
    }
    const pointed = (tree: UINode) => nodes(tree).find((node) => node.type === "Rect")?.props;
    const svg = nodes(shown).find((node) => node.type === "Svg")!.props;
    assert.ok(pointed(shown)!.x + 12 >= svg.width, "today is marked in the last column");
    assert.equal(pointed(waiting), undefined, "empty squares claim no day");
    assert.equal(nodes(waiting).filter((node) => node.type === "Path").length, 1);

    // A tap lands on its day; yesterday's square is above today's or a column back.
    const chart = nodes(shown).find((node) => node.type === "ScrollView")!;
    chart.props.onLayout({ nativeEvent: { layout: { width: 200 } } });
    const scrolls: { x: number }[] = [];
    chart.props.ref.current = { scrollTo: (to: { x: number }) => scrolls.push(to) };
    const press = nodes(chart).find((node) => node.type === "Pressable")!.props.onPress;
    press({ nativeEvent: { locationX: 15 * 10 + 5, locationY: 15 * 2 + 5 } });
    const tapped = live.again();
    assert.deepEqual([pointed(tapped)!.x, pointed(tapped)!.y], [150.5, 30.5]);
    nodes(tapped)
      .find((node) => node.props.accessibilityLabel === "profileActivity.nextDay")!
      .props.onPress();
    assert.deepEqual([pointed(live.again())!.x, pointed(live.again())!.y], [150.5, 45.5]);
    assert.ok(scrolls[0].x > 0 && scrolls[0].x <= svg.width - 200);

    // A covered page keeps the card where it is.
    const covered = live.show({ calendar: null, failed: false, load }, false);
    assert.deepEqual(outline(covered), outline(shown));
  }
}

async function main() {
  const midnight = Date.parse("2024-03-02T19:30:00Z");
  assert.equal(activity.untilKabulMidnight(midnight - 1), 1);
  const nextDay = activity.activityThrough(calendar, activity.blankActivity(midnight).end_date);
  assert.equal(nextDay.end_date, "2024-03-03");
  assert.equal(activity.activityGrid(nextDay).cells.at(-1)?.date, "2024-03-03");
  assert.equal(activity.activityGrid(nextDay).cells.at(-1)?.level, 0);
  assert.equal(nextDay.days.at(-1)?.date, calendar.days.at(-1)?.date);
  assert.equal(activity.activityThrough(calendar, end_date), calendar);
  savedCopies();
  clearing();
  cardStates();
  const path = "/v1/account/activity-calendar";
  const normal = fixture();
  normal.render(false);
  await settleUI();
  assert.deepEqual(normal.dispatched, [], "hidden profile does not load activity");
  normal.render();
  await settleUI();
  const loaded = normal.render();
  assert.deepEqual(loaded.calendar, calendar);
  assert.equal(loaded.failed, false);
  assert.deepEqual(normal.dispatched, [["GET", path, undefined, "owner-token"]]);

  const legacy = fixture(Promise.resolve({ enabled: false, activity_calendar: calendar }));
  legacy.render();
  await settleUI();
  assert.deepEqual(
    legacy.render().calendar,
    calendar,
    "legacy sharing state does not hide the owner calendar",
  );

  const staleReply = deferred<ActivityReply>();
  const stale = fixture(staleReply.promise);
  stale.render();
  await settleUI();
  assert.deepEqual(stale.dispatched, [["GET", path, undefined, "owner-token"]]);
  stale.changeSession();
  staleReply.resolve({ activity_calendar: calendar });
  await settleUI();
  assert.equal(stale.render().calendar, null, "late response cannot update a replaced session");
  assert.equal(stale.cache.savedActivity("owner"), null, "nor come back after a sign-out");

  const device = phone();
  device.start().saveActivity("owner", calendar);
  const slow = deferred<ActivityReply>();
  const revisit = fixture(slow.promise, device.start());
  const first = revisit.render();
  assert.deepEqual(first.calendar, calendar, "the saved copy is there on the first render");
  assert.equal(first.failed, false);
  await settleUI();
  assert.equal(revisit.dispatched.length, 1, "and is refreshed quietly");
  slow.resolve({ activity_calendar: { end_date, days: [...calendar.days] } });
  await settleUI();
  assert.equal(revisit.render().calendar, first.calendar, "an unchanged answer changes nothing");
  revisit.render(false);
  assert.equal(revisit.render(false).calendar, first.calendar, "leaving the page keeps it");
  revisit.reply(Promise.reject(new Error("offline")));
  revisit.render();
  await settleUI();
  const offline = revisit.render();
  assert.equal(offline.calendar, first.calendar, "a failed refresh keeps the saved copy");
  assert.equal(offline.failed, false, "and says nothing");
  const newer = { end_date: "2024-03-03", days: calendar.days.slice(1) };
  revisit.reply(Promise.resolve({ activity_calendar: newer }));
  await offline.load();
  assert.deepEqual(revisit.render().calendar, newer);
  assert.deepEqual(device.start().savedActivity("owner"), newer);

  for (const remount of [false, true]) {
    const disk = phone();
    const shared = disk.start();
    const early = deferred<ActivityReply>();
    const page = fixture(early.promise, shared);
    page.render();
    await settleUI();
    if (!remount) page.render(false);
    const later = remount ? fixture(undefined, shared) : page;
    later.reply(Promise.resolve({ activity_calendar: newer }));
    later.render();
    await settleUI();
    early.resolve({ activity_calendar: calendar });
    await settleUI();
    assert.deepEqual(disk.start().savedActivity("owner"), newer, "late reads never roll back the file");
  }

  const lostReply = deferred<ActivityReply>();
  const lost = fixture(lostReply.promise);
  lost.render();
  await settleUI();
  lostReply.reject(new Error("response lost"));
  await settleUI();
  assert.equal(lost.render().failed, true);
  await lost.render().load();
  assert.deepEqual(lost.render().calendar, calendar, "retry reloads activity after a lost reply");
  assert.equal(lost.render().failed, false);
  assert.deepEqual(lost.dispatched, [
    ["GET", path, undefined, "owner-token"],
    ["GET", path, undefined, "owner-token"],
  ]);
  console.log(
    "Profile activity validated rolling dates, sparse levels, account-scoped reads, the saved copy and its clearing, and one height that opens on today.",
  );
}

void main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
