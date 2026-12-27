// Actual transport helpers with synthetic native composer/Linking boundaries.
// Never opens another app, sends a message, or accesses the network.
import assert from "node:assert/strict";
import { SUPPORT_SMS_E164, SUPPORT_WHATSAPP_E164 } from "../../constants/env";
import type { LocaleCode } from "../i18n";
import { sponsorPictures } from "./sponsor-pictures-fixture";
import { compileUI, deferred, flattenStyle, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const language = compileUI("../i18n", {
  "expo-localization": { getLocales: () => [{ languageCode: "en" }] },
  "./db": { getAppMeta: async () => null },
}) as typeof import("../i18n");
const tokens = compileUI("../tokens", {
  "./fonts": {
    fonts: {},
    sansLineHeight: (_size: number, height: number) => height,
    monoLineHeight: (_size: number, height: number) => height,
  },
});

function fixture(
  options: {
    nativeMissing?: boolean;
    probeThrows?: boolean;
    importThrows?: boolean;
    available?: boolean;
    availabilityError?: boolean;
    availabilityGate?: Promise<boolean>;
    composerError?: boolean;
    composerGate?: Promise<{ result: "sent" | "unknown" | "cancelled" }>;
    result?: "sent" | "unknown" | "cancelled";
    openUrl?: (url: string, count: number) => Promise<void>;
  } = {},
) {
  const probes: string[] = [],
    urls: string[] = [],
    composers: unknown[][] = [];
  let imports = 0,
    availabilityCalls = 0;
  const api = compileUI(
    "../support",
    {
      "react-native": {
        Linking: {
          openURL: async (url: string) => {
            urls.push(url);
            await options.openUrl?.(url, urls.length);
          },
        },
      },
      "expo-modules-core": {
        requireOptionalNativeModule: (name: string) => {
          probes.push(name);
          if (options.probeThrows) throw new Error("Synthetic native unavailable");
          return options.nativeMissing ? null : {};
        },
      },
      "../constants/env": { SUPPORT_SMS_E164, SUPPORT_WHATSAPP_E164 },
      get "expo-sms"() {
        imports++;
        if (options.importThrows) throw new Error("Synthetic missing SMS entry point");
        return {
          isAvailableAsync: async () => {
            availabilityCalls++;
            if (options.availabilityError) throw new Error("Synthetic availability failure");
            return options.availabilityGate ?? options.available !== false;
          },
          sendSMSAsync: async (...args: unknown[]) => {
            composers.push(args);
            if (options.composerError) throw new Error("Synthetic no messaging app");
            return options.composerGate ?? { result: options.result ?? "unknown" };
          },
        };
      },
    },
    { console: { warn() {} } },
  ) as typeof import("../support");
  return {
    api,
    probes,
    urls,
    composers,
    get imports() {
      return imports;
    },
    get availabilityCalls() {
      return availabilityCalls;
    },
  };
}

function sponsorButtonFixture(
  options: {
    locale?: "en" | "fa" | "ps";
    enabled?: boolean;
    label?: string;
    interactive?: boolean;
    canPress?: () => boolean;
    push?: (route: string, count: number) => void;
  } = {},
) {
  const locale = options.locale ?? "en";
  language.setLocale(locale);
  const hooks = uiHooks();
  const routes: string[] = [];
  const toasts: unknown[][] = [];
  let blur = () => {};
  let focus = () => () => {};
  const component = compileUI("../../components/SponsorButton", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "expo-router": {
      useFocusEffect: (work: () => () => void) =>
        hooks.react.useEffect(() => {
          focus = work;
          blur = work();
          return blur;
        }, [work]),
      useRouter: () => ({
        push: (route: string) => {
          routes.push(route);
          options.push?.(route, routes.length);
        },
      }),
    },
    "react-native": {
      Pressable: "Pressable",
      Text: "Text",
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 0.5 },
    },
    "../lib/colors": compileUI("../colors", {}),
    "../lib/direction": {
      useIsRTL: () => locale !== "en",
      rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
      textDir: (rtl: boolean) => ({ textAlign: rtl ? "right" : "left" }),
    },
    "../lib/i18n": language,
    "../lib/tokens": tokens,
    "./Toast": { useToast: () => ({ push: (...args: unknown[]) => void toasts.push(args) }) },
  });
  const tree = hooks.render(() =>
    component.SponsorButton({
      enabled: options.enabled ?? true,
      label: options.label ?? "",
      interactive: options.interactive,
      canPress: options.canPress,
    }),
  );
  return {
    tree,
    routes,
    toasts,
    blur: () => blur(),
    focus: () => {
      blur = focus();
    },
  };
}

