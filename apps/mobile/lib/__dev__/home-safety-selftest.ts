import assert from "node:assert/strict";
import type { KaataSafety, PersonalCopy } from "../backup-status";
import type { SafetyView } from "../home-safety";
import { askBackups, takeBackupRequest } from "../backup-request";
import { compileUI, flattenStyle, jsx, nodes, settleUI, uiHooks, type UINode } from "./ui-fixture";

const language = compileUI("../i18n", {
  "expo-localization": { getLocales: () => [{ languageCode: "en" }] },
  "./db": { getAppMeta: async () => null },
}) as typeof import("../i18n");

const format = {
  formatRelative: (at: number, now: number) => `${Math.floor((now - at) / 60_000)}m`,
};
const wording = compileUI("../home-safety-words", {
  "./bidi": require("../bidi"),
  "./format": format,
  "./i18n": language,
}) as typeof import("../home-safety-words");

const START = 1_700_000_000_000;
const SAFE = "Your accounts are safe, 0m. In Kaata Cloud";
const SAVING = "Saving. In Kaata Cloud";
const SLOW = "Some entries not sent yet. Only on this phone";
const OFFLINE = "Saved on this phone. Goes to Kaata Cloud when you're online";
const clean = (text?: string) =>
  text?.replace(/[\u2066-\u2069]/g, "").replace(/\u00a0/g, " ");
/** With what small components of its own put on the screen. */
const drawn = (tree: UINode[]): UINode[] =>
  tree.flatMap((node) =>
    typeof node.type === "function" ? drawn(nodes(node.type(node.props))) : [node],
  );

