import assert from "node:assert/strict";
import { SHEET_BLUR_METHOD } from "../blur";
import { colors } from "../colors";
import type { KaataUse } from "../kaata-use";
import { compileUI, flattenStyle, jsx, nodes, uiHooks } from "./ui-fixture";

/** The photo on top, or the letter or icon that stands there alone. */
const front = (avatar: any) =>
  avatar.type === "View"
    ? nodes(avatar)
        .filter(({ type }) => type === "Image")
        .at(-1)!
    : avatar;

const { tIn } = compileUI("../i18n", {
  "expo-localization": { getLocales: () => [] },
  "./db": {},
});
const tabs = ["home", "transactions", "inventory", "dashboard", "profile"] as const;
type Tab = (typeof tabs)[number] | "hawala";
const labels = {
  en: ["Home", "Daybook", "Inventory · Kaata Gold", "Dashboard", "Profile"],
  fa: ["خانه", "روزنامچه", "موجودی · کاتا گولد", "داشبورد", "پروفایل"],
  ps: ["کور", "ورځنی دفتر", "توکي · کاټه ګولډ", "ډشبورډ", "پروفایل"],
};
const notificationLabels = { en: "Notifications", fa: "اعلان‌ها", ps: "خبرتیاوې" };
const searchLabels = { en: "Search", fa: "جستجو", ps: "لټون" };
const icons = {
  transactions: "wallet",
  inventory: "cube",
  dashboard: "stats-chart",
};

const bookIcon = compileUI("../../components/KaataBookIcon", {
  "react/jsx-runtime": { jsx, jsxs: jsx },
  "react-native-svg": { __esModule: true, default: "Svg", Path: "Path" },
  "../lib/colors": { colors },
});
const book = bookIcon.KaataBookIcon();
assert.equal(book.props.accessible, false, "The Home tab supplies the accessible label");
assert.equal(book.props.children.props.transform, "rotate(-90 960 960)");
assert.equal(book.props.children.props.fill, colors.actionPrimary);

const svg = {
  __esModule: true,
  default: "Svg",
  Path: "Path",
  Circle: "Circle",
  Defs: "Defs",
  LinearGradient: "LinearGradient",
  Stop: "Stop",
};
const ring = compileUI("../../components/ProfileGoldRing", {
  "react/jsx-runtime": { jsx, jsxs: jsx },
  "react-native": { View: "View", StyleSheet: { create: (value: object) => value } },
  "react-native-svg": svg,
  "../lib/colors": { colors },
});
const goldIcons = compileUI("../../components/GoldTabIcon", {
  "react/jsx-runtime": { jsx, jsxs: jsx },
  "react-native-svg": svg,
  "./KaataBookIcon": bookIcon,
});
for (const tab of [...tabs, "hawala"]) {
  for (const color of [colors.textInverted, colors.textEmphasis]) {
    const path = goldIcons.GoldTabIcon({ tab, color }).props.children;
    assert.equal(path.type, "Path");
    assert.equal(tab === "home" ? path.props.fill : path.props.stroke, color);
  }
}
const rim = nodes(ring.ProfileGoldRing({ size: 32 })).find((n) => n.type === "Svg")!;
const [gradient, circle] = rim.props.children;
const definition = gradient.type(gradient.props).props.children;
assert.equal(definition.props.children.length, 5);
assert.equal(circle.props.stroke, `url(#${definition.props.id})`);

