import assert from "node:assert/strict";
import { SHEET_BLUR_METHOD } from "../blur";
import { colors } from "../colors";
import { compileUI, flattenStyle, jsx, nodes, uiHooks } from "./ui-fixture";

const tabs = ["home", "search", "add", "transactions", "dashboard", "notifications"] as const;
type Tab = (typeof tabs)[number];
const labels = {
  en: ["Home", "Search", "Add", "Cash book", "Dashboard", "Notifications"],
  fa: ["خانه", "جستجو", "افزودن", "دفتر نقدی", "داشبورد", "اعلان‌ها"],
  ps: ["کور", "لټون", "زیاتول", "د نغدو کتاب", "ډشبورډ", "خبرتیاوې"],
};
const icons = {
  search: "search",
  add: "add-circle",
  transactions: "wallet",
  dashboard: "stats-chart",
  notifications: "notifications",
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
  const animations = { started: 0, stopped: 0 };
  const queued: (() => void)[] = [];
  const selected: Tab[] = [];
  const { HomeTabBar, homeTabClearance } = compileUI("../../components/HomeTabBar", {
    "./KaataBookIcon": bookIcon,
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
          return read().transform;
        },
      }),
      withSpring: (target: number) => {
        animations.started++;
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
    "../lib/i18n": { getLocale: () => locale },
    "./SheetBackdrop": {
      useSheetMotionPreference: () => preferences.reducedMotion,
      useSheetTransparencyPreference: () => preferences.opaque,
    },
  });
  const props = {
    active: "home" as Tab,
    scope: 1,
    onSelect: (tab: Tab) => {
      selected.push(tab);
      props.active = tab;
    },
    showDashboard: true,
    showTransactions: true,
    notificationCount: undefined as number | undefined,
    bottomInset: 28,
    blurTarget: { current: null as object | null },
  };
  const render = () => hooks.render(() => HomeTabBar(props));
  const all = () => nodes(hooks.tree);
  const items = () => all().filter((n) => n.props.accessibilityRole === "tab");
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
    unmount: hooks.unmount,
  };
}

