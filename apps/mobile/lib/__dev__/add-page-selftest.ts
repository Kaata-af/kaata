import assert from "node:assert/strict";
import type { AddPageProps } from "../../components/AddPage";
import type { PersonWithBalance } from "../types";
import { compileUI, flattenStyle, jsx, nodes, uiHooks } from "./ui-fixture";

function fixture(locale: "en" | "fa" | "ps") {
  const hooks = uiHooks();
  const rtl = locale !== "en";
  const { AddPage } = compileUI("../../components/AddPage", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "expo-router": { useFocusEffect: () => {} },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native": {
      View: "View",
      Text: "Text",
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      TextInput: "TextInput",
      FlatList: "FlatList",
      Keyboard: { dismiss() {} },
      StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
      useWindowDimensions: () => ({ width: 360, fontScale: rtl ? 1.6 : 1 }),
    },
    "../lib/tokens": {
      gutter: {},
      icon: {},
      radius: {},
      space: { xxxl: 32 },
      typography: {},
      ROW_MIN: 52,
      TOUCH_MIN: 44,
    },
    "../lib/attribution": { initialOf: (s: string) => s[0] },
    "../lib/colors": require("../colors"),
    "../lib/direction": {
      rowDir: (r: boolean) => ({ flexDirection: r ? "row-reverse" : "row" }),
      textDir: (r: boolean) => ({ textAlign: r ? "right" : "left" }),
      useIsRTL: () => rtl,
      bidiIsolate: String,
      ltrIsolate: String,
    },
    "../lib/i18n": { getLocale: () => locale, t: String },
    "../lib/pro-copy": { proCopy: () => ({ title: "Kaata Gold" }) },
    "../lib/inventory-copy": require("../inventory-copy"),
    "../lib/contacts-merge": require("../contacts-merge"),
    "../lib/search": require("../search"),
    "./Button": { Button: "Button" },
    "./InitialAvatar": { InitialAvatar: "Avatar" },
  });
  const actions: string[] = [];
  const props: AddPageProps = {
    header: null,
    people: [
      { id: "a", name: "Ali", phone: null },
      { id: "b", name: "مریم", phone: "+93700123456" },
      { id: "c", name: "Archived", phone: null, archived_at: 12 },
    ] as PersonWithBalance[],
    gold: { ready: true, active: false },
    onNewVault: () => actions.push("vault"),
  };
  function render() {
    return hooks.render(() => {
      const page = AddPage(props);
      return typeof page.type === "function" ? page.type(page.props) : page;
    });
  }
  const get = (id: string) =>
    nodes(hooks.tree).find((n) => n.props.testID === id || n.type === id)?.props;
  return { props, actions, get, render };
}

for (const locale of ["en", "fa", "ps"] as const) {
  const { props, actions, get, render } = fixture(locale);
  const people = props.people;
  props.people = [];
  render();
  assert.equal(flattenStyle(get("ScrollView")!.contentContainerStyle).paddingBottom, 32);
  props.bottomClearance = 92;
  render();
  assert.equal(flattenStyle(get("ScrollView")!.contentContainerStyle).paddingBottom, 124);
  assert.equal(get("ScrollView")!.scrollIndicatorInsets.bottom, 92);
  assert.deepEqual(
    nodes(render()).filter((n) => n.type === "Pressable"),
    [],
  );
  assert.equal(get("Button")!.label, "menu.allKaatas.add");
  get("Button")!.onPress();
  assert.deepEqual(actions, ["vault"]);
  props.header = { ...jsx("KaataHeader", {}), key: null };
  props.onNewCustomer = () => actions.push("customer");
  props.onEntry = (id, type) => actions.push(`${id} ${type}`);
  props.onInventory = () => actions.push("inventory");
  props.onGroups = () => actions.push("groups");
  render();
  assert.equal(
    get("Button")!.label,
    { en: "New customer", fa: "مشتری جدید", ps: "نوی پېرودونکی" }[locale],
  );
  assert.equal(get("add-payment"), undefined, "An empty Kaata starts with New customer");
  props.people = people;
  render();
  assert.ok(get("KaataHeader"));
  assert.equal(get("add-payment")!.accessibilityLabel, "person.action.iReceived");
  assert.equal(get("add-debt")!.accessibilityLabel, "person.action.iGave");
  assert.equal(get("add-more")!.accessibilityLabel, { en: "More", fa: "بیشتر", ps: "نور" }[locale]);
  assert.equal(get("add-more")!.accessibilityState.expanded, false);
  for (const id of ["add-inventory", "add-groups", "add-vault", "add-transactions"]) {
    assert.equal(get(id), undefined, "Secondary actions stay hidden until More is opened");
  }
  get("add-more")!.onPress();
  render();
  assert.equal(get("add-more")!.accessibilityState.expanded, true);
  assert.equal(get("add-transactions"), undefined, "Income & expenses belongs to the tab bar");
  assert.match(get("add-inventory")!.accessibilityLabel, /Kaata Gold/);
  assert.equal(
    flattenStyle(get("add-groups")!.style({})).flexDirection,
    locale === "en" ? "row" : "row-reverse",
  );
  assert.equal(get("add-transfer"), undefined);
  props.gold.ready = false;
  render();
  assert.equal(get("add-inventory")!.disabled, true);
  props.gold = { ready: true, active: true };
  render();
  assert.doesNotMatch(get("add-inventory")!.accessibilityLabel, /Kaata Gold/);
  for (const id of ["Button", "add-inventory", "add-groups", "add-vault"]) get(id)!.onPress();
  assert.deepEqual(actions, ["vault", "customer", "inventory", "groups", "vault"]);
  get("add-more")!.onPress();
  render();
  assert.equal(get("add-vault"), undefined);
  for (const type of ["payment", "debt"]) {
    get(`add-${type}`)!.onPress();
    render();
    get("TextInput")!.onChangeText("");
    render();
    assert.equal(get("FlatList")!.data.length, 2);
    get("TextInput")!.onChangeText(type === "payment" ? "۰۷۰۰" : "ali");
    render();
    const list = get("FlatList")!;
    assert.equal(flattenStyle(list.contentContainerStyle).paddingBottom, 92);
    assert.equal(list.scrollIndicatorInsets.bottom, 92);
    assert.equal(list.data.length, 1);
    list.renderItem({ item: list.data[0] }).props.onPress();
    render();
  }
  assert.deepEqual(actions.slice(-2), ["b payment", "a debt"]);
  get("add-debt")!.onPress();
  render();
  props.onEntry = props.onGroups = props.onInventory = undefined;
  render();
  get("add-more")!.onPress();
  render();
  for (const id of ["FlatList", "add-debt", "add-transactions", "add-groups", "add-inventory"]) {
    assert.equal(get(id), undefined);
  }
  props.onNewCustomer = undefined;
  render();
  assert.equal(get("add-more"), undefined, "No empty disclosure for read-only members");
  assert.equal(get("Button")!.label, "menu.allKaatas.add");
}
console.log("Add page actions, permissions and localized customer selection passed.");