function fixture({
  locale = "en" as keyof typeof labels,
  os = "ios",
  version = 26,
  api = true,
  liquid = true,
} = {}) {
  const hooks = uiHooks();
  const rtl = locale !== "en";
  const preferences = { reducedMotion: false, opaque: false };
  const window = { width: 390 };
  const animations = { started: 0, stopped: 0, resizes: 0 };
  let evaluatingStyle = false;
  const queued: (() => void)[] = [];
  const selected: Tab[] = [];
  const avatarHooks = uiHooks();
  const retries = new Set<() => void>();
  const profilePhoto = compileUI(
    "../profile-photo",
    {
      react: avatarHooks.react,
      "@noble/hashes/sha256": require("@noble/hashes/sha256"),
      "@noble/hashes/utils": require("@noble/hashes/utils"),
    },
    {
      setTimeout: (retry: () => void) => {
        retries.add(retry);
        return retry;
      },
      clearTimeout: (retry: () => void) => retries.delete(retry),
    },
  );
  const profile = compileUI("../../components/HomeProfileButton", {
    react: avatarHooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": {
      Image: "Image",
      Pressable: "Pressable",
      StyleSheet: { create: (value: unknown) => value },
      View: "View",
    },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "../lib/colors": { colors },
    "../lib/profile-photo": profilePhoto,
    "./InitialAvatar": { InitialAvatar: "Avatar" },
    "./ProfileGoldRing": { ...ring, ProfileGoldRing: "ProfileGoldRing" },
    "./GoldTabIcon": goldIcons,
  });
  const { HomeTabBar, HomeNotificationButton, homeTabClearance, homeTabCopy, useHomeTabMotion } =
    compileUI("../../components/HomeTabBar", {
      "./HomeProfileButton": profile,
      "./KaataBookIcon": bookIcon,
      "./GoldTabIcon": goldIcons,
      "react-native-gesture-handler": {
        GestureDetector: "Detector",
        usePanGesture: (config: object) => config,
      },
      "react-native-worklets": {
        scheduleOnRN: (fn: (slot: number) => void, slot: number) => queued.push(() => fn(slot)),
      },
      "react-native-reanimated": {
        __esModule: true,
        default: { View: "AnimatedView" },
        useSharedValue: (value: unknown) => hooks.react.useRef({ value }).current,
        useAnimatedStyle: (read: () => any) => ({
          get transform() {
            evaluatingStyle = true;
            const transform = read().transform;
            evaluatingStyle = false;
            return transform;
          },
        }),
        withSpring: (target: number) => {
          if (evaluatingStyle) animations.resizes++;
          else animations.started++;
          return target;
        },
        cancelAnimation: () => animations.stopped++,
      },
      react: { ...hooks.react, useLayoutEffect: hooks.react.useEffect },
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "@expo/vector-icons": { Ionicons: "Icon" },
      "expo-blur": { BlurView: "Blur" },
      "expo-glass-effect": {
        GlassView: "Glass",
        isGlassEffectAPIAvailable: () => api,
        isLiquidGlassAvailable: () => liquid,
      },
      "react-native": {
        View: "View",
        Text: "Text",
        useWindowDimensions: () => window,
        Pressable: "Pressable",
        Platform: { OS: os, Version: version },
        StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 },
      },
      "../lib/blur": { SHEET_BLUR_METHOD },
      "../lib/colors": { colors },
      "../lib/fonts": compileUI("../fonts", {
        "react-native": { Platform: { OS: os } },
        "@expo-google-fonts/inter": {},
        "@expo-google-fonts/jetbrains-mono": {},
        "@expo-google-fonts/vazirmatn": {},
      }),
      "../lib/direction": {
        rowDir: (r: boolean) => ({ flexDirection: r ? "row-reverse" : "row" }),
        useIsRTL: () => rtl,
      },
      "../lib/i18n": { getLocale: () => locale, tIn },
      "../lib/hawala-copy": require("../hawala-copy"),
      "../lib/inventory-copy": require("../inventory-copy"),
      "../lib/pro-copy": compileUI("../pro-copy", { "./i18n": { getLocale: () => locale } }),
      "../lib/tokens": compileUI("../tokens", {
        "./fonts": { fonts: {}, monoLineHeight: Number, sansLineHeight: Number },
      }),
      "./SheetBackdrop": {
        useSheetMotionPreference: () => preferences.reducedMotion,
        useSheetTransparencyPreference: () => preferences.opaque,
      },
    });
  const props = {
    motion: undefined as ReturnType<typeof useHomeTabMotion>,
    active: "home" as Tab,
    useCase: "inventory" as KaataUse,
    scope: 1,
    onSelect: (tab: Tab) => {
      selected.push(tab);
      props.active = tab;
    },
    showDashboard: true,
    showTransactions: true,
    transactionsPending: false,
    picture: null as string | null,
    gravatar: null as string | null,
    profileName: null as string | null,
    profileGold: false,
    bottomInset: 28,
    blurTarget: { current: null as object | null },
  };
  const render = () =>
    hooks.render(() => {
      props.motion = useHomeTabMotion();
      return HomeTabBar(props);
    });
  const all = () => nodes(hooks.tree);
  const items = () =>
    all()
      .filter((n) => n.props.accessibilityRole === "tab")
      .map((n) =>
        n.type === profile.HomeProfileButton ? avatarHooks.render(() => n.type(n.props)) : n,
      );
  const rail = () => all().find((n) => n.props.onLayout)!;
  const layout = (width: number) => {
    window.width = width;
    const dock = flattenStyle(render().props.style);
    const pill = flattenStyle(all().find((n) => n.props.testID === "home-tab-pill")!.props.style);
    const railWidth =
      Math.min(pill.maxWidth, width - 2 * dock.paddingHorizontal) -
      2 * (pill.paddingHorizontal ?? pill.padding);
    assert.ok(railWidth >= items().length * 44, "all tabs fit across " + width + "pt");
    assert.ok(pill.height - 2 * pill.padding >= 44);
    rail().props.onLayout({ nativeEvent: { layout: { width: railWidth } } });
    render();
    return railWidth;
  };
  const material = () => {
    const child = nodes(render()).find((n) => typeof n.type === "function")!;
    const view = child.type(child.props);
    assert.equal(view.props.pointerEvents, "none");
    return view;
  };
  const expectSolid = () => {
    const view = material();
    assert.equal(view.type, "View");
    assert.equal(flattenStyle(view.props.style).backgroundColor, colors.bgDefault);
  };
  return {
    props,
    retryPhotos: profilePhoto.retryFailedProfilePhotos,
    photoKnown: (url: string): boolean =>
      (avatarHooks.render(() => profilePhoto.useProfilePhoto(null, url)) as any).loaded,
    retries,
    HomeNotificationButton,
    homeTabCopy,
    render,
    all,
    items,
    selected,
    pan: () => all().find((n) => n.type === "Detector")!.props.gesture,
    flush: () => queued.splice(0).forEach((run) => run()),
    position: () =>
      flattenStyle(all().find((n) => n.props.testID === "home-tab-selection")!.props.style)
        .transform[0].translateX,
    rail,
    layout,
    material,
    expectSolid,
    preferences,
    animations,
    homeTabClearance,
    unmount: () => {
      avatarHooks.unmount();
      hooks.unmount();
    },
  };
}

