// Exercise playback, lock, retry and destination handling with synthetic
// native events. No media, website or WhatsApp request leaves this fixture.
import assert from "node:assert/strict";
import { compileUI, deferred, jsx, nodes, uiHooks } from "./ui-fixture";

const language = compileUI("../i18n", {
  "expo-localization": { getLocales: () => [{ languageCode: "en" }] },
  "./db": { getAppMeta: async () => null },
}) as typeof import("../i18n");
const clip = "https://api.example.invalid/v1/sponsor-videos/" + "b".repeat(64) + ".mp4";
const tracking = "a".repeat(64);
const chat = "https://wa.me/93700000000?text=Hello%20there";

function fixture(destination: string, hideAdIndicator = false) {
  const hooks = uiHooks();
  const events: string[] = [];
  const links: string[] = [];
  const listeners = new Map<string, (event: unknown) => void>();
  const addListener = (key: string, handler: (event: unknown) => void) => {
    listeners.set(key, handler);
    return { remove: () => listeners.delete(key) };
  };
  const state = { approved: true, blocked: false, closed: false, failLink: false, plays: 0, pauses: 0 };
  const app = { currentState: "active", addEventListener: addListener };
  const reload = deferred<void>();
  const player = {
    status: "loading",
    muted: true,
    staysActiveInBackground: true,
    play: () => state.plays++,
    pause: () => state.pauses++,
    addListener,
    replaceAsync(url: string) {
      assert.equal(url, clip);
      return reload.promise;
    },
  };
  const { SponsorVideoPlayer } = compileUI("../../components/SponsorVideoPlayer", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "expo-video": {
      VideoView: "VideoView",
      useVideoPlayer(url: string, setup: (value: typeof player) => void) {
        assert.equal(url, clip);
        return hooks.react.useMemo(() => {
          setup(player);
          return player;
        }, [url]);
      },
    },
    "react-native": {
      ActivityIndicator: "Loading",
      AppState: app,
      Linking: {
        openURL: async (url: string) => {
          if (state.failLink) throw new Error("Unavailable");
          links.push(url);
        },
      },
      Pressable: "Pressable",
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      View: "View",
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../lib/app-lock-privacy": {
      getAppLockPrivacy: () => state.blocked,
      useAppLockPrivacy: () => state.blocked,
    },
    "../lib/colors": require("../colors"),
    "../lib/direction": compileUI("../direction", {
      react: hooks.react,
      "./i18n": language,
      "./bidi": require("../bidi"),
    }),
    "../lib/i18n": language,
    "../lib/reduced-motion": { useReducedMotion: () => true },
    "../lib/sponsor-analytics": {
      recordSponsorEvent: (id: string, kind: string) => {
        assert.equal(id, tracking);
        events.push(kind);
      },
    },
    "../lib/tokens": { space: {}, radius: {}, typography: {}, TOUCH_MIN: 44 },
    "./ProtectedModal": { ProtectedModal: "ProtectedModal" },
  });
  hooks.render(() =>
    SponsorVideoPlayer({
      slide: {
        video_url: clip,
        destination_url: destination,
        tracking_id: tracking,
        hide_ad_indicator: hideAdIndicator,
      },
      isApproved: () => state.approved,
      onClose: () => (state.closed = true),
    }),
  );
  const node = (id: string) =>
    nodes(hooks.render()).find((item) => item.props.testID === "sponsor-video-" + id)!.props;
  const emit = (key: string, event?: unknown) => listeners.get(key)!(event);
  return { hooks, node, emit, app, state, events, player, links, reload, listeners };
}

