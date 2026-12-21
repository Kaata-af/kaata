import assert from "node:assert/strict";
import { billBookCopy } from "../bill-book-copy";
import { cashCopy } from "../cash-copy";
import type { LocaleCode } from "../i18n";
import { inventoryCopy, inventoryHomeCopy, inventoryPreviewCopy } from "../inventory-copy";
import { compileUI, deferred, flattenStyle, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const videoURL = "https://www.youtube.com/watch?v=_QmnfAnOM4s";
const topics = [
  "navigation",
  "add",
  "entry",
  "search",
  "switch",
  "bill",
  "cash",
  "inventory",
  "dashboard",
] as const;
const i18n = compileUI("../i18n", {
  "expo-localization": { getLocales: () => [] },
  "./db": {},
}) as typeof import("../i18n");
const tokens = compileUI("../tokens", {
  "./fonts": {
    fonts: {},
    sansLineHeight: (_size: number, height: number) => height,
    monoLineHeight: (_size: number, height: number) => height,
  },
});

async function exerciseGuide(locale: LocaleCode) {
  i18n.setLocale(locale);
  const hooks = uiHooks();
  const urls: string[] = [];
  let opening = deferred<void>();
  let backs = 0;
  const { default: Guide } = compileUI("../../app/guide", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "expo-router": { useRouter: () => ({ canGoBack: () => true, back: () => backs++ }) },
    "react-native": {
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      Text: "Text",
      View: "View",
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
      Linking: {
        openURL(url: string) {
          urls.push(url);
          return opening.promise;
        },
      },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../components/SettingsScreen": { ScreenHeader: "Header" },
    "../lib/colors": require("../colors"),
    "../lib/tokens": tokens,
    "../lib/i18n": i18n,
    "../lib/direction": compileUI("../direction", {
      react: hooks.react,
      "./i18n": i18n,
      "./bidi": require("../bidi"),
    }),
  });
  hooks.render(Guide);
  const byId = (id: string) => nodes(hooks.tree).find((n) => n.props.testID === id);
  const visible = (value: string, tree = hooks.tree) =>
    nodes(tree).some((n) => n.type === "Text" && n.props.children === value);
  const label = (key: Parameters<typeof i18n.t>[0]) => {
    const value = i18n.t(key);
    assert.notEqual(value, key);
    assert.match(value, locale === "en" ? /[a-z]/i : /\p{Script=Arabic}/u, key);
    return value;
  };
  const header = nodes(hooks.tree).find((n) => n.type === "Header")!;
  const findAdd = label("home.findAdd");
  const findAddAccessibility = label("home.findAdd.accessibility");
  const newCustomer = label("home.newCustomer");
  const onKaata = label("peopleSearch.onKaata");
  assert.notEqual(findAdd, findAddAccessibility);
  if (locale === "en") {
    assert.equal(findAdd, "Search or add");
    assert.equal(findAddAccessibility, "Search or add customers");
    assert.equal(newCustomer, "New customer");
    assert.equal(onKaata, "On Kaata");
  }
  const quotedButton = locale === "en" ? `“${findAdd}”` : `«${findAdd}»`;
  for (const key of ["welcomeBanner.addCustomer", "guide.add.body"] as const) {
    const body = label(key);
    assert.ok(
      body.includes(quotedButton) && body.indexOf(newCustomer) > body.indexOf(quotedButton),
      key,
    );
  }
  assert.ok(label("guide.search.body").includes(quotedButton));
  assert.ok(label("guide.navigation.body").includes(inventoryHomeCopy[locale].title));
  const daybook = label("books.title");
  for (const section of ["navigation", "bill", "cash"] as const) {
    assert.ok(label(`guide.${section}.body`).includes(daybook));
  }
  assert.ok(label("guide.cash.body").includes(cashCopy[locale].title));
  assert.ok(label("guide.bill.body").includes(billBookCopy[locale].title));
  const inventoryHelp = label("guide.inventory.body");
  assert.ok(inventoryHelp.includes(inventoryPreviewCopy[locale].preview));
  assert.ok(inventoryHelp.includes(inventoryCopy[locale].create));
  assert.ok(label("guide.bill.body").includes(billBookCopy[locale].create));
  assert.equal(header.props.title, label("menu.help"));
  assert.equal(header.props.backLabel, label("common.back"));
  assert.equal(header.props.isRTL, locale !== "en");
  for (const section of ["guide.gettingStarted", "guide.business"] as const) {
    assert.ok(visible(label(section)));
  }
  const rowDirection = locale === "en" ? "row" : "row-reverse";
  const video = () => byId("guide-video")!;
  assert.equal(video().props.accessibilityRole, "link");
  assert.equal(flattenStyle(video().props.style({ pressed: false })).flexDirection, rowDirection);
  for (const text of [label("guide.title"), label("guide.watch")]) {
    assert.ok(visible(text, video()));
    assert.ok(video().props.accessibilityLabel.includes(text));
  }
  assert.ok(!byId("guide-video-url"));

  const topic = (key: (typeof topics)[number]) => byId("guide-topic-" + key)!;
  const buttons = nodes(hooks.tree).filter((n) => n.props.testID?.startsWith("guide-topic-"));
  assert.equal(buttons.length, topics.length);
  for (const key of topics) {
    const button = topic(key);
    const title = label(`guide.${key}.title`);
    assert.equal(button.props.accessibilityRole, "button");
    assert.equal(button.props.accessibilityLabel, title);
    assert.ok(visible(title, button));
    assert.equal(flattenStyle(button.props.style({ pressed: false })).flexDirection, rowDirection);
  }
  function expectExpanded(active?: (typeof topics)[number]) {
    for (const key of topics) {
      assert.equal(topic(key).props.accessibilityState.expanded, key === active);
      assert.equal(visible(label(`guide.${key}.body`)), key === active);
    }
  }
  expectExpanded();
  for (const key of topics) {
    topic(key).props.onPress();
    hooks.render();
    expectExpanded(key);
  }
  topic("dashboard").props.onPress();
  hooks.render();
  expectExpanded();
  assert.deepEqual(urls, [], "Reading the guide never opens an external link");

  video().props.onPress();
  video().props.onPress();
  assert.deepEqual(urls, [videoURL], "Rapid taps launch only one video");
  opening.reject(new Error("No handler"));
  await settleUI();
  hooks.render();
  assert.ok(visible(label("guide.videoError")));
  const fallback = byId("guide-video-url")!;
  assert.equal(fallback.props.selectable, true);
  assert.equal(fallback.props.children, videoURL);
  topic("add").props.onPress();
  hooks.render();
  expectExpanded("add");
  opening = deferred<void>();
  video().props.onPress();
  opening.resolve();
  await settleUI();
  hooks.render();
  assert.deepEqual(urls, [videoURL, videoURL], "A failed launch can be retried");
  assert.ok(!byId("guide-video-url"));
  assert.ok(!visible(i18n.t("guide.videoError")));
  expectExpanded("add");
  header.props.onBack();
  assert.equal(backs, 1);
  hooks.unmount();
}

async function run() {
  for (const locale of ["en", "fa", "ps"] as const) await exerciseGuide(locale);
  console.log("PASS guide: EN/FA/PS topics, video launch, fallback, retry and Back");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