for (const locale of ["en", "fa", "ps"] as const) {
  const f = fixture({ locale });
  const rtl = locale !== "en";
  const tree = f.render();
  assert.equal(f.homeTabCopy[locale].search, searchLabels[locale]);
  assert.ok(!("add" in f.homeTabCopy[locale]));
  assert.equal(tree.props.accessibilityRole, "tablist");
  assert.equal(flattenStyle(tree.props.style).height, 88);
  assert.equal(f.homeTabClearance(28), 88);
  assert.equal(f.homeTabClearance(0), 74);
  assert.equal(
    flattenStyle(f.all().find((n) => n.props.testID === "home-tab-pill")!.props.style).height,
    60,
  );
  assert.equal(flattenStyle(f.rail().props.style).flexDirection, rtl ? "row-reverse" : "row");
  const indicator = () => f.all().find((n) => n.props.testID === "home-tab-selection");
  assert.equal(indicator(), undefined);
  assert.ok(flattenStyle(f.items()[0].props.style({ pressed: false })).backgroundColor);
  let railWidth = f.layout(320);
  const expectSelection = (index: number) => {
    const width = railWidth;
    const itemWidth = width / f.items().length;
    const selected = indicator()!;
    const style = flattenStyle(selected.props.style);
    assert.equal(selected.props.pointerEvents, "none");
    assert.ok(style.width <= itemWidth && style.width >= 36);
    const center = style.left + style.transform[0].translateX + style.width / 2;
    const expected = (index + 0.5) * itemWidth;
    assert.ok(
      Math.abs(center - (rtl ? width - expected : expected)) < 0.01,
      "highlight centers on active tab",
    );
  };
  expectSelection(0);
  for (const [showDashboard, showTransactions] of [
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ]) {
    const before = f.animations.started;
    f.props.showDashboard = showDashboard;
    f.props.showTransactions = showTransactions;
    railWidth = f.layout(320);
    assert.equal(f.animations.started, before, "Changing the number of tabs snaps the highlight");
    const keys = tabs.filter(
      (key) =>
        (showDashboard || (key !== "dashboard" && key !== "inventory")) &&
        (showTransactions || key !== "transactions"),
    );
    assert.deepEqual(
      f.items().map((n) => n.props.testID),
      keys.map((key) => "home-tab-" + key),
    );
    if (!showTransactions || !showDashboard) expectSelection(keys.length - 1); // Profile remains at the outer edge.
    for (const [index, key] of keys.entries()) {
      f.items()[index].props.onPress();
      f.render();
      assert.equal(f.props.active, key);
      expectSelection(index);
      for (const [i, item] of f.items().entries()) {
        const tab = keys[i];
        const original = tabs.indexOf(tab);
        assert.equal(item.type, "Pressable");
        assert.equal(item.props.accessibilityLabel, labels[locale][original]);
        assert.equal(item.props["aria-selected"], i === index);
        if (tab === "home") {
          assert.equal(item.props.children.type, bookIcon.KaataBookIcon);
        } else if (tab === "profile") {
          assert.equal(item.props.children.props.name, "person-circle-outline");
        } else {
          assert.equal(item.props.children.type, "Icon");
          assert.equal(
            item.props.children.props.color,
            tab === "inventory" ? "#946B0C" : colors.actionPrimary,
          );
          assert.equal(
            item.props.children.props.name,
            icons[tab] + (i === index ? "" : "-outline"),
          );
        }
        assert.ok(flattenStyle(item.props.style({ pressed: false })).minWidth >= 44);
      }
    }
  }
  railWidth = f.layout(360);
  expectSelection(f.items().length - 1);
  const { started } = f.animations;
  assert.ok(started > 1, "Normal tab switches animate");
  f.preferences.reducedMotion = true;
  f.items()[1].props.onPress();
  f.render();
  expectSelection(1);
  assert.equal(f.animations.started, started, "Reduce Motion moves the selection immediately");
  f.unmount();
  assert.equal(f.animations.stopped, 1, "An unmounted dock stops its animation");
}

