import assert from "node:assert/strict";
import { colors, goldBalance } from "../colors";
import { balanceFilterButton } from "./balance-filter-fixture";
import { formatMinorAmount, formatMoneyAmount, fromMinorUnits, toMinorUnits } from "../money";
import { currencyBalances, personCurrencyRows } from "../multi-currency-view";
import type { PersonWithBalance } from "../types";
import type { HomeCurrencyBalance } from "../../components/HomeBalanceSummary";
import {
  selectedCustomerCurrencyCodes,
  type CustomerBalanceFilter,
  type CustomerCurrencyFilter,
} from "../customer-list";
import {
  compileUI,
  deferred,
  flattenStyle,
  jsx,
  nodes,
  settleUI,
  uiHooks,
  type UINode,
} from "./ui-fixture";

const language = compileUI("../i18n", {
  "expo-localization": { getLocales: () => [{ languageCode: "en" }] },
  "./db": { getAppMeta: async () => null },
}) as typeof import("../i18n");
const style = (node: UINode) => flattenStyle(node.props.style) ?? {};
const text = (node: any): string =>
  Array.isArray(node)
    ? node.map(text).join(" ")
    : node && typeof node === "object"
      ? text(node.props?.children)
      : node == null
        ? ""
        : String(node);
const children = (node: UINode) =>
  [node.props.children].flat(Infinity).filter((row): row is UINode => !!row?.props);
const realPages = (scroll: UINode) =>
  children(scroll).filter((page) => /^home-balance-[A-Z]{3}$/.test(page.props.testID ?? ""));
const byId = (root: UINode, id: string) => nodes(root).find((node) => node.props.testID === id)!;
const isBalanceCell = (node: UINode) =>
  /^home-balance-(collect|pay)-/.test(node.props.testID ?? "");
const balanceCells = (page: UINode) => nodes(page).filter(isBalanceCell);
const balanceChip = (page: UINode) => nodes(page).find((node) => node.type === "Chip");
const { Chip } = compileUI("../../components/Chip", {
  "react/jsx-runtime": { jsx },
  "react-native": { View: "View", Text: "Text", StyleSheet: { create: (styles: any) => styles } },
  "../lib/colors": { colors, goldBalance },
  "../lib/direction": { useIsRTL: () => language.getLocale() !== "en" },
  "../lib/tokens": { radius: { sm: 8 }, typography: { caption: {} } },
});
const balanceCard = compileUI("../../components/BalanceCard", {
  "react/jsx-runtime": { jsx, jsxs: jsx },
  "react-native": { View: "View", Text: "Text", StyleSheet: { create: (styles: any) => styles } },
  "../lib/colors": { colors },
  "../lib/direction": {
    ltrIsolate: (value: string) => value,
    rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
  },
  "../lib/fonts": { fonts: { sansSemi: "sans" } },
  "../lib/tokens": { radius: { lg: 16 }, typography: { numHero: { fontFamily: "mono" } } },
  "./BalanceCardGlass": { BalanceCardGlass: "BalanceCardGlass" },
});
const navigation = (root: UINode) => byId(root, "home-balance-currency-navigation");
const summaryLabel = (root: UINode): string =>
  navigation(root)?.props.accessibilityLabel ??
  balanceCells(root)
    .map((node) => node.props.accessibilityLabel)
    .join(", ");
const quoteRow = (page: UINode) =>
  nodes(page).find((node) => children(node).filter(isBalanceCell).length === 2)!;