async function sponsorPlacementChecks() {
  const api = "https://api.example.invalid/backend";
  const trackingId = "5".repeat(64);
  const firstPath = `/v1/sponsor-images/${"a".repeat(64)}`;
  const nextPath = `/v1/sponsor-images/${"b".repeat(64)}`;
  const dariPath = `/v1/sponsor-images/${"c".repeat(64)}`;
  const pashtoPath = `/v1/sponsor-images/${"d".repeat(64)}`;
  const destination = "https://example.invalid/?text=@shop";
  const cached = new Set<string>();
  const localArtwork = (path: string) => `file:///kaata/cache/${path.slice(-64)}.img`;
  const requests: {
    url: string;
    method: string;
    body?: string;
    headers: Record<string, string>;
  }[] = [];
  const downloads: string[][] = [];
  let path = firstPath;
  let poster: string | undefined;
  let video: string | undefined;
  let hideAdIndicator: unknown;
  let includeSecond = false;
  let buttonEnabled = true;
  let bannerEnabled = true;
  let status = 200;
  let accountExpired = false;
  let unavailable = false;
  let invalid = false;
  let flushes = 0;
  let waitForArtwork: Promise<void> | undefined;
  let waitForResponse: Promise<void> | undefined;
  type Hook = typeof import("../sponsor-placement").useSponsorPlacement;
  type Context = NonNullable<Parameters<Hook>[1]>;
  type Session = import("../auth").SessionSnapshot;
  const settle = async () => {
    await settleUI();
    await settleUI();
  };

  // What the phone keeps between two starts of the app.
  const disk = new Map<string, string>();
  const KEY = "sponsor_placement_v1";
  let clock = Date.now();
  let goldUntil: Promise<number | null> = Promise.resolve(0);
  let sessionRead: Promise<void> | undefined;

  function mountPlacement(
    start: Partial<Context> & { locale?: LocaleCode; backend?: string } = {},
  ) {
    const hooks = uiHooks();
    let context: Context = {
      installId: start.installId ?? "phone",
      accountId: start.accountId === undefined ? "first" : start.accountId,
      vaultId: start.vaultId ?? "book",
    };
    let signedInAs: string | null = context.accountId;
    let session: Session = {
      bindingVersion: 1,
      accountId: signedInAs,
      jwt: signedInAs && signedInAs + "-token",
    };
    let locale: LocaleCode = start.locale ?? "en";
    let membership = false;
    let focused = true;
    const identityListeners = new Set<() => void>();
    const intervals = new Set<() => void>();
    const timeouts = new Set<() => void>();
    let onAppState = (_state: string) => {};
    const appState = {
      currentState: "active",
      addEventListener: (_name: string, listener: typeof onAppState) => {
        onAppState = listener;
        return { remove() {} };
      },
    };
    const placementModule = compileUI(
      "../sponsor-placement",
      {
        react: hooks.react,
        "expo-router": {
          useFocusEffect: (effect: () => () => void) =>
            hooks.react.useEffect(() => (focused ? effect() : undefined), [effect, focused]),
        },
        "react-native": { AppState: appState },
        "./api": { getBackendUrl: async () => (start.backend ?? api) + "/" },
        "./db": {
          getAppMeta: async (key: string) => disk.get(key) ?? null,
          setAppMeta: async (key: string, value: string) => void disk.set(key, value),
        },
        "./pro": { savedGoldUntil: () => goldUntil },
        "./sponsor-analytics": { flushSponsorEvents: () => flushes++ },
        "./auth": {
          getSessionBindingVersion: () => session.bindingVersion,
          onSessionBindingChanged: () => () => {},
          captureCurrentSession: async () => { await sessionRead; return session; },
          sessionMatchesInstall: (snapshot: Session, installId: string) =>
            snapshot.jwt === snapshot.accountId + "-token" && installId === "phone",
          applyForUnchangedLocalSession: async (
            snapshot: Session,
            work: () => Promise<unknown>,
          ) => {
            if (snapshot !== session) throw new Error("session_changed");
            return work();
          },
        },
        "./db-tx": {
          getSessionAccountIdSync: () => signedInAs,
          getInstallIdSync: () => context.installId,
          getActiveVaultIdSyncMaybe: () => context.vaultId,
          onAccountIdentityChanged: (listener: () => void) => identityListeners.add(listener),
        },
        "./sponsor-artwork-cache": {
          cachedSponsorArtwork: (_backend: string, image: string) =>
            cached.has(image) ? localArtwork(image) : null,
          stageSponsorArtwork: async (
            _backend: string,
            images: string[],
            retained: string[],
            signal: AbortSignal,
          ) => {
            downloads.push(images);
            await waitForArtwork;
            if (signal.aborted) return;
            for (const image of cached) {
              if (!images.includes(image) && !retained.includes(image)) cached.delete(image);
            }
            images.forEach((image) => cached.add(image));
          },
        },
      },
      {
        fetch: async (
          url: string,
          {
            method = "GET",
            body,
            headers,
            cache,
          }: {
            method?: string;
            body?: string;
            headers: Record<string, string>;
            cache: string;
          },
        ) => {
          assert.equal(cache, "no-store");
          requests.push({ url, method, body, headers });
          if (unavailable) throw new Error("offline");
          const language = body ? JSON.parse(body).locale : new URL(url).searchParams.get("locale");
          const image = language === "fa" ? dariPath : language === "ps" ? pashtoPath : path;
          const label =
            language === "fa"
              ? "تبلیغ کنید"
              : language === "ps"
                ? "اعلان وکړئ"
                : " Advertise here ";
          const link = language === "en" ? destination : `https://example.invalid/${language}`;
          const placement = {
            button: { enabled: buttonEnabled, label },
            banner: {
              enabled: bannerEnabled,
              rotation_seconds: 8,
              slides: [
                {
                  image_url: image,
                  video_url: video,
                  poster_url: poster,
                  hide_ad_indicator: hideAdIndicator,
                  destination_url: link,
                  tracking_id:
                    image === firstPath ? trackingId : image === nextPath ? "bad" : undefined,
                  ...(image !== firstPath ? { aspect_ratio: 2.5 } : {}),
                },
                ...(includeSecond ? [{ image_url: firstPath, destination_url: destination }] : []),
                {
                  image_url: "https://tracker.example.invalid/pixel",
                  destination_url: destination,
                },
                { image_url: path, destination_url: "kaata://invite/not-an-ad" },
              ],
            },
          };
          await waitForResponse;
          const code = accountExpired && method === "GET" ? 401 : status;
          return {
            status: code,
            ok: code === 200,
            json: async () => (invalid ? {} : placement),
          };
        },
        setInterval: (fn: () => void, delay: number) => {
          assert.equal(delay, 60_000);
          intervals.add(fn);
          return fn;
        },
        clearInterval: (fn: () => void) => intervals.delete(fn),
        setTimeout: (fn: () => void, delay: number) => {
          assert.ok(delay === 1000 || delay === 8000 || delay === 25_000 || delay > 25_000);
          timeouts.add(fn);
          return fn;
        },
        clearTimeout: (fn: () => void) => timeouts.delete(fn),
        Date: { now: () => clock },
      },
    ) as typeof import("../sponsor-placement");
    const render = () =>
      hooks.render(
        () => placementModule.useSponsorPlacement(locale, context, membership) as never,
      ) as unknown as ReturnType<Hook>;
    const poll = async () => {
      intervals.forEach((callback) => callback());
      await settle();
      return render().placement;
    };
    return {
      render,
      poll,
      intervals,
      timeouts,
      unmount: hooks.unmount,
      prime: placementModule.primeSponsorPlacement,
      migrate: (url: string) => { start.backend = url; placementModule.invalidateSponsorBackend(); },
      loseToken: () => { session = { ...session, jwt: null }; },
      focus: (next: boolean) => {
        focused = next;
        return render();
      },
      switchAccount: (
        accountId: string | null,
        jwt = accountId ? accountId + "-token" : null,
        cachedAccount = accountId,
      ) => {
        context = { ...context, accountId };
        const changed = signedInAs !== accountId;
        signedInAs = accountId;
        if (changed) identityListeners.forEach((listener) => listener());
        session = {
          bindingVersion: session.bindingVersion + 1,
          accountId: cachedAccount,
          jwt,
        };
        return render().placement;
      },
      replaceSession: () => {
        session = { ...session, bindingVersion: session.bindingVersion + 1 };
      },
      switchBook: () => {
        context = { ...context, vaultId: "second-book" };
        return render().placement;
      },
      setMembership: (active: boolean) => {
        membership = active;
        return render().placement;
      },
      selectLocale: (next: LocaleCode) => {
        locale = next;
        return render().placement;
      },
      appState: (state: string) => {
        appState.currentState = state;
        onAppState(state);
      },
    };
  }

  const home = mountPlacement();
  assert.equal(home.render().placement, null);
  await settle();
  const initial = home.render().placement;
  assert.equal(home.render().validated, true);
  assert.deepEqual(initial, {
    button: { enabled: true, label: "Advertise here" },
    banner: {
      enabled: true,
      rotation_seconds: 8,
      slides: [
        {
          image_url: localArtwork(firstPath),
          destination_url: destination,
          aspect_ratio: 6.4,
          tracking_id: trackingId,
        },
      ],
    },
  });
  assert.deepEqual(requests, [
    {
      url: api + "/v1/account/sponsor-placement?locale=en",
      method: "GET",
      body: undefined,
      headers: {
        Accept: "application/json",
        "Cache-Control": "no-store",
        Authorization: "Bearer first-token",
      },
    },
  ]);
  const seen = home.render().seenBanners;
  seen.current.add(trackingId);
  assert.equal(await home.poll(), initial, "An unchanged decision keeps the same carousel");
  assert.ok(home.render().seenBanners.current.has(trackingId), "Polling preserves the Home visit");
  assert.equal(flushes, 2, "Retry queued events on Home entry and placement refresh");
  assert.deepEqual(downloads, [[firstPath]]);
  home.appState("background");
  assert.equal(seen.current.size, 0, "Backgrounding ends the impression window");
  assert.equal(flushes, 3);
  assert.equal(
    home.render().placement,
    initial,
    "Keep the approved carousel mounted in the background",
  );
  assert.equal(home.render().validated, false, "Backgrounding disables ad interactions");
  assert.equal(await home.poll(), initial);
  assert.equal(requests.length, 2, "No requests while backgrounded");
  const resume = deferred<void>();
  waitForResponse = resume.promise;
  home.appState("active");
  assert.equal(home.render().placement, initial, "No empty frame while revalidating on resume");
  await settle();
  assert.equal(home.render().placement, initial);
  assert.equal(home.render().validated, false, "Do not track or open ads before revalidation");
  assert.equal(requests.length, 3, "Resume still makes a fresh server decision request");
  waitForResponse = undefined;
  resume.resolve();
  await settle();
  assert.equal(
    home.render().placement,
    initial,
    "An unchanged decision never remounts the carousel",
  );
  assert.equal(home.render().validated, true, "A fresh decision re-enables ad interactions");
  assert.deepEqual(downloads, [[firstPath]], "Previously downloaded media remains reusable");
  assert.equal(home.switchBook(), null, "A different book waits for a new decision");
  await settle();
  assert.deepEqual(home.render().placement, initial);
  buttonEnabled = bannerEnabled = false;
  assert.equal(home.setMembership(true), null, "An upgrade invalidates an old ad immediately");
  await settle();
  assert.equal(home.render().placement, null);
  assert.equal(requests.length, 4, "A Gold phone doesn't even ask for ads");
  assert.equal(downloads.length, 1);
  home.unmount();
  assert.equal(home.intervals.size, 0);
  assert.equal(home.timeouts.size, 0);

  unavailable = true;
  buttonEnabled = bannerEnabled = true;
  const reopened = mountPlacement();
  assert.equal(reopened.render().placement, null);
  await settle();
  assert.equal(reopened.render().placement, null, "Nothing is remembered in this scope yet");
  unavailable = false;
  const kept = await reopened.poll();
  assert.deepEqual(kept, initial);
  unavailable = true;
  assert.equal(await reopened.poll(), kept, "An offline refresh keeps the ad");
  assert.equal(reopened.render().validated, true, "It was confirmed in this visit");
  unavailable = false;
  for (const failure of [403, 304, 500]) {
    status = failure;
    assert.equal(await reopened.poll(), kept, "A failed answer is not a no");
  }
  assert.ok(requests.every(({ url }) => url === api + "/v1/account/sponsor-placement?locale=en"));
  status = 200;
  accountExpired = true;
  const beforeExpiry = requests.length;
  const expired = mountPlacement();
  expired.render();
  await settle();
  assert.deepEqual(expired.render().placement, initial, "a rejected token can still get the public ad");
  assert.equal(requests.length, beforeExpiry + 2);
  assert.equal(requests.at(-2)?.method, "GET");
  assert.equal(requests.at(-1)?.method, "POST");
  assert.equal(requests.at(-1)?.url, api + "/v1/guest/sponsor-placement");
  assert.equal(requests.at(-1)?.headers.Authorization, undefined);
  assert.deepEqual(JSON.parse(requests.at(-1)!.body!), { locale: "en", install_id: "phone" });
  const lateExpiry = deferred<void>();
  waitForResponse = lateExpiry.promise;
  await expired.poll();
  const beforeChange = requests.length;
  expired.replaceSession();
  lateExpiry.resolve();
  await settle();
  assert.equal(requests.length, beforeChange, "do not retry after a session change");
  expired.unmount();
  waitForResponse = undefined;
  accountExpired = false;
  reopened.appState("background");
  unavailable = true;
  reopened.appState("active");
  await settle();
  assert.equal(reopened.render().placement, kept, "A failed resume keeps the ad");
  assert.equal(reopened.render().validated, false, "But it is not confirmed in this visit");
  unavailable = false;
  assert.equal(await reopened.poll(), kept);
  assert.equal(reopened.render().validated, true);
  reopened.appState("background");
  const resumeTimeout = deferred<void>();
  waitForResponse = resumeTimeout.promise;
  reopened.appState("active");
  await settle();
  reopened.timeouts.forEach((fn) => fn());
  assert.equal(reopened.render().placement, kept, "A timed-out resume keeps the ad");
  waitForResponse = undefined;
  resumeTimeout.resolve();
  await settle();
  assert.equal(reopened.render().validated, false, "An answer after the timeout confirms nothing");
  assert.equal(await reopened.poll(), kept);
  invalid = true;
  assert.equal(await reopened.poll(), kept, "A broken answer is not a decision");
  invalid = false;
  cached.delete(firstPath);
  assert.equal(await reopened.poll(), kept, "Evicted files can be downloaded again");
  assert.deepEqual(downloads, [[firstPath], [firstPath]]);

  assert.deepEqual(await reopened.poll(), initial);
  path = nextPath;
  includeSecond = true;
  const stage = deferred<void>();
  waitForArtwork = stage.promise;
  const staged = await reopened.poll();
  assert.equal(staged?.button.enabled, true, "The button is independent of media downloads");
  assert.equal(
    staged?.banner.slides,
    kept?.banner.slides,
    "The previous ad holds the place until its replacement is on the phone",
  );
  assert.equal(reopened.render().validated, false, "A replaced ad is not counted or opened");
  stage.resolve();
  await settle();
  assert.equal(reopened.render().placement?.banner.slides[0].image_url, localArtwork(nextPath));
  assert.equal(reopened.render().placement?.banner.slides[0].aspect_ratio, 2.5);
  assert.equal(
    reopened.render().placement?.banner.slides[0].tracking_id,
    undefined,
    "A malformed tracking ID does not break a valid banner",
  );
  assert.deepEqual(downloads, [[firstPath], [firstPath], [nextPath, firstPath]]);
  assert.equal(reopened.render().placement?.banner.slides[1].image_url, localArtwork(firstPath));
  includeSecond = false;

  const dariRequest = deferred<void>();
  waitForResponse = dariRequest.promise;
  assert.equal(reopened.selectLocale("fa"), null);
  await settle();
  waitForResponse = undefined;
  assert.equal(reopened.selectLocale("ps"), null);
  await settle();
  const pashto = reopened.render().placement;
  assert.equal(pashto?.button.label, "اعلان وکړئ");
  assert.deepEqual(pashto?.banner.slides, [
    {
      image_url: localArtwork(pashtoPath),
      destination_url: "https://example.invalid/ps",
      aspect_ratio: 2.5,
    },
  ]);
  dariRequest.resolve();
  await settle();
  assert.equal(reopened.render().placement, pashto, "A late Dari response cannot replace Pashto");
  assert.equal(reopened.selectLocale("fa"), null);
  await settle();
  const dari = reopened.render().placement;
  assert.equal(dari?.button.label, "تبلیغ کنید");
  assert.deepEqual(dari?.banner.slides, [
    {
      image_url: localArtwork(dariPath),
      destination_url: "https://example.invalid/fa",
      aspect_ratio: 2.5,
    },
  ]);
  unavailable = true;
  assert.deepEqual(reopened.selectLocale("ps"), pashto, "A language gets its own ad back");
  assert.equal(reopened.render().validated, false);
  assert.equal(
    reopened.selectLocale("en")?.banner.slides[0].image_url,
    localArtwork(nextPath),
  );
  await settle();
  assert.ok(cached.has(pashtoPath) && cached.has(dariPath) && cached.has(nextPath));

  unavailable = false;
  assert.ok(await reopened.poll());
  const priorAccount = deferred<void>();
  waitForResponse = priorAccount.promise;
  await reopened.poll();
  waitForResponse = undefined;
  buttonEnabled = bannerEnabled = false;
  assert.equal(reopened.switchAccount("second"), null, "Account changes synchronously hide ads");
  await settle();
  assert.equal(requests.at(-1)?.headers.Authorization, "Bearer second-token");
  priorAccount.resolve();
  await settle();
  assert.equal(reopened.render().placement, null, "The old account cannot publish its late ads");
  const sent = requests.length;
  for (const [id, jwt] of [
    [null, "second-token"],
    ["second", "wrong-token"],
  ] as const) {
    assert.equal(reopened.switchAccount(id, jwt), null);
    await settle();
  }
  assert.equal(requests.length, sent, "A session that doesn't fit never sends a request");

  buttonEnabled = true;
  const guestRequest = {
    url: api + "/v1/guest/sponsor-placement",
    method: "POST",
    headers: {
      Accept: "application/json",
      "Cache-Control": "no-store",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ locale: "en", install_id: "phone" }),
  };
  // Never linked, signed out after a relaunch (the account stays cached), and
  // a phone that lost its token while it still believes it is signed in.
  for (const [id, cachedAccount] of [
    [null, null],
    [null, "second"],
    ["second", "second"],
  ] as const) {
    reopened.switchAccount(id, null, cachedAccount);
    await settle();
    assert.equal(requests.length, sent + 1, "A phone without a session asks as a guest");
    assert.deepEqual(requests.pop(), guestRequest);
    assert.equal(reopened.render().placement?.button.enabled, true);
    assert.deepEqual(reopened.render().placement?.banner.slides, []);
  }
  reopened.switchAccount("second");
  await settle();
  const lateArtwork = deferred<void>();
  waitForArtwork = lateArtwork.promise;
  bannerEnabled = true;
  buttonEnabled = false;
  path = firstPath;
  cached.delete(firstPath);
  assert.equal(await reopened.poll(), null);
  reopened.replaceSession();
  lateArtwork.resolve();
  await settle();
  assert.equal(reopened.render().placement, null, "A new session rejects late artwork");
  reopened.unmount();

  cached.clear();
  downloads.length = 0;
  const fresh = mountPlacement();
  poster = pashtoPath;
  fresh.render();
  await settle();
  const animated = fresh.render().placement?.banner.slides[0];
  assert.deepEqual(downloads, [[poster]], "Home stages just the poster, not the full animation");
  assert.equal(animated?.image_url, localArtwork(poster));
  assert.deepEqual(animated?.animation, { backend: api, path: firstPath });
  assert.equal(animated?.tracking_id, trackingId);
  assert.equal((await fresh.poll())?.banner.slides[0], animated, "Polling preserves playback");
  hideAdIndicator = true;
  const firstParty = (await fresh.poll())?.banner.slides[0];
  assert.equal(firstParty?.hide_ad_indicator, true, "A fresh decision can hide the ad indicator");
  assert.equal(
    firstParty?.tracking_id,
    animated?.tracking_id,
    "Disclosure does not affect tracking",
  );
  assert.deepEqual(downloads, [[poster]], "Changing disclosure retains cached media");
  for (const value of [false, null, "true", 1, undefined]) {
    hideAdIndicator = value;
    assert.equal(
      (await fresh.poll())?.banner.slides[0].hide_ad_indicator,
      undefined,
      "Only a literal true can hide the disclosure",
    );
  }
  const beforeVideo = downloads.length;
  video = `/v1/sponsor-videos/${"f".repeat(64)}.mp4`;
  const clip = (await fresh.poll())?.banner.slides[0];
  assert.equal(clip?.video_url, api + video);
  assert.deepEqual(clip?.animation, animated?.animation);
  assert.equal(downloads.length, beforeVideo, "The banner never preloads the full video");
  for (const bad of [video + "?track=1", "https://example.invalid" + video, "/anything.mp4"]) {
    video = bad;
    assert.equal(await fresh.poll(), null, "Clips must be Kaata uploads");
  }
  video = undefined;
  poster = "https://example.invalid/untrusted";
  assert.equal(await fresh.poll(), null, "Posters must be Kaata artwork");
  fresh.unmount();

  // A cold start: another mount reads what the last one left on the phone.
  poster = undefined;
  hideAdIndicator = undefined;
  buttonEnabled = bannerEnabled = true;
  waitForArtwork = undefined;
  type Start = Parameters<typeof mountPlacement>[0];
  const coldStart = async (start?: Start) => {
    const phone = mountPlacement(start);
    await phone.prime();
    return phone;
  };
  const visit = async () => {
    unavailable = false;
    const phone = await coldStart();
    phone.render();
    await settle();
    assert.deepEqual(phone.render().placement, initial);
    phone.unmount();
    await settle();
    assert.ok(disk.get(KEY));
  };
  await visit();
  assert.ok(!disk.get(KEY)!.includes("file:"), "App folders move, so only server paths are saved");

  unavailable = true;
  const cold = await coldStart();
  const firstFrame = cold.render();
  assert.deepEqual(firstFrame.placement, initial, "The very first frame has the ad");
  assert.equal(firstFrame.validated, false, "Nothing counts before the server answers");
  await settle();
  assert.equal(cold.render().placement, firstFrame.placement, "Offline it stays");
  assert.equal(await cold.render().confirm(), "failed", "An early tap hears that nobody answered");
  unavailable = false;
  const slowAnswer = deferred<void>();
  waitForResponse = slowAnswer.promise;
  const asked = requests.length;
  const taps = [cold.render().confirm(), cold.render().confirm()];
  await settle();
  assert.equal(requests.length, asked + 1, "Impatient taps share one request");
  waitForResponse = undefined;
  slowAnswer.resolve();
  assert.deepEqual(await Promise.all(taps), ["confirmed", "confirmed"]);
  assert.equal(cold.render().placement, firstFrame.placement, "Confirmed without a new object");
  assert.equal(cold.render().validated, true);

  const away = cold.focus(false);
  assert.equal(away.placement, firstFrame.placement, "Home keeps its ad behind another screen");
  assert.equal(cold.render().validated, false);
  const beforeReturn = requests.length;
  assert.equal(cold.focus(true).placement, firstFrame.placement);
  await settle();
  assert.equal(requests.length, beforeReturn + 1, "Coming back asks once");
  assert.equal(cold.render().placement, firstFrame.placement);
  assert.equal(cold.render().validated, true);

  // A changed list keeps the slides it still has.
  includeSecond = true;
  const longer = await cold.poll();
  assert.equal(longer?.banner.slides.length, 2);
  assert.equal(longer?.banner.slides[0], firstFrame.placement?.banner.slides[0]);
  includeSecond = false;
  // The server takes the ad away, and its replacement cannot be downloaded.
  path = `/v1/sponsor-images/${"e".repeat(64)}`;
  const lostArtwork = deferred<void>();
  waitForArtwork = lostArtwork.promise;
  assert.equal((await cold.poll())?.banner.slides.length, 2);
  lostArtwork.reject(new Error("offline"));
  await settle();
  assert.deepEqual(cold.render().placement?.banner.slides, [], "A withdrawn ad does not stay");
  assert.equal(cold.render().knownSlides?.length, 1, "A saved size survives missing artwork");
  waitForArtwork = undefined;
  path = firstPath;
  cold.unmount();
  await settle();

  await visit();
  const remembered = disk.get(KEY)!;
  unavailable = true;
  for (const start of [
    { installId: "restored-phone" },
    { accountId: "second" },
    { accountId: null },
    { vaultId: "second-book" },
    { locale: "fa" },
    { backend: "https://staging.example.invalid" },
  ] as Start[]) {
    disk.set(KEY, remembered);
    const other = await coldStart(start);
    assert.equal(other.render().placement, null, "Remembered for one scope only");
    assert.equal(other.render().knownSlides, undefined, "Other scopes cannot reserve this ad");
    other.unmount();
    await settle();
  }
  for (const damaged of ["{", "null", "[null,1]", '[{"confirmedAt":1}]', '{"a":1}']) {
    disk.set(KEY, damaged);
    const broken = await coldStart();
    assert.equal(broken.render().placement, null, "Damaged storage never blocks Home");
    broken.unmount();
  }

  disk.set(KEY, remembered);
  const lost = mountPlacement();
  lost.loseToken();
  await lost.prime();
  assert.equal(lost.render().placement, null, "A bound guest cannot recall an account campaign");
  await settle();
  assert.equal(lost.render().placement, null);
  assert.equal(requests.at(-1)?.url, api + "/v1/guest/sponsor-placement");
  lost.unmount();
  unavailable = false;
  for (const notify of [true, false]) {
    const settings = { backend: api };
    const migrated = await coldStart(settings);
    migrated.render();
    await settle();
    assert.equal(migrated.render().validated, true);
    unavailable = true;
    settings.backend = "https://other.example.invalid";
    if (notify) migrated.migrate(settings.backend);
    else await migrated.poll();
    assert.equal(migrated.render().validated, false);
    assert.equal(migrated.render().placement, null);
    migrated.unmount();
    unavailable = false;
  }
  unavailable = true;

  // Three days without an answer.
  disk.set(KEY, remembered);
  const day = 24 * 60 * 60 * 1000;
  const confirmed = clock;
  for (const away of ["background", "blur", "visible"]) {
    disk.set(KEY, remembered);
    clock = confirmed;
    const old = await coldStart();
    assert.ok(old.render().placement);
    await settle();
    if (away === "background") old.appState("background");
    if (away === "blur") old.focus(false);
    clock += 3 * day;
    if (away === "background") old.appState("active");
    if (away === "blur") old.focus(true);
    if (away === "visible") [...old.timeouts].forEach(fn => fn());
    assert.equal(old.render().placement, null, away);
    old.unmount();
    await settle();
    assert.equal(old.timeouts.size, 0);
  }
  disk.set(KEY, remembered);
  clock = confirmed + 2.9 * day;
  const trip = await coldStart();
  assert.deepEqual(trip.render().placement, initial, "Almost three days without internet are fine");
  await settle();
  assert.ok(trip.render().placement);
  clock = confirmed + 3.1 * day;
  assert.equal(await trip.poll(), null, "An open Home drops it as well");
  trip.unmount();
  disk.set(KEY, remembered);
  assert.equal((await coldStart()).render().placement, null, "Older than three days is not shown");
  disk.set(KEY, remembered);
  clock = confirmed - 30 * day;
  assert.equal((await coldStart()).render().placement, null, "A turned-back clock keeps no ad");
  clock = confirmed;

  // Gold.
  disk.set(KEY, remembered);
  goldUntil = Promise.resolve(null);
  const unreadable = await coldStart();
  assert.equal(unreadable.render().placement, null);
  unreadable.unmount();
  disk.set(KEY, remembered);
  goldUntil = Promise.resolve(clock + day);
  const golden = await coldStart();
  assert.equal(golden.render().placement, null, "Not for one frame on a Gold phone");
  await settle();
  assert.equal(disk.get(KEY), "", "Gold forgets the ad");
  golden.unmount();
  disk.set(KEY, remembered);
  goldUntil = new Promise(() => {});
  const stuck = mountPlacement();
  const primed = stuck.prime();
  await settle();
  stuck.timeouts.forEach((fn) => fn());
  await primed;
  assert.equal(stuck.render().placement, null, "Unknown Gold shows nothing and holds no start");
  stuck.unmount();
  goldUntil = Promise.resolve(0);
  const keychain = deferred<void>();
  sessionRead = keychain.promise;
  const blocked = mountPlacement();
  const opening = blocked.prime();
  await settle();
  blocked.timeouts.forEach((fn) => fn());
  await opening;
  assert.equal(blocked.timeouts.size, 0);
  keychain.resolve();
  sessionRead = undefined;
  await settle();
  assert.equal(blocked.render().placement, null, "Late session cannot restore an ad");
  blocked.unmount();
  const upgrade = await coldStart();
  assert.deepEqual(upgrade.render().placement, initial);
  assert.equal(upgrade.setMembership(true), null, "An upgrade hides the ad in the same render");
  await settle();
  assert.equal(disk.get(KEY), "");
  assert.equal(upgrade.setMembership(false), null, "Nothing comes back without the server");
  upgrade.unmount();

  // The server says there is no banner.
  await visit();
  const beforeNone = requests.length;
  buttonEnabled = bannerEnabled = false;
  const none = await coldStart();
  assert.deepEqual(none.render().placement, initial);
  await settle();
  assert.equal(requests.length, beforeNone + 1);
  assert.equal(none.render().placement, null);
  assert.equal(disk.get(KEY), "", "A no is remembered too");
  none.unmount();
  buttonEnabled = bannerEnabled = true;

  // Sign-out wipes it, and the guest still gets a banner of its own.
  await visit();
  const leaving = await coldStart();
  assert.ok(leaving.render().placement);
  assert.equal(leaving.switchAccount(null), null);
  await settle();
  assert.ok(!disk.get(KEY)?.includes('"first"'), "Nothing of the account stays on the phone");
  assert.equal(requests.at(-1)?.url, api + "/v1/guest/sponsor-placement");
  assert.deepEqual(leaving.render().placement, initial);
  leaving.unmount();
  await settle();
  unavailable = true;
  assert.deepEqual((await coldStart({ accountId: null })).render().placement, initial);
  unavailable = false;
}