{
  const f = fixture();
  const render = (
    profileName: string | null = null,
    picture: string | null = null,
    gravatar: string | null = null,
  ) => {
    Object.assign(f.props, { profileName, picture, gravatar });
    f.render();
    const { props } = f.items().at(-1)!;
    assert.equal(props.testID, "home-tab-profile");
    assert.equal(props.accessibilityRole, "tab");
    assert.equal(props.accessibilityLabel, "Profile");
    return front(props.children);
  };
  assert.equal(render().props.name, "person-circle-outline");
  assert.equal(render("   ", null).props.size, 32);
  const fallback = render(" samira", "http://example.test/self.png");
  assert.equal(fallback.type, "Avatar", "Untrusted URLs fall back to the profile initial");
  assert.equal(fallback.props.label, "S");
  assert.equal(fallback.props.size, 32);
  const url = "https://example.test/self.png";
  const photo = render(" سمیرا", url);
  assert.equal(photo.type, "Image");
  assert.equal(photo.props.source.uri, url);
  assert.equal(photo.props.accessible, false);
  assert.equal(photo.props.style.width, 32);
  assert.equal(photo.props.style.height, 32);
  assert.equal(photo.props.style.borderRadius, 16);
  // A photo Home has drawn is known to the profile page before it opens.
  assert.equal(f.photoKnown(url), false);
  photo.props.onLoad();
  assert.equal(f.photoKnown(url), true);
  photo.props.onError();
  assert.equal(render(" سمیرا", url).props.label, "س");
  assert.equal(render(null, url).props.name, "person-circle-outline");
  const updated = "https://lh3.googleusercontent.com/a/example=s96-c";
  assert.equal(render("زیبا", updated).props.source.uri, updated);
  const gravatar = "https://gravatar.com/avatar/" + "a".repeat(64);
  const preferred = render("زیبا", updated, gravatar);
  assert.equal(preferred.props.source.uri, updated, "The dock prefers the account photo");
  assert.equal(preferred.props.source.cache, "force-cache");
  preferred.props.onError();
  const backup = render("زیبا", updated, gravatar);
  assert.equal(backup.props.source.uri, gravatar, "Gravatar fills in for a failed account photo");
  backup.props.onError();
  assert.equal(render("زیبا", updated, gravatar).props.label, "ز");
  assert.equal(f.retries.size, 1);
  [...f.retries][0]();
  const onlineRetry = render("زیبا", updated, gravatar);
  assert.equal(onlineRetry.props.source.cache, "reload");
  const layers = () =>
    nodes(f.items().at(-1)!.props.children)
      .map(({ type }) => type)
      .filter((type) => type !== "View");
  assert.deepEqual(
    layers(),
    ["Avatar", "Image"],
    "The letter stays while the photo is tried again",
  );
  onlineRetry.props.onError();
  const other = render("زیبا", updated, gravatar);
  assert.equal(other.props.source.uri, gravatar);
  other.props.onLoad();
  assert.equal(f.retries.size, 0, "A broken provider cannot cause a retry loop");
  f.retryPhotos();
  const retried = render("زیبا", updated, gravatar);
  assert.equal(retried.props.source.uri, updated);
  assert.equal(retried.props.source.cache, "reload", "Reconnect bypasses a cached failure");
  assert.deepEqual(layers(), ["Image", "Image"], "And so does the other photo");
  retried.props.onLoad();
  render("زیبا", updated, gravatar);
  assert.deepEqual(layers(), ["Image"]);
  // Most people have no Gravatar: asking again must not blank their letter.
  const none = "https://gravatar.com/avatar/" + "b".repeat(64);
  render("زیبا", null, none).props.onError();
  assert.equal(render("زیبا", null, none).props.label, "ز");
  f.retryPhotos();
  assert.equal(render("زیبا", null, none).props.source.uri, none);
  assert.deepEqual(layers(), ["Avatar", "Image"]);
  f.items().at(-1)!.props.onPress();
  assert.deepEqual(f.selected, ["profile"]);
  assert.equal(render(null, null).props.name, "person-circle-outline");
  f.unmount();
}

