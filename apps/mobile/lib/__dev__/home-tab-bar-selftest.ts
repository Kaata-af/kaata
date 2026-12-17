import assert from "node:assert/strict";
import { compileUI, flattenStyle, jsx, nodes, uiHooks } from "./ui-fixture";

for (const locale of ["en", "fa", "ps"] as const) {
  const hooks = uiHooks();
  const rtl = locale !== "en";
  const { HomeTabBar } = compileUI("../../components/HomeTabBar", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native": {
      View: "View",
      Pressable: "Pressable",
      Text: "Text",
      Image: "Image",
      StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 },
    },
    "../lib/colors": require("../colors"),
    "../lib/direction": {
      rowDir: (r: boolean) => ({ flexDirection: r ? "row-reverse" : "row" }),
      useIsRTL: () => rtl,
    },
    "../lib/fonts": { fonts: { sansBold: "bold", sansMedium: "medium" } },
    "../lib/i18n": { getLocale: () => locale },
    "./InitialAvatar": { InitialAvatar: "Avatar" },
  });
  let active = "home";
  const render = (showDashboard = true, picture = "https://example.test/self.png") =>
    hooks.render(() =>
      HomeTabBar({
        active,
        showDashboard,
        picture,
        profileName: " Samira",
        bottomInset: 28,
        onSelect: (tab: string) => {
          active = tab;
        },
      }),
    );
  const items = () => nodes(hooks.tree).filter((n) => n.props.accessibilityRole === "tab");
  const tree = render();
  assert.equal(tree.props.accessibilityRole, "tablist");
  assert.equal(flattenStyle(tree.props.style).paddingBottom, 28);
  assert.equal(
    flattenStyle(tree.props.children.props.style).flexDirection,
    rtl ? "row-reverse" : "row",
  );
  const keys = ["home", "search", "add", "dashboard", "profile"];
  assert.deepEqual(
    items().map((n) => n.props.testID),
    keys.map((key) => "home-tab-" + key),
  );
  assert.equal(
    items()[1].props.accessibilityLabel,
    { en: "Search", fa: "جستجو", ps: "لټون" }[locale],
  );
  for (const key of keys) {
    const id = "home-tab-" + key;
    items()
      .find((n) => n.props.testID === id)!
      .props.onPress();
    render();
    assert.equal(active, key);
    assert.deepEqual(
      items()
        .filter((n) => n.props.accessibilityState.selected)
        .map((n) => n.props.testID),
      [id],
    );
  }
  nodes(hooks.tree)
    .find((n) => n.type === "Image")!
    .props.onError();
  assert.equal(nodes(render(false)).find((n) => n.type === "Avatar")?.props.label, "S");
  assert.deepEqual(
    items().map((n) => n.props.testID),
    ["home-tab-home", "home-tab-search", "home-tab-add", "home-tab-profile"],
  );
  assert.equal(
    nodes(render(false, "https://example.test/updated.png")).find((n) => n.type === "Image")?.props
      .source.uri,
    "https://example.test/updated.png",
  );
}
console.log("Home tab bar passed");