async function sponsorAnimationCacheChecks() {
  const files = new Map<string, number>();
  const started: string[] = [];
  const waiting = deferred<void>();
  let bytes = 1_700_000;
  class Directory {
    create() {}
    list() {
      return [...files.keys()].map((name) => new File(this, name));
    }
  }
  class File {
    constructor(
      _directory: Directory,
      public name: string,
    ) {}
    get uri() {
      return "file:///cache/" + this.name;
    }
    get exists() {
      return files.has(this.name);
    }
    get size() {
      return files.get(this.name) ?? 0;
    }
    moveSync(target: File) {
      files.set(target.name, this.size);
      this.delete();
      this.name = target.name;
    }
    delete() {
      files.delete(this.name);
    }
    static async downloadFileAsync(url: string, target: File) {
      started.push(url);
      files.set(target.name, 1);
      await waiting.promise;
      files.set(target.name, bytes);
    }
  }
  const cache = compileUI("../sponsor-artwork-cache", {
    "expo-file-system": { Directory, File, Paths: { cache: "cache" } },
    "react-native": { Platform: { OS: "android" } },
  }) as typeof import("../sponsor-artwork-cache");
  const backend = "https://api.example.invalid";
  const path = "/v1/sponsor-images/" + "a".repeat(64);
  const poster = "/v1/sponsor-images/" + "b".repeat(64);
  const first = cache.loadSponsorAnimation({ backend, path });
  const second = cache.loadSponsorAnimation({ backend, path });
  assert.deepEqual(started, [backend + path], "A long download can span multiple rotations");
  assert.ok([...files.keys()].every((name) => name.endsWith(".part")));
  waiting.resolve();
  const uri = await first;
  assert.equal(uri, "file:///cache/" + "a".repeat(64) + ".gif");
  assert.equal(await second, uri);
  assert.equal(await cache.loadSponsorAnimation({ backend, path }), uri);
  assert.equal(started.length, 1, "The next visit uses the local GIF");
  const signal = new AbortController().signal;
  bytes = 2_097_153;
  await assert.rejects(cache.loadSponsorAnimation({ backend, path: poster }));
  assert.equal(files.size, 1, "Oversize or partial animations never enter the cache");
  bytes = 14_000;
  await cache.stageSponsorArtwork(backend, [poster], [path], signal);
  assert.equal(files.size, 2, "The current GIF survives poster staging");
  const posterUri = cache.cachedSponsorArtwork(backend, poster);
  assert.equal(posterUri, "file:///cache/" + "b".repeat(64) + ".img");
  const priorDownloads = started.length;
  await cache.stageSponsorArtwork(backend, [poster], [], signal);
  assert.equal(started.length, priorDownloads, "A cached poster is never downloaded again");
  assert.equal(cache.cachedSponsorArtwork(backend, poster), posterUri);
  assert.deepEqual([...files.keys()], ["b".repeat(64) + ".img"], "Unused GIFs are evicted");
  // A saved picture that can't be drawn is replaced, but only by a whole one.
  bytes = 15_000;
  await cache.renewSponsorArtwork(backend, posterUri!);
  assert.equal(started.at(-1), backend + poster);
  assert.deepEqual([...files], [["b".repeat(64) + ".img", 15_000]]);
  bytes = 0;
  await assert.rejects(cache.renewSponsorArtwork(backend, posterUri!));
  assert.deepEqual([...files], [["b".repeat(64) + ".img", 15_000]]);
}