/** One run of the app. What it writes down can be handed to the next run. */
function phone({ meta = new Map<string, string>(), at = START, platform = "android" } = {}) {
  let clock = at;
  let id = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const globals = {
    Date: { now: () => clock },
    setTimeout: (run: () => void, ms: number) => {
      timers.set(++id, { at: clock + ms, run });
      return id;
    },
    clearTimeout: (timer: number) => timers.delete(timer),
  };
  const state = {
    account: "me" as string | null,
    bound: null as string | null,
    ended: false,
    vault: "shop",
    network: { isConnected: true, isInternetReachable: true } as Record<string, boolean>,
    rtl: false,
    width: 320,
    fontScale: 1,
    still: false,
    fails: false,
    blockBoot: false,
    asked: 0,
    writes: 0,
    opened: [] as string[],
    fades: 0,
    ticks: 0,
    redraws: 0,
    platform,
    answers: {} as Record<string, KaataSafety | null>,
  };
  const listeners = { ledger: new Set<(v: string, origin: "local" | "remote") => void>(), identity: new Set<() => void>(), may: new Set<() => void>() };
  let hold: Promise<void> | null = null;
  let tab = (_event: { origin: string; vaultId: string }) => {};
  let media = (_vault: string) => {};
  let business = (_vault: string, _change: string) => {};
  let credit = (_vault: string) => {};
  const ledger = {
    onLedgerApplied: (fn: (v: string, origin: "local" | "remote") => void) => {
      listeners.ledger.add(fn);
      return () => listeners.ledger.delete(fn);
    },
  };
  const key = () => `${state.account ?? ""}:${state.vault}`;
  const store = compileUI(
    "../home-safety",
    {
      "./backup-status": {
        readSafetyAtBoot: async (ids: string[]) => {
          if (state.blockBoot) await hold;
          return new Map(ids.flatMap(id => {
            const answer = state.answers[`${state.account ?? ""}:${id}`];
            return answer ? [[id, answer] as const] : [];
          }));
        },
        readKaataSafety: async (vault: string) => {
          const answer = state.answers[`${state.account ?? ""}:${vault}`] ?? null;
          state.asked++;
          if (state.fails) throw new Error("no answer");
          await hold;
          return answer && { ...answer };
        },
      },
      "./db-tx": {
        getAccountIdSync: () => state.account ?? state.bound,
        isSessionEnded: () => state.ended,
        getSessionAccountIdSync: () => state.account,
        getActiveVaultIdSyncMaybe: () => state.vault,
        getDb: async () => ({}),
        getAppMetaInTx: async (_: unknown, name: string) => meta.get(name) ?? null,
        setAppMetaInTx: async (_: unknown, name: string, value: string) => {
          state.writes++;
          meta.set(name, value);
        },
        onAccountIdentityChanged: (fn: () => void) => {
          listeners.identity.add(fn);
          return () => listeners.identity.delete(fn);
        },
      },
      "./ledger-events": ledger,
      "./tabs/events": { onTabApplied: (cb: typeof tab) => { tab = cb; } },
      "./tally-media": { onMediaChanged: (cb: typeof media) => { media = cb; } },
      "./transaction-sync": { subscribeTransactions: (cb: typeof business) => { business = cb; } },
      "./credit-policy-events": { onCreditPoliciesChanged: (cb: typeof credit) => { credit = cb; } },
      "./personal-cloud-backup": {
        subscribePersonalCloudBackup: (fn: () => void) => {
          listeners.may.add(fn);
          return () => listeners.may.delete(fn);
        },
      },
    },
    globals,
  ) as typeof import("../home-safety");

  function mount() {
    const hooks = uiHooks();
    let quiet: number | undefined;
    let after: number | undefined;
    const drawing = { createAnimatedComponent: () => "Tick" };
    const SafetyMark = compileUI("../../components/SafetyMark", {
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
      "react-native": { Animated: drawing },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "react-native-svg": { __esModule: true, default: "Svg", Circle: "Circle", Path: "Path" },
      "../lib/colors": require("../colors"),
    });
    const { HomeSafetyLine } = compileUI(
      "../../components/HomeSafetyLine",
      {
        "./SafetyMark": SafetyMark,
        react: {
          ...hooks.react,
          useLayoutEffect: hooks.react.useEffect,
          useState: (first: unknown) => {
            const [value, set] = hooks.react.useState(first);
            return [value, (next: unknown) => (state.redraws++, set(next))];
          },
        },
        "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
        "react-native": {
          Animated: {
            View: "View",
            Text: "Text",
            Value: class {
              setValue() {}
            },
            timing: (_: unknown, { useNativeDriver }: { useNativeDriver: boolean }) => ({
              start: () => (useNativeDriver ? state.fades++ : state.ticks++),
              stop() {},
            }),
          },
          Easing: { quad: null, out: () => null },
          AppState: { currentState: "active" },
          Platform: { get OS() { return state.platform; } },
          Pressable: "Pressable",
          Text: "Text",
          View: "View",
          StyleSheet: { create: (value: object) => value },
          useWindowDimensions: () => ({ width: state.width, fontScale: state.fontScale }),
        },
        "expo-network": { useNetworkState: () => state.network },
        "expo-router": {
          useFocusEffect: (effect: () => () => void) => hooks.react.useEffect(effect, [effect]),
          useRouter: () => ({ push: (path: string) => state.opened.push(path) }),
        },
        "../lib/backup-request": { askBackups },
        "../lib/colors": require("../colors"),
        "../lib/direction": {
          rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
          textDir: () => ({}),
          useIsRTL: () => state.rtl,
        },
        "../lib/fonts": {
          fonts: { sansSemi: "semi" },
          sansLineHeight: (size: number, tight: number) =>
            state.platform === "ios" ? Math.max(tight, Math.ceil(size * 1.5625)) : tight,
        },
        "../lib/home-safety": store,
        "../lib/home-safety-words": wording,
        "../lib/i18n": language,
        "../lib/ledger-events": {
          useLedgerRefresh: (_: string, reload: () => void) =>
            hooks.react.useEffect(() => {
              const stop = ledger.onLedgerApplied(() => {
                globals.clearTimeout(after!);
                after = globals.setTimeout(reload, 150);
              });
              return () => void stop();
            }, []),
        },
        "../lib/reduced-motion": { useReducedMotion: () => state.still },
        "../lib/tokens": {
          gutter: { ledger: 16 },
          radius: { pill: 999 },
          space: { sm: 8, md: 12 },
          TOUCH_MIN: 44,
          typography: { hint: { fontSize: 12, lineHeight: state.platform === "ios" ? 19 : 18 } },
        },
        "../lib/use-vault-summary": {
          startForegroundRefresh: (read: () => Promise<void>, ms: number) => {
            const again = () => {
              void read();
              quiet = globals.setTimeout(again, ms);
            };
            again();
            return () => globals.clearTimeout(quiet!);
          },
        },
      },
      globals,
    ) as typeof import("../../components/HomeSafetyLine");
    const seen: (string | undefined)[] = [];
    const heights = new Set<number>();
    const draw = () => {
      const tree = nodes(hooks.render(() => HomeSafetyLine({ vault: state.vault }) as any));
      const row = tree.find((node) => node.props.testID?.startsWith("home-safety"))!;
      const style = row.props.style;
      heights.add(
        flattenStyle(typeof style === "function" ? style({ pressed: false }) : style).height,
      );
      const said = clean(row.props.accessibilityLabel);
      if (said !== seen.at(-1) || !seen.length) seen.push(said);
      return { said, row, tree };
    };
    draw();
    return {
      seen,
      heights,
      draw,
      get said() {
        return draw().said;
      },
      close: () => hooks.unmount(),
    };
  }
  let line: ReturnType<typeof mount> | undefined;
  return {
    state,
    meta,
    store,
    open() {
      line = mount();
      return line;
    },
    answer: (safety: KaataSafety | null) => (state.answers[key()] = safety),
    /** A save, or its confirmation. */
    changed: (origin: "local" | "remote" = "local") => [...listeners.ledger].forEach((fn) => fn(state.vault, origin)),
    writes: [() => tab({ origin: "local", vaultId: state.vault }), () => media(state.vault),
      () => business(state.vault, "data"), () => credit(state.vault)],
    identity: () => [...listeners.identity].forEach((fn) => fn()),
    mayChange: () => [...listeners.may].forEach((fn) => fn()),
    /** Reads don't come back until the returned function is called. */
    block() {
      let release!: () => void;
      hold = new Promise((resolve) => (release = resolve));
      return () => {
        hold = null;
        release();
      };
    },
    get waitingTimers() {
      return timers.size;
    },
    get clock() {
      return clock;
    },
    async pass(ms: number) {
      const end = clock + ms;
      await settleUI();
      line?.draw();
      while (true) {
        const next = [...timers].sort(([, a], [, b]) => a.at - b.at)[0];
        if (!next || next[1].at > end) break;
        timers.delete(next[0]);
        clock = Math.max(clock, next[1].at);
        next[1].run();
        await settleUI();
        line?.draw();
      }
      clock = end;
      await settleUI();
      return line?.said;
    },
  };
}
const cloud = (at: number, copies: PersonalCopy[] = []): KaataSafety => ({
  kind: "cloud",
  at,
  copies,
});
const waiting = (copies: PersonalCopy[] = []): KaataSafety => ({ kind: "waiting", copies });