for (const profileGold of [false, true]) {
  for (const width of [240, 269, 320, 390]) {
    const f = fixture();
    f.props.profileGold = profileGold;
    const itemWidth = f.layout(width) / tabs.length;
    const pill = () => f.all().find((n) => n.props.testID === "home-tab-pill")!;
    const scale = () => flattenStyle(pill().props.style).transform[0].scale;
    const scroll = f.props.motion.dockScroll;
    const event = (y: number) => ({
      nativeEvent: {
        contentOffset: { y },
        contentSize: { height: 1400 },
        layoutMeasurement: { height: 600 },
      },
    });
    const small = Math.max(0.9, 44 / itemWidth);
    scroll.onScroll(event(160));
    assert.equal(scale(), 1, "Restoring scroll position keeps the bar expanded");
    scroll.onScrollBeginDrag(event(-50));
    scroll.onScroll(event(0));
    scroll.onScroll(event(9));
    scroll.onScroll(event(15));
    assert.equal(scale(), 1, "Ignore top bounce and small movements");
    scroll.onScroll(event(16));
    assert.equal(scale(), small, "Slow drags accumulate");
    assert.ok(itemWidth * scale() >= 44 && 50 * scale() >= 44);
    scroll.onScrollEndDrag(event(58));
    scroll.onScrollBeginDrag(event(800));
    scroll.onScroll(event(852));
    scroll.onScroll(event(797));
    assert.equal(scale(), small, "Bottom bounce does not reverse the animation");
    scroll.onScroll(event(795));
    assert.equal(scale(), 1);
    scroll.onScroll(event(750));
    scroll.onScrollEndDrag(event(774));
    assert.equal(scale(), small);
    pill().props.onTouchStart();
    scroll.onScroll(event(580));
    assert.equal(scale(), 1, "Touch reopens the bar even during momentum");
    f.preferences.reducedMotion = true;
    f.render();
    assert.equal(f.props.motion.dockScroll, scroll);
    const before = f.animations.resizes;
    scroll.onScrollBeginDrag(event(100));
    scroll.onScroll(event(130));
    assert.equal(scale(), small);
    f.items()[0].props.onPress();
    assert.equal(scale(), 1, "Pressing the active tab also expands it");
    scroll.onScrollEndDrag(event(250));
    assert.equal(scale(), 1);
    assert.equal(f.animations.resizes, before, "Respect Reduce Motion for both directions");
    scroll.onScrollBeginDrag(event(0));
    scroll.onScroll(event(80));
    f.props.active = "dashboard";
    f.render();
    assert.equal(scale(), 1, "A new page starts at full size");
    f.unmount();
  }
}

{
  const android = fixture({ os: "android" });
  for (const inset of [0, 24, 48]) {
    android.props.bottomInset = inset;
    assert.equal(android.homeTabClearance(inset), 60 + inset + 14);
    assert.equal(flattenStyle(android.render().props.style).height, 60 + inset + 14);
  }
  android.unmount();
}

const goldProfileLabels = {
  en: "Profile · Kaata Gold",
  fa: "پروفایل · کاتا گولد",
  ps: "پروفایل · کاټه ګولډ",
};
{
  const f = fixture();
  f.props.active = "dashboard";
  for (const width of [240, 390, 620]) {
    f.props.profileGold = false;
    const rail = f.layout(width);
    const position = f.position();
    f.props.profileGold = true;
    assert.equal(f.layout(width), rail, "Loading Gold keeps the dock's existing width");
    assert.equal(f.position(), position, "Loading Gold keeps the selected tab centered");
  }
  f.unmount();
}
for (const locale of ["en", "fa", "ps"] as const) {
  const f = fixture({ locale });
  f.props.profileGold = true;
  f.props.profileName = "سمیرا";
  f.props.picture = "https://example.test/self.png";
  f.props.gravatar = "https://gravatar.com/avatar/" + "a".repeat(64);
  const railWidth = f.layout(320);
  assert.equal(flattenStyle(f.material().props.style).backgroundColor, "#212121");
  f.items()
    .slice(0, -1)
    .forEach((item, index) => {
      assert.equal(item.props.children.type, goldIcons.GoldTabIcon);
      assert.equal(item.props.children.props.tab, tabs[index]);
      assert.equal(item.props.children.props.color, colors.textInverted);
    });
  const selection = f.all().find((node) => node.props.testID === "home-tab-selection")!;
  const strip = selection.props.children;
  const highlight = () => flattenStyle(selection.props.style);
  const icons = () => flattenStyle(strip.props.style);
  assert.equal(highlight().backgroundColor, colors.bgDefault);
  assert.equal(highlight().height, highlight().width);
  assert.equal(highlight().overflow, "hidden");
  assert.equal(selection.props.pointerEvents, "none");
  assert.equal(selection.props.importantForAccessibility, "no-hide-descendants");
  assert.equal(icons().width, railWidth);
  assert.equal(icons().flexDirection, locale === "en" ? "row" : "row-reverse");
  const glyphs = nodes(strip).filter((node) => node.type === goldIcons.GoldTabIcon);
  assert.deepEqual(
    glyphs.map((node) => node.props.tab),
    tabs.slice(0, -1),
  );
  assert.ok(glyphs.every((node) => node.props.color === colors.textEmphasis));
  const pan = f.pan();
  pan.onBegin();
  pan.onActivate({ x: 54, y: 25 });
  for (const x of [0, 54, 112, railWidth]) {
    pan.onUpdate({ x, y: 25 });
    assert.equal(
      highlight().left + f.position() + icons().left + icons().transform[0].translateX,
      0,
      "The dark icons stay aligned while the white circle slides across the bar",
    );
  }
  pan.onDeactivate({ x: 54, y: 25, canceled: true });
  pan.onFinalize();
  const avatar = (selected: boolean) => {
    f.render();
    const { props } = f.items().at(-1)!;
    assert.equal(props.accessibilityLabel, goldProfileLabels[locale]);
    assert.equal(props["aria-selected"], selected);
    assert.equal(props.children.type, "ProfileGoldRing");
    assert.equal(props.children.props.size, 32);
    return front(props.children.props.children);
  };
  const preferred = avatar(false);
  assert.equal(preferred.type, "Image");
  assert.equal(preferred.props.source.uri, f.props.picture);
  preferred.props.onError();
  const backup = avatar(false);
  assert.equal(backup.props.source.uri, f.props.gravatar);
  backup.props.onError();
  const initial = avatar(false);
  assert.equal(initial.type, "Avatar");
  assert.equal(initial.props.label, "س");
  assert.equal(initial.props.backgroundColor, colors.goldBlack);
  assert.equal(initial.props.color, colors.textInverted);
  f.items().at(-1)!.props.onPress();
  assert.deepEqual(f.selected, ["profile"]);
  f.props.profileName = null;
  assert.equal(avatar(true).type, goldIcons.GoldTabIcon);
  assert.equal(avatar(true).props.tab, "profile");
  assert.equal(avatar(true).props.color, colors.textInverted);
  f.props.profileGold = false;
  f.render();
  const { props } = f.items().at(-1)!;
  assert.equal(props.accessibilityLabel, labels[locale].at(-1));
  assert.equal(props["aria-selected"], true);
  assert.equal(props.children.type, "Icon", "Gold expiry removes the ring while selected");
  f.unmount();
}

