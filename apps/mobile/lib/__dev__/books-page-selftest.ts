import assert from "node:assert/strict";
import { billBookCopy } from "../bill-book-copy";
import { cashCopy } from "../cash-copy";
import { hawalaCopy } from "../hawala-copy";
import { transactionCopy } from "../transaction-copy";
import { compileUI, flattenStyle, jsx, nodes, uiHooks, type UINode } from "./ui-fixture";

const visits = (["en", "fa", "ps"] as const).flatMap(
  (locale) =>
    [
      [locale, false],
      [locale, true],
    ] as const,
);
for (const [locale, seen] of visits) {
  const rtl = locale !== "en";
  const labels = {
    cash: cashCopy[locale].title,
    bills: billBookCopy[locale].title,
    transactions: transactionCopy[locale].title,
    hawala: hawalaCopy[locale].title,
  };
  type Page = keyof typeof labels;
  const order = Object.keys(labels) as Page[];
  if (rtl) order.reverse();
  const hooks = uiHooks();
  const scrolls: { x: number; animated: boolean }[] = [];
  const book = {
    vaultId: "shop",
    rows: [] as unknown[],
    canAccessTransactions: true,
    ready: true,
  };
  const header = jsx("HomeHeader", {});
  const asked: string[] = [];
  let hawalas: boolean = seen;
  let bottomClearance = 92,
    reduced = false,
    width = 390,
    dismissed = 0,
    subscriptions = 0;
  const mount: typeof jsx = (type, props) => {
    if (type === "ScrollView" && props.ref)
      props.ref.current = { scrollTo: (target: (typeof scrolls)[number]) => scrolls.push(target) };
    return jsx(type, props);
  };
  const { BooksPage, HawalaTab } = compileUI("../../components/BooksPage", {
    react: { ...hooks.react, useLayoutEffect: hooks.react.useEffect },
    "react/jsx-runtime": { jsx: mount, jsxs: mount },
    "react-native": {
      Keyboard: { dismiss: () => dismissed++ },
      StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 },
      useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      Text: "Text",
      View: "View",
    },
    "../app/bill-book": { BillBookSection: "bills" },
    "../app/transactions": { TransactionSection: "transactions" },
    "./CashBookPage": { CashBookPage: "cash" },
    "./HawalaPage": { HawalaPage: "hawala" },
    "./SheetBackdrop": { useSheetMotionPreference: () => reduced },
    "../lib/bill-book-copy": { billBookCopy },
    "../lib/cash-copy": { cashCopy },
    "../lib/hawala-copy": { hawalaCopy },
    "../lib/seen-before": {
      seenHawalas: () => seen,
      readHawalas: (vault: string) => {
        asked.push(vault);
        return {
          then(answer: (found: boolean) => void) {
            answer(hawalas);
            return { catch() {} };
          },
        };
      },
    },
    "../lib/transaction-copy": { transactionCopy },
    "../lib/colors": require("../colors"),
    "../lib/direction": { useIsRTL: () => rtl },
    "../lib/i18n": { getLocale: () => locale },
    "../lib/tokens": { space: {}, TOUCH_MIN: 44, typography: {} },
    "../lib/transactions": {
      useTransactions: () => {
        subscriptions++;
        return book;
      },
    },
  });
  function render() {
    hooks.render(() => {
      subscriptions = 0;
      const tree = BooksPage({ header, bottomClearance });
      assert.equal(subscriptions, 1, "All sections share one transaction subscription");
      return tree;
    });
  }
  const all = () => nodes(hooks.tree);
  const pager = () => all().find((node) => node.props.testID === "books-pager")!.props;
  const tabs = () => all().filter((node) => node.props.accessibilityRole === "tab");
  const tab = (key: Page) => tabs()[order.indexOf(key)].props;
  const section = (key: Page) => all().find((node) => node.type === key)?.props;
  const offset = (key: Page) => width * order.indexOf(key);
  const event = (x: number) => ({
    nativeEvent: { contentOffset: { x }, layoutMeasurement: { width } },
  });
  function check(active: Page, locked = false) {
    assert.equal(pager().scrollEnabled, !locked);
    const pages: UINode[] = pager().children;
    assert.equal(pages.length, order.length);
    for (const [i, key] of order.entries()) {
      const hidden = key !== active;
      const page = pages[i].props;
      assert.equal(tab(key).testID, "books-tab-" + key);
      assert.equal(tab(key).accessibilityLabel, labels[key]);
      assert.equal(tab(key).accessibilityState.selected, !hidden);
      assert.equal(tab(key).accessibilityState.disabled, locked);
      assert.equal(tab(key).disabled, locked);
      assert.equal(flattenStyle(page.style).width, width);
      assert.equal(page.pointerEvents, hidden ? "none" : "auto");
      assert.equal(page.accessibilityElementsHidden, hidden);
      assert.equal(page.importantForAccessibility, hidden ? "no-hide-descendants" : "auto");
      if (!page.children && hidden) continue;
      assert.equal(page.children.type, key);
      assert.equal(section(key)!.book, book);
      assert.equal(section(key)!.bottomClearance, bottomClearance);
      assert.equal(!!section(key)!.onEditorChange, !hidden);
      if (key === "transactions") assert.equal(section(key)!.embedded, true);
    }
  }
  function resize(next: number) {
    width = next;
    pager().onLayout({ nativeEvent: { layout: { width } } });
    render();
  }

  if (seen) {
    // A kaata that had a hawala on the last visit: no tab moves in late.
    let first: UINode | undefined;
    hooks.render(() => (first ??= BooksPage({ header, bottomClearance })));
    assert.deepEqual(
      nodes(first)
        .filter((node) => node.props.accessibilityRole === "tab")
        .map((node) => node.props.testID),
      order.map((key) => "books-tab-" + key),
    );
    hooks.unmount();
    continue;
  }
  render();
  assert.deepEqual(
    tabs().map((item) => item.props.testID),
    order.filter((key) => key !== "hawala").map((key) => "books-tab-" + key),
    "A kaata without hawalas has no journal",
  );
  assert.deepEqual(asked, ["shop"]);
  assert.equal(
    pager().contentOffset.x,
    width * order.filter((key) => key !== "hawala").indexOf("cash"),
  );
  hawalas = true;
  book.rows = [];
  render();
  render();
  assert.equal(all().filter((node) => node === header).length, 1);
  assert.equal(all().filter((node) => node.props.accessibilityRole === "tablist").length, 1);
  assert.equal(pager().horizontal, true);
  assert.equal(pager().pagingEnabled, true);
  assert.equal(flattenStyle(pager().style).direction, "ltr");
  assert.deepEqual(scrolls.at(-1), { x: offset("cash"), animated: false });
  check("cash");
  assert.equal(section("bills"), undefined);
  assert.equal(section("transactions"), undefined);
  resize(320);
  check("cash");
  assert.deepEqual(scrolls.at(-1), { x: offset("cash"), animated: false });

  // Android reports a partial position before momentum settles on the next page.
  pager().onScrollBeginDrag(event(offset("cash")));
  render();
  assert.ok(section("bills"), "The adjacent page is ready during the drag");
  assert.equal(section("transactions"), undefined);
  pager().onScrollEndDrag(event((offset("cash") + offset("bills")) / 2));
  render();
  check("cash");
  pager().onMomentumScrollEnd(event(offset("bills")));
  render();
  check("bills");
  assert.equal(dismissed, 1);

  // iOS can provide the destination with the final drag event.
  pager().onScrollBeginDrag(event(offset("bills")));
  render();
  pager().onScrollEndDrag({
    nativeEvent: {
      ...event(offset("bills")).nativeEvent,
      targetContentOffset: { x: offset("transactions") },
    },
  });
  render();
  check("transactions");
  const beforeLock = scrolls.length;
  section("transactions")!.onEditorChange(true);
  render();
  check("transactions", true);
  tab("cash").onPress();
  pager().onMomentumScrollEnd(event(offset("cash")));
  render();
  check("transactions", true);
  assert.equal(scrolls.length, beforeLock, "An editor blocks tab changes and late swipe events");
  section("transactions")!.onEditorChange(false);
  render();
  check("transactions");
  tab("cash").onPress();
  render();
  check("cash");
  assert.deepEqual(scrolls.at(-1), { x: offset("cash"), animated: true });
  pager().onMomentumScrollEnd(event(offset("bills")));
  render();
  check("cash");
  assert.ok(section("transactions") && section("bills"), "Previously visited lists stay mounted");
  tab("hawala").onPress();
  render();
  check("hawala");
  assert.deepEqual(scrolls.at(-1), { x: offset("hawala"), animated: true });
  section("hawala")!.onEditorChange(true);
  render();
  check("hawala", true);
  section("hawala")!.onEditorChange(false);
  render();
  reduced = true;
  bottomClearance = 0;
  render();
  tab("bills").onPress();
  render();
  check("bills");
  assert.deepEqual(scrolls.at(-1), { x: offset("bills"), animated: false });
  resize(607.5);
  check("bills");
  assert.deepEqual(scrolls.at(-1), { x: offset("bills"), animated: false });
  pager().onScrollBeginDrag(event(offset("bills")));
  pager().onScrollEndDrag(event(offset("bills")));
  pager().onMomentumScrollEnd(event(offset("cash")));
  render();
  check("cash");
  hooks.render(() => BooksPage({ header, bottomClearance, hawalaPinned: true }));
  assert.deepEqual(
    tabs().map((item) => item.props.testID),
    order.filter((key) => key !== "hawala").map((key) => "books-tab-" + key),
    "A pinned journal has a single entry in navigation",
  );
  const standalone = nodes(HawalaTab({ header, bottomClearance: 88 }));
  const journal = standalone.find((node) => node.type === "hawala")!;
  assert.ok(standalone.includes(header));
  assert.equal(journal.props.standalone, true);
  assert.equal(journal.props.book, book);
  assert.equal(journal.props.bottomClearance, 88);
  assert.ok(!standalone.some((node) => node.props.testID === "books-pager"));
  hooks.unmount();
}

console.log(
  "PASS book tabs: shared ledger, accessible paging, editor lock and reduced motion in EN/FA/PS",
);