const currencySymbols: Record<string, string> = { AFN: "؋", USD: "$", EUR: "€" };
const currencyLabel = (code: string) => code;
const luminance = (color: string) => {
  assert.match(color, /^#[\da-f]{6}$/i);
  return [1, 3, 5]
    .map((at) => {
      const channel = parseInt(color.slice(at, at + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    })
    .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
};
const contrast = (foreground: string, background: string) => {
  const values = [luminance(foreground), luminance(background)];
  return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
};
const pageStep = (scroll: UINode): number =>
  scroll.props.snapToOffsets[1] ??
  style(children(scroll)[0]).width + flattenStyle(scroll.props.contentContainerStyle).gap;
type Balance = Omit<HomeCurrencyBalance, "collectCount" | "payCount"> &
  Partial<Pick<HomeCurrencyBalance, "collectCount" | "payCount">>;
// Existing motion fixtures model one customer per nonzero side unless the
// case explicitly exercises counts. Production values always supply counts.
const withCounts = (row: Balance): HomeCurrencyBalance => ({
  collectCount: row.collect > 0 ? 1 : 0,
  payCount: row.pay > 0 ? 1 : 0,
  ...row,
});
const countHeading = (side: "collect" | "pay", count: number | string) =>
  `${language.t(side === "collect" ? "home.total.label.collect" : "home.total.label.pay")} (${count})`;
const customerCount = (count: number | string) =>
  language.t(count === 1 ? "customers.filteredCount.one" : "customers.filteredCount.other", {
    count,
  });
type SummaryProps = {
  people: readonly PersonWithBalance[];
  balances?: readonly Balance[];
  currency?: string;
  gold?: boolean;
  searchOpen?: boolean;
  active?: boolean;
  direction?: CustomerBalanceFilter;
  currencyFilter?: CustomerCurrencyFilter;
  onDirectionChange?: (side: "collect" | "pay", currency: string) => void;
  interactionEnabled?: boolean;
};
function fixture(
  locale: "en" | "fa" | "ps",
  width = 390,
  fontScale = 1,
  height = 844,
  platform = "ios",
  initialProps: Partial<SummaryProps> = {},
) {
  language.setLocale(locale);
  let screenHeight = height;
  const hooks = uiHooks();
  let activeHooks = hooks;
  let animationCurrency: string | undefined;
  let animationPage: string | undefined;
  let sharedValueReads = 0;
  let insideAnimatedStyle = false;
  const cardHooks = new Map<string, ReturnType<typeof uiHooks>>();
  const cardCache = new Map<string, { props: Record<string, any>; tree: UINode }>();
  const cardRenders = new Map<string, number>();
  let renderedKeys = new Set<string>();
  const react = Object.fromEntries(
    Object.keys(hooks.react).map((name) => [
      name,
      (...args: any[]) => (activeHooks.react as any)[name](...args),
    ]),
  );
  react.useLayoutEffect = (...args: any[]) => (activeHooks.react.useEffect as any)(...args);
  react.memo = (
    component: (props: any) => UINode,
    compare: (before: any, after: any) => boolean,
  ) => {
    const memoized = (props: any) => component(props);
    memoized.compare = compare;
    return memoized;
  };
  const unmount = hooks.unmount;
  hooks.unmount = () => {
    for (const child of cardHooks.values()) child.unmount();
    cardHooks.clear();
    cardCache.clear();
    unmount();
  };
  let focused = true;
  let props: SummaryProps = { people: [], ...initialProps };
  const readerQuery = deferred<boolean>();
  const motionQuery = deferred<boolean>();
  let reducedMotion = true;
  let motionChanged = false;
  void motionQuery.promise.then((value) => {
    if (!motionChanged) reducedMotion = value;
  });
  const accessibility = new Map<string, Set<(value: boolean) => void>>();
  const appListeners = new Map<string, Set<(value: string) => void>>();
  const calls: { x: number; animated?: boolean }[] = [];
  const timers = new Map<number, { ms: number; run: () => void }>();
  const timerHistory: { ms: number; run: () => void }[] = [];
  const animations: {
    value: number;
    config: { duration: number };
    currency?: string;
    page?: string;
  }[] = [];
  let nextTimer = 0;
  const subscribe = <T>(
    map: Map<string, Set<(value: T) => void>>,
    event: string,
    callback: (value: T) => void,
  ) => {
    const listeners = map.get(event) ?? new Set();
    listeners.add(callback);
    map.set(event, listeners);
    return { remove: () => listeners.delete(callback) };
  };
  const summaryJsx = (type: any, props: Record<string, any>, key?: string): UINode => {
    if (
      type === balanceCard.BalanceCard ||
      type === balanceCard.BalanceHeadline ||
      type === balanceFilterButton.BalanceFilterButton
    )
      return type(props);
    if (typeof type === "function") {
      const currency = props.row.currency as string;
      const identity = key ?? currency;
      renderedKeys.add(identity);
      const previous = cardCache.get(identity);
      if (previous && type.compare?.(previous.props, props)) return previous.tree;
      let child = cardHooks.get(identity);
      if (!child) cardHooks.set(identity, (child = uiHooks()));
      const previousHooks = activeHooks;
      const previousCurrency = animationCurrency;
      const previousPage = animationPage;
      activeHooks = child;
      animationCurrency = currency;
      animationPage = identity;
      try {
        cardRenders.set(identity, (cardRenders.get(identity) ?? 0) + 1);
        const tree = child.render(() => type(props));
        cardCache.set(identity, { props, tree });
        return tree;
      } finally {
        activeHooks = previousHooks;
        animationCurrency = previousCurrency;
        animationPage = previousPage;
      }
    }
    if (type === "ScrollView" && props.ref && !props.ref.current)
      props.ref.current = {
        scrollTo: (options: { x: number; animated?: boolean }) => calls.push(options),
      };
    return jsx(type, props);
  };
  const module = compileUI(
    "../../components/HomeBalanceSummary",
    {
      react,
      "react/jsx-runtime": { jsx: summaryJsx, jsxs: summaryJsx },
      "expo-router": { useIsFocused: () => focused },
      "./SheetBackdrop": { useSheetMotionPreference: () => reducedMotion },
      "./BalanceCard": balanceCard,
      "./BalanceFilterButton": balanceFilterButton,
      "./Chip": { Chip: "Chip" },
      "react-native": {
        View: "View",
        ScrollView: "ScrollView",
        Platform: { OS: platform },
        AppState: {
          currentState: "active",
          addEventListener: (event: string, callback: (value: string) => void) =>
            subscribe(appListeners, event, callback),
        },
        AccessibilityInfo: {
          isScreenReaderEnabled: () => readerQuery.promise,
          isReduceMotionEnabled: () => motionQuery.promise,
          addEventListener: (event: string, callback: (value: boolean) => void) =>
            subscribe(accessibility, event, callback),
        },
        StyleSheet: { create: (v: any) => v },
        Dimensions: { get: () => ({ width, height: screenHeight }) },
        useWindowDimensions: () => ({ width, fontScale, height }),
      },
      "react-native-reanimated": {
        useSharedValue: (value: number) =>
          activeHooks.react.useRef({
            get value() {
              if (!insideAnimatedStyle) sharedValueReads++;
              return value;
            },
            set value(next: number) {
              value = next;
            },
          }).current,
        useAnimatedStyle: (updater: () => { width: number }) => ({
          get width() {
            insideAnimatedStyle = true;
            try {
              return updater().width;
            } finally {
              insideAnimatedStyle = false;
            }
          },
        }),
        withTiming: (value: number, config: { duration: number }) => {
          animations.push({ value, config, currency: animationCurrency, page: animationPage });
          return value;
        },
      },
      "../lib/colors": { colors, goldBalance },
      "../lib/customer-list": { selectedCustomerCurrencyCodes },
      "../lib/currency": {
        getCurrentCurrencyCode: () => "AFN",
        getCurrencyLabel: currencyLabel,
        getCurrencySymbol: (code: string) => currencySymbols[code] ?? code,
      },
      "../lib/direction": {
        useIsRTL: () => locale !== "en",
      },
      "../lib/format": { formatAmount: formatMoneyAmount },
      "../lib/money": { formatMinorAmount, toMinorUnits },
      "../lib/i18n": language,
      "../lib/multi-currency-view": { currencyBalances },
    },
    {
      setTimeout: (run: () => void, ms: number) => {
        const timer = { ms, run };
        const id = ++nextTimer;
        timers.set(id, timer);
        timerHistory.push(timer);
        return id;
      },
      clearTimeout: (id: number) => timers.delete(id),
    },
  ) as typeof import("../../components/HomeBalanceSummary");
  const render = (next: Partial<SummaryProps> = {}) => {
    props = { ...props, ...next };
    renderedKeys = new Set();
    const tree = hooks.render(() =>
      module.HomeBalanceSummary({ ...props, balances: props.balances?.map(withCounts) }),
    );
    for (const [identity, child] of cardHooks) {
      if (renderedKeys.has(identity)) continue;
      child.unmount();
      cardHooks.delete(identity);
      cardCache.delete(identity);
    }
    return tree;
  };
  const flush = async () => {
    await settleUI();
    render();
    await settleUI();
    render();
  };
  const scroll = () => nodes(hooks.tree).find((node) => node.type === "ScrollView")!;
  const measure = (measuredWidth = width - 32) => {
    scroll().props.onLayout({ nativeEvent: { layout: { width: measuredWidth, height: 132 } } });
    render();
  };
  const onScroll = (x: number) => {
    scroll().props.onScroll({ nativeEvent: { contentOffset: { x, y: 0 } } });
    render();
  };
  const momentumEnd = (x = calls.at(-1)?.x ?? 0) => {
    scroll().props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { x, y: 0 } } });
    render();
  };
  const beginDrag = () => {
    scroll().props.onScrollBeginDrag();
    render();
  };
  const endDrag = (x: number, velocity = 0) => {
    scroll().props.onScrollEndDrag({
      nativeEvent: { contentOffset: { x, y: 0 }, velocity: { x: velocity, y: 0 } },
    });
    render();
  };
  const settle = () => {
    for (const [id, timer] of [...timers]) {
      if (timer.ms === 5000) continue;
      timers.delete(id);
      timer.run();
    }
    render();
  };
  const advance = (emitNativeScroll = true) => {
    const pending = [...timers].filter(([, timer]) => timer.ms === 5000);
    assert.equal(pending.length, 1, "auto movement owns one five-second timeout");
    const [id, timer] = pending[0];
    assert.equal(timer.ms, 5000, "auto movement waits five seconds");
    timers.delete(id);
    timer.run();
    render();
    const call = calls.at(-1)!;
    assert.equal(call.animated, true);
    if (emitNativeScroll) {
      onScroll(call.x);
      momentumEnd(call.x);
    }
    return call;
  };
  render();
  return {
    module,
    hooks,
    render,
    flush,
    scroll,
    measure,
    onScroll,
    momentumEnd,
    beginDrag,
    endDrag,
    settle,
    advance,
    calls,
    timers,
    timerHistory,
    animations,
    cardRenders: () => new Map(cardRenders),
    sharedValueReads: () => sharedValueReads,
    ready: async (reader = false, motion = false) => {
      readerQuery.resolve(reader);
      motionQuery.resolve(motion);
      await flush();
    },
    setFocused: (value: boolean) => {
      focused = value;
      render();
    },
    setWidth: (value: number) => {
      width = value;
      render();
    },
    setFontScale: (value: number) => {
      fontScale = value;
      render();
    },
    setLocale: (value: "en" | "fa" | "ps") => {
      locale = value;
      language.setLocale(value);
      render();
    },
    setWindowHeight: (value: number) => {
      height = value;
      render();
    },
    setScreenHeight: (value: number) => {
      screenHeight = value;
      render();
    },
    emitAccessibility: (event: string, value: boolean) => {
      if (event === "reduceMotionChanged") {
        motionChanged = true;
        reducedMotion = value;
      }
      for (const callback of accessibility.get(event) ?? []) callback(value);
      render();
    },
    emitApp: (event: string, value = "") => {
      for (const callback of appListeners.get(event) ?? []) callback(value);
      render();
    },
    accessibility,
    appListeners,
  };
}
const balances = [
  { currency: "AFN", collect: 100, pay: 100, pending: false },
  { currency: "USD", collect: 0.3, pay: 9.12, pending: false },
  { currency: "EUR", collect: 0, pay: 0, pending: false },
].map(withCounts);
async function main() {
  for (const platform of ["ios", "android"]) {
    const current = fixture("en", 390, 1, 844, platform);
    current.render({
      balances: [
        ...balances,
        { currency: "EUR", collect: 0, pay: 0, pending: true },
        { currency: "GBP", collect: 7, pay: 3, pending: false },
      ],
      direction: "collect",
      onDirectionChange: () => {},
    });
    assert.equal(style(realPages(current.scroll())[0]).backgroundColor, colors.bgBalanceGlass);
    current.render({ gold: true });
    const pages = realPages(current.scroll());
    const tones = ["neutral", "pay", "neutral", "collect"] as const;
    assert.equal(pages.length, tones.length);
    for (const [i, page] of pages.entries()) {
      const tone = tones[i];
      const currency = page.props.testID.slice("home-balance-".length);
      const palette = goldBalance[tone];
      assert.equal(style(page).backgroundColor, colors.goldBlack);
      assert.equal(style(page).borderColor, colors.goldBorder);
      assert.ok(!nodes(page).some((node) => node.type === "BalanceCardGlass"));
      assert.equal(style(byId(page, "home-balance-net-amount-" + currency)).color, palette.fg);
      assert.equal(style(byId(page, "home-balance-currency-" + currency)).color, palette.fg);
      assert.ok(contrast(palette.fg, colors.goldBlack) >= 4.5);
      if (currency === "EUR") {
        assert.equal(balanceChip(page), undefined, "Pending balances have no badge");
      } else {
        const props = balanceChip(page)!.props;
        assert.equal(props.variant, tone);
        const chip = Chip(props);
        assert.equal(style(chip).backgroundColor, palette.bg);
        assert.equal(style(chip.props.children).color, palette.fg);
        assert.ok(contrast(palette.fg, palette.bg) >= 4.5);
      }
      assert.equal(style(quoteRow(page)).borderTopColor, colors.goldBorder);
      const [collect, pay] = balanceCells(page);
      assert.equal(collect.props.accessibilityState.selected, true);
      assert.equal(pay.props.accessibilityState.selected, false);
      assert.equal(style(collect).backgroundColor, colors.goldBg);
      for (const cell of [collect, pay]) {
        for (const label of nodes(cell).filter((node) => node.type === "Text"))
          assert.equal(style(label).color, colors.textInverted);
      }
    }
    current.render({ direction: "pay" });
    const [compact, selected] = balanceCells(realPages(current.scroll())[0]);
    assert.equal(style(selected).backgroundColor, goldBalance.pay.bg);
    assert.equal(byId(compact, "home-balance-count-collect-AFN").props.numberOfLines, 1);
    assert.equal(goldBalance.collect.fg, colors.goldLight);
    assert.equal(goldBalance.neutral.fg, colors.textInverted);
    assert.equal(goldBalance.pay.fg, "#FF8580");
    current.render({ gold: false });
    assert.equal(style(realPages(current.scroll())[0]).backgroundColor, colors.bgBalanceGlass);
    assert.ok(
      nodes(realPages(current.scroll())[0]).some((node) => node.type === "BalanceCardGlass"),
    );
    current.hooks.unmount();
  }
  for (const locale of ["en", "fa", "ps"] as const) {
    for (const platform of ["ios", "android"]) {
      const current = fixture(locale, 320, 1, 568, platform);
      const counted = [
        { currency: "AFN", collect: 100, pay: 100, collectCount: 2, payCount: 1, pending: false },
        { currency: "USD", collect: 100, pay: 0, collectCount: 3, payCount: 0, pending: false },
      ];
      current.render({ balances: counted, direction: "collect", onDirectionChange: () => {} });
      for (const row of counted) {
        for (const side of ["collect", "pay"] as const) {
          const count = row[side === "collect" ? "collectCount" : "payCount"];
          const label = customerCount(count);
          assert.equal(
            text(byId(current.hooks.tree, `home-balance-count-${side}-${row.currency}`)),
            countHeading(side, count),
          );
          assert.ok(
            byId(
              current.hooks.tree,
              `home-balance-${side}-${row.currency}`,
            ).props.accessibilityLabel.includes(label),
          );
        }
      }
      assert.equal(
        byId(current.hooks.tree, "home-balance-amount-pay-AFN"),
        undefined,
        "the collapsed pay side still shows its customer count while its amount is spoken",
      );
      const renderedBefore = current.cardRenders().get("AFN:real")!;
      current.render({
        balances: counted.map((row) =>
          row.currency === "AFN" ? { ...row, collectCount: 4, payCount: 5 } : row,
        ),
      });
      assert.ok(
        current.cardRenders().get("AFN:real")! > renderedBefore,
        "count-only changes invalidate Android memoized cards",
      );
      assert.equal(
        text(byId(current.hooks.tree, "home-balance-count-collect-AFN")),
        countHeading("collect", 4),
      );
      assert.equal(
        text(byId(current.hooks.tree, "home-balance-count-pay-AFN")),
        countHeading("pay", 5),
      );
      assert.ok(summaryLabel(current.hooks.tree).includes(customerCount(4)));
      current.setFontScale(2);
      for (const side of ["collect", "pay"] as const) {
        const count = byId(current.hooks.tree, `home-balance-count-${side}-AFN`);
        assert.equal(count.props.numberOfLines, undefined);
        assert.notEqual(count.props.adjustsFontSizeToFit, true);
      }
      current.hooks.unmount();
    }
  }
  for (const locale of ["en", "fa", "ps"] as const) {
    for (const fontScale of [1.4, 2, 3]) {
      const current = fixture(locale, 320, fontScale);
      current.render({ balances, onDirectionChange: () => {} });
      current.measure(288);
      const pages = realPages(current.scroll());
      assert.equal(
        flattenStyle(current.scroll().props.contentContainerStyle).alignItems,
        "stretch",
      );
      for (const page of pages) {
        assert.equal(
          style(page).height,
          undefined,
          "large-text pages measure their natural height",
        );
        assert.equal(style(quoteRow(page)).flexDirection, "column");
        for (const cell of balanceCells(page)) assert.equal(style(cell).width, 286);
        for (const amount of nodes(page).filter((node) =>
          /-amount-(collect|pay)-/.test(node.props.testID ?? ""),
        )) {
          assert.equal(amount.props.maxFontSizeMultiplier, 0);
          assert.equal(amount.props.adjustsFontSizeToFit, false);
          assert.equal(amount.props.numberOfLines, undefined);
        }
      }
      assert.equal(
        style(current.scroll()).height,
        undefined,
        "carousel uses the tallest natural page without a fixed viewport",
      );
      current.setLocale(locale === "en" ? "fa" : "en");
      assert.equal(style(current.scroll()).height, undefined);
      current.render({ direction: "collect" });
      for (const page of realPages(current.scroll()))
        assert.deepEqual(
          balanceCells(page).map((cell) => style(cell).width),
          [286, 286],
        );
      current.setFontScale(1);
      assert.equal(
        style(current.scroll()).height,
        undefined,
        "the footer returns to its natural height at normal text size",
      );
      current.hooks.unmount();
      assert.equal(current.hooks.lateWrites, 0);
    }
  }
  for (const locale of ["en", "fa", "ps"] as const)
    for (const platform of ["ios", "android"]) {
      const current = fixture(locale, 320, 1.3, 568, platform);
      const changes: ["collect" | "pay", string][] = [];
      current.render({
        balances,
        onDirectionChange: (direction, currency) => changes.push([direction, currency]),
      });
      await current.ready();
      current.measure(288);
      const cells = () => balanceCells(realPages(current.scroll())[0]);
      assert.equal(
        current.hooks.tree.props.accessible,
        false,
        "The summary never swallows its buttons",
      );
      assert.ok(cells().every((cell) => cell.props.accessibilityRole === "button"));
      assert.equal(style(cells()[0]).width, style(cells()[1]).width);
      assert.equal(
        current.animations.length,
        0,
        "Initial accessibility queries do not animate a stable pair",
      );
      cells()[0].props.onPress();
      current.render();
      assert.deepEqual(changes, [["collect", "AFN"]]);
      assert.equal(current.timers.size, 0, "Tapping a balance permanently stops currency autoplay");
      assert.ok(
        text(cells()[1]).includes("100"),
        "Controlled cards wait for the parent filter to change",
      );
      current.render({ direction: "collect" });
      const [expanded, compact] = cells();
      assert.equal(style(expanded).minHeight, 66);
      assert.equal(style(expanded).backgroundColor, colors.entryActionReceived);
      assert.equal(
        style(byId(expanded, "home-balance-amount-collect-AFN")).color,
        colors.entryActionReceivedText,
      );
      assert.equal(style(byId(expanded, "home-balance-content-collect-AFN")).width, 142);
      assert.equal(style(byId(compact, "home-balance-content-pay-AFN")).width, 107);
      assert.equal(byId(compact, "home-balance-count-pay-AFN").props.numberOfLines, 1);
      assert.equal(
        style(byId(compact, "home-balance-count-pay-AFN")).writingDirection,
        locale === "en" ? "ltr" : "rtl",
      );
      assert.ok(style(expanded).width > style(compact).width);
      assert.equal(
        style(expanded).width + style(compact).width,
        286,
        "Animated cells fill exactly the bordered viewport",
      );
      assert.equal(expanded.props.accessibilityState.selected, true);
      assert.equal(compact.props.accessibilityState.selected, false);
      assert.ok(text(expanded).includes("100"));
      assert.ok(
        !text(compact).includes("100"),
        "The opposite side shrinks to a labeled button without an amount",
      );
      assert.ok(text(compact).includes(language.t("home.total.label.pay")));
      assert.ok(
        compact.props.accessibilityLabel.includes("100"),
        "The opposite total remains available to screen readers",
      );
      assert.equal(current.animations.at(-1)?.config.duration, 200);
      const animationCount = current.animations.length;
      current.render({ balances: balances.map((row) => ({ ...row, collect: row.collect + 1 })) });
      current.render({ searchOpen: true });
      assert.equal(
        current.animations.length,
        animationCount,
        "Amount refreshes and the keyboard do not restart expansion",
      );
      expanded.props.onPress();
      assert.deepEqual(
        changes.at(-1),
        ["collect", "AFN"],
        "Selected-side taps report their currency for the parent to toggle the full filter",
      );
      compact.props.onPress();
      assert.deepEqual(
        changes.at(-1),
        ["pay", "AFN"],
        "The compact opposite button reports its direction and currency",
      );
      current.render({ direction: "pay" });
      assert.ok(style(cells()[1]).width > style(cells()[0]).width);
      const collectLabel = byId(cells()[0], "home-balance-count-collect-AFN");
      assert.equal(collectLabel.props.numberOfLines, 1, "Swiping left keeps the label on one line");
      assert.equal(collectLabel.props.adjustsFontSizeToFit, true);
      assert.equal(style(collectLabel).width, "100%");
      assert.equal(cells()[1].props.accessibilityState.selected, true);
      assert.ok(!text(cells()[0]).includes("101"));
      current.emitAccessibility("reduceMotionChanged", true);
      const beforeReducedMotion = current.animations.length;
      current.render({ direction: "all" });
      assert.equal(
        current.animations.length,
        beforeReducedMotion,
        "Reduce Motion applies width changes immediately",
      );
      assert.equal(style(cells()[0]).width, style(cells()[1]).width);
      assert.equal(
        realPages(current.scroll())[1].props.importantForAccessibility,
        "no-hide-descendants",
      );
      navigation(current.hooks.tree).props.onAccessibilityAction({
        nativeEvent: { actionName: "increment" },
      });
      current.render();
      assert.equal(realPages(current.scroll())[1].props.importantForAccessibility, "auto");
      assert.equal(
        realPages(current.scroll())[0].props.importantForAccessibility,
        "no-hide-descendants",
      );

      const retainedPress = cells()[0].props.onPress;
      const beforeDisabled = changes.length;
      current.render({ interactionEnabled: false });
      assert.ok(
        cells().every((cell) => cell.props.disabled && cell.props.accessibilityState.disabled),
      );
      retainedPress();
      assert.equal(
        changes.length,
        beforeDisabled,
        "A retained press cannot act after the summary is disabled",
      );
      current.render({ interactionEnabled: true, active: false });
      retainedPress();
      assert.equal(changes.length, beforeDisabled);
      current.render({ active: true });
      current.setFocused(false);
      retainedPress();
      assert.equal(changes.length, beforeDisabled);
      current.setFocused(true);
      current.hooks.unmount();
      retainedPress();
      assert.equal(
        changes.length,
        beforeDisabled,
        "Unmounted cards cannot change another screen's filter",
      );
      assert.equal(current.hooks.lateWrites, 0);
    }
  for (const platform of ["ios", "android"]) {
    const current = fixture("fa", 320, 1.3, 568, platform);
    const scopedBalances = [
      balances[0],
      balances[1],
      { currency: "EUR", collect: 7, pay: 3, pending: false },
    ];
    const changes: ["collect" | "pay", string][] = [];
    current.render({
      balances: scopedBalances,
      onDirectionChange: (side, currency) => changes.push([side, currency]),
    });
    await current.ready();
    current.measure(288);
    const cells = (currency: string) =>
      balanceCells(byId(current.hooks.tree, `home-balance-${currency}`));
    const widths = (currency: string) => cells(currency).map((cell) => style(cell).width);
    const halves = [143, 143];
    const assertEqualPair = (currency: string) => {
      assert.deepEqual(widths(currency), halves, `${currency} retains its equal-width pair`);
      assert.ok(cells(currency).every((cell) => !cell.props.accessibilityState.selected));
    };
    current.advance();
    assert.deepEqual(changes, [], "Automatic currency movement never filters customers");
    for (const currency of ["AFN", "USD", "EUR"]) assertEqualPair(currency);
    current.render({ direction: "collect", currencyFilter: " usd " });
    assert.deepEqual(widths("USD"), [166, 120]);
    assertEqualPair("AFN");
    assertEqualPair("EUR");
    assert.deepEqual(
      current.animations.map((animation) => animation.currency),
      ["USD"],
      "Only the selected currency owns an expansion animation",
    );
    assert.ok(text(cells("AFN")[0]).includes("100") && text(cells("AFN")[1]).includes("100"));
    assert.equal(cells("USD")[0].props.accessibilityState.selected, true);

    current.scroll().props.onScrollBeginDrag();
    current.onScroll(pageStep(current.scroll()));
    navigation(current.hooks.tree).props.onAccessibilityAction({
      nativeEvent: { actionName: "increment" },
    });
    current.render();
    assert.deepEqual(
      changes,
      [],
      "Currency swipes and assistive navigation never filter customers",
    );
    assert.deepEqual(widths("USD"), [166, 120]);
    assertEqualPair("EUR");
    cells("AFN")[1].props.onPress();
    cells("USD")[0].props.onPress();
    assert.deepEqual(
      changes,
      [
        ["pay", "AFN"],
        ["collect", "USD"],
      ],
      "Every card reports its own currency, including a previously selected side",
    );
    assertEqualPair("AFN");

    current.render({ direction: "pay", currencyFilter: ["AFN"] });
    assert.deepEqual(widths("AFN"), [120, 166]);
    assertEqualPair("USD");
    assertEqualPair("EUR");
    assert.ok(
      current.animations.every((animation) => animation.currency !== "EUR"),
      "Unrelated currency cards never restart an animation",
    );
    current.render({ currencyFilter: [" usd ", "AFN", "USD"] });
    assert.deepEqual(widths("AFN"), [120, 166]);
    assert.deepEqual(widths("USD"), [120, 166]);
    assertEqualPair("EUR");
    current.render({ direction: "collect", currencyFilter: undefined });
    for (const currency of ["AFN", "USD", "EUR"])
      assert.deepEqual(
        widths(currency),
        [166, 120],
        "A global list swipe expands the selected direction for every currency",
      );
    current.render({ direction: "all", currencyFilter: "USD" });
    for (const currency of ["AFN", "USD", "EUR"]) assertEqualPair(currency);

    const removedPress = cells("EUR")[0].props.onPress;
    const beforeRemoval = changes.length;
    current.render({ balances });
    removedPress();
    assert.equal(
      changes.length,
      beforeRemoval,
      "Removed currency cards cannot apply stale filters",
    );
    const retainedPress = cells("USD")[1].props.onPress;
    current.emitApp("change", "background");
    retainedPress();
    assert.equal(changes.length, beforeRemoval, "Background cards cannot apply retained presses");
    current.emitApp("change", "active");
    if (platform === "android") {
      current.emitApp("blur");
      retainedPress();
      assert.equal(changes.length, beforeRemoval, "Android window blur disables retained presses");
      current.emitApp("focus");
    }
    const replacement: ["collect" | "pay", string][] = [];
    current.render({ onDirectionChange: (side, currency) => replacement.push([side, currency]) });
    retainedPress();
    assert.deepEqual(replacement, [["pay", "USD"]], "Retained presses use the latest callback");
    current.hooks.unmount();
    assert.equal(current.hooks.lateWrites, 0);
  }
  {
    const current = fixture("en", 390, 1, 844, "ios", {
      balances,
      direction: "collect",
      currencyFilter: "USD",
    });
    await current.ready();
    current.measure();
    assert.equal(current.timers.size, 1);
    const timer = [...current.timers.values()][0];
    current.render({ currencyFilter: [" usd ", "USD"] });
    assert.equal(
      current.timers.size,
      1,
      "Equivalent normalized currency choices preserve autoplay",
    );
    current.render({ currencyFilter: "AFN" });
    assert.equal(current.timers.size, 1, "An external currency filter preserves autoplay");
    assert.equal(
      [...current.timers.values()][0],
      timer,
      "External currency filters keep the existing autoplay cadence",
    );
    current.advance();
    current.render({ currencyFilter: undefined });
    assert.equal(current.timers.size, 1);
    current.hooks.unmount();
  }
  for (const locale of ["en", "fa", "ps"] as const) {
    for (const searchOpen of [false, true]) {
      const current = fixture(locale);
      const root = current.render({
        people: [],
        balances,
        currency: "AFN",
        searchOpen,
      }) as UINode;
      assert.equal(style(root).direction, "ltr");
      assert.ok(
        children(current.scroll()).every(
          (page) =>
            style(quoteRow(page)).flexDirection === "row" &&
            style(quoteRow(page)).direction === "ltr",
        ),
        "collect/pay positions stay physical LTR on every page",
      );
      assert.equal(style(root).marginBottom, 16, "search keeps the normal card spacing");
      const pages = children(current.scroll());
      const cards = pages.flatMap(balanceCells);
      assert.equal(cards.length, 4);
      assert.ok(
        pages.every(
          (page) => luminance(style(page).backgroundColor) > 0.8 && style(page).borderWidth === 1,
        ),
        "each denomination has one bordered light board",
      );
      assert.ok(text(cards[0]).includes(language.t("home.total.label.collect")));
      assert.ok(text(cards[1]).includes(language.t("home.total.label.pay")));
      for (const [index, page] of pages.entries()) {
        const row = balances[index];
        const [collect, pay] = balanceCells(page);
        const material = nodes(page).find((node) => node.type === "BalanceCardGlass")!;
        const tone = index === 0 ? "neutral" : "pay";
        assert.equal(material.props.tone, tone);
        const badge = balanceChip(page)!;
        assert.equal(badge.props.variant, tone);
        assert.equal(
          badge.props.label,
          language.t(index === 0 ? "home.total.net" : "home.total.net.pay").toUpperCase(),
        );
        assert.equal(collect.props.testID, `home-balance-collect-${row.currency}`);
        assert.equal(pay.props.testID, `home-balance-pay-${row.currency}`);
        assert.equal(
          text(byId(page, `home-balance-currency-${row.currency}`)),
          currencyLabel(row.currency),
        );
        assert.equal(
          text(page).split(row.currency).length - 1,
          1,
          "the denomination is printed once in its shared header",
        );
        assert.ok(!text(collect).includes(row.currency) && !text(pay).includes(row.currency));
        assert.deepEqual(
          nodes(page)
            .filter((node) => node.type === "Text")
            .map(text),
          [
            index === 0 ? "0" : "8.82",
            currencyLabel(row.currency),
            countHeading("collect", row.collectCount),
            formatMoneyAmount(row.collect),
            countHeading("pay", row.payCount),
            formatMoneyAmount(row.pay),
          ],
          "net uses only this currency and keeps both original balances and customer counts",
        );
        assert.equal(style(pay).borderLeftWidth, 1, "a fine separator divides the paired values");
        const amounts = nodes(page).filter((node) =>
          /-amount-(collect|pay)-/.test(node.props.testID ?? ""),
        );
        for (const label of nodes(page).filter((node) => node.type === "Text")) {
          const background = style(page).backgroundColor;
          assert.ok(
            contrast(style(label).color, background) >= 4.5,
            "currency, captions and exact balances stay readable against their light surfaces",
          );
        }
        assert.ok(
          amounts.every(
            (amount) =>
              style(amount).fontSize === 15 &&
              style(amount).color === colors.textEmphasis &&
              style(amount).fontFamily === "mono" &&
              style(amount).fontVariant.includes("tabular-nums"),
          ),
          "financial digits retain stable mono columns",
        );
      }
      assert.ok(text(root).includes("AFN") && text(root).includes("USD"));
      assert.ok(!text(root).includes("EUR"), "unused zero currency omitted");
      assert.ok(
        text(cards[0]).includes("100") && text(cards[1]).includes("100"),
        "opposing balances never cancel",
      );
      assert.ok(text(cards[2]).includes("0.30") && text(cards[3]).includes("9.12"));
      assert.equal(current.scroll().props.horizontal, true);
      assert.equal(current.scroll().props.pagingEnabled, undefined);
      assert.equal(style(current.scroll()).direction, "ltr");
      assert.equal(
        style(current.scroll()).height,
        undefined,
        "search uses the same content-sized card as the customer page",
      );
      current.measure();
      assert.equal(
        current.scroll().props.snapToInterval,
        undefined,
        "native snapping uses absolute page boundaries",
      );
      assert.deepEqual(current.scroll().props.snapToOffsets, [0, 370]);
      assert.ok(
        children(current.scroll()).every((page) => style(page).width === 358),
        "every 390px-screen currency page fills the measured 358px viewport",
      );
      const contentStyle = flattenStyle(current.scroll().props.contentContainerStyle);
      assert.equal(contentStyle.paddingRight ?? 0, 0, "the final page has no peek padding");
      const pageCount = children(current.scroll()).length;
      const contentWidth = pageCount * 358 + (pageCount - 1) * contentStyle.gap;
      assert.equal(
        contentWidth - 358,
        current.scroll().props.snapToOffsets.at(-1),
        "the last snap lands at the content end without a clipped sliver",
      );
      assert.equal(
        byId(current.hooks.tree, "home-balance-edge-fades"),
        undefined,
        "the light board has no edge-fade overlay",
      );
      await current.ready();
      assert.equal(current.timers.size, searchOpen ? 0 : 1);
      current.hooks.unmount();
    }
  }
  for (const locale of ["en", "fa", "ps"] as const) {
    for (const platform of ["ios", "android"]) {
      const current = fixture(locale, 320, 1.8, 568, platform);
      for (const currency of ["AFN", "USD", "XYZ"]) {
        const root = current.render({
          currency,
          balances: [
            { currency, collect: 12.34, pay: 5.67, pending: false },
            { currency: "EUR", collect: 0, pay: 0, pending: false },
          ],
        }) as UINode;
        const page = realPages(current.scroll())[0];
        assert.equal(children(current.scroll()).length, 1);
        assert.equal(byId(root, `home-balance-currency-${currency}`), undefined);
        const net = byId(root, `home-balance-net-${currency}`);
        assert.equal(
          balanceChip(page)!.props.label,
          language.t("home.total.net.collect").toUpperCase(),
        );
        assert.equal(text(byId(net, `home-balance-net-amount-${currency}`)), "6.67");
        assert.ok(
          net.props.accessibilityLabel.includes(
            `${currency}, ${language.t("home.total.net.collect")}: 6.67`,
          ),
        );
        assert.equal(style(net).flexWrap, "wrap");
        assert.ok(
          !nodes(page).some((node) => style(node).backgroundColor === colors.bgMuted),
          "one visible currency has no gray header or reserved header row",
        );
        assert.deepEqual(
          nodes(page)
            .filter((node) => /-amount-(collect|pay)-/.test(node.props.testID ?? ""))
            .map(text),
          ["12.34", "5.67"],
          "each amount keeps its exact digits",
        );
        const symbol = byId(root, `home-balance-symbol-${currency}`);
        assert.equal(text(symbol), currencySymbols[currency] ?? currency);
        assert.equal(style(net).direction, "ltr");
        assert.equal(style(net).flexDirection, "row");
        assert.equal(children(net)[1], symbol, "the unit follows the value in every language");
        assert.equal(style(quoteRow(page)).direction, "ltr");
        assert.equal(current.scroll().props.scrollEnabled, false);
        assert.equal(style(current.scroll()).height, undefined);
        assert.ok(summaryLabel(root).includes(currency));
      }
      current.hooks.unmount();
    }
  }
  {
    const current = fixture("fa", 320, 1.8, 568);
    const root = current.render({
      people: [],
      searchOpen: true,
      balances: [{ currency: "USD", collect: 123456789.01, pay: 8.76, pending: false }],
    }) as UINode;
    assert.equal(
      style(quoteRow(realPages(current.scroll())[0])).flexDirection,
      "column",
      "large-text totals stack in received/pay order",
    );
    assert.equal(
      style(current.scroll()).height,
      undefined,
      "search preserves the natural text card height",
    );
    const numbers = nodes(root).filter((node) =>
      /-amount-(collect|pay)-/.test(node.props.testID ?? ""),
    );
    assert.equal(numbers.length, 2);
    assert.equal(
      text(numbers[0]),
      "123,456,789.01",
      "complete amount, no abbreviation or rounding",
    );
    assert.equal(text(numbers[1]), "8.76");
    current.measure();
    await current.ready();
    assert.equal(current.scroll().props.scrollEnabled, false);
    assert.equal(current.timers.size, 0, "a single denomination never rotates");
    current.hooks.unmount();
  }
  {
    const current = fixture("en");
    const { module } = current;
    const rows = module.visibleCurrencyBalances(balances, "AFN");
    assert.deepEqual(
      rows.map((row) => row.currency),
      ["AFN", "USD"],
    );
    assert.deepEqual(module.visibleCurrencyBalances([], "USD"), [
      { currency: "USD", collect: 0, pay: 0, collectCount: 0, payCount: 0, pending: false },
    ]);
    const pending = current.render({
      people: [],
      balances: [{ currency: "USD", collect: 500, pay: 12, pending: true }],
    }) as UINode;
    assert.ok(text(pending).includes("…"));
    assert.ok(
      !text(pending).includes("500"),
      "unknown shared values are not presented as confirmed",
    );
    const pendingAmounts = nodes(pending).filter((node) =>
      /-amount-(collect|pay)-/.test(node.props.testID ?? ""),
    );
    assert.deepEqual(pendingAmounts.map(text), ["…", "…"]);
    const pendingNet = byId(pending, "home-balance-net-USD");
    assert.equal(text(byId(pendingNet, "home-balance-net-amount-USD")), "…");
    assert.ok(pendingNet.props.accessibilityLabel.includes(language.t("home.total.pending")));
    assert.ok(!nodes(pendingNet).some((node) => node.type === "Icon"));
    assert.equal(balanceChip(pending), undefined);
    assert.equal(
      nodes(pending).find((node) => node.type === "BalanceCardGlass")!.props.tone,
      "neutral",
    );
    for (const side of ["collect", "pay"] as const)
      assert.equal(
        text(byId(pending, `home-balance-count-${side}-USD`)),
        countHeading(side, "…"),
        "partial known-customer counts are not presented as complete",
      );
    assert.ok(
      pendingAmounts.every((amount) => style(amount).color === colors.textEmphasis),
      "unknown balances are neutral rather than directional claims",
    );
    const empty = current.render({ balances: [], currency: "USD" });
    assert.equal(balanceChip(empty)!.props.label, "NET BALANCE");
    assert.equal(balanceChip(empty)!.props.variant, "neutral");
    const zeroAmounts = nodes(empty).filter((node) =>
      /-amount-(collect|pay)-/.test(node.props.testID ?? ""),
    );
    assert.deepEqual(zeroAmounts.map(text), ["0", "0"]);
    assert.equal(text(byId(empty, "home-balance-net-amount-USD")), "0");
    for (const side of ["collect", "pay"] as const)
      assert.equal(text(byId(empty, `home-balance-count-${side}-USD`)), countHeading(side, 0));
    assert.ok(zeroAmounts.every((amount) => style(amount).color === colors.textEmphasis));
    assert.equal(byId(empty, "home-balance-currency-USD"), undefined);
    assert.ok(summaryLabel(empty).includes("USD"));
    assert.ok(!summaryLabel(empty).includes("$"));
    current.hooks.unmount();
  }
  {
    const current = fixture("en");
    const many = ["AFN", "USD", "EUR", "PKR", "IRR", "AED", "SAR", "INR", "GBP", "JPY", "CHF"].map(
      (currency, index) => ({ currency, collect: index + 1, pay: index + 2, pending: false }),
    );
    many.push({ currency: "CAD", collect: 0, pay: 0, pending: true });
    const root = current.render({ balances: many });
    const pairs = children(current.scroll());
    assert.equal(pairs.length, many.length, "no currency count cap hides active denominations");
    for (const row of many)
      assert.ok(text(root).includes(row.currency), `${row.currency} remains reachable by swipe`);
    assert.equal(pairs.flatMap(balanceCells).length, many.length * 2);
    current.hooks.unmount();
  }
  // Android converts each absolute DIP offset to physical pixels. Rounding
  // one interval first would accumulate over many currencies at this density.
  {
    const current = fixture("en", 390, 1, 844, "android");
    const many = Array.from({ length: 64 }, (_, index) => ({
      currency: `A${String.fromCharCode(65 + Math.floor(index / 26))}${String.fromCharCode(65 + (index % 26))}`,
      collect: index + 1,
      pay: index + 2,
      pending: false,
    }));
    current.render({ balances: many });
    await current.ready();
    current.measure();
    const scroll = current.scroll();
    const pages = children(scroll);
    assert.equal(
      pages.length,
      66,
      "Large currency sets add two loop pages rather than copying the list repeatedly",
    );
    const gap = flattenStyle(scroll.props.contentContainerStyle).gap;
    const pageWidth = style(pages[0]).width;
    const step = pageStep(scroll);
    const offsets: number[] = scroll.props.snapToOffsets;
    assert.equal(scroll.props.snapToInterval, undefined);
    assert.deepEqual(
      offsets,
      pages.map((_, index) => index * (pageWidth + gap)),
    );
    const contentWidth = pages.length * pageWidth + (pages.length - 1) * gap;
    assert.equal(
      offsets.at(-1),
      contentWidth - pageWidth,
      "all 64 denominations and the wrap duplicate end at a complete physical page",
    );
    const density = 2.625;
    assert.ok(
      offsets.every((offset) => Math.abs(Math.floor(offset * density) / density - offset) < 1),
      "absolute native pixel rounding stays within one DIP on every page",
    );
    const roundedIntervalEnd = (Math.floor(step * density) / density) * (pages.length - 1);
    assert.ok(
      Math.abs(roundedIntervalEnd - offsets.at(-1)!) > 1,
      "the regression density would expose accumulated interval drift",
    );
    current.hooks.unmount();
  }
  // Safe integer cents near the maximum cannot all round-trip through major
  // units. This largest nearby round-trippable total retains every digit.
  const largestExactTotal = fromMinorUnits(Number.MAX_SAFE_INTEGER - 1);
  const largestExactText = "90,071,992,547,409.90";
  assert.equal(formatMoneyAmount(largestExactTotal), largestExactText);
  for (const platform of ["ios", "android"]) {
    const current = fixture("en", 320, 1, 568, platform);
    for (const [collect, pay, label, value, color, tone] of [
      [0.3, 0.1, "They owe you", "0.20", colors.collectStrong, "collect"],
      [0.1, 0.3, "You owe them", "0.20", colors.payStrong, "pay"],
      [50, 50, "Net balance", "0", colors.textEmphasis, "neutral"],
      [
        largestExactTotal,
        0.03,
        "They owe you",
        "90,071,992,547,409.87",
        colors.collectStrong,
        "collect",
      ],
    ] as const) {
      const root = current.render({
        direction: "pay",
        balances: [
          { currency: "AFN", collect, pay, pending: false },
          { currency: "USD", collect: 33, pay: 71, pending: false },
        ],
      });
      const net = byId(root, "home-balance-net-AFN");
      const amount = byId(net, "home-balance-net-amount-AFN");
      assert.equal(text(amount), value);
      assert.equal(style(amount).color, color);
      assert.equal(style(amount).writingDirection, "ltr");
      const page = byId(root, "home-balance-AFN");
      assert.equal(balanceChip(page)!.props.label, label.toUpperCase());
      assert.equal(balanceChip(page)!.props.variant, tone);
      assert.equal(nodes(page).find((node) => node.type === "BalanceCardGlass")!.props.tone, tone);
      assert.equal(net.props.accessibilityLabel, `AFN, ${label}: ${value}`);
      assert.ok(summaryLabel(root).includes(`${label}: ${value}`));
      assert.equal(text(byId(root, "home-balance-net-amount-USD")), "38");
    }
    current.hooks.unmount();
  }
  for (const searchOpen of [false, true]) {
    const current = fixture("fa", 320, 1.8);
    current.render({
      searchOpen,
      balances: [
        { currency: "USD", collect: largestExactTotal, pay: largestExactTotal, pending: false },
      ],
    });
    current.measure(288);
    const root = current.hooks.tree;
    const page = realPages(current.scroll())[0];
    const cards = balanceCells(page);
    const amounts = nodes(page).filter((node) =>
      /-amount-(collect|pay)-/.test(node.props.testID ?? ""),
    );
    assert.equal(amounts.length, 2);
    for (const [index, amount] of amounts.entries()) {
      assert.equal(
        text(amount),
        largestExactText,
        "maximum totals keep every grouped digit and cent in visible JSX",
      );
      assert.equal(amount.props.adjustsFontSizeToFit, false);
      assert.equal(amount.props.numberOfLines, undefined);
      assert.equal(amount.props.maxFontSizeMultiplier, 0);
      assert.equal(style(amount).writingDirection, "ltr");
      assert.equal(style(cards[index]).width, 286, "each total uses a full-width row");
      assert.equal(amount.props.minimumFontScale, undefined, "large totals wrap without shrinking");
    }
    assert.equal(
      summaryLabel(root).split(largestExactText).length - 1,
      2,
      "assistive output preserves the entire collect and pay totals",
    );
    assert.ok(summaryLabel(root).includes("USD"));
    current.hooks.unmount();
  }
  const rotatingBalances = [
    balances[0],
    balances[1],
    { currency: "EUR", collect: 7, pay: 3, pending: false },
  ];
  const widerBalances = [
    ...rotatingBalances,
    { currency: "GBP", collect: 41, pay: 42, pending: false },
    { currency: "CAD", collect: 51, pay: 52, pending: false },
    { currency: "AUD", collect: 61, pay: 62, pending: false },
  ];
  const changedCards = (before: Map<string, number>, after: Map<string, number>) =>
    [...after]
      .filter(([key, count]) => count !== (before.get(key) ?? 0))
      .map(([key]) => key)
      .sort();
  const cardWidths = (root: UINode, id: string) =>
    nodes(byId(root, id))
      .filter((node) => node.type === "Animated.Pressable")
      .map((cell) => style(cell).width);
  {
    const current = fixture("en", 390, 1, 844, "android", { balances: widerBalances });
    await current.ready();
    current.measure();
    const step = pageStep(current.scroll());
    let direction: "collect" | "pay" = "pay";
    const checkWindow = (x: number, updating: string[], animated: string[], message: string) => {
      current.onScroll(x);
      const before = current.cardRenders();
      current.animations.length = 0;
      direction = direction === "collect" ? "pay" : "collect";
      current.render({ direction });
      assert.deepEqual(
        changedCards(before, current.cardRenders()),
        updating.slice().sort(),
        message,
      );
      assert.deepEqual(
        current.animations.map((animation) => animation.page).sort(),
        animated.slice().sort(),
        `${message}: only actual intersecting card rectangles animate`,
      );
    };
    for (const gapOffset of [-12, -6, -0.49, -0.00001, 0, 0.00001, 0.49, 6, 12])
      checkWindow(
        step * 4 + gapOffset,
        ["EUR:real", "GBP:real", "CAD:real"],
        ["GBP:real"],
        "Native fractional snap offsets and empty gutters retain exactly one visible card plus its neighbors",
      );
    checkWindow(
      step * 4 - 12.01,
      ["USD:real", "EUR:real", "GBP:real", "CAD:real"],
      ["EUR:real", "GBP:real"],
      "Even a tiny genuine previous-card intersection keeps both visible pages current",
    );
    checkWindow(
      step * 4 + 12.01,
      ["EUR:real", "GBP:real", "CAD:real", "AUD:real", "AUD:leading"],
      ["GBP:real", "CAD:real"],
      "A tiny next-card intersection also prefetches its next neighbor and loop equivalent",
    );
    checkWindow(
      step * 7 - 6,
      ["AFN:real", "AFN:trailing", "AUD:real", "AUD:leading"],
      ["AFN:trailing"],
      "The final gutter does not animate the previous card while both wrap equivalents remain ready",
    );
    checkWindow(
      6,
      ["AFN:real", "AFN:trailing", "AUD:real", "AUD:leading"],
      ["AUD:leading"],
      "The leading gutter likewise excludes the next card from the visible set",
    );
    current.hooks.unmount();
  }
  for (const reduced of [false, true]) {
    const calls: string[] = [];
    const current = fixture("en", 390, 1, 844, "android", {
      balances: widerBalances,
      onDirectionChange: (side, code) => calls.push(`old:${side}:${code}`),
    });
    await current.ready(false, reduced);
    current.measure();
    const step = pageStep(current.scroll());
    const firstWindow = ["AFN:real", "AFN:trailing", "AUD:leading", "AUD:real", "USD:real"];
    const farPage = byId(current.hooks.tree, "home-balance-GBP");
    let before = current.cardRenders();
    current.render({ direction: "collect" });
    assert.deepEqual(
      changedCards(before, current.cardRenders()),
      firstWindow,
      "Global direction changes rebuild only the viewport, neighbors and equivalent loop copies, even with motion Off",
    );
    assert.equal(
      byId(current.hooks.tree, "home-balance-GBP"),
      farPage,
      "A far direction-only change retains the complete native text subtree",
    );
    assert.deepEqual(cardWidths(current.hooks.tree, "home-balance-GBP"), [178, 178]);
    assert.deepEqual(cardWidths(current.hooks.tree, "home-balance-USD"), [236, 120]);
    assert.deepEqual(
      current.animations.map((animation) => animation.page),
      reduced ? [] : ["AFN:real"],
      "Only the physical visible page animates; prefetched copies take their final layout",
    );
    before = current.cardRenders();
    current.render({ onDirectionChange: (side, code) => calls.push(`new:${side}:${code}`) });
    assert.deepEqual(
      changedCards(before, current.cardRenders()),
      [],
      "A fresh parent callback does not invalidate memoized cards",
    );
    byId(current.hooks.tree, "home-balance-pay-GBP").props.onPress();
    current.render();
    assert.deepEqual(
      calls,
      ["new:pay:GBP"],
      "A skipped page's retained press uses the latest handler",
    );
    before = current.cardRenders();
    current.render({ direction: "pay" });
    assert.deepEqual(changedCards(before, current.cardRenders()), firstWindow);
    current.render({ currencyFilter: ["GBP"] });
    assert.deepEqual(cardWidths(current.hooks.tree, "home-balance-AFN"), [178, 178]);
    assert.deepEqual(
      cardWidths(current.hooks.tree, "home-balance-GBP"),
      [178, 178],
      "A currency-specific far-page filter can also wait outside the prefetch range",
    );
    current.animations.length = 0;
    current.onScroll(step * 2);
    current.onScroll(step * 3);
    assert.deepEqual(
      cardWidths(current.hooks.tree, "home-balance-GBP"),
      [120, 236],
      "The next currency catches up while it is still an offscreen neighbor",
    );
    assert.equal(current.animations.length, 0, "Prefetch never replays a deferred expansion");
    before = current.cardRenders();
    current.render({ direction: "collect", currencyFilter: undefined });
    assert.deepEqual(
      changedCards(before, current.cardRenders()),
      ["EUR:real", "GBP:real", "USD:real"],
      "Moving through the carousel moves the bounded set of direction updates",
    );
    current.animations.length = 0;
    current.beginDrag();
    current.onScroll(step * 7);
    assert.deepEqual(cardWidths(current.hooks.tree, "home-balance-loop-trailing-AFN"), [236, 120]);
    assert.deepEqual(
      cardWidths(current.hooks.tree, "home-balance-AFN"),
      [236, 120],
      "The real first card is ready before native can recenter from its trailing copy",
    );
    assert.equal(current.animations.length, 0, "A direct far-page arrival snaps before paint");
    current.endDrag(step * 7);
    assert.deepEqual(current.calls.at(-1), { x: step, animated: false });
    current.render({ direction: "pay" });
    current.beginDrag();
    current.onScroll(0);
    assert.deepEqual(cardWidths(current.hooks.tree, "home-balance-loop-leading-AUD"), [120, 236]);
    assert.deepEqual(
      cardWidths(current.hooks.tree, "home-balance-AUD"),
      [120, 236],
      "The last real card also matches its leading copy before recentering",
    );
    current.endDrag(0);
    assert.deepEqual(current.calls.at(-1), { x: step * 6, animated: false });
    current.hooks.unmount();
  }
  {
    const current = fixture("en", 390, 1, 844, "android", {
      balances: widerBalances,
    });
    await current.ready();
    current.measure();
    current.render({ direction: "pay", currencyFilter: ["GBP"] });
    assert.deepEqual(cardWidths(current.hooks.tree, "home-balance-GBP"), [178, 178]);
    const step = pageStep(current.scroll());
    for (let turn = 0; turn < 9; turn++) {
      const command = current.advance(false);
      const target = children(current.scroll())[Math.round(command.x / step)];
      const cells = nodes(target).filter((node) => node.type === "Animated.Pressable");
      assert.deepEqual(
        cells.map((cell) => style(cell).width),
        target.props.testID.endsWith("GBP") ? [120, 236] : [178, 178],
        "Autoplay's next destination is correct before its first native scroll event, including the loop copy",
      );
      current.onScroll(command.x);
      current.momentumEnd(command.x);
    }
    current.hooks.unmount();
  }
  for (const reduced of [false, true]) {
    const current = fixture("en", 390, 1, 844, "ios", { balances: widerBalances });
    await current.ready(false, reduced);
    current.measure();
    const before = current.cardRenders();
    current.render({ direction: "pay" });
    assert.deepEqual(
      changedCards(before, current.cardRenders()),
      [...before.keys()].sort(),
      "iOS retains immediate direction rendering for every real and loop page",
    );
    for (const page of children(current.scroll()))
      assert.deepEqual(
        nodes(page)
          .filter((node) => node.type === "Animated.Pressable")
          .map((cell) => style(cell).width),
        [120, 236],
      );
    current.hooks.unmount();
  }
  {
    const changes: string[] = [];
    const current = fixture("fa", 390, 1, 844, "android", {
      balances: widerBalances,
      onDirectionChange: (side, code) => changes.push(`${side}:${code}`),
    });
    await current.ready(false, true);
    current.measure();
    current.render({ direction: "collect" });
    const allKeys = [...current.cardRenders().keys()].sort();
    let before = current.cardRenders();
    current.render({ balances: widerBalances.map((row) => ({ ...row })) });
    assert.deepEqual(
      changedCards(before, current.cardRenders()),
      [],
      "Equivalent fresh balance objects do not rebuild card text",
    );
    const freshAmounts = widerBalances.map((row) => ({
      ...row,
      collect: row.currency === "GBP" ? 12345.67 : row.collect,
    }));
    before = current.cardRenders();
    current.render({ balances: freshAmounts });
    assert.deepEqual(changedCards(before, current.cardRenders()), ["GBP:real"]);
    assert.ok(
      text(byId(current.hooks.tree, "home-balance-GBP")).includes("12,345.67"),
      "A far-page balance update is published immediately instead of cached",
    );
    current.render({
      balances: freshAmounts.map((row) => ({ ...row, pending: row.currency === "GBP" })),
    });
    assert.ok(text(byId(current.hooks.tree, "home-balance-GBP")).includes("…"));
    assert.ok(!text(byId(current.hooks.tree, "home-balance-GBP")).includes("12,345.67"));
    const dari = text(byId(current.hooks.tree, "home-balance-GBP"));
    before = current.cardRenders();
    current.setLocale("ps");
    assert.deepEqual(
      changedCards(before, current.cardRenders()),
      allKeys,
      "Dari → Pashto invalidates every card even though both layouts are RTL",
    );
    assert.notEqual(text(byId(current.hooks.tree, "home-balance-GBP")), dari);
    before = current.cardRenders();
    current.measure(288);
    assert.deepEqual(changedCards(before, current.cardRenders()), allKeys);
    for (const page of children(current.scroll())) {
      assert.equal(style(page).width, 288);
      assert.deepEqual(
        nodes(page)
          .filter((node) => node.type === "Animated.Pressable")
          .map((cell) => style(cell).width),
        [166, 120],
        "A geometry change brings every final layout up to date without animation",
      );
    }
    before = current.cardRenders();
    current.setFontScale(1.8);
    assert.deepEqual(changedCards(before, current.cardRenders()), allKeys);
    assert.ok(children(current.scroll()).every((page) => style(page).height === undefined));
    before = current.cardRenders();
    current.setScreenHeight(400);
    assert.deepEqual(
      changedCards(before, current.cardRenders()),
      [],
      "Short screens only adjust spacing around the card",
    );
    assert.equal(style(current.hooks.tree).marginBottom, 8);
    assert.ok(children(current.scroll()).every((page) => style(page).height === undefined));
    before = current.cardRenders();
    current.emitAccessibility("reduceMotionChanged", false);
    assert.deepEqual(changedCards(before, current.cardRenders()), allKeys);
    assert.equal(
      current.animations.length,
      0,
      "Mode changes alone do not replay completed layouts",
    );
    const retained = byId(current.hooks.tree, "home-balance-pay-GBP").props.onPress;
    before = current.cardRenders();
    current.render({ interactionEnabled: false });
    assert.deepEqual(changedCards(before, current.cardRenders()), allKeys);
    assert.ok(
      nodes(current.hooks.tree)
        .filter((node) => node.type === "Animated.Pressable")
        .every((node) => node.props.disabled && node.props.accessibilityState.disabled),
      "Interaction/role changes disable every physical card, including far pages",
    );
    retained();
    assert.deepEqual(
      changes,
      [],
      "Previously retained far-page callbacks cannot bypass disabled state",
    );
    current.hooks.unmount();
  }
  for (const platform of ["android", "ios"]) {
    const current = fixture("en", 390, 1, 844, platform, { balances: rotatingBalances });
    await current.ready();
    current.measure();
    const step = pageStep(current.scroll());
    const animatedPages = () => current.animations.map((animation) => animation.page).sort();
    current.render({ direction: "collect" });
    assert.deepEqual(
      animatedPages(),
      platform === "android"
        ? ["AFN:real"]
        : ["AFN:real", "AFN:trailing", "EUR:leading", "EUR:real", "USD:real"],
      "Android only animates the observed physical card; iOS keeps its existing motion",
    );
    for (const page of children(current.scroll())) {
      const cells = nodes(page).filter((node) => node.type === "Animated.Pressable");
      assert.deepEqual(
        cells.map((cell) => style(cell).width),
        [236, 120],
        "The three-currency window and both loop equivalents hold the final filtered layout",
      );
    }
    if (platform === "android") {
      current.animations.length = 0;
      current.beginDrag();
      current.onScroll(step * 1.4);
      current.render({ direction: "pay" });
      assert.deepEqual(animatedPages(), ["AFN:real", "USD:real"], "Both partial neighbors animate");

      current.animations.length = 0;
      current.onScroll(step * 4);
      current.render({ direction: "collect" });
      assert.deepEqual(
        animatedPages(),
        ["AFN:trailing"],
        "The physical trailing copy animates while its hidden real card snaps",
      );
      current.animations.length = 0;
      current.onScroll(0);
      current.render({ direction: "pay" });
      assert.deepEqual(animatedPages(), ["EUR:leading"], "The leading copy also owns its motion");
      current.endDrag(0);
      current.animations.length = 0;
      current.render({ direction: "collect" });
      assert.deepEqual(
        animatedPages(),
        ["EUR:real"],
        "A nonanimated boundary recenter immediately activates the real physical page",
      );

      const obsoleteScroll = current.scroll().props.onScroll;
      current.render({ balances: [rotatingBalances[0]] });
      current.render({ balances: rotatingBalances });
      obsoleteScroll({ nativeEvent: { contentOffset: { x: step * 4, y: 0 } } });
      current.render();
      current.animations.length = 0;
      current.render({ direction: "pay" });
      assert.deepEqual(
        animatedPages(),
        ["AFN:real"],
        "A geometry ABA retires old viewport callbacks",
      );
      current.animations.length = 0;
      current.render({ direction: "collect", currencyFilter: ["USD"] });
      // AFN returns to halves on screen; USD's selected layout is set offscreen.
      assert.deepEqual(animatedPages(), ["AFN:real"]);
      current.animations.length = 0;
      current.onScroll(step * 2);
      assert.deepEqual(
        animatedPages(),
        [],
        "Revealing a snapped hidden card does not replay motion",
      );
      assert.deepEqual(
        balanceCells(byId(current.hooks.tree, "home-balance-USD")).map((cell) => style(cell).width),
        [236, 120],
      );
    }
    assert.equal(
      current.sharedValueReads(),
      0,
      "JS effects never synchronously read UI animation state",
    );
    current.hooks.unmount();
    assert.equal(current.hooks.lateWrites, 0);
  }
  for (const platform of ["ios", "android"]) {
    const changes: ["collect" | "pay", string][] = [];
    const current = fixture("fa", 390, 1, 844, platform, {
      balances: rotatingBalances,
      onDirectionChange: (side, code) => changes.push([side, code]),
    });
    await current.ready();
    current.measure();
    const step = pageStep(current.scroll());
    const pages = children(current.scroll());
    assert.equal(pages.length, 5, "Three currencies use only two bounded loop duplicates");
    assert.equal(realPages(current.scroll()).length, 3);
    assert.deepEqual(
      current.scroll().props.contentOffset,
      { x: step, y: 0 },
      "Native attachment starts on the first real card, never the preceding duplicate",
    );
    assert.equal(current.scroll().props.bounces, false);
    assert.equal(current.scroll().props.overScrollMode, "never");
    assert.equal(pages[0].props.testID, "home-balance-loop-leading-EUR");
    assert.equal(pages[4].props.testID, "home-balance-loop-trailing-AFN");
    for (const clone of [pages[0], pages[4]]) {
      assert.equal(clone.props.accessibilityElementsHidden, true);
      assert.equal(clone.props.importantForAccessibility, "no-hide-descendants");
    }
    const ids = nodes(current.hooks.tree).flatMap((node) =>
      node.props.testID ? [node.props.testID] : [],
    );
    assert.equal(new Set(ids).size, ids.length, "Loop duplicates have distinct native identities");
    assert.equal(navigation(current.hooks.tree).props.accessibilityValue.max, 3);

    current.beginDrag();
    current.onScroll(0);
    current.endDrag(0);
    assert.deepEqual(
      current.calls.at(-1),
      { x: step * 3, animated: false },
      "A zero-velocity drag wraps immediately without waiting for a nonexistent momentum event",
    );
    current.settle();
    assert.deepEqual(
      current.calls.at(-1),
      { x: step * 3, animated: false },
      "Swiping before the first currency settles invisibly onto the last real card",
    );
    assert.equal(navigation(current.hooks.tree).props.accessibilityValue.now, 3);
    const afterLeadingReset = current.calls.length;
    current.momentumEnd(0);
    current.momentumEnd(step * 3);
    assert.equal(
      current.calls.length,
      afterLeadingReset,
      "Duplicate native end events and recenter completion cannot start another reset",
    );

    current.beginDrag();
    current.onScroll(step * 4);
    current.endDrag(step * 4);
    current.settle();
    assert.deepEqual(
      current.calls.at(-1),
      { x: step, animated: false },
      "A slow last-to-first swipe wraps even when native momentum-end is absent",
    );
    assert.equal(navigation(current.hooks.tree).props.accessibilityValue.now, 1);
    assert.equal(current.timers.size, 0, "Manual wrap permanently stops automatic motion");
    assert.deepEqual(changes, [], "Neither boundary wrap changes customer filters");

    navigation(current.hooks.tree).props.onAccessibilityAction({
      nativeEvent: { actionName: "decrement" },
    });
    current.render();
    assert.equal(navigation(current.hooks.tree).props.accessibilityValue.now, 3);
    assert.deepEqual(current.calls.at(-1), { x: step * 3, animated: false });
    navigation(current.hooks.tree).props.onAccessibilityAction({
      nativeEvent: { actionName: "increment" },
    });
    current.render();
    assert.equal(navigation(current.hooks.tree).props.accessibilityValue.now, 1);
    assert.deepEqual(current.calls.at(-1), { x: step, animated: false });
    byId(current.hooks.tree, "home-balance-loop-leading-pay-EUR").props.onPress();
    byId(current.hooks.tree, "home-balance-loop-trailing-collect-AFN").props.onPress();
    assert.deepEqual(
      changes,
      [
        ["pay", "EUR"],
        ["collect", "AFN"],
      ],
      "Visible wrap copies retain the actual currency and side when tapped",
    );
    current.hooks.unmount();
  }
  {
    const current = fixture("en", 390, 1, 844, "ios", { balances: rotatingBalances });
    await current.ready();
    current.measure();
    const step = pageStep(current.scroll());
    current.beginDrag();
    current.onScroll(0);
    current.endDrag(0, -1);
    const quiet = [...current.timers.values()].filter((timer) => timer.ms !== 5000);
    assert.equal(quiet.length, 1, "A quiet boundary has one bounded settle fallback");
    current.beginDrag();
    current.onScroll(step * 1.5);
    const beforeObsolete = current.calls.length;
    quiet.forEach((timer) => timer.run());
    current.render();
    assert.equal(
      current.calls.length,
      beforeObsolete,
      "An obsolete settle callback cannot recenter underneath a newer finger drag",
    );
    current.endDrag(step * 2);
    current.momentumEnd(step * 2);
    assert.equal(navigation(current.hooks.tree).props.accessibilityValue.now, 2);
    assert.equal(current.timers.size, 0);
    current.hooks.unmount();
  }
  for (const release of ["onTouchEnd", "onTouchCancel"] as const) {
    const changes: ["collect" | "pay", string][] = [];
    const current = fixture("en", 390, 1, 844, "ios", {
      balances: rotatingBalances,
      onDirectionChange: (side, code) => changes.push([side, code]),
    });
    await current.ready();
    current.measure();
    const step = pageStep(current.scroll());
    current.beginDrag();
    current.onScroll(step * 4);
    current.endDrag(step * 4, 1);
    const quiet = [...current.timers.values()].filter((timer) => timer.ms !== 5000);
    assert.equal(quiet.length, 1);
    current.hooks.tree.props.onTouchStart();
    const beforeHold = current.calls.length;
    current.momentumEnd(step * 4);
    quiet.forEach((timer) => timer.run());
    current.render();
    assert.equal(
      current.calls.length,
      beforeHold,
      "A stationary touch holds the visible wrap card in place until release",
    );
    byId(current.hooks.tree, "home-balance-loop-trailing-collect-AFN").props.onPress();
    assert.deepEqual(changes, [["collect", "AFN"]]);
    current.hooks.tree.props[release]({ nativeEvent: { touches: [] } });
    current.settle();
    assert.deepEqual(current.calls.at(-1), { x: step, animated: false });
    assert.equal(current.timers.size, 0);
    current.hooks.unmount();
  }
  {
    const current = fixture("en", 390, 1, 844, "android", { balances: rotatingBalances });
    await current.ready();
    current.measure();
    const step = pageStep(current.scroll());
    for (let physical = 2; physical <= 4; physical++) {
      const request = current.advance(false);
      assert.equal(request.x, physical * step);
      current.onScroll((physical - 1) * step);
      current.momentumEnd(request.x);
      assert.equal(
        navigation(current.hooks.tree).props.accessibilityValue.now,
        physical === 4 ? 1 : physical,
        "The completed native command remains authoritative when its final scroll frame was throttled",
      );
    }
    assert.deepEqual(current.calls.at(-1), { x: step, animated: false });
    current.hooks.unmount();
  }
  {
    const current = fixture("en", 390, 1, 844, "ios", { balances: rotatingBalances });
    await current.ready();
    current.measure();
    const step = pageStep(current.scroll());
    current.beginDrag();
    current.onScroll(step * 1.4);
    current.endDrag(step * 1.4, 1);
    current.scroll().props.onMomentumScrollBegin();
    current.momentumEnd(step * 2);
    assert.equal(navigation(current.hooks.tree).props.accessibilityValue.now, 1);
    current.settle();
    assert.equal(
      navigation(current.hooks.tree).props.accessibilityValue.now,
      2,
      "An omitted final manual scroll frame is reconciled after a bounded quiet period",
    );
    current.hooks.unmount();
  }
  {
    const current = fixture("en", 390, 1, 844, "android", { balances: rotatingBalances });
    await current.ready();
    current.measure();
    const oldScroll = current.scroll();
    const step = pageStep(oldScroll);
    current.beginDrag();
    current.onScroll(step * 4);
    current.endDrag(step * 4, 1);
    const oldSettles = [...current.timers.values()].filter((timer) => timer.ms !== 5000);
    current.render({ balances: [rotatingBalances[0]] });
    assert.equal(children(current.scroll()).length, 1);
    assert.equal(current.scroll().props.scrollEnabled, false);
    assert.deepEqual(current.scroll().props.contentOffset, { x: 0, y: 0 });
    current.render({ balances: rotatingBalances });
    const beforeObsolete = current.calls.length;
    oldScroll.props.onScroll({ nativeEvent: { contentOffset: { x: 0, y: 0 } } });
    oldScroll.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: step * 4, y: 0 } } });
    oldSettles.forEach((timer) => timer.run());
    current.render();
    assert.equal(
      current.calls.length,
      beforeObsolete,
      "Native events and settle timers stay stale after a geometry ABA",
    );
    assert.equal(navigation(current.hooks.tree).props.accessibilityValue.now, 1);
    const activeScroll = current.scroll();
    current.beginDrag();
    current.onScroll(0);
    current.endDrag(0, -1);
    const pendingSettles = [...current.timers.values()].filter((timer) => timer.ms !== 5000);
    const beforeUnmount = current.calls.length;
    current.hooks.unmount();
    activeScroll.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: 0, y: 0 } } });
    pendingSettles.forEach((timer) => timer.run());
    assert.equal(current.calls.length, beforeUnmount);
    assert.equal(current.hooks.lateWrites, 0);
  }
  {
    const current = fixture("en");
    current.render({ balances: rotatingBalances, onDirectionChange: () => {} });
    await current.ready();
    current.measure();
    assert.equal(current.timers.size, 1);
    const timer = [...current.timers.values()][0];
    for (const direction of ["collect", "pay", "all"] as const) {
      current.render({ direction });
      assert.equal(current.timers.size, 1, "A list swipe keeps currency autoplay running");
      assert.equal(
        [...current.timers.values()][0],
        timer,
        "List filtering does not restart the five-second cadence",
      );
    }
    current.advance();
    const stale = [...current.timers.values()][0];
    current.hooks.tree.props.onTouchStart();
    current.render();
    assert.equal(current.timers.size, 0, "Touching the carousel still stops autoplay");
    current.render({ direction: "all" });
    assert.equal(current.timers.size, 0, "External filter changes cannot undo a direct card touch");
    const calls = current.calls.length;
    stale.run();
    assert.equal(current.calls.length, calls);
    current.hooks.unmount();
  }
  for (const direction of ["collect", "pay"] as const) {
    const current = fixture("fa", 320, 1.8);
    current.render({
      direction,
      searchOpen: true,
      balances: [
        { currency: "USD", collect: largestExactTotal, pay: largestExactTotal, pending: false },
      ],
      onDirectionChange: () => {},
    });
    current.measure(288);
    const page = realPages(current.scroll())[0];
    const selected = byId(page, `home-balance-${direction}-USD`);
    const amount = nodes(selected).find((node) =>
      /-amount-(collect|pay)-/.test(node.props.testID ?? ""),
    )!;
    assert.equal(text(amount), largestExactText, "Expanded totals retain every digit and cent");
    assert.equal(amount.props.adjustsFontSizeToFit, false);
    assert.equal(amount.props.maxFontSizeMultiplier, 0);
    assert.equal(amount.props.numberOfLines, undefined);
    assert.equal(style(selected).width, 286);
    assert.equal(balanceCells(page).length, 2, "filtering retains both large-text totals");
    assert.equal(style(current.scroll()).height, undefined);
    current.hooks.unmount();
  }
  for (const height of [844, 400]) {
    const current = fixture("ps", 320, 1.8, height);
    current.render({ balances: rotatingBalances });
    current.measure(288);
    await current.ready();
    assert.equal(style(current.scroll()).height, undefined);
    assert.ok(
      children(current.scroll()).every((pair) => style(pair).width === 288),
      "narrow screens use the full viewport for both cards",
    );
    assert.equal(
      current.timers.size,
      height < 500 ? 0 : 1,
      "short landscape pauses motion and reserves list space",
    );
    current.hooks.unmount();
  }
  {
    const current = fixture("en");
    current.render({ balances: rotatingBalances });
    assert.equal(
      current.timers.size,
      0,
      "unknown accessibility preferences prevent automatic motion",
    );
    await current.ready();
    assert.equal(current.timers.size, 0, "auto movement waits for the real viewport measurement");
    current.measure();
    const step = pageStep(current.scroll());
    assert.ok(step > 0);
    const markerX = () => {
      const thumb = nodes(current.hooks.tree).find((node) =>
        style(node).transform?.some((transform: any) => "translateX" in transform),
      )!;
      return style(thumb).transform.find((transform: any) => "translateX" in transform).translateX;
    };
    assert.equal(markerX(), 0);
    const firstMove = current.advance(false);
    assert.equal(
      navigation(current.hooks.tree).props.accessibilityValue.now,
      1,
      "requesting an animated move does not announce its target early",
    );
    assert.equal(
      markerX(),
      0,
      "the marker stays on the displayed page before native scroll events",
    );
    current.onScroll(step);
    assert.equal(
      markerX(),
      0,
      "the native animation's first old-position frame cannot make the marker jump back",
    );
    current.onScroll(firstMove.x);
    assert.deepEqual(
      current.scroll().props.contentOffset,
      { x: step, y: 0 },
      "The initial native offset remains stable during live scrolling in the same geometry",
    );
    assert.equal(navigation(current.hooks.tree).props.accessibilityValue.now, 2);
    assert.ok(markerX() > 0, "the marker moves once native scrolling reaches the next page");
    const positions = [firstMove.x, current.advance().x, current.advance().x, current.advance().x];
    assert.deepEqual(
      positions,
      [step * 2, step * 3, step * 4, step * 2],
      "automatic movement keeps advancing and wraps through the first-card duplicate",
    );
    assert.equal(current.timers.size, 1);
    current.hooks.unmount();
  }
  for (const interaction of [
    "touch",
    "drag",
    "accessibilityTap",
    "increment",
    "decrement",
  ] as const) {
    const current = fixture("en");
    current.render({ balances: rotatingBalances });
    await current.ready();
    current.measure();
    const obsolete = [...current.timers.values()][0];
    if (interaction === "touch") current.hooks.tree.props.onTouchStart();
    else if (interaction === "drag") current.scroll().props.onScrollBeginDrag();
    else if (interaction === "accessibilityTap")
      navigation(current.hooks.tree).props.onAccessibilityTap();
    else
      navigation(current.hooks.tree).props.onAccessibilityAction({
        nativeEvent: { actionName: interaction },
      });
    current.render();
    assert.equal(current.timers.size, 0, `${interaction} permanently stops automatic motion`);
    if (interaction === "increment" || interaction === "decrement")
      assert.equal(
        current.calls.at(-1)!.animated,
        false,
        "assistive adjustments announce their target immediately without an animation",
      );
    if (interaction === "increment") {
      assert.equal(navigation(current.hooks.tree).props.accessibilityValue.now, 2);
      assert.ok(summaryLabel(current.hooks.tree).includes("USD"));
      assert.ok(
        summaryLabel(current.hooks.tree).includes("0.30") &&
          summaryLabel(current.hooks.tree).includes("9.12"),
        "assistive navigation announces the complete pair for the selected currency",
      );
    }
    const callsAfterInteraction = current.calls.length;
    obsolete.run();
    current.render();
    assert.equal(
      current.calls.length,
      callsAfterInteraction,
      "a canceled auto frame cannot override manual interaction",
    );
    current.render({ active: false });
    current.render({ active: true });
    current.setFocused(false);
    current.setFocused(true);
    current.render({ searchOpen: true });
    current.render({ searchOpen: false });
    assert.equal(
      current.timers.size,
      0,
      "temporary pauses never undo the mounted book's manual stop",
    );
    current.hooks.unmount();
  }
  for (const pause of [
    "inactive",
    "keyboard",
    "route",
    "background",
    "androidBlur",
    "reader",
    "motion",
  ] as const) {
    const current = fixture("en", 390, 1, 844, "android");
    current.render({ balances: rotatingBalances });
    await current.ready();
    current.measure();
    const obsolete = [...current.timers.values()][0];
    const change = (paused: boolean) => {
      if (pause === "inactive") current.render({ active: !paused });
      else if (pause === "keyboard") {
        current.setWindowHeight(paused ? 300 : 844);
        current.render({ searchOpen: paused });
        assert.equal(
          style(current.scroll()).height,
          undefined,
          "Android IME window resize keeps card height stable",
        );
        assert.equal(
          style(current.hooks.tree).marginBottom,
          16,
          "keyboard opening preserves summary spacing",
        );
      } else if (pause === "route") current.setFocused(!paused);
      else if (pause === "background") current.emitApp("change", paused ? "background" : "active");
      else if (pause === "androidBlur") current.emitApp(paused ? "blur" : "focus");
      else if (pause === "reader") current.emitAccessibility("screenReaderChanged", paused);
      else current.emitAccessibility("reduceMotionChanged", paused);
    };
    change(true);
    assert.equal(current.timers.size, 0, `${pause} pauses automatic movement`);
    const pausedCalls = current.calls.length;
    obsolete.run();
    current.render();
    assert.equal(current.calls.length, pausedCalls);
    change(false);
    assert.equal(current.timers.size, 1, `${pause} can resume before manual interaction`);
    const resumedCalls = current.calls.length;
    obsolete.run();
    current.render();
    assert.equal(
      current.calls.length,
      resumedCalls,
      "the old timeout remains stale after resuming",
    );
    current.hooks.unmount();
  }
  {
    const current = fixture("en", 390, 1, 844, "android");
    current.render({ balances: rotatingBalances });
    current.measure();
    await current.ready();
    current.advance(false);
    assert.equal(current.calls.at(-1)!.animated, true);
    current.emitAccessibility("reduceMotionChanged", true);
    assert.equal(
      current.calls.at(-1)!.animated,
      false,
      "Off cancels an active native autoplay glide",
    );
    assert.equal(current.timers.size, 0);
    current.emitAccessibility("reduceMotionChanged", false);
    current.advance(false);
    current.beginDrag();
    const beforeOff = current.calls.length;
    current.emitAccessibility("reduceMotionChanged", true);
    assert.equal(current.calls.length, beforeOff, "Off cannot take scroll control from a finger");
    current.hooks.unmount();
  }
  for (const preference of ["screenReaderChanged", "reduceMotionChanged"] as const) {
    const current = fixture("en");
    current.render({ balances: rotatingBalances });
    current.measure();
    current.emitAccessibility(preference, true);
    await current.ready();
    assert.equal(
      current.timers.size,
      0,
      "a late initial query cannot undo a newer accessibility preference",
    );
    current.emitAccessibility(preference, false);
    assert.equal(current.timers.size, 1);
    current.hooks.unmount();
  }
  {
    const current = fixture("fa");
    current.render({ balances: rotatingBalances });
    current.measure();
    await current.ready(true, true);
    assert.equal(current.timers.size, 0);
    assert.equal(navigation(current.hooks.tree).props.accessibilityRole, "adjustable");
    assert.deepEqual(
      navigation(current.hooks.tree).props.accessibilityActions.map(
        (action: { name: string }) => action.name,
      ),
      ["increment", "decrement"],
    );
    navigation(current.hooks.tree).props.onAccessibilityAction({
      nativeEvent: { actionName: "increment" },
    });
    current.render();
    assert.equal(
      navigation(current.hooks.tree).props.accessibilityValue.now,
      2,
      "screen-reader users can reach every currency without autoplay",
    );
    assert.equal(
      current.calls.at(-1)!.animated,
      false,
      "manual assistive navigation respects Reduce Motion",
    );
    current.hooks.unmount();
  }
  {
    const current = fixture("en");
    current.render({ balances: rotatingBalances });
    await current.ready();
    current.measure();
    const step = pageStep(current.scroll());
    current.onScroll(step * 2);
    current.render({ balances: [rotatingBalances[2], rotatingBalances[0], rotatingBalances[1]] });
    assert.deepEqual(
      current.calls.at(-1),
      { x: step * 3, animated: false },
      "reordering currencies keeps the currently viewed denomination",
    );
    current.setWidth(320);
    current.measure(288);
    assert.equal(current.scroll().props.snapToInterval, undefined);
    assert.deepEqual(current.scroll().props.snapToOffsets, [0, 300, 600, 900, 1200]);
    assert.ok(
      children(current.scroll()).every((page) => style(page).width === 288),
      "rotation gives every currency the full new viewport",
    );
    assert.deepEqual(
      current.calls.at(-1),
      { x: current.scroll().props.snapToOffsets[3], animated: false },
      "orientation/viewport changes align the same currency without animation",
    );
    const staleTimer = [...current.timers.values()][0];
    const staleReader = [...current.accessibility.get("screenReaderChanged")!][0];
    const staleApp = [...current.appListeners.get("change")!][0];
    const finalCalls = current.calls.length;
    current.hooks.unmount();
    const lateWrites = current.hooks.lateWrites;
    staleTimer.run();
    staleReader(true);
    staleApp("background");
    assert.equal(current.calls.length, finalCalls, "unmounted summary timers cannot scroll");
    assert.equal(current.hooks.lateWrites, lateWrites);
    assert.equal(current.timers.size, 0);
    const replacement = fixture("en");
    replacement.render({ balances: rotatingBalances });
    await replacement.ready();
    replacement.measure();
    assert.equal(
      replacement.timers.size,
      1,
      "a newly mounted book starts a fresh automatic session",
    );
    replacement.hooks.unmount();
  }
  {
    const rowModule = compileUI("../../components/PersonRow", {
      react: { memo: (fn: any) => fn, useRef: (value: any) => ({ current: value }) },
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "react-native": {
        View: "View",
        Text: "Text",
        Pressable: "Pressable",
        StyleSheet: { create: (value: any) => value },
        useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
      },
      "@expo/vector-icons": { Ionicons: "Icon" },
      "./SharedAccountBadge": { SharedAccountBadge: "SharedAccountBadge" },
      "../lib/customer-reference": compileUI("../customer-reference", {
        "./direction": { ltrIsolate: (value: string) => value },
      }),
      "./CreditStatusBadge": { CreditStatusBadge: "CreditStatusBadge" },
      "./SelectionMark": { SelectionMark: "SelectionMark" },
      "./PublicPersonAvatar": { PublicPersonAvatar: "PublicPersonAvatar" },
      "../lib/colors": { colors },
      "../lib/currency": {
        getCurrentCurrencyCode: () => "AFN",
        getCurrencyLabel: (code: string) => code,
      },
      "../lib/direction": {
        rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
        textDir: () => ({}),
        useIsRTL: () => true,
      },
      "../lib/fonts": {
        fonts: { sansSemi: "sans", sansRegular: "sans", sansMedium: "sans", monoSemi: "mono" },
      },
      "../lib/format": { formatAmount: formatMoneyAmount, formatRelative: () => "today" },
      "../lib/i18n": language,
      "../lib/tokens": { icon: { row: 22 } },
      "../lib/multi-currency-view": { personCurrencyRows },
      "../lib/tabs/link-status": require("../tabs/link-status"),
      "../lib/settled-customers": require("../settled-customers"),
    });
    const base = {
      id: "customer",
      name: "One customer",
      balance: 100,
      currency: "AFN",
      last_entry_at: 1,
      tab_id: null,
      tab_pending: 0,
    };
    const root = rowModule.PersonRow({
      person: { ...base, currency_balances: [base, { ...base, currency: "USD", balance: -100 }] },
      showDirection: true,
      onPress: () => {},
    }) as UINode;
    assert.ok(text(root).includes("+100") && text(root).includes("−100"));
    assert.ok(
      text(root).includes("AFN") && text(root).includes("USD"),
      "one customer row shows opposing currencies together",
    );
    assert.equal(
      nodes(root).filter((node) => node.type === "Pressable").length,
      1,
      "one customer stays one navigation target",
    );
  }
  console.log(
    "PASS home balances: bounded seamless currency looping, forward autoplay and manual/assistive wraps, native settling/stale guards, Android memoized direction prefetch with ready loop equivalents, immediate data/locale/geometry/mode/access changes, unchanged iOS, exact amounts, EN/FA/PS LTR, stable keyboard layout, permanent manual stop, accessibility/AppState pauses and cleanup; customer-row currencies preserved",
  );
}
void main();
