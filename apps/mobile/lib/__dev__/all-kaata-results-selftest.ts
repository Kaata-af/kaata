import assert from "node:assert/strict";
import type { AllKaataSearchResult } from "../all-kaata-search";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

async function run() {
  for (const locale of ["en", "fa", "ps"] as const) {
    const hooks = uiHooks();
    const customers = ["A", "B"].map((vaultId) => ({
      key: vaultId + "/one",
      personId: "one",
      vaultId,
      vaultName: "Shop " + vaultId,
      name: "Ahmad",
      phone: "+93712345678",
    }));
    let check = deferred<boolean>();
    let attempts = 0;
    const opened: string[] = [];
    const search = {
      results: customers,
      loading: false,
      failed: false,
      refresh: () => {},
      revalidate: async () => {
        attempts++;
        return check.promise;
      },
    };
    const { SearchScope, AllKaataResults } = compileUI("../../components/AllKaataResults", {
      react: hooks.react,
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "react-native": {
        View: "View",
        Text: "Text",
        ActivityIndicator: "Spinner",
        Pressable: "Pressable",
        FlatList: "List",
        Platform: { OS: "ios" },
        StyleSheet: { create: (v: unknown) => v },
      },
      "@expo/vector-icons": { Ionicons: "Icon" },
      "../lib/colors": require("../colors"),
      "../lib/tokens": { typography: {}, space: {}, TOUCH_MIN: 44 },
      "../lib/customer-reference": compileUI("../customer-reference", {
        "./edit-text": require("./edit-words-fixture").editWords(locale),
        "./direction": { ltrIsolate: (value: string) => value },
      }),
      "../lib/direction": {
        rowDir: () => ({}),
        textDir: () => ({}),
        useIsRTL: () => locale !== "en",
        ltrIsolate: (v: string) => v,
      },
      "../lib/i18n": { getLocale: () => locale, t: (key: string) => key },
      "../lib/use-all-kaata-search": { useAllKaataSearch: () => search },
      "./Button": { Button: "Button" },
      "./EmptyState": { EmptyState: "Empty" },
      "./InitialAvatar": { InitialAvatar: "Avatar" },
      "./Toast": { useToast: () => ({ push: () => assert.fail("unexpected error") }) },
    });
    const changes: boolean[] = [];
    const tabs = nodes(
      SearchScope({
        all: false,
        disabled: false,
        onChange: (all: boolean) => changes.push(all),
      }),
    );
    const across = tabs.find((n) => n.props.testID === "search-all-kaatas")!;
    assert.ok(!nodes(across).some((n) => n.props.name === "lock-closed-outline"));
    assert.equal(across.props.accessibilityLabel, across.props.children.props.children);
    assert.equal(across.props.accessibilityState.selected, false);
    across.props.onPress();
    assert.deepEqual(changes, [true]);
    const render = () =>
      hooks.render(() =>
        AllKaataResults({
          accountId: "owner",
          activeVaultId: "A",
          query: "Ahmad",
          onOpen: async (item: AllKaataSearchResult) => {
            opened.push(item.key);
          },
        }),
      ).props;
    const list = render();
    assert.notEqual(list.keyExtractor(customers[0]), list.keyExtractor(customers[1]));
    const rows = customers.map((item) => list.renderItem({ item }));
    for (const [i, row] of rows.entries()) {
      assert.ok(nodes(row).some((n) => n.props.children === customers[i].vaultName));
      assert.equal(!!row.props.accessibilityHint, i === 1);
    }
    const namesake = list.renderItem({
      item: { ...customers[0], personId: "second-12ab34cd", phone: null },
    });
    const missing = require("../edit-copy").editCopy[locale].noPhoneInList;
    assert.ok(namesake.props.accessibilityLabel.includes(missing));
    assert.ok(nodes(namesake).some((n) => n.props.children === missing));
    assert.doesNotMatch(namesake.props.accessibilityLabel, /12AB34CD/);
    rows[1].props.onPress();
    rows[0].props.onPress();
    assert.equal(attempts, 1, "ignore additional taps while checking access");
    assert.deepEqual(opened, []);
    check.resolve(false);
    await settleUI();
    assert.deepEqual(opened, [], "a revoked result cannot be opened");
    check = deferred<boolean>();
    rows[1].props.onPress();
    check.resolve(true);
    await settleUI();
    assert.deepEqual(opened, ["B/one"]);
    search.failed = true;
    assert.equal(render().ListEmptyComponent.props.action.props.onPress, search.refresh);
    hooks.unmount();
  }
}
run()
  .then(() => console.log("All-Kaata results passed"))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