async function main() {
  const f = fixture(chat);
  assert.equal(f.node("player").animationType, "none");
  assert.equal(f.node("view").nativeControls, true);
  assert.equal(f.node("view").fullscreenOptions.enable, false);
  assert.equal(f.player.staysActiveInBackground, false);
  assert.equal(f.player.muted, false);
  assert.equal(f.state.plays, 1);
  f.emit("playToEnd");
  assert.deepEqual(f.events, [], "Buffering or a stale end signal does not count as a view");
  f.emit("playingChange", { isPlaying: true });
  f.node("mute").onPress();
  assert.equal(f.player.muted, true);
  f.emit("mutedChange", { muted: true });
  assert.equal(f.node("mute").accessibilityLabel, language.t("sponsorBanner.unmute"));
  f.emit("playToEnd");
  f.emit("playingChange", { isPlaying: true });
  f.emit("playToEnd");
  assert.deepEqual(f.events, ["video_play", "video_complete"], "Replay counts once per opening");
  for (const locale of ["en", "fa", "ps"] as const) {
    language.setLocale(locale);
    const icon = nodes(f.hooks.render()).find((item) => item.props.name === "megaphone-outline")!;
    assert.deepEqual(icon.props.style?.transform, locale === "en" ? undefined : [{ scaleX: -1 }]);
    assert.equal(f.node("link").accessibilityLabel, language.t("sponsorBanner.chat"));
  }
  f.state.failLink = true;
  await f.node("link").onPress();
  assert.equal(f.events.length, 2);
  assert.ok(nodes(f.hooks.render()).some((item) => item.props.accessibilityRole === "alert"));
  f.state.failLink = false;
  await Promise.all([f.node("link").onPress(), f.node("link").onPress()]);
  assert.deepEqual(f.links, [chat], "Pass through the original WhatsApp text only once");
  assert.deepEqual(f.events, ["video_play", "video_complete", "click"]);
  assert.equal(f.state.pauses, 2, "Pause for each destination launch");
  f.node("player").onRequestClose();
  assert.equal(f.state.closed, true);
  f.hooks.unmount();
  assert.equal(f.listeners.size, 0);

  const g = fixture("https://wa.me.example.invalid/offer");
  g.emit("statusChange", { status: "error" });
  assert.equal(g.node("link").accessibilityLabel, language.t("sponsorBanner.visit"));
  const pending = g.node("retry").onPress();
  g.app.currentState = "background";
  g.emit("change", g.app.currentState);
  g.app.currentState = "active";
  g.emit("change", g.app.currentState);
  g.reload.resolve();
  await pending;
  assert.equal(g.state.plays, 1, "Returning to the app does not restart a pending retry");
  g.emit("statusChange", { status: "error" });
  await g.node("retry").onPress();
  assert.equal(g.state.plays, 2);
  g.state.blocked = true;
  const pauses = g.state.pauses;
  g.hooks.render();
  assert.ok(g.state.pauses > pauses, "An app lock pauses playback");
  g.emit("playingChange", { isPlaying: true });
  await g.node("link").onPress();
  assert.deepEqual(g.links, []);
  assert.deepEqual(g.events, []);
  g.node("close").onPress();
  assert.equal(g.state.closed, true);
  g.hooks.unmount();

  const stale = fixture(chat);
  stale.emit("statusChange", { status: "error" });
  const retry = stale.node("retry").onPress();
  stale.state.approved = false;
  stale.emit("playingChange", { isPlaying: true });
  stale.emit("playToEnd");
  await stale.node("link").onPress();
  stale.reload.resolve();
  await retry;
  assert.deepEqual([stale.state.plays, stale.events, stale.links], [1, [], []]);
  stale.hooks.unmount();

  const promo = fixture("https://kaata.af/gold", true);
  const promoNodes = nodes(promo.hooks.render());
  assert.ok(!promoNodes.some((item) => item.props.name === "megaphone-outline"));
  assert.ok(
    !promoNodes.some(
      (item) => item.type === "Text" && item.props.children === language.t("sponsorBanner.sponsored"),
    ),
  );
  assert.equal(promo.node("view").nativeControls, true);
  promo.node("mute").onPress();
  assert.equal(promo.player.muted, true);
  promo.emit("playingChange", { isPlaying: true });
  promo.emit("playToEnd");
  await promo.node("link").onPress();
  assert.deepEqual(promo.events, ["video_play", "video_complete", "click"]);
  promo.node("close").onPress();
  assert.equal(promo.state.closed, true);
  promo.hooks.unmount();
  console.log("PASS sponsor video playback, privacy, retry, destination links and analytics");
}

void main();