for (const os of ["ios", "android"])
  for (const locale of ["en", "fa", "ps"] as const) {
    const f = fixture({ locale, os });
    let presses = 0;
    const bell = (count: number, disabled = false) =>
      f.HomeNotificationButton({
        count,
        disabled,
        onPress: () => presses++,
      });
    const rtl = locale !== "en";
    const label = notificationLabels[locale];
    const button = bell(0);
    assert.equal(button.props.testID, "home-notifications");
    assert.equal(button.props.accessibilityRole, "button");
    assert.equal(button.props.disabled, false);
    assert.equal(bell(2, true).props.disabled, true);
    assert.equal(bell(2, true).props.accessibilityState.disabled, true);
    const hit = flattenStyle(button.props.style({ pressed: false }));
    assert.equal(hit.width, 44);
    assert.equal(hit.height, 44);
    button.props.onPress();
    assert.equal(presses, 1);
    f.layout(320);
    assert.ok(!f.all().some((n) => n.props.testID === "home-notifications"));
    f.items().at(-1)!.props.onPress();
    f.render();
    const started = f.animations.started;
    for (const count of [1, 10, 99, 100, 153, 0, -1, Number.NaN]) {
      const current = bell(count);
      const badge = nodes(current).find((n) => n.props.testID === "home-notifications-badge");
      if (!(count > 0)) {
        assert.equal(badge, undefined);
        assert.equal(current.props.accessibilityLabel, label);
        continue;
      }
      assert.equal(current.props.accessibilityLabel, label + (rtl ? "، " : ", ") + count);
      assert.equal(
        nodes(current).find((n) => n.type === "Icon")!.props.name,
        "notifications-outline",
      );
      const badgeStyle = flattenStyle(badge!.props.style);
      assert.equal(badgeStyle[rtl ? "left" : "right"], 0);
      const text = badge!.props.children;
      assert.equal(text.props.numberOfLines, 1);
      assert.equal(text.props.allowFontScaling, false);
      assert.equal(text.props.accessible, false);
      assert.equal(text.props.children, count > 99 ? "99+" : count);
      const style = flattenStyle(text.props.style);
      assert.equal(style.fontFamily, "JetBrainsMono_600SemiBold");
      assert.equal(style.lineHeight, badgeStyle.height - 2 * badgeStyle.borderWidth);
      assert.equal(style.includeFontPadding, false);
      assert.equal(style.writingDirection, "ltr");
      assert.ok(
        3 * style.fontSize * 0.6 + 2 * (badgeStyle.paddingHorizontal + badgeStyle.borderWidth) <=
          44,
      );
    }
    for (const width of [240, 269, 270, 320, 360, 390, 620]) {
      for (const showDashboard of [true, false])
        for (const showTransactions of [true, false]) {
          Object.assign(f.props, { showDashboard, showTransactions });
          const rail = f.layout(width);
          const selection = flattenStyle(
            f.all().find((n) => n.props.testID === "home-tab-selection")!.props.style,
          );
          const center = selection.left + selection.transform[0].translateX + selection.width / 2;
          const distanceFromEnd = rail / (2 * f.items().length);
          assert.ok(Math.abs(center - (rtl ? distanceFromEnd : rail - distanceFromEnd)) < 0.01);
          assert.equal(f.props.active, "profile");
        }
    }
    assert.equal(f.animations.started, started, "layout changes keep the profile selected");
    f.unmount();
  }