async function quickSaves() {
  const app = phone();
  app.answer(cloud(START));
  const line = app.open();
  assert.equal(line.said, undefined, "Nothing is claimed before the first answer");
  assert.equal(await app.pass(0), SAFE);
  const { asked, redraws } = app.state;
  await app.pass(29_000);
  assert.equal(app.state.asked, asked, "A quiet kaata isn't read over and over");
  await app.pass(2_000);
  assert.equal(app.state.asked, asked + 1);
  assert.equal(app.state.redraws, redraws, "Nothing is drawn while nothing changed");
  assert.deepEqual(line.seen, [undefined, SAFE]);

  // Saved at 0, confirmed after 1.3 seconds.
  line.seen.length = 0;
  app.answer(waiting());
  app.changed();
  await app.pass(1_300);
  app.answer(cloud(app.clock));
  app.changed();
  await app.pass(1_000);
  assert.ok(
    line.seen.every((said) => said?.startsWith("Your accounts are safe")),
    `A quick save says nothing: ${line.seen}`,
  );

  // This one takes longer.
  line.seen.length = 0;
  app.answer(waiting());
  app.changed();
  await app.pass(1_900);
  assert.match(line.said!, /^Your accounts are safe/, "What was safe a moment ago still is");
  assert.equal(await app.pass(150), SAVING, "After two seconds it has to say so");
  app.answer(cloud(app.clock));
  app.changed();
  assert.equal(await app.pass(400), SAVING, "It stays long enough to read");
  assert.match((await app.pass(1_200))!, /^Your accounts are safe/);
  assert.equal(line.seen.length, 3, `One change there and one back: ${line.seen}`);

  // Not even a database that doesn't answer keeps an old promise alive.
  app.answer(waiting());
  app.changed();
  await app.pass(400);
  const release = app.block();
  assert.equal(await app.pass(1_700), SAVING);
  release();
  assert.equal(await app.pass(27_000), SAVING);
  assert.equal(await app.pass(3_000), SLOW);
  assert.deepEqual([...line.heights], [44], "One height all along");
}

