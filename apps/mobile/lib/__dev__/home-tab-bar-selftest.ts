import assert from "node:assert/strict";
import { SHEET_BLUR_METHOD } from "../blur";
import { colors } from "../colors";
import { compileUI, flattenStyle, jsx, nodes, uiHooks } from "./ui-fixture";

const tabs = ["home", "search", "add", "transactions", "dashboard", "profile"] as const;
type Tab = (typeof tabs)[number];
const labels = {
  en: ["Home", "Search", "Add", "Income & expenses", "Dashboard", "Profile"],
  fa: ["خانه", "جستجو", "افزودن", "دخل و خرچ", "داشبورد", "پروفایل"],
  ps: ["کور", "لټون", "زیاتول", "عاید او لګښتونه", "ډشبورډ", "پروفایل"],
};
const icons = ["home", "search", "add-circle", "wallet", "stats-chart", "person-circle"];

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
  const animations = { started: 0, stopped: 0 };
  class Value {
    constructor(public current: number) {}
    setValue(next: number) {
      this.current = next;
    }
  }
  const { HomeTabBar, homeTabClearance } = compileUI("../../components/HomeTabBar", {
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
      Pressable: "Pressable",
      Image: "Image",
      Platform: { OS: os, Version: version },
      StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 },
      Animated: {
        View: "AnimatedView",
        Value,
        // Read the animated value after the effect runs, just as the native driver does.
        multiply: (value: Value, scale: number) => ({ read: () => value.current * scale }),
        spring: (value: Value, options: { toValue: number; useNativeDriver: boolean }) => ({
          start: () => {
            assert.equal(options.useNativeDriver, true);
            animations.started++;
            value.setValue(options.toValue);
          },
          stop: () => animations.stopped++,
        }),
      },
    },
    "../lib/blur": { SHEET_BLUR_METHOD },
    "../lib/colors": { colors },
    "../lib/direction": {
      rowDir: (r: boolean) => ({ flexDirection: r ? "row-reverse" : "row" }),
      useIsRTL: () => rtl,
    },
    "../lib/i18n": { getLocale: () => locale },
    "./InitialAvatar": { InitialAvatar: "Avatar" },
    "./SheetBackdrop": {
      useSheetMotionPreference: () => preferences.reducedMotion,
      useSheetTransparencyPreference: () => preferences.opaque,
    },
  });
  const props = {
    active: "home" as Tab,
    onSelect: (tab: Tab) => {
      props.active = tab;
    },
    showDashboard: true,
    showTransactions: true,
    bottomInset: 28,
    picture: "",
    profileName: "",
    blurTarget: { current: null as object | null },
  };
  const render = () => hooks.render(() => HomeTabBar(props));
  const all = () => nodes(hooks.tree);
  const items = () => all().filter((n) => n.props.accessibilityRole === "tab");
  const rail = () => all().find((n) => n.props.onLayout)!;
  const layout = (width: number) => {
    rail().props.onLayout({ nativeEvent: { layout: { width } } });
    render();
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
  f.layout(300);
  const expectSelection = (index: number, width = 300) => {
    const itemWidth = width / f.items().length;
    const selected = indicator()!;
    const style = flattenStyle(selected.props.style);
    assert.equal(selected.props.pointerEvents, "none");
    assert.equal(style.width, itemWidth);
    assert.equal(
      style.transform[0].translateX.read(),
      rtl ? width - (index + 1) * itemWidth : index * itemWidth,
    );
  };
  expectSelection(0);
  for (const [showDashboard, showTransactions] of [
    [true, true],
    [true, false],
    [false, false],
  ]) {
    const before = f.animations.started;
    f.props.showDashboard = showDashboard;
    f.props.showTransactions = showTransactions;
    f.render();
    assert.equal(f.animations.started, before, "Changing the number of tabs snaps the highlight");
    const keys = tabs.filter(
      (key) =>
        (showDashboard || key !== "dashboard") && (showTransactions || key !== "transactions"),
    );
    assert.deepEqual(
      f.items().map((n) => n.props.testID),
      keys.map((key) => "home-tab-" + key),
    );
    if (!showTransactions) expectSelection(keys.length - 1); // Profile stays selected after an access change.
    for (const [index, key] of keys.entries()) {
      f.items()[index].props.onPress();
      f.render();
      assert.equal(f.props.active, key);
      expectSelection(index);
      for (const [i, item] of f.items().entries()) {
        const original = tabs.indexOf(keys[i]);
        assert.equal(item.props.accessibilityLabel, labels[locale][original]);
        assert.equal(item.props.accessibilityState.selected, i === index);
        assert.equal(item.props.children.type, "Icon");
        assert.equal(
          item.props.children.props.name,
          icons[original] + (i === index ? "" : "-outline"),
        );
        assert.ok(flattenStyle(item.props.style({ pressed: false })).minWidth >= 44);
      }
    }
  }
  f.layout(360);
  expectSelection(3, 360);
  const { started } = f.animations;
  assert.ok(started > 1, "Normal tab switches animate");
  f.preferences.reducedMotion = true;
  f.items()[1].props.onPress();
  f.render();
  expectSelection(1, 360);
  assert.equal(f.animations.started, started, "Reduce Motion moves the selection immediately");
  assert.equal(f.animations.stopped, started, "All previous animations were stopped");

  const profile = () => f.items().at(-1)!.props.children;
  f.props.profileName = " samira";
  f.props.picture = "http://example.test/self.png";
  f.render();
  assert.equal(profile().type, "Avatar", "Untrusted URLs fall back to the profile initial");
  f.props.picture = "https://example.test/self.png";
  f.render();
  assert.equal(profile().type, "Image");
  profile().props.onError();
  f.render();
  assert.equal(profile().type, "Avatar");
  assert.equal(profile().props.label, "S");
  f.props.picture = "https://example.test/updated.png";
  f.render();
  assert.equal(profile().props.source.uri, f.props.picture);
  assert.equal(f.items().at(-1)!.props.accessibilityLabel, labels[locale][5]);
  f.unmount();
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
  "Home tab bar passed for English, Dari and Pashto, native glass, blur and accessibility fallbacks",
);