async function sponsorCarouselChecks() {
  language.setLocale("en");
  const hooks = uiHooks();
  const urls: string[] = [];
  const routes: string[] = [];
  const intervals = new Set<() => void>();
  const timers = new Set<() => void>();
  const limits = new Set<() => void>();
  const pictures = sponsorPictures();
  const events: string[][] = [];
  const motionLoads: string[] = [];
  let slowAnimation: Promise<void> | undefined;
  const seen = { current: new Set<string>() };
  const checkVisibility: { current: (() => void) | null } = { current: null };
  const viewport = {
    current: { getBoundingClientRect: () => ({ top: 100, bottom: 600, left: 0, right: 400 }) },
  };
  let top = 49;
  let bottomClearance = 0;
  let openFails = false;
  let settled = true;
  let onAppState = (_state: string) => {};
  let beforeOpen = () => {};
  const finishSecond = () => {
    const pending = [...timers];
    timers.clear();
    pending.forEach((fn) => fn());
  };
  let interactive = true;
  let confirmed = true;
  let answer = deferred<"confirmed" | "changed" | "failed">();
  let questions = 0;
  const toasts: string[] = [];
  let crossfade: { value: number }[] = [];
  let finishCrossfade = () => {};
  let reducedMotion = false;
  let finishTransition = () => {};
  let animations = 0;
  let stops = 0;
  class Position {
    constructor(public value: number) {}
    setValue(value: number) {
      this.value = value;
    }
    interpolate({ outputRange }: { outputRange: number[] }) {
      return () => this.value * outputRange[2];
    }
  }
  type Move = { position: Position; target: number };
  const component = compileUI(
    "../../components/SponsorBanner",
    {
      react: { ...hooks.react, useLayoutEffect: hooks.react.useEffect },
      "@expo/vector-icons": { Ionicons: "Icon" },
      "expo-router": {
        useIsFocused: () => true,
        useRouter: () => ({ navigate: (route: string) => routes.push(route) }),
      },
      "../constants/env": { SUPPORT_WHATSAPP_E164 },
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "react-native": {
        Platform: { OS: "android" },
        Animated: {
          View: "Track",
          Value: Position,
          timing: (position: Position, options: { toValue: number; useNativeDriver: boolean }) => {
            assert.equal(options.useNativeDriver, true, "Slides run on the native driver");
            return { position, target: options.toValue };
          },
          parallel: (moves: Move[]) => ({
            start: (done: (state: { finished: boolean }) => void) => {
              // Opacity goes from 1 to 0 on one layer and back up on the other.
              if (moves[0].target === 0) {
                crossfade = moves.map(({ position }) => position);
                assert.deepEqual(
                  moves.map(({ position, target }) => [position.value, target]),
                  [
                    [1, 0],
                    [0, 1],
                  ],
                );
                finishCrossfade = () => {
                  moves.forEach(({ position, target }) => position.setValue(target));
                  done({ finished: true });
                };
                return;
              }
              animations++;
              assert.deepEqual(
                moves.map(({ position, target }) => [position.value, target]),
                [
                  [0, -1],
                  [1, 0],
                ],
              );
              moves.forEach(({ position, target }) =>
                position.setValue((position.value + target) / 2),
              );
              finishTransition = () => {
                moves.forEach(({ position, target }) => position.setValue(target));
                done({ finished: true });
              };
            },
            stop() {
              stops++;
            },
          }),
        },
        AppState: {
          currentState: "active",
          addEventListener: (_key: string, listener: typeof onAppState) => {
            onAppState = listener;
            return { remove() {} };
          },
        },
        Easing: { quad: "quad", inOut: () => "ease" },
        Image: "Image",
        Linking: {
          openURL: async (url: string) => {
            if (openFails) throw new Error("Cannot open URL");
            beforeOpen();
            urls.push(url);
          },
        },
        Pressable: "Pressable",
        StyleSheet: { create: (styles: unknown) => styles, absoluteFill: { position: "absolute" } },
        Text: "Text",
        View: "View",
      },
      "../lib/colors": compileUI("../colors", {}),
      "../lib/direction": compileUI("../direction", {
        react: hooks.react,
        "./i18n": language,
        "./bidi": require("../bidi"),
      }),
      "../lib/fonts": { fonts: { sansSemi: "SemiBold" } },
      "../lib/gold-checkout-intent": {
        goldCheckoutRoute: () => ({ pathname: "/pro", params: { checkout: "sponsor-intent" } }),
      },
      "../lib/i18n": language,
      "../lib/reduced-motion": { useReducedMotion: () => reducedMotion },
      "../lib/sponsor-analytics": {
        recordSponsorEvent: (id: string, kind: string) => events.push([id, kind]),
      },
      "../lib/sponsor-artwork-cache": {
        loadSponsorAnimation: async ({ path }: { path: string }) => {
          motionLoads.push(path);
          await slowAnimation;
          return "file:///cache/" + path + ".gif";
        },
      },
      "../lib/sponsor-pictures": pictures.api,
      "./SponsorVideoPlayer": { SponsorVideoPlayer: "SponsorVideoPlayer" },
      "../lib/tokens": tokens,
      "./Toast": { useToast: () => ({ push: (text: string) => void toasts.push(text) }) },
    },
    {
      setTimeout: (fn: () => void, delay: number) => {
        assert.ok(delay === 1_000 || delay === 3_000);
        (delay === 1_000 ? timers : limits).add(fn);
        return fn;
      },
      clearTimeout: (fn: () => void) => timers.delete(fn) || limits.delete(fn),
      setInterval: (fn: () => void, delay: number) => {
        assert.equal(delay, 6_000);
        intervals.add(fn);
        return fn;
      },
      clearInterval: (fn: () => void) => intervals.delete(fn),
    },
  );
  let slides = ["one", "two"].map((id, index) => ({
    ...(index === 1 ? { animation: { backend: "https://api.example.invalid", path: id } } : {}),
    tracking_id: String(index + 1).repeat(64),
    image_url: `https://api.example.invalid/${id}`,
    destination_url: `https://example.invalid/${id}`,
    aspect_ratio: index === 0 ? 6.4 : 2.5,
  }));
  const tree = hooks.render(() =>
    component.SponsorBanner({
      slides,
      rotationSeconds: 6,
      canPress: () => settled,
      separated: true,
      interactive,
      confirmed,
      confirm: () => {
        questions++;
        return answer.promise;
      },
      bottomClearance,
      seen,
      viewport,
      checkVisibility,
    }),
  );
  const frame = (root: typeof tree) =>
    nodes(root).find((node) => node.props.testID === "home-sponsor-banner-frame")!;
  const link = (root: typeof tree) =>
    nodes(root).find((node) => node.props.testID === "home-sponsor-banner")!;
  const offsets = (root: typeof tree) =>
    nodes(root)
      .filter((node) => node.type === "Track")
      .map((node) => flattenStyle(node.props.style).transform[0].translateX());
  const imageUrls = (root: typeof tree) =>
    nodes(root)
      .filter((node) => node.type === "Image")
      .map((node) => node.props.source.uri);
  const assertDisclosure = (root: typeof tree, expected: string) => {
    const [label, artwork] = root.props.children;
    assert.equal(label.props.testID, "home-sponsor-disclosure");
    assert.equal(artwork, frame(root), "The disclosure stays above the rotating artwork");
    assert.equal(label.props.pointerEvents, "none");
    assert.equal(label.props.accessibilityElementsHidden, true);
    assert.equal(label.props.importantForAccessibility, "no-hide-descendants");
    assert.equal(link(root).props.accessibilityLabel, expected);
    const text = nodes(root).filter((node) => node.type === "Text");
    assert.equal(text.length, 1, "Only one label is shown while both slides are mounted");
    assert.equal(text[0].props.children, expected);
    const rtl = language.getLocale() !== "en";
    const icon = nodes(label).find((node) => node.props.name === "megaphone-outline")!;
    assert.deepEqual(icon.props.style?.transform, rtl ? [{ scaleX: -1 }] : undefined);
    assert.equal(flattenStyle(label.props.style).flexDirection, rtl ? "row-reverse" : "row");
    assert.equal(flattenStyle(text[0].props.style).writingDirection, rtl ? "rtl" : "ltr");
  };
  const assertNoIndicator = (root: typeof tree) => {
    assert.ok(!nodes(root).some((node) => node.props.testID === "home-sponsor-disclosure"));
    assert.ok(!nodes(root).some((node) => node.props.name === "megaphone-outline"));
    assert.ok(
      !nodes(root).some(
        (node) =>
          node.type === "Text" && node.props.children === language.t("sponsorBanner.sponsored"),
      ),
    );
  };
  assertDisclosure(tree, "Advertisement");
  assert.equal(link(tree).props.disabled, true);
  assert.equal(flattenStyle(tree.props.style).borderBottomWidth, 1);
  const initialFrame = flattenStyle(frame(tree).props.style);
  assert.deepEqual(
    [initialFrame.width, initialFrame.aspectRatio],
    ["100%", 2.5],
    "Reserve the tallest image before decoding so rotation never moves the customer list",
  );
  assert.equal(initialFrame.marginBottom, undefined);
  frame(tree).props.ref.current = {
    getBoundingClientRect: () => ({
      top,
      bottom: top + 100,
      left: 24,
      right: 376,
      width: 352,
      height: 100,
    }),
  };
  frame(tree).props.onLayout({ nativeEvent: { layout: { width: 352 } } });
  const images = nodes(tree).filter((node) => node.type === "Image");
  assert.equal(images.length, 2, "The next ad loads before rotation");
  assert.ok(images.every((image) => image.props.resizeMode === "contain"));
  images[0].props.onLoad();
  hooks.render();
  assert.equal(timers.size, 0, "A banner clipped by the scroll viewport is below half visible");
  top = 50;
  checkVisibility.current?.();
  assert.equal(timers.size, 1, "Half the banner is visible");
  top = 551;
  checkVisibility.current?.();
  assert.equal(timers.size, 0, "A brief glimpse does not qualify");
  top = 471;
  bottomClearance = 80;
  hooks.render();
  assert.equal(timers.size, 0, "The area behind the floating bar does not count as visible");
  bottomClearance = 79;
  hooks.render();
  assert.equal(timers.size, 1, "A bar resize exposing exactly half starts the timer");
  bottomClearance = 80;
  hooks.render();
  assert.equal(timers.size, 0, "Covering the banner cancels the incomplete impression");
  bottomClearance = 0;
  hooks.render();
  top = 200;
  checkVisibility.current?.();
  assert.equal(timers.size, 1);
  interactive = false;
  hooks.render();
  assert.equal(timers.size, 0, "A sheet interrupts the visible second");
  interactive = true;
  hooks.render();
  assert.equal(intervals.size, 0, "Wait until the incoming image is decoded");
  images[1].props.onLoad();
  const ready = hooks.render();
  assertDisclosure(ready, "Advertisement");
  assert.deepEqual(offsets(ready), [0, 352]);
  settled = false;
  await link(ready).props.onPress();
  assert.equal(urls.length, 0, "A tap while rows move cannot open a banner");
  assert.deepEqual(events, []);
  settled = true;
  openFails = true;
  await link(ready).props.onPress();
  assert.deepEqual(events, [], "A failed launch is not an opening or a fast impression");
  openFails = false;
  await link(ready).props.onPress();
  finishSecond();
  assert.deepEqual(
    events,
    [
      [slides[0].tracking_id, "impression"],
      [slides[0].tracking_id, "click"],
    ],
    "A quick open counts one impression and one click for the active slide only",
  );
  Object.assign(slides[1], { hide_ad_indicator: true });
  intervals.forEach((rotate) => rotate());
  assert.deepEqual(offsets(ready), [-176, 176]);
  await link(ready).props.onPress();
  assert.equal(urls.length, 1, "A tap between ads cannot open the wrong destination");
  assert.equal(events.length, 2);
  interactive = false;
  const covered = hooks.render();
  assertDisclosure(covered, "Advertisement");
  assert.equal(intervals.size, 0);
  assert.equal(stops, 0, "Opening an overlay leaves an in-flight slide intact");
  assert.equal(link(covered).props.disabled, true);
  await link(ready).props.onPress();
  assert.deepEqual(
    urls,
    [slides[0].destination_url],
    "A queued tap cannot open a link through an overlay",
  );
  finishTransition();
  assert.deepEqual(offsets(covered), [-352, 0]);
  assert.deepEqual(offsets(hooks.render()), [352, 0], "Only the hidden layer moves at handoff");
  assert.equal(intervals.size, 0);
  assert.equal(timers.size, 0, "A slide underneath an overlay is not counted");
  assert.equal(motionLoads.length, 0, "A preloaded or covered slide never starts a GIF");
  const delayedGif = deferred<void>();
  slowAnimation = delayedGif.promise;
  interactive = true;
  const rotated = hooks.render();
  assert.deepEqual(motionLoads, ["two"]);
  assert.equal(timers.size, 1);
  finishSecond();
  assert.deepEqual(events[2], [slides[1].tracking_id, "impression"]);
  assertNoIndicator(rotated);
  assert.equal(link(rotated).props.accessibilityLabel, language.t("sponsorBanner.visit"));
  const secondDestination = slides[1].destination_url;
  slides[1].destination_url = "https://wa.me/93700000000";
  assert.equal(link(hooks.render()).props.accessibilityLabel, language.t("sponsorBanner.chat"));
  slides[1].destination_url = secondDestination;
  const spacer = nodes(rotated).find((n) => n.props.testID === "home-sponsor-header-spacer")!;
  assert.equal(flattenStyle(spacer.props.style).opacity, 0, "Reserve the mixed header invisibly");
  assert.equal(spacer.props.accessibilityElementsHidden, true);
  Object.assign(slides[0], { hide_ad_indicator: true });
  const allHidden = hooks.render();
  assertNoIndicator(allHidden);
  assert.ok(
    !nodes(allHidden).some((n) => n.props.testID === "home-sponsor-header-spacer"),
    "All-hidden still images do not reserve a disclosure row",
  );
  Object.assign(slides[0], { hide_ad_indicator: false });
  hooks.render();
  assert.deepEqual(flattenStyle(frame(rotated).props.style), initialFrame);
  assert.deepEqual(imageUrls(rotated), imageUrls(ready), "The visible image never changes layers");
  await link(rotated).props.onPress();
  assert.deepEqual(events[3], [slides[1].tracking_id, "click"]);
  const animationNode = () =>
    nodes(hooks.tree).find((node) => node.props.testID === "home-sponsor-animation");
  delayedGif.resolve();
  await settleUI();
  hooks.render();
  assert.equal(animationNode()?.props.source.uri, "file:///cache/two.gif");
  animationNode()!.props.onLoad();
  hooks.render();
  assert.equal(
    flattenStyle(nodes(hooks.tree).filter((n) => n.type === "Image")[1].props.style).opacity,
    0,
    "A decoded transparent GIF replaces the poster",
  );
  top = 620;
  checkVisibility.current?.();
  hooks.render();
  assert.equal(
    animationNode(),
    undefined,
    "Scrolling away unmounts the GIF even after its impression",
  );
  top = 200;
  checkVisibility.current?.();
  hooks.render();
  await settleUI();
  hooks.render();
  animationNode()!.props.onError();
  hooks.render();
  assert.equal(animationNode(), undefined);
  assert.equal(
    link(hooks.tree).props.disabled,
    false,
    "A broken GIF leaves the poster and link usable",
  );
  assert.equal(timers.size, 0, "Playback changes never count extra impressions");
  assert.deepEqual(
    urls,
    slides.map((slide) => slide.destination_url),
  );
  intervals.forEach((rotate) => rotate());
  assert.deepEqual(offsets(rotated), [176, -176]);
  finishTransition();
  assert.deepEqual(offsets(rotated), [0, -352]);
  assert.deepEqual(offsets(hooks.render()), [0, 352], "Wraparound has the same stable handoff");
  assert.equal(timers.size, 0, "Idle loops do not add impressions");
  assert.equal(events.length, 4);
  assert.deepEqual(flattenStyle(frame(hooks.tree).props.style), initialFrame);
  reducedMotion = true;
  const beforeReduced = motionLoads.length;
  hooks.render();
  intervals.forEach((rotate) => rotate());
  assert.deepEqual(offsets(hooks.render()), [352, 0]);
  assert.equal(animations, 2, "Reduced motion swaps images without starting an animation");
  assert.equal(
    motionLoads.length,
    beforeReduced,
    "Reduced motion displays the poster without downloading a GIF",
  );
  beforeOpen = () => {
    onAppState("background");
    seen.current = new Set();
    hooks.render();
  };
  await link(hooks.tree).props.onPress();
  assert.deepEqual(
    events.slice(4),
    [[slides[1].tracking_id, "click"]],
    "The browser may background the app before the successful handoff",
  );
  assert.equal(timers.size, 0);
  onAppState("active");
  hooks.render();
  assert.equal(timers.size, 1, "Returning to Home can count another impression");
  onAppState("inactive");
  hooks.render();
  assert.equal(timers.size, 0, "An inactive app stops the visibility timer");
  onAppState("active");
  hooks.render();
  Object.assign(slides[1], { hide_ad_indicator: false });
  language.setLocale("fa");
  assertDisclosure(hooks.render(), "تبلیغات");
  language.setLocale("ps");
  assertDisclosure(hooks.render(), "سوداګریز اعلان");
  // A video tap opens an in-app session. It does not hand off a link, and a
  // second tap during that session cannot open another video.
  const priorLinks = urls.length;
  const priorEvents = events.length;
  const videoUrl = "https://api.example.invalid/v1/sponsor-videos/" + "b".repeat(64) + ".mp4";
  Object.assign(slides[1], { video_url: videoUrl });
  const withVideo = hooks.render();
  assert.equal(link(withVideo).props.accessibilityRole, "button");
  assert.ok(nodes(withVideo).some((node) => node.props.testID === "home-sponsor-watch"));
  Object.assign(slides[1], { hide_ad_indicator: true });
  const hiddenVideo = hooks.render();
  assertNoIndicator(hiddenVideo);
  assert.ok(nodes(hiddenVideo).some((node) => node.props.testID === "home-sponsor-watch"));
  assert.equal(link(hiddenVideo).props.accessibilityLabel, language.t("sponsorBanner.watch"));
  await link(hiddenVideo).props.onPress();
  await link(hiddenVideo).props.onPress();
  const players = nodes(hooks.render()).filter((node) => node.type === "SponsorVideoPlayer");
  assert.equal(players.length, 1);
  assert.equal(players[0].props.slide.video_url, videoUrl);
  assert.equal(players[0].props.slide.destination_url, slides[1].destination_url);
  assert.equal(
    players[0].props.slide.hide_ad_indicator,
    true,
    "The player uses the slide's disclosure setting",
  );
  assert.equal(urls.length, priorLinks);
  assert.deepEqual(events.slice(priorEvents), [[slides[1].tracking_id, "impression"]]);
  assert.equal(intervals.size, 0, "The carousel pauses while the player is open");
  confirmed = false;
  onAppState("background");
  hooks.render();
  onAppState("active");
  const hasPlayer = () => nodes(hooks.render()).some(node => node.type === "SponsorVideoPlayer");
  assert.equal(hasPlayer(), false);
  assert.equal(players[0].props.isApproved(), false);
  confirmed = true;
  await link(hooks.render()).props.onPress();
  assert.ok(hasPlayer());
  const approvedSlides = slides;
  slides = [slides[0], { ...slides[1], tracking_id: "9".repeat(64) }];
  assert.equal(hasPlayer(), false, "A replacement creative revokes the player");
  slides = approvedSlides;
  hooks.render();
  beforeOpen = () => {};
  const original = slides[1].destination_url;
  const legacy = [
    "Salaam alaikum, I want to get the kaata gold subscription!",
    "سلام! بسته کاتا گولد میخواهم",
    "سلام! زه د کاتا ګولډ بسته غواړم.",
  ];
  const support = `https://wa.me/${SUPPORT_WHATSAPP_E164.slice(1)}?text=`;
  for (const [i, lang] of (["en", "fa", "ps"] as const).entries()) {
    language.setLocale(lang);
    for (const destination of [
      `https://kaata.af/?lang=${lang}#pricing`,
      support + encodeURIComponent(legacy[i]),
    ]) {
      Object.assign(slides[1], {
        video_url: undefined,
        hide_ad_indicator: true,
        destination_url: destination,
      });
      const comparison = hooks.render();
      assert.equal(link(comparison).props.accessibilityLabel, language.t("sponsorBanner.gold"));
      assert.ok(nodes(comparison).some((n) => n.props.testID === "home-gold-compare"));
      await link(comparison).props.onPress();
      assert.deepEqual(routes.pop(), { pathname: "/pro", params: { checkout: "sponsor-intent" } });
      assert.equal(
        urls.length,
        priorLinks,
        "Only the Gold screen can start the browser handoff",
      );
    }
  }
  for (const destination of [
    support + "Hello",
    "https://kaata.af.example.invalid/?lang=fa#pricing",
    "https://wa.me/93700000000?text=" + encodeURIComponent(legacy[0]),
  ]) {
    slides[1].destination_url = destination;
    await link(hooks.render()).props.onPress();
    assert.equal(urls.at(-1), destination);
    assert.equal(routes.length, 0, "Other advertiser and support links keep their destination");
  }
  slides[1].destination_url = original;
  Object.assign(slides[1], { video_url: undefined, hide_ad_indicator: false });
  assertDisclosure(hooks.render(), "سوداګریز اعلان");
  assert.equal(intervals.size, 1);

  // Before the server confirmed anything in this visit.
  language.setLocale("en");
  seen.current = new Set();
  confirmed = false;
  const early = hooks.render();
  assert.equal(timers.size, 0, "An unconfirmed ad counts no impression");
  assert.equal(intervals.size, 0, "An unconfirmed ad does not rotate");
  assert.equal(link(early).props.disabled, false, "But a tap is heard");
  const quiet = { urls: urls.length, events: events.length };
  toasts.length = 0;
  const waiting = () => nodes(hooks.render()).some((node) => node.type === "LoadingIndicator");
  link(early).props.onPress();
  assert.ok(waiting(), "The tap answers at once");
  link(hooks.tree).props.onPress();
  assert.equal(questions, 1, "One tap asks once");
  assert.deepEqual([urls.length, events.length], [quiet.urls, quiet.events]);
  answer.resolve("failed");
  await settleUI();
  assert.ok(!waiting());
  assert.deepEqual(toasts, [language.t("sponsorBanner.openFailed")], "Offline it says so");
  assert.deepEqual([urls.length, events.length], [quiet.urls, quiet.events]);
  answer = deferred();
  link(hooks.tree).props.onPress();
  assert.ok(waiting());
  answer.resolve("confirmed");
  confirmed = true;
  hooks.render();
  await settleUI();
  assert.ok(!waiting());
  assert.equal(urls.length, quiet.urls + 1, "The tap opens as soon as the ad is confirmed");
  assert.deepEqual(events.slice(quiet.events), [
    [slides[1].tracking_id, "impression"],
    [slides[1].tracking_id, "click"],
  ]);
  confirmed = false;
  answer = deferred();
  hooks.render();
  link(hooks.tree).props.onPress();
  assert.ok(waiting());
  interactive = false;
  hooks.render();
  interactive = confirmed = true;
  answer.resolve("confirmed");
  await settleUI();
  hooks.render();
  assert.equal(urls.length, quiet.urls + 1, "Moving on cancels a waiting tap");
  assert.equal(toasts.length, 1);

  // A new answer that still has this ad leaves everything where it is.
  const showing = imageUrls(hooks.render());
  const before = offsets(hooks.tree);
  const [one, two] = slides;
  slides = [two, one];
  assert.deepEqual(imageUrls(hooks.render()), showing, "A new order never reloads the picture");
  assert.deepEqual(offsets(hooks.tree), before);
  slides = [one, { ...two }];
  assert.deepEqual(imageUrls(hooks.render()), showing);
  assert.equal(link(hooks.tree).props.disabled, false);

  // Another ad: the old picture stays until the new one is decoded, then fades.
  reducedMotion = false;
  const three = {
    ...one,
    image_url: "https://api.example.invalid/three",
    destination_url: "https://example.invalid/three",
    tracking_id: "3".repeat(64),
  };
  const opacities = () =>
    nodes(hooks.tree)
      .filter((node) => node.type === "Track")
      .map((node) => flattenStyle(node.props.style).opacity.value);
  const visibleLayer = before.indexOf(0);
  slides = [three];
  const swapping = hooks.render();
  assert.equal(imageUrls(swapping)[visibleLayer], showing[visibleLayer], "No empty frame");
  assert.equal(imageUrls(swapping)[1 - visibleLayer], three.image_url);
  assert.deepEqual(offsets(swapping), [0, 0], "Both lie in the same place");
  assert.equal(opacities()[visibleLayer], 1);
  assert.equal(opacities()[1 - visibleLayer], 0);
  assert.equal(link(swapping).props.disabled, true, "A tap never opens the ad that is leaving");
  assert.equal(timers.size, 0);
  nodes(swapping).filter((node) => node.type === "Image")[1 - visibleLayer].props.onLoad();
  hooks.render();
  assert.equal(crossfade.length, 2);
  finishCrossfade();
  hooks.render();
  assert.deepEqual(imageUrls(hooks.tree), [three.image_url], "The old picture is gone");
  assert.equal(link(hooks.tree).props.disabled, false);
  assert.equal(timers.size, 1, "The new ad starts its own visible second");
  reducedMotion = true;
  crossfade = [];
  slides = [one, two];
  hooks.render();
  const swapImages = nodes(hooks.tree).filter((node) => node.type === "Image");
  swapImages.find((node) => node.props.source.uri === one.image_url)!.props.onLoad();
  const last = nodes(hooks.render()).filter((node) => node.type === "Image");
  assert.equal(crossfade.length, 0, "Reduced motion changes the picture without a fade");
  assert.ok(!imageUrls(hooks.tree).includes(three.image_url));
  last.find((node) => node.props.source.uri === two.image_url)!.props.onLoad();
  hooks.render();
  assert.equal(intervals.size, 1);
  const size = () => {
    const root = hooks.render();
    return [
      flattenStyle(frame(root).props.style).aspectRatio,
      nodes(root).some((node) => /disclosure|header-spacer/.test(node.props.testID ?? "")),
    ];
  };
  const whole = size();
  last.find((node) => node.props.source.uri === two.image_url)!.props.onError();
  assert.deepEqual(size(), whole, "One failed picture never changes the height");
  assert.deepEqual(imageUrls(hooks.tree), [one.image_url]);
  assert.equal(intervals.size, 0, "And the other one stands still");
  pictures.api.pictureDrawn(two.image_url);
  hooks.render();
  assert.ok(imageUrls(hooks.tree).includes(two.image_url), "It is back when it can be drawn");

  // The replacement never arrives: the old picture doesn't stay for it.
  slides = [{ ...three, image_url: "https://api.example.invalid/four" }];
  hooks.render();
  assert.ok(imageUrls(hooks.tree).includes(one.image_url));
  assert.equal(limits.size, 1);
  [...limits][0]();
  assert.equal(pictures.api.canStand(slides), false, "The slot must hide this picture");
  assert.equal(size()[0], slides[0].aspect_ratio, "Until then the frame keeps its height");
  assert.equal(link(hooks.tree).props.disabled, true);
  assert.equal(limits.size, 0);
  assert.equal(timers.size, 0);
  assert.equal(checkVisibility.current, null);
  assert.equal(intervals.size, 0);
  hooks.unmount();
  language.setLocale("en");
}