/** Better news waits this long. */
const READ = 1_700;

async function atOnce() {
  const app = phone();
  app.answer(cloud(START));
  const line = app.open();
  await app.pass(5_000);
  app.answer(waiting());
  app.changed();
  await app.pass(200);
  assert.match(line.said!, /^Your accounts are safe/);
  app.state.network = { isConnected: false, isInternetReachable: false };
  assert.equal(line.said, OFFLINE, "No internet: no benefit of the doubt");
  await app.pass(60 * 60_000);
  app.state.network = { isConnected: true, isInternetReachable: true };
  assert.equal(line.said, SAVING);
  assert.equal(await app.pass(20_000), SAVING, "Hours without internet are not a slow upload");
  app.state.network = { isConnected: false, isInternetReachable: false };
  assert.equal(line.said, OFFLINE);

  // What already reached Kaata Cloud is safe there, also through an outage.
  app.answer(cloud(START));
  app.changed("remote");
  assert.match((await app.pass(READ))!, /^Your accounts are safe, 60m\. In Kaata Cloud$/);

  // Signing out leaves the accounts here. Nobody has to be asked.
  app.state.account = null;
  app.mayChange();
  assert.match(line.said!, /^You're signed out\./);
  line.draw().row.props.onPress();
  assert.deepEqual(app.state.opened, ["/sign-in"]);
}

async function remembers() {
  const app = phone();
  app.answer(cloud(START, [{ id: "googleDrive", state: "saved", at: START }]));
  app.open();
  const both = `${SAFE}, copy in Google Drive`;
  assert.equal(await app.pass(0), both);
  for (let i = 0; i < 4; i++) {
    await app.pass(30_000);
    app.answer(cloud(app.clock, [{ id: "googleDrive", state: "saved", at: START }]));
  }
  assert.ok(app.state.writes <= 2, `Not written down on every sync: ${app.state.writes}`);

  // Another tab, and back: the same words in the first frame.
  const again = app.open();
  assert.match(again.seen[0]!, /^Your accounts are safe, .+Google Drive/);

  // Another kaata never shows this one's answer, not for one frame.
  app.state.vault = "home";
  app.answer(waiting());
  assert.equal(again.said, undefined);
  await app.pass(0);
  assert.equal(again.said, SAVING, "Nobody saw when it was saved, so there is no delay");
  app.state.vault = "shop";
  assert.match(again.said!, /^Your accounts are safe/, "It is right at once when the first one comes back");
  app.state.account = "somebody else";
  assert.equal(again.said, undefined, "Nor another account's");

  // An answer that comes in after the switch belongs to nobody.
  app.answer(waiting());
  app.state.account = "me";
  const release = app.block();
  app.mayChange();
  await app.pass(0);
  app.state.account = "somebody else";
  release();
  await app.pass(0);
  assert.doesNotMatch(clean(again.said) ?? "", /safe/);

  // The next start is right in its first frame, also without knowing yet
  // whether there is internet.
  const next = phone({ meta: app.meta, at: START + 60 * 60_000 });
  next.state.network = {};
  next.answer(cloud(START + 120_000, [{ id: "googleDrive", state: "saved", at: START }]));
  await next.store.primeSafety();
  assert.match(next.open().seen[0]!, /^Your accounts are safe, 58m\. In Kaata Cloud, copy in Google/);

  const blocked = phone({ meta: app.meta });
  blocked.answer(cloud(START));
  blocked.state.blockBoot = true;
  const resume = blocked.block();
  let started = false;
  void blocked.store.primeSafety().then(() => { started = true; });
  await blocked.pass(1_000);
  assert.ok(started, "A blocked local check cannot hold up startup");
  assert.equal(blocked.store.recallSafety("shop"), null);
  resume();
  await blocked.pass(0);
  assert.equal(blocked.store.recallSafety("shop"), null, "A late startup check cannot publish");
  assert.equal(blocked.waitingTimers, 0);

  const later = phone({ at: START });
  later.state.network = { isConnected: false };
  later.answer(waiting());
  later.open();
  assert.equal(await later.pass(0), OFFLINE);
  const reopened = phone({ meta: later.meta });
  reopened.state.network = {};
  reopened.answer(waiting());
  await reopened.store.primeSafety();
  assert.equal(reopened.open().seen[0], OFFLINE);

  const out = phone({ meta: app.meta });
  out.state.account = null;
  out.state.bound = "me";
  await out.store.primeSafety();
  assert.match(out.open().seen[0]!, /^You're signed out/);

  for (const broken of ["{", "[1]", '[["me:shop",{"answer":{"kind":"new"}}]]']) {
    const odd = phone({ meta: new Map([["home_safety", broken]]) });
    await odd.store.primeSafety();
    assert.equal(odd.open().seen[0], undefined, broken);
  }
}

const day = START - 86_400_000;
const g = (state: PersonalCopy["state"], at?: number): PersonalCopy => ({
  id: "googleDrive",
  state,
  at,
});
const i = (state: PersonalCopy["state"], at?: number): PersonalCopy => ({
  id: "icloudDrive",
  state,
  at,
});
const online = { isConnected: true, isInternetReachable: true };
type Tap = { drive: string; connect: boolean } | undefined;

/** Every state of the account with every state of the two drives. */
async function combinations() {
  const cutGoogle = { drive: "googleDrive", connect: true };
  const lookGoogle = { drive: "googleDrive", connect: false };
  const cutICloud = { drive: "icloudDrive", connect: true };
  const lookICloud = { drive: "icloudDrive", connect: false };
  // What stands under the answer, what the button says, and what is said offline.
  const drives: [PersonalCopy[], string, [string, Tap]?, string?][] = [
    [[], "In Kaata Cloud"],
    [[g("saved", day)], "In Kaata Cloud, copy in Google Drive"],
    [[i("saved", START)], "In Kaata Cloud, copy in iCloud Drive"],
    [[g("waiting")], "In Kaata Cloud, later in Google Drive"],
    [[g("pending", day)], "In Kaata Cloud, copy in Google Drive"],
    [[g("paused", day)], "Google Drive disconnected", ["Connect", cutGoogle], "In Kaata Cloud"],
    [[i("failing", day)], "iCloud Drive isn't updating", ["See why", lookICloud], "In Kaata Cloud"],
    [
      [g("saved", START), i("saved", day)],
      "In Kaata Cloud, copy in Google Drive and iCloud Drive",
    ],
    [
      [i("pending", START), g("saved", day)],
      "In Kaata Cloud, copy in Google Drive and iCloud Drive",
    ],
    [
      [g("saved", START), i("paused")],
      "iCloud Drive disconnected",
      ["Connect", cutICloud],
      "In Kaata Cloud, copy in Google Drive",
    ],
    [[g("waiting"), i("saved", START)], "In Kaata Cloud, copy in iCloud Drive"],
    [
      [g("failing", day), i("paused", START)],
      "iCloud Drive disconnected",
      ["Connect", cutICloud],
      "In Kaata Cloud",
    ],
    [
      [i("paused"), g("paused")],
      "Google Drive disconnected",
      ["Connect", cutGoogle],
      "In Kaata Cloud",
    ],
    [[g("waiting"), i("waiting")], "In Kaata Cloud, later in Google Drive and iCloud Drive"],
  ];
  const check = async (
    answer: KaataSafety,
    network: Record<string, boolean>,
    account: string | null,
    said: string,
    button?: [string, Tap],
  ) => {
    const app = phone();
    app.state.account = account;
    app.state.network = { ...network };
    app.answer(answer);
    const line = app.open();
    assert.equal(await app.pass(0), said);
    const { row, tree } = line.draw();
    assert.equal(row.props.accessibilityHint, button?.[0] ?? "Opens Backups");
    const shown = tree.filter((node) => node.type === "Text").map((node) => node.props.children);
    assert.equal(shown.includes(button?.[0]), !!button, "The button is on the screen");
    assert.equal(tree.filter(({ type }) => type === "Pressable").length, 1, "One button in all");
    takeBackupRequest();
    row.props.onPress();
    assert.deepEqual(app.state.opened, ["/backups"], "Nothing in the address starts anything");
    assert.deepEqual(takeBackupRequest() ?? undefined, button?.[1]);
    assert.equal(takeBackupRequest(), null, "Good for one use");
    for (const locale of ["fa", "ps"] as const) {
      language.setLocale(locale);
      assert.doesNotMatch(line.said!, /·|undefined|\{|Kaata|,/);
    }
    language.setLocale("en");
  };
  for (const [copies, places, button, offline] of drives) {
    const safe = "Your accounts are safe, 0m. ";
    await check(cloud(START, copies), online, "me", safe + places, button);
    await check(cloud(START, copies), { isConnected: false }, "me", safe + (offline ?? places));
    await check(waiting(copies), online, "me", `Saving. ${places}`, button);
    await check(waiting(copies), { isConnected: false }, "me", OFFLINE);
  }

  // Without an account the drives are the only copies there are.
  for (const [copies, said, button] of [
    [[], "Only on this phone. No copy elsewhere yet", ["Back up", undefined]],
    [[g("saved", day)], "Your accounts are safe, 1440m. In Google Drive"],
    [
      [g("saved", START), i("saved", day)],
      "Your accounts are safe, 1440m. In Google Drive and iCloud Drive",
    ],
    [
      [g("pending", day), i("saved", START)],
      "Your accounts are safe, 0m. In iCloud Drive, later in Google Drive",
    ],
    [
      [g("saved", START), i("paused", day)],
      "Your accounts are safe, 0m. iCloud Drive disconnected",
      ["Connect", cutICloud],
    ],
    [[g("pending", day)], "New entries copied later. The rest is in Google Drive, 1440m"],
    [
      [g("pending", day), i("waiting")],
      "New entries copied later. The rest is in Google Drive, 1440m",
    ],
    [[g("waiting")], "Only on this phone. Later in Google Drive"],
    // The other drive still takes what is new.
    [
      [g("paused", day), i("pending", START)],
      "New entries copied later. Google Drive disconnected",
      ["Connect", cutGoogle],
    ],
    [
      [g("failing"), i("waiting")],
      "Only on this phone. Google Drive isn't updating",
      ["See why", lookGoogle],
    ],
    // Nothing was ever copied.
    [[g("paused")], "Only on this phone. Google Drive disconnected", ["Connect", cutGoogle]],
    [[g("failing")], "Only on this phone. No copy elsewhere yet", ["See why", lookGoogle]],
    [
      [g("paused", day)],
      "New entries not copied. Google Drive disconnected",
      ["Connect", cutGoogle],
    ],
    [
      [g("failing", day)],
      "New entries not copied. Google Drive isn't updating",
      ["See why", lookGoogle],
    ],
  ] as [PersonalCopy[], string, [string, Tap]?][])
    await check({ kind: "phone", copies }, online, null, said, button);
}

/** Every pair of drives, in every state: what the line may never say. */
function honest() {
  const states = (make: typeof g) => [
    [],
    [make("saved", day)],
    [make("pending", day)],
    [make("waiting")],
    [make("paused")],
    [make("paused", day)],
    [make("failing")],
    [make("failing", day)],
  ];
  const views: SafetyView[] = [
    { kind: "cloud", phase: "safe", at: START },
    ...(["saving", "offline", "slow"] as const).map((phase) => ({ kind: "cloud", phase }) as const),
    { kind: "phone" },
    { kind: "signedOut" },
    { kind: "unknown" },
  ];
  for (const google of states(g))
    for (const icloud of states(i))
      for (const view of views)
        for (const offline of [false, true]) {
          const copies = [...icloud, ...google];
          const words = wording.safetyWords(view, copies, offline, START + 60_000);
          const said = clean(wording.spokenSafety(words))!;
          const about = JSON.stringify([view, copies, offline, said]);
          const everything =
            view.kind === "cloud"
              ? view.phase === "safe"
              : view.kind === "phone" && copies.some(({ state }) => state === "saved");
          assert.equal(words.mark === "tick", everything, about);
          assert.equal(words.answer.id === "safe", everything, about);
          assert.equal(!!words.time, everything, about);
          if (words.mark === "wait" || words.mark === "ask")
            assert.ok(words.button, `Amber always says what to do: ${about}`);
          if (everything && offline)
            assert.equal(words.button, undefined, `Nothing can be connected now: ${about}`);
          if (view.kind === "phone" && !copies.some(({ at }) => at))
            assert.equal(words.answer.id, "phone", about);
          if (everything && view.kind === "cloud")
            for (const [name, drive] of [
              ["Google Drive", google[0]],
              ["iCloud Drive", icloud[0]],
            ] as const) {
              if (!drive && said.includes(name)) assert.fail(about);
              if (!words.button && ["saved", "pending"].includes(drive?.state))
                assert.ok(said.includes(name), about);
              if (words.places.id.startsWith("inCloudAndCopy") && !drive?.at)
                assert.ok(!said.includes(name), `There is no copy yet: ${about}`);
            }
          // A time behind the places may only be the time of the answer.
          const shown = clean(wording.placesWithTime(words).text)!;
          if (shown !== clean(words.places.text)) {
            if (view.kind === "cloud") assert.equal(shown, "In Kaata Cloud, 1m", about);
            else assert.match(shown, /^In (Google|iCloud) Drive, 1441m$/, about);
          }
        }
}

/** The room follows from the phone and its text size, never from the state. */
async function oneHeight() {
  for (const platform of ["android", "ios"]) {
    const heights = new Map<string, Set<number>>();
    const copies = [
      [],
      [g("saved", day)],
      [g("pending", day)],
      [g("waiting")],
      [g("paused", day)],
      [g("failing", day)],
      ...(platform === "ios" ? [[g("saved", day), i("pending", day)]] : []),
    ];
    const answers: (KaataSafety | null)[] = [
      null,
      { kind: "signedOut" },
      ...copies.flatMap((list) => [
        cloud(START, list),
        waiting(list),
        { kind: "phone" as const, copies: list },
      ]),
    ];
    for (const answer of answers)
      for (const network of [online, { isConnected: false }]) {
        const app = phone({ platform });
        app.state.network = { ...network };
        app.answer(answer);
        const line = app.open();
        // Until "slow" and "couldn't be read" have been on the screen as well.
        for (const wait of [0, 35_000]) {
          await app.pass(wait);
          for (const width of [320, 360, 375, 430])
            for (const fontScale of [1, 1.15, 1.3, 1.4, 3]) {
              Object.assign(app.state, { width, fontScale });
              const { row, tree } = line.draw();
              const key = `${width} at ${fontScale}`;
              const style = row.props.style;
              const box = flattenStyle(
                typeof style === "function" ? style({ pressed: false }) : style,
              );
              heights.set(key, (heights.get(key) ?? new Set()).add(box.height));
              // Text that could get longer than its room ends somewhere.
              const texts = tree.filter((node) => node.type === "Text");
              for (const text of texts) {
                assert.ok(text.props.maxFontSizeMultiplier <= 1.4);
                assert.ok(text.props.numberOfLines <= 2);
              }
              const button = clean(row.props.accessibilityHint) !== "Opens Backups";
              if (row.props.testID === "home-safety" && button)
                assert.ok(
                  texts.every((text) => text.props.numberOfLines === 1),
                  "A button leaves one line for the places",
                );
            }
        }
        line.close();
      }
    for (const [key, all] of heights) assert.equal(all.size, 1, `${platform}, ${key}: ${[...all]}`);
    const of = (key: string) => [...heights.get(key)!][0];
    assert.deepEqual(
      ["320 at 1", "375 at 1", "320 at 1.4", "360 at 1.4", "430 at 1.4"].map(of),
      platform === "ios" ? [63, 44, 88, 88, 88] : [44, 44, 83, 83, 57],
    );
    assert.equal(of("320 at 3"), of("320 at 1.4"), "Text stops growing at 1.4");
  }
}

async function theRest() {
  // The drives couldn't be read this time. That doesn't make them disappear.
  const app = phone();
  const copies: PersonalCopy[] = [{ id: "googleDrive", state: "saved", at: START }];
  app.answer(cloud(START, copies));
  const line = app.open();
  await app.pass(0);
  app.answer({ kind: "cloud", at: START });
  app.mayChange();
  assert.match((await app.pass(0))!, /Google Drive/);

  // One failed read is nothing. After that Home admits that it doesn't know.
  app.state.fails = true;
  app.mayChange();
  assert.match((await app.pass(500))!, /^Your accounts are safe/);
  assert.equal(await app.pass(1_000), "Couldn't check just now. Kaata tries again");
  app.state.fails = false;
  assert.match((await app.pass(5_000))!, /^Your accounts are safe/);

  app.answer(cloud(START + 90_000, copies));
  app.mayChange();
  assert.match((await app.pass(0))!, /^Your accounts are safe, 0m/, "A wrong clock is not the future");

  // Words change softly, minutes just count, and less motion means none.
  assert.equal(app.state.ticks, 1, "Only when another mark stood there before");
  const { fades } = app.state;
  await app.pass(60_000);
  assert.equal(app.state.fades, fades);
  const mark = () => drawn(line.draw().tree).find(({ type }) => type === "Tick" || type === "Ionicons");
  assert.equal(mark()?.type, "Tick");
  app.answer(waiting(copies));
  app.mayChange();
  await app.pass(100);
  assert.equal(mark()?.props.name, "cloud-upload-outline");
  assert.equal(app.state.fades, fades + 3, "Mark, answer and time. The places stay as they are");
  app.answer(cloud(app.clock, copies));
  await app.pass(5_000);
  assert.match(line.said!, /^Your accounts are safe/);
  assert.equal(app.state.fades, fades + 6);
  assert.equal(app.state.ticks, 2, "The tick is drawn once");
  app.state.still = true;
  app.answer(waiting(copies));
  app.mayChange();
  await app.pass(100);
  app.answer(cloud(app.clock, copies));
  await app.pass(5_000);
  assert.match(line.said!, /^Your accounts are safe/);
  assert.equal(app.state.fades, fades + 6);
  assert.equal(app.state.ticks, 2);
  // Also when an answer comes in just after it closed.
  app.answer(waiting(copies));
  const release = app.block();
  app.mayChange();
  await app.pass(0);
  const { asked, redraws } = app.state;
  line.close();
  release();
  await settleUI();
  assert.equal(app.state.redraws, redraws, "Nothing goes on after it closed");
  assert.equal(app.waitingTimers, 0);
  assert.equal(app.state.asked, asked);
}

async function blockedFirstRead() {
  const app = phone();
  app.answer(cloud(START));
  const line = app.open();
  assert.equal(await app.pass(0), SAFE);
  const previous = new Map(app.meta);
  const release = app.block();
  const stale = app.store.refreshSafety("shop");
  app.answer(waiting());
  app.changed();
  assert.equal(app.store.recallSafety("shop")?.answer?.kind, "waiting");
  assert.equal(await app.pass(1999), SAFE);
  assert.equal(await app.pass(1), SAVING);
  assert.equal(await app.pass(8000), SAVING);
  app.state.network = { isConnected: false };
  assert.equal(line.said, OFFLINE);
  line.close();
  assert.equal(app.open().seen[0], OFFLINE);
  release();
  await stale;
  assert.equal(app.store.recallSafety("shop")?.answer?.kind, "waiting");

  // Even crashing between SQLite commit and cache update cannot resurrect Safe.
  const restarted = phone({ meta: previous });
  restarted.answer(waiting());
  const unblock = restarted.block();
  await restarted.store.primeSafety();
  assert.equal(restarted.open().seen[0], SAVING);
  unblock();
  await restarted.pass(0);
  restarted.answer(cloud(START));
  await restarted.store.refreshSafety("shop");
  restarted.changed("remote");
  assert.equal(restarted.store.recallSafety("shop")?.answer?.kind, "cloud");
  restarted.state.ended = true;
  restarted.state.account = null;
  restarted.identity();
  assert.equal(restarted.store.recallSafety("shop")?.answer?.kind, "signedOut");
  restarted.state.ended = false;
  restarted.state.account = "me";
  restarted.identity();
  assert.equal(restarted.store.recallSafety("shop"), null);
}

async function main() {
  for (const sent of [true, false]) {
    const app = phone();
    app.answer(cloud(START));
    await app.store.refreshSafety("shop");
    app.changed();
    if (sent) {
      app.answer(waiting());
      await app.store.refreshSafety("shop");
    }
    await app.pass(35_000);
    app.answer(sent ? cloud(app.clock) : waiting());
    const release = app.block();
    const line = app.open();
    assert.equal(line.said, undefined, "no stale alarm before checking the queue");
    release();
    assert.equal(await app.pass(0), sent ? SAFE : SLOW);
    if (sent) assert.ok(!line.seen.includes(SLOW));
  }
  await blockedFirstRead();
  for (let i = 0; i < 4; i++) {
    const app = phone();
    app.answer(cloud(START));
    app.open();
    await app.pass(0);
    const release = app.block();
    app.answer(waiting());
    app.writes[i]();
    assert.equal(await app.pass(2_100), SAVING, "Every independent upload queue invalidates Safe");
    release();
  }
  await quickSaves();
  await atOnce();
  await remembers();
  await combinations();
  honest();
  await oneHeight();
  await theRest();
  console.log(
    "PASS home safety line: first frame, quick saves, offline, every pair of drives, taps, other kaatas and one height",
  );
}

void main();