// Changing the use case replaces the middle slot even on a rail of equal width.
for (const locale of ["en", "fa", "ps"] as const) {
  const f = fixture({ locale });
  const rail = f.layout(320);
  const order = () => f.items().map((n) => n.props.testID.slice("home-tab-".length));
  const middle = () => f.items()[2].props;
  const stale = middle().onPress;
  const pan = f.pan();
  pan.onBegin();
  pan.onDeactivate({ x: rail / 2, y: 25, canceled: false });
  f.props.useCase = "hawala";
  f.render();
  stale();
  f.flush();
  assert.deepEqual(
    f.selected,
    [],
    "A previous Inventory gesture cannot switch tabs after a change",
  );
  assert.deepEqual(order(), ["home", "transactions", "hawala", "dashboard", "profile"]);
  assert.equal(middle().accessibilityLabel, locale === "en" ? "Hawala" : "حواله");
  assert.equal(middle().children.props.name, "swap-horizontal-outline");
  middle().onPress();
  f.render();
  assert.deepEqual(f.selected, ["hawala"]);
  assert.equal(middle().children.props.name, "swap-horizontal");
  assert.equal(f.position(), (rail / 5) * 2);
  f.props.profileGold = true;
  f.render();
  assert.equal(middle().children.type, goldIcons.GoldTabIcon);
  assert.equal(middle().children.props.tab, "hawala");
  f.items().at(-1)!.props.onPress();
  f.props.useCase = "personal";
  f.render();
  assert.deepEqual(order(), ["home", "transactions", "dashboard", "profile"]);
  assert.equal(f.position(), locale === "en" ? (rail / 4) * 3 : 0);
  for (const useCase of ["personal", "hawala", "inventory"] as const) {
    Object.assign(f.props, { useCase, showDashboard: false, showTransactions: false });
    f.render();
    assert.deepEqual(order(), ["home", "profile"], "Limited books retain their existing tabs");
  }
  f.unmount();
}