async function main() {
  assert.equal(SUPPORT_SMS_E164, "+93781696644");
  assert.equal(
    SUPPORT_SMS_E164,
    SUPPORT_WHATSAPP_E164,
    "SMS uses the same verified public support recipient",
  );
  const untouched = fixture();
  assert.equal(untouched.imports, 0);
  assert.deepEqual(untouched.probes, [], "Importing support never resolves new native SMS code");

  for (const options of [
    { nativeMissing: true },
    { probeThrows: true },
    { importThrows: true },
    { available: false },
  ]) {
    const f = fixture(options);
    assert.equal(await f.api.openSupportSms("Synthetic support summary"), "unavailable");
    assert.equal(f.composers.length, 0);
    assert.equal(f.urls.length, 0, "Unavailable SMS never falls back to WhatsApp or a browser");
    if (options.nativeMissing || options.probeThrows) assert.equal(f.imports, 0);
  }

  const text = "Kaata diagnostic test\nVersion 2.2.4; errors=0";
  for (const result of ["unknown", "sent", "cancelled"] as const) {
    const f = fixture({ result });
    assert.equal(
      await f.api.openSupportSms(text),
      result === "cancelled" ? "cancelled" : "opened",
      "A composer outcome is never reported as delivery",
    );
    assert.deepEqual(f.probes, ["ExpoSMS"]);
    assert.equal(f.availabilityCalls, 1);
    assert.deepEqual(
      f.composers,
      [[[SUPPORT_SMS_E164], text]],
      "Only the OS composer receives the exact body and the existing support recipient, with no attachments",
    );
    assert.deepEqual(f.urls, []);
  }
  for (const options of [{ availabilityError: true }, { composerError: true }]) {
    const f = fixture(options);
    assert.equal(await f.api.openSupportSms(text), "failed");
    assert.equal(f.urls.length, 0);
  }

  const canceled = fixture();
  assert.equal(await canceled.api.openSupportSms(text, () => false), "cancelled");
  assert.deepEqual(canceled.probes, []);
  assert.equal(canceled.imports, 0);
  assert.equal(canceled.availabilityCalls, 0);
  let active = true;
  const loading = fixture();
  const loadingResult = loading.api.openSupportSms(text, () => active);
  active = false;
  assert.equal(await loadingResult, "cancelled");
  assert.equal(
    loading.availabilityCalls,
    0,
    "Leaving during lazy module loading prevents availability work and handoff",
  );

  const available = deferred<boolean>();
  const delayed = fixture({ availabilityGate: available.promise });
  active = true;
  const delayedResult = delayed.api.openSupportSms(text, () => active);
  for (let i = 0; i < 10 && !delayed.availabilityCalls; i++) await Promise.resolve();
  assert.equal(delayed.availabilityCalls, 1);
  active = false;
  available.resolve(true);
  assert.equal(await delayedResult, "cancelled");
  assert.equal(
    delayed.composers.length,
    0,
    "A late availability response cannot open a composer after leaving",
  );
  const composed = deferred<{ result: "unknown" }>();
  const afterOpen = fixture({ composerGate: composed.promise });
  active = true;
  const afterOpenResult = afterOpen.api.openSupportSms(text, () => active);
  for (let i = 0; i < 15 && !afterOpen.composers.length; i++) await Promise.resolve();
  assert.equal(afterOpen.composers.length, 1);
  active = false;
  composed.resolve({ result: "unknown" });
  assert.equal(
    await afterOpenResult,
    "cancelled",
    "A late composer outcome stays quiet after the screen leaves",
  );

  const direct = fixture();
  assert.equal(await direct.api.openSupportWhatsApp(text), "app");
  assert.equal(new URL(direct.urls[0]).searchParams.get("phone"), SUPPORT_WHATSAPP_E164.slice(1));
  assert.equal(new URL(direct.urls[0]).searchParams.get("text"), text);
  const fallback = fixture({
    openUrl: async (_url, count) => {
      if (count === 1) throw new Error("Synthetic absent WhatsApp");
    },
  });
  assert.equal(await fallback.api.openSupportWhatsApp(text), "web");
  assert.equal(new URL(fallback.urls[1]).pathname, "/" + SUPPORT_WHATSAPP_E164.slice(1));
  assert.equal(new URL(fallback.urls[1]).searchParams.get("text"), text);
  const noWhatsApp = fixture({
    openUrl: async () => {
      throw new Error("Synthetic unavailable browser");
    },
  });
  assert.equal(await noWhatsApp.api.openSupportWhatsApp(text), "failed");
  const inactiveWhatsApp = fixture();
  assert.equal(await inactiveWhatsApp.api.openSupportWhatsApp(text, () => false), "failed");
  assert.deepEqual(inactiveWhatsApp.urls, []);
  active = true;
  const departedWhatsApp = fixture({
    openUrl: async () => {
      active = false;
      throw new Error("Synthetic late failure");
    },
  });
  assert.equal(await departedWhatsApp.api.openSupportWhatsApp(text, () => active), "failed");
  assert.equal(
    departedWhatsApp.urls.length,
    1,
    "Leaving after an app-link failure prevents the browser fallback",
  );

  for (const locale of ["en", "fa", "ps"] as const) {
    const banner = sponsorButtonFixture({ locale });
    assert.equal(banner.tree.props.testID, "home-sponsor-button");
    const icon = nodes(banner.tree).find((node) => node.props.name === "megaphone-outline")!;
    assert.deepEqual(icon.props.style?.transform, locale === "en" ? undefined : [{ scaleX: -1 }]);
    const label = nodes(banner.tree).find((node) => node.type === "Text")!;
    assert.equal(label.props.children, language.t("sponsorBanner.promote"));
    assert.equal(label.props.numberOfLines, 1, "The promotion uses one line");
    const style = flattenStyle(banner.tree.props.style({ pressed: false }));
    assert.equal(style.minHeight, 44);
    assert.equal(style.backgroundColor, "#000000", "The promotion is black");
    assert.equal(banner.tree.props.accessibilityRole, "button");
    await banner.tree.props.onPress();
    assert.deepEqual(banner.routes, ["/promote"]);
    assert.deepEqual(banner.toasts, []);
  }

  const duplicate = sponsorButtonFixture();
  await duplicate.tree.props.onPress();
  await duplicate.tree.props.onPress();
  assert.equal(duplicate.routes.length, 1, "Repeated taps cannot open duplicate proposal forms");
  duplicate.blur();
  duplicate.focus();
  await duplicate.tree.props.onPress();
  assert.equal(duplicate.routes.length, 2, "Returning to Home restores the promotion action");

  let rejectNavigation = true;
  const failure = sponsorButtonFixture({
    push: () => {
      if (rejectNavigation) throw new Error("Synthetic navigation failure");
    },
  });
  await failure.tree.props.onPress();
  assert.deepEqual(failure.toasts, [[language.t("sponsorBanner.openFailed"), "error"]]);
  rejectNavigation = false;
  await failure.tree.props.onPress();
  assert.equal(failure.routes.length, 2, "A failed navigation can be retried");
  const blurred = sponsorButtonFixture();
  blurred.blur();
  await blurred.tree.props.onPress();
  assert.deepEqual(blurred.routes, [], "A departed Home screen cannot navigate");

  assert.equal(sponsorButtonFixture({ enabled: false }).tree, null);
  const movingButton = sponsorButtonFixture({ canPress: () => false });
  await movingButton.tree.props.onPress();
  assert.deepEqual(movingButton.routes, [], "No navigation during a change in layout");
  const coveredButton = sponsorButtonFixture({ interactive: false });
  assert.equal(coveredButton.tree.props.disabled, true);
  await coveredButton.tree.props.onPress();
  assert.deepEqual(coveredButton.routes, []);
  const custom = sponsorButtonFixture({ label: "Advertise with Kaata" });
  assert.equal(custom.tree.props.accessibilityLabel, "Advertise with Kaata");
  assert.equal(
    nodes(custom.tree).find((node) => node.type === "Text")?.props.children,
    "Advertise with Kaata",
  );
  await sponsorPlacementChecks();
  await sponsorAnimationCacheChecks();
  await sponsorCarouselChecks();
  console.log(
    "PASS support transports and independent promotion button: SMS outcomes, guarded WhatsApp support, EN/FA/PS defaults, label override, visibility, duplicate navigation and retry/focus guards",
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
