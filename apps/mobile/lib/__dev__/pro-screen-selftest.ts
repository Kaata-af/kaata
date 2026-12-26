import assert from "node:assert/strict";
import { colors } from "../colors";
import { compileUI, deferred, flattenStyle, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";
import type { ProStatus } from "../pro-model";

const trial: ProStatus = {
  status: "trial",
  subscription_expires_at: null,
  checkout_ready: true,
  checkout_hosts: ["developers.hesab.com"],
  pending_order_id: null,
  plans: [
    { id: "web_pro_monthly", duration_months: 1, amount_minor: 20000, currency: "AFN" },
    { id: "web_pro_yearly", duration_months: 12, amount_minor: 200000, currency: "AFN" },
  ],
};
const id = "cf814999-edaf-4011-88f6-d826cdba00ac";
const pending = { ...trial, pending_order_id: id };
const nextOrder = { ...trial, pending_order_id: "95e63879-e63f-4ca1-8e10-70dbeee315e6" };
const paid: ProStatus = {
  ...trial,
  status: "active",
  subscription_expires_at: new Date(Date.now() + 86400000).toISOString(),
};

const titles = { en: "Kaata Gold", fa: "کاتا گولد", ps: "کاټه ګولډ" };

async function checkScreen(locale: keyof typeof titles, os: "android" | "ios") {
  let hooks = uiHooks();
  const runtime = (type: any, props: any) =>
    typeof type === "function" ? type(props) : jsx(type, props);
  const copy = compileUI("../pro-copy", { "./i18n": { getLocale: () => locale } });
  const c = copy.proCopy();
  const account = "account-a";
  let signedIn = true;
  let current: ProStatus = trial;
  let availability = "unsupported";
  let offline = false,
    orderOffline = false,
    expired = false,
    failSales = false;
  let holdSales: Promise<void> | undefined;
  let foreground = (_state: string) => {};
  let reads = 0;
  let orderReads = 0;
  const openedURLs: string[] = [];
  const salesMessages: string[] = [];
  const supportMessages: string[] = [];
  const secureValues = new Map<string, string>();
  const routes: unknown[] = [];
  const openScreen = () =>
    compileUI("../../app/pro", {
      react: hooks.react,
      "react/jsx-runtime": { jsx: runtime, jsxs: runtime, Fragment: "Fragment" },
      "@expo/vector-icons": { Ionicons: "Icon" },
      "expo-secure-store": {
        getItemAsync: async (key: string) => secureValues.get(key) ?? null,
        setItemAsync: async (key: string, value: string) => void secureValues.set(key, value),
      },
      "expo-router": {
        useRouter: () => ({ push: (route: unknown) => routes.push(route) }),
        useFocusEffect: (effect: () => () => void) => hooks.react.useEffect(effect, [effect]),
      },
      "react-native": {
        AppState: {
          currentState: "active",
          addEventListener: (_: string, cb: typeof foreground) => {
            foreground = cb;
            return { remove: () => {} };
          },
        },
        Linking: { openURL: async (url: string) => openedURLs.push(url) },
        Platform: { OS: os },
        Pressable: "Pressable",
        ScrollView: "ScrollView",
        View: "View",
        Text: "Text",
        StyleSheet: { create: (s: any) => s },
      },
      "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
      "../components/Button": { Button: "Button" },
      "../components/GoldIcon": { GoldIcon: "GoldIcon" },
      "../components/SettingsScreen": { ScreenHeader: "Header" },
      "../lib/auth": {
        captureCurrentSession: async () => ({ accountId: account }),
        getSessionUser: async () => ({ email: "user@example.invalid" }),
        applyForCurrentSession: async (_session: unknown, fn: () => Promise<void>) => fn(),
      },
      "../lib/colors": { colors },
      "../lib/direction": {
        useIsRTL: () => locale !== "en",
        textDir: () => ({}),
        rowDir: () => ({}),
      },
      "../lib/fonts": { fonts: {}, sansLineHeight: (_size: number, height: number) => height },
      "../lib/format": { formatAmount: String, formatDate: () => "tomorrow" },
      "../lib/gold-sales": {
        openGoldSalesWhatsApp: async (
          session: { accountId: string },
          message: string,
          canOpen: () => boolean,
        ) => {
          assert.equal(session.accountId, account);
          assert.ok(canOpen(), "Only the focused screen can start Gold sales");
          if (holdSales) await holdSales;
          if (!canOpen()) return "cancelled";
          salesMessages.push(message);
          return failSales ? "failed" : "app";
        },
      },
      "../lib/pro-copy": copy,
      "../lib/support": {
        openSupportWhatsApp: async (message: string, canOpen: () => boolean) => {
          assert.ok(canOpen(), "Only the focused screen can open support");
          supportMessages.push(message);
          return "app";
        },
      },
      "../lib/pro": {
        usePro: () => ({
          account: signedIn ? account : null,
          status: current,
          active: current.status === "active",
          until: Date.parse(current.subscription_expires_at ?? "") || 0,
          unavailable: offline,
        }),
        refreshPro: async () => {
          reads++;
          return offline ? null : current;
        },
      },
      "../lib/pro-checkout": {
        checkoutAvailability: async () => availability,
        pendingOrder: async (_session: unknown, displayed: ProStatus) => {
          orderReads++;
          if (orderOffline) throw Error("offline");
          return {
            status: "pending",
            order_id: displayed.pending_order_id,
            plan_id: "web_pro_yearly",
            amount_minor: 200000,
            checkout_url: expired ? undefined : "https://developers.hesab.com/",
            can_start_new_checkout: expired,
          };
        },
      },
    });
  const find = (label: string) =>
    nodes(hooks.tree).find((n) => n.type === "Button" && n.props.label === label)?.props;
  const result = () =>
    nodes(hooks.tree).find((n) => n.props.testID === "pro-result")?.props.children;
  const contains = (text: string) =>
    nodes(hooks.tree).some((n) => n.type === "Text" && [n.props.children].flat().join("") === text);
  const statusCard = () => nodes(hooks.tree).find((n) => n.props.testID === "gold-status-card");
  const flush = async () => {
    await settleUI();
    hooks.render();
  };
  const press = (label: string) => {
    const button = find(label);
    assert.ok(button && !button.disabled, "Expected enabled button " + label);
    button.onPress();
  };
  const choices = () => nodes(hooks.tree).filter((n) => n.props.accessibilityRole === "radio");
  const selectPlan = (index: number) => {
    const option = choices()[index];
    assert.ok(option && !option.props.disabled);
    option.props.onPress();
    hooks.render();
  };
  const storeName = os === "ios" ? "App Store" : "Google Play";
  const assertManualSalesOnly = () => {
    const shown = nodes(hooks.tree)
      .flatMap((node) => [node.props.label, node.props.children])
      .filter((value) => typeof value === "string")
      .join(" ");
    assert.doesNotMatch(shown, /hesabpay|حساب.?پی|continue payment|continue on the web/i);
    assert.deepEqual(openedURLs, [], "Gold sales and payment support do not open checkout URLs");
  };
  try {
    const screen = openScreen();
    hooks.render(() => screen.default());
    const header = nodes(hooks.tree).find((n) => n.type === "Header");
    assert.equal(header?.props.title, titles[locale]);
    assert.equal(flattenStyle(statusCard()?.props.style).backgroundColor, colors.goldLight);
    assert.ok(nodes(statusCard()).some((n) => n.type === "GoldIcon"));
    for (const feature of [c.metals, c.stock, c.combined, c.media, c.viewing]) {
      assert.ok(feature && contains(feature));
    }
    assert.ok(c.signIn.includes(titles[locale]));
    assert.ok(c.attach.includes("PDF") && c.media.includes("PDF"));
    for (const label of [c.gold, c.checked, c.checkAccount]) {
      assert.ok(label.includes(titles[locale].split(" ")[1]), label);
    }
    assert.ok(find(c.checking)?.loading);
    await flush();
    const unsupported = os === "ios" ? c.appleUnavailable : c.playUnavailable;
    assert.ok(contains(unsupported));
    assert.ok(contains("user@example.invalid") && contains(c.freePlan));
    assert.ok(!find(c.buyWhatsApp));
    assertManualSalesOnly();
    assert.equal(find(c.refresh)?.variant, "secondary");
    assert.ok(contains(c.comparison));
    assert.equal(choices().length, 0);
    assert.equal(find(c.availabilityHelp)?.variant, "secondary");
    press(c.availabilityHelp);
    press(c.availabilityHelp);
    await flush();
    assert.deepEqual(supportMessages, [c.availabilityMessage(storeName, false)]);
    assert.ok(supportMessages[0].includes(storeName));
    assert.equal(salesMessages.length, 0);
    press(c.refresh);
    press(c.refresh);
    await flush();
    assert.equal(reads, 2, "one initial load and one manual refresh");
    assert.equal(result(), c.free);
    availability = "unverified";
    press(c.refresh);
    await flush();
    assert.ok(contains(c.storeUnknown) && !contains(unsupported));
    assert.ok(!find(c.buyWhatsApp), "Unknown storefront cannot open sales");
    assert.equal(find(c.refresh)?.variant, "primary");
    press(c.availabilityHelp);
    await flush();
    assert.equal(supportMessages[1], c.availabilityMessage(storeName, true));
    assert.notEqual(supportMessages[1], supportMessages[0]);
    current = { ...trial, checkout_ready: false, plans: [] };
    availability = "available";
    press(c.refresh);
    await flush();
    assert.ok(contains(c.noOffers) && !find(c.buyWhatsApp));
    current = { ...trial, checkout_ready: false };
    press(c.refresh);
    await flush();
    assert.ok(find(c.buyWhatsApp)?.disabled);
    assertManualSalesOnly();
    assert.ok(contains(c.invoiceHint) && contains(c.price(20000)) && contains(c.price(200000)));
    assert.equal(choices().length, 2);
    assert.ok(choices().every((n) => !n.props.accessibilityState.checked));
    find(c.buyWhatsApp)!.onPress();
    await flush();
    assert.equal(salesMessages.length, 0);
    selectPlan(0);
    const layout = nodes(hooks.tree);
    assert.ok(
      layout.indexOf(layout.find((n) => n.props.label === c.buyWhatsApp)!) <
        layout.indexOf(layout.find((n) => n.props.children === c.included)!),
      "Buy Gold is visible before the benefits list",
    );
    const beforeSales = reads;
    failSales = true;
    press(c.buyWhatsApp);
    press(c.buyWhatsApp);
    await flush();
    assert.deepEqual(salesMessages, [c.invoiceRequest(false, 1, c.price(20000))]);
    assert.ok(salesMessages[0].includes(c.price(20000)));
    assert.equal(result(), c.salesUnavailable);
    failSales = false;
    selectPlan(1);
    press(c.buyWhatsApp);
    await flush();
    assert.equal(salesMessages.length, 2);
    assert.equal(salesMessages[1], c.invoiceRequest(false, 12, c.price(200000)));
    assert.ok(salesMessages[1].includes(c.price(200000)));
    assert.notEqual(salesMessages[0], salesMessages[1]);
    assert.ok(
      salesMessages.every((message) => !message.includes("@") && !message.includes(account)),
    );
    current = { ...trial, plans: [trial.plans[0], { ...trial.plans[1], amount_minor: 225000 }] };
    await flush();
    assert.ok(find(c.buyWhatsApp)?.disabled, "A new quote needs a deliberate selection");
    assert.equal(reads, beforeSales, "Opening sales does not reload membership");
    assertManualSalesOnly();

    const heldSale = deferred<void>();
    holdSales = heldSale.promise;
    selectPlan(0);
    press(c.buyWhatsApp);
    await flush();
    current = { ...trial, plans: [{ ...trial.plans[0], amount_minor: 21000 }, trial.plans[1]] };
    await flush();
    heldSale.resolve();
    holdSales = undefined;
    await flush();
    assert.equal(salesMessages.length, 2, "A quote that changed before handoff is cancelled");
    assert.ok(find(c.buyWhatsApp)?.disabled);

    current = trial;
    await flush();
    const backgroundedSale = deferred<void>();
    holdSales = backgroundedSale.promise;
    selectPlan(0);
    press(c.buyWhatsApp);
    await flush();
    foreground("background");
    foreground("active");
    backgroundedSale.resolve();
    holdSales = undefined;
    await flush();
    assert.equal(salesMessages.length, 2, "A handoff started before backgrounding is cancelled");

    offline = true;
    press(c.refresh);
    await flush();
    assert.equal(result(), c.error);
    assert.ok(!find(c.availabilityHelp) && !find(c.buyWhatsApp));
    press(c.statusHelp);
    await flush();
    assert.equal(supportMessages[2], c.statusHelpMessage);
    assert.notEqual(supportMessages[2], supportMessages[1]);
    offline = false;
    press(c.tryAgain);
    await flush();
    assert.ok(find(c.buyWhatsApp));
    assert.ok(contains(c.price(20000)) && contains(c.price(200000)));
    assertManualSalesOnly();
    current = pending;
    foreground("background");
    foreground("active");
    await flush();
    assert.equal(result(), c.pending);
    assert.ok(!find(c.buyWhatsApp));
    assert.ok(find(c.paymentHelp) && !find(c.confirm));
    press(c.paymentHelp);
    await flush();
    assert.equal(supportMessages.at(-1), c.pendingHelpMessage);
    expired = true;
    press(c.refresh);
    await flush();
    assert.ok(!find(c.buyWhatsApp));
    assertManualSalesOnly();
    assert.equal(result(), c.expired);
    press(c.confirm);
    hooks.render();
    assert.ok(find(c.buyWhatsApp));
    foreground("background");
    foreground("active");
    await flush();
    assert.ok(find(c.buyWhatsApp) && !contains(c.expired), "Foreground reload keeps the review");
    assert.ok(find(c.buyWhatsApp)?.disabled, "An old order can't select a replacement plan");
    current = paid;
    foreground("active");
    await flush();
    assertManualSalesOnly();
    assert.ok(find(c.renewWhatsApp)?.disabled, "A purchase selection cannot become a renewal");
    selectPlan(1);
    press(c.renewWhatsApp);
    await flush();
    assert.equal(salesMessages[2], c.invoiceRequest(true, 12, c.price(200000)));
    assert.notEqual(salesMessages[2], salesMessages[1]);
    press(c.refresh);
    await flush();
    assert.equal(result(), c.checked);
    availability = "unsupported";
    foreground("background");
    foreground("active");
    await flush();
    assert.ok(!find(c.renewWhatsApp));
    assert.ok(contains(c.active + " tomorrow"));
    current = nextOrder;
    press(c.refresh);
    await flush();
    assert.ok(contains(unsupported) && contains(c.expired));
    assert.ok(!find(c.confirm) && !find(c.buyWhatsApp));
    assert.equal(find(c.paymentHelp)?.variant, "primary");
    press(c.paymentHelp);
    await flush();
    assert.deepEqual(supportMessages, [
      c.availabilityMessage(storeName, false),
      c.availabilityMessage(storeName, true),
      c.statusHelpMessage,
      c.pendingHelpMessage,
      c.expiredHelpMessage,
    ]);
    availability = "available";
    press(c.refresh);
    await flush();
    assert.ok(contains(c.expired) && find(c.confirm) && !find(c.buyWhatsApp));
    press(c.confirm);
    hooks.render();
    assert.ok(!contains(c.expired) && !find(c.confirm) && find(c.buyWhatsApp)?.disabled);
    press(c.refresh);
    await flush();
    assert.ok(!contains(c.expired) && find(c.paymentHelp));
    hooks.unmount();
    assert.equal(hooks.lateWrites, 0);
    hooks = uiHooks();
    const reopened = openScreen();
    hooks.render(() => reopened.default());
    await flush();
    assert.ok(!contains(c.expired) && find(c.paymentHelp) && !find(c.confirm));
    assert.equal(secureValues.get(`pro.reviewed-checkout.${account}`), nextOrder.pending_order_id);
    orderOffline = true;
    press(c.refresh);
    await flush();
    assert.equal(result(), c.pendingCheck);
    assert.ok(find(c.paymentHelp) && !find(c.confirm) && !find(c.buyWhatsApp));
    press(c.paymentHelp);
    await flush();
    assert.equal(supportMessages.at(-1), c.paymentHelpMessage);
    orderOffline = false;
    expired = false;
    availability = "available";
    press(c.refresh);
    await flush();
    assert.equal(result(), c.pending);
    assert.ok(find(c.paymentHelp) && !find(c.confirm) && !find(c.buyWhatsApp));
    assertManualSalesOnly();
    availability = "unsupported";
    const granted = { ...paid, paid_expires_at: null, pending_order_id: id };
    const beforeGrant = orderReads;
    current = granted;
    press(c.refresh);
    await flush();
    assert.ok(contains(c.activePlan) && contains(c.complimentary));
    const cardContents = nodes(statusCard());
    assert.equal(cardContents.find((n) => n.type === "Icon")?.props.name, "checkmark-circle");
    assert.equal(
      flattenStyle(cardContents.find((n) => n.props.testID === "gold-access")?.props.style).color,
      colors.goldBlack,
    );
    assert.equal(
      flattenStyle(cardContents.find((n) => n.props.children === c.complimentary)?.props.style)
        .color,
      colors.goldBg,
    );
    assert.ok(!contains(c.pendingCheck) && !contains(c.pending) && !contains(unsupported));
    assert.ok(!find(c.confirm) && !find(c.renewWhatsApp));
    availability = "available";
    press(c.refresh);
    await flush();
    assert.ok(contains(c.complimentary) && !find(c.renewWhatsApp));
    assert.equal(orderReads, beforeGrant, "a grant does not wait on an abandoned checkout");
    current = { ...trial, store_pending: true };
    await flush();
    assert.ok(find(c.paymentHelp) && !find(c.buyWhatsApp));
    press(c.paymentHelp);
    await flush();
    assert.equal(supportMessages.at(-1), c.storeHelpMessage);
    current = trial;
    await flush();
    assert.ok(contains(c.freePlan) && find(c.buyWhatsApp));
    offline = true;
    press(c.refresh);
    await flush();
    assert.equal(result(), c.error);
    offline = false;
    current = granted;
    await flush();
    assert.ok(
      contains(c.activePlan) && !contains(c.error),
      "restored access clears an older error",
    );
    assertManualSalesOnly();
    current = { ...paid, active_store: os === "ios" ? "app_store" : "play_store" };
    await flush();
    assert.ok(find(c.manage) && !find(c.renewWhatsApp));
    press(c.manage);
    await flush();
    assert.deepEqual(openedURLs, [
      os === "ios"
        ? "https://apps.apple.com/account/subscriptions"
        : "https://play.google.com/store/account/subscriptions",
    ]);
    signedIn = false;
    hooks.render();
    press(c.signIn);
    assert.deepEqual(routes, [{ pathname: "/sign-in", params: { returnTo: "/pro" } }]);
    signedIn = true;
    hooks.render();
    await flush();
    press(c.refresh);
  } finally {
    hooks.unmount();
    await settleUI();
    assert.equal(hooks.lateWrites, 0);
  }
}

void Promise.all(
  (["en", "fa", "ps"] as const).flatMap((lang) =>
    (["ios", "android"] as const).map((os) => checkScreen(lang, os)),
  ),
)
  .then(() => console.log("PASS Kaata Gold screen in English, Dari and Pashto"))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