// A drag previews physical positions. Only the final slot reaches the screen.
for (const locale of ["en", "fa", "ps"] as const) {
  for (const [showDashboard, showTransactions, width] of [
    [true, true, 280],
    [true, false, 390],
    [false, true, 390],
    [false, false, 620],
  ] as const) {
    const f = fixture({ locale });
    Object.assign(f.props, { showDashboard, showTransactions });
    const rail = f.layout(width);
    const physical = f.items().map((node) => node.props.testID.slice("home-tab-".length));
    if (locale !== "en") physical.reverse();
    const cell = rail / physical.length;
    const slide = f.pan();
    assert.deepEqual(slide.activeOffsetX, [-8, 8]);
    assert.deepEqual(slide.failOffsetY, [-10, 10]);
    assert.equal(slide.maxPointers, 1);
    assert.equal(slide.cancelsJSResponder, true);
    slide.onBegin();
    slide.onActivate({ x: cell * 1.25, y: 25 });
    assert.ok(Math.abs(f.position() - cell * 0.75) < 0.01, "the capsule follows the finger");
    slide.onUpdate({ x: rail + 2, y: 25 });
    assert.ok(Math.abs(f.position() - (rail - cell)) < 0.01);
    slide.onUpdate({ x: -2, y: 25 });
    assert.equal(f.position(), 0);
    f.flush();
    assert.deepEqual(f.selected, [], "crossing another tab must not open it");
    const slot = physical.indexOf(showDashboard ? "inventory" : "profile");
    slide.onDeactivate({ x: cell * (slot + 0.1), y: 25, canceled: false });
    slide.onFinalize();
    f.flush();
    f.render();
    assert.deepEqual(f.selected, [physical[slot]]);
    assert.ok(Math.abs(f.position() - slot * cell) < 0.01);
    f.unmount();
  }
}
for (const locale of ["en", "fa"] as const) {
  for (const target of ["transactions", "hawala"] as const) {
    const f = fixture({ locale });
    if (target === "hawala") f.props.useCase = "hawala";
    const rail = f.layout(390);
    const cell = rail / tabs.length;
    const initialPosition = f.position();
    const index = target === "transactions" ? 1 : 2;
    const slot = locale === "en" ? index : tabs.length - 1 - index;
    const point = { x: cell * (slot + 0.5), y: 25, canceled: false };
    const book = () => f.items()[index];
    const oldPress = book().props.onPress;
    const slide = () => {
      const pan = f.pan();
      pan.onBegin();
      pan.onActivate(point);
      pan.onDeactivate(point);
      pan.onFinalize();
    };
    slide();
    Object.assign(f.props, { showTransactions: false, transactionsPending: true });
    assert.equal(f.layout(390), rail);
    assert.equal(
      f.items().length,
      tabs.length,
      "A pending access check reserves all previous slots",
    );
    assert.equal(book().props.testID, "home-tab-" + target);
    assert.equal(book().props.disabled, true);
    assert.equal(book().props.accessibilityState.disabled, true);
    oldPress();
    book().props.onPress();
    f.flush();
    slide();
    f.flush();
    assert.equal(f.position(), initialPosition);
    assert.deepEqual(
      f.selected,
      [],
      "Taps and slides cannot select " + target + " during a recheck",
    );
    Object.assign(f.props, { showTransactions: true, transactionsPending: false });
    f.render();
    assert.equal(book().props.disabled, false);
    slide();
    f.flush();
    assert.deepEqual(f.selected, [target]);
    Object.assign(f.props, { active: "home", showTransactions: false });
    f.layout(390);
    assert.ok(!f.items().some((n) => n.props.testID === "home-tab-transactions"));
    assert.ok(!f.items().some((n) => n.props.testID === "home-tab-hawala"));
    f.unmount();
  }
}
{
  const f = fixture({ os: "android" });
  const cell = f.layout(390) / 5;
  const toInventory = { x: 2.5 * cell, y: 25, canceled: false };
  const begin = () => {
    const pan = f.pan();
    pan.onBegin();
    pan.onActivate(toInventory);
    return pan;
  };
  begin().onDeactivate({ ...toInventory, canceled: true });
  const away = begin();
  away.onUpdate({ x: cell * 3, y: -40 });
  away.onDeactivate(toInventory);
  begin().onDeactivate({ ...toInventory, x: cell / 2 });
  for (const x of [-60, cell * 5 + 60]) {
    begin().onDeactivate({ ...toInventory, x });
  }
  f.flush();
  assert.equal(f.position(), 0);
  assert.deepEqual(f.selected, [], "cancel and return-to-Home drags do not reselect Home");
  const stale = begin();
  f.props.showTransactions = false;
  f.render();
  stale.onDeactivate(toInventory);
  f.flush();
  assert.equal(f.position(), 0);
  const resized = begin();
  f.layout(620);
  resized.onDeactivate(toInventory);
  f.flush();
  assert.deepEqual(f.selected, [], "resizing during a slide invalidates the previous hit areas");
  const widerCell = f.layout(390) / 4;
  const upgrade = { x: 1.5 * widerCell, y: 25, canceled: false };
  begin().onDeactivate(upgrade);
  f.props.scope++;
  f.render();
  f.flush();
  assert.deepEqual(f.selected, [], "permission and Kaata changes invalidate old gestures");
  f.preferences.reducedMotion = true;
  f.props.onSelect = (tab) => f.selected.push(tab); // These push a route and leave the current tab in place.
  f.render();
  const before = f.animations.started;
  const quiet = begin();
  quiet.onUpdate(upgrade);
  assert.equal(f.position(), widerCell);
  quiet.onDeactivate(upgrade);
  f.flush();
  f.render();
  assert.deepEqual(f.selected, ["inventory"]);
  assert.equal(f.position(), 0, "the capsule returns while the Gold page is open");
  begin().onDeactivate({ ...upgrade, x: 3.5 * widerCell });
  f.flush();
  f.render();
  assert.deepEqual(f.selected, ["inventory", "profile"]);
  assert.equal(f.position(), 0, "the capsule returns while the profile is open");
  assert.equal(f.animations.started, before);
  begin().onDeactivate(upgrade);
  f.unmount();
  f.flush();
  assert.deepEqual(f.selected, ["inventory", "profile"]);
}

const ios = fixture();
const glass = ios.material();
assert.equal(glass.type, "Glass");
assert.equal(glass.props.glassEffectStyle, "regular");
assert.equal(glass.props.colorScheme, "light");
ios.preferences.opaque = true;
ios.expectSolid();
for (const options of [{ api: false }, { liquid: false }]) {
  const fallback = fixture(options);
  assert.equal(fallback.material().type, "Blur");
  fallback.preferences.opaque = true;
  fallback.expectSolid();
}

const android = fixture({ os: "android", version: 31 });
android.expectSolid();
android.props.blurTarget.current = {};
const blur = android.material();
assert.equal(blur.type, "Blur");
assert.equal(blur.props.blurTarget, android.props.blurTarget);
assert.equal(blur.props.blurMethod, "dimezisBlurViewSdk31Plus");
android.preferences.opaque = true;
android.expectSolid();
const older = fixture({ os: "android", version: 30 });
older.props.blurTarget.current = {};
older.expectSolid();

console.log(
  "Home tabs and profile passed for English, Dari and Pashto, drag selection and cancellation, native glass, blur and accessibility fallbacks",
);