for (const locale of ["en", "fa", "ps"] as const) {
  const f = fixture({ locale });
  const rtl = locale !== "en";
  const tree = f.render();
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
        (showDashboard || key !== "dashboard") && (showTransactions || key !== "transactions"),
    );
    assert.deepEqual(
      f.items().map((n) => n.props.testID),
      keys.map((key) => "home-tab-" + key),
    );
    if (!showTransactions || !showDashboard) expectSelection(keys.length - 1); // Notifications stays selected after an access change.
    for (const [index, key] of keys.entries()) {
      f.items()[index].props.onPress();
      f.render();
      assert.equal(f.props.active, key);
      expectSelection(index);
      for (const [i, item] of f.items().entries()) {
        const tab = keys[i];
        const original = tabs.indexOf(tab);
        assert.equal(item.props.accessibilityLabel, labels[locale][original]);
        assert.equal(item.props["aria-selected"], i === index);
        if (tab === "home") {
          assert.equal(item.props.children.type, bookIcon.KaataBookIcon);
        } else {
          assert.equal(item.props.children.type, "Icon");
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
  const hooks = uiHooks();
  const { HomeProfileButton } = compileUI("../../components/HomeProfileButton", {
    react: hooks.react,
    "react/jsx-runtime": { jsx },
    "react-native": {
      Image: "Image",
      Pressable: "Pressable",
      StyleSheet: { create: (value: unknown) => value },
    },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "../lib/colors": { colors },
    "../lib/i18n": { t: String },
    "../lib/tokens": compileUI("../tokens", {
      "./fonts": { fonts: {}, monoLineHeight: Number, sansLineHeight: Number },
    }),
    "./InitialAvatar": { InitialAvatar: "Avatar" },
  });
  let presses = 0;
  const render = (profileName?: string | null, picture?: string | null) => {
    const { props } = hooks.render(() =>
      HomeProfileButton({ profileName, picture, onPress: () => presses++ }),
    );
    assert.equal(props.testID, "home-profile");
    assert.equal(props.accessibilityRole, "button");
    assert.equal(props.accessibilityLabel, "menu.title.profile");
    const style = flattenStyle(props.style({ pressed: false }));
    assert.equal(style.width, 44);
    assert.equal(style.height, 44);
    return props.children;
  };
  assert.equal(render().props.name, "person-circle-outline");
  assert.equal(render("   ", null).props.size, 36);
  const fallback = render(" samira", "http://example.test/self.png");
  assert.equal(fallback.type, "Avatar", "Untrusted URLs fall back to the profile initial");
  assert.equal(fallback.props.label, "S");
  assert.equal(fallback.props.size, 36);
  const url = "https://example.test/self.png";
  const photo = render(" سمیرا", url);
  assert.equal(photo.type, "Image");
  assert.equal(photo.props.source.uri, url);
  assert.equal(photo.props.accessible, false);
  assert.equal(photo.props.style.width, 36);
  assert.equal(photo.props.style.height, 36);
  assert.equal(photo.props.style.borderRadius, 18);
  photo.props.onError();
  assert.equal(render(" سمیرا", url).props.label, "س");
  assert.equal(render(null, url).props.name, "person-circle-outline");
  const updated = "https://example.test/updated.png";
  assert.equal(render("زیبا", updated).props.source.uri, updated);
  hooks.tree.props.onPress();
  assert.equal(presses, 1);
  assert.equal(render(null, null).props.name, "person-circle-outline");
  hooks.unmount();
}

for (const os of ["ios", "android"])
  for (const locale of ["en", "fa", "ps"] as const) {
    const f = fixture({ locale, os });
    const bell = () => f.items().find((n) => n.props.testID === "home-tab-notifications")!;
    const badge = () =>
      nodes(bell()).find((n) => n.props.testID === "home-tab-notifications-badge");
    const rtl = locale !== "en";
    const label = labels[locale][tabs.indexOf("notifications")];
    f.layout(320);
    bell().props.onPress();
    f.render();
    const started = f.animations.started;
    for (const count of [1, 10, 99, 100, 153, 0, -1, Number.NaN]) {
      f.props.notificationCount = count;
      f.render();
      assert.equal(bell().props["aria-selected"], true);
      if (!(count > 0)) {
        assert.equal(badge(), undefined);
        assert.equal(bell().props.accessibilityLabel, label);
        continue;
      }
      assert.equal(bell().props.accessibilityLabel, label + (rtl ? "، " : ", ") + count);
      assert.equal(nodes(bell()).find((n) => n.type === "Icon")!.props.name, "notifications");
      const badgeStyle = flattenStyle(badge()!.props.style);
      assert.equal(badgeStyle[rtl ? "left" : "right"], 0);
      const text = badge()!.props.children;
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
    f.props.notificationCount = 150;
    for (const width of [280, 297, 298, 320, 360, 390, 620]) {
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
          assert.equal(f.props.active, "notifications");
        }
    }
    assert.equal(f.animations.started, started, "count and layout changes keep the bell selected");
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
    slide.onDeactivate({ x: cell * 2.1, y: 25, canceled: false });
    slide.onFinalize();
    f.flush();
    f.render();
    assert.deepEqual(f.selected, [physical[2]]);
    assert.ok(Math.abs(f.position() - 2 * cell) < 0.01);
    f.unmount();
  }
}
{
  const f = fixture({ os: "android" });
  const cell = f.layout(390) / 6;
  const toAdd = { x: 2.5 * cell, y: 25, canceled: false };
  const begin = () => {
    const pan = f.pan();
    pan.onBegin();
    pan.onActivate(toAdd);
    return pan;
  };
  begin().onDeactivate({ ...toAdd, canceled: true });
  const away = begin();
  away.onUpdate({ x: cell * 3, y: -40 });
  away.onDeactivate(toAdd);
  begin().onDeactivate({ ...toAdd, x: cell / 2 });
  f.flush();
  assert.equal(f.position(), 0);
  assert.deepEqual(f.selected, [], "cancel and return-to-Home drags do not reselect Home");
  const stale = begin();
  f.props.showTransactions = false;
  f.render();
  stale.onDeactivate(toAdd);
  f.flush();
  assert.equal(f.position(), 0);
  const resized = begin();
  f.layout(620);
  resized.onDeactivate(toAdd);
  f.flush();
  assert.deepEqual(f.selected, [], "resizing during a slide invalidates the previous hit areas");
  const narrowerCell = f.layout(390) / 5;
  begin().onDeactivate(toAdd);
  f.props.scope++;
  f.render();
  f.flush();
  assert.deepEqual(f.selected, [], "permission and Kaata changes invalidate old gestures");
  f.preferences.reducedMotion = true;
  f.props.onSelect = (tab) => f.selected.push(tab); // a temporarily blocked switch
  f.render();
  const before = f.animations.started;
  const quiet = begin();
  quiet.onUpdate({ x: 1.25 * cell, y: 25 });
  assert.equal(f.position(), narrowerCell);
  quiet.onDeactivate(toAdd);
  f.flush();
  f.render();
  assert.deepEqual(f.selected, ["add"]);
  assert.equal(f.position(), 0, "the capsule returns if the screen rejects the switch");
  assert.equal(f.animations.started, before);
  begin().onDeactivate(toAdd);
  f.unmount();
  f.flush();
  assert.deepEqual(f.selected, ["add"]);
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
