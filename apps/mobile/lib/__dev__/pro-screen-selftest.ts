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
  let offline = false;
  let orderOffline = false;
  let expired = false;
  let failCheckout = false;
  let signInOnWeb = false;
  let holdCheckout: Promise<void> | undefined;
  let checkoutMarker: string | undefined;
  let pendingIntent: string | undefined;
  let foreground = (_state: string) => {};
  let reads = 0;
  let orderReads = 0;
  const openedURLs: string[] = [];
  const salesMessages: string[] = [];
  const checkoutCalls: boolean[] = [];
  const supportMessages: string[] = [];
  const routes: unknown[] = [];
  const openScreen = () =>
    compileUI("../../app/pro", {
      react: hooks.react,
      "react/jsx-runtime": { jsx: runtime, jsxs: runtime, Fragment: "Fragment" },
      "@expo/vector-icons": { Ionicons: "Icon" },
      "expo-router": {
        useRouter: () => ({ push: (route: unknown) => routes.push(route) }),
        useLocalSearchParams: () => ({ checkout: checkoutMarker }),
        useIsFocused: () => true,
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
      "../lib/i18n": { getLocale: () => locale },
      "../lib/gold-checkout-intent": {
        takeGoldCheckoutIntent: (id: unknown, owner: string) => {
          if (!pendingIntent || pendingIntent !== id || owner !== account) return false;
          pendingIntent = undefined;
          return true;
        },
      },
      "../lib/gold-checkout": {
        openGoldCheckout: async (
          session: { accountId: string },
          lang: string,
          canOpen: () => boolean,
          options: { signInOnWeb: boolean; fallbackDraft: string; paymentHelp: boolean },
        ) => {
          assert.equal(session.accountId, account);
          assert.equal(lang, locale);
          assert.ok(canOpen(), "Only the focused screen can hand off");
          if (holdCheckout) await holdCheckout;
          if (!canOpen()) return "cancelled";
          checkoutCalls.push(options.signInOnWeb);
          salesMessages.push(options.fallbackDraft);
          if (failCheckout) throw Error("offline");
          return signInOnWeb && !options.signInOnWeb ? "sign_in_on_web" : "opened";
        },
        openGoldHelp: async (
          session: { accountId: string },
          message: string,
          canOpen: () => boolean,
        ) => {
          assert.equal(session.accountId, account);
          assert.ok(canOpen(), "Only the focused screen can open support");
          supportMessages.push(message);
          return "opened";
        },
      },
      "../lib/pro-copy": copy,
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
  try {
    checkoutMarker = pendingIntent = "blocked-intent";
    const screen = openScreen();
    hooks.render(() => screen.default());
    const header = nodes(hooks.tree).find((n) => n.type === "Header");
    assert.equal(header?.props.title, titles[locale]);
    assert.equal(flattenStyle(statusCard()?.props.style).backgroundColor, colors.goldLight);
    assert.ok(nodes(statusCard()).some((n) => n.type === "GoldIcon"));
    for (const feature of [c.stock, c.combined, c.media, c.viewing]) {
      assert.ok(feature && contains(feature));
    }
    assert.ok(c.signIn.includes(titles[locale]));
    assert.ok(c.attach.includes("PDF") && c.media.includes("PDF"));
    for (const label of [c.gold, c.checked, c.checkAccount]) {
      assert.ok(label.includes(titles[locale].split(" ")[1]), label);
    }
    assert.ok(find(c.checking)?.loading);
    await flush();
    assert.ok(contains(c.checkoutUnavailable) && !find(c.checkout));
    assert.ok(contains("user@example.invalid") && contains(c.freePlan));
    assert.equal(checkoutCalls.length, 0);
    press(c.availabilityHelp);
    press(c.availabilityHelp);
    await flush();
    assert.deepEqual(supportMessages, [c.availabilityMessage]);

    availability = "unverified";
    press(c.refresh);
    press(c.refresh);
    await flush();
    assert.equal(reads, 2, "one initial load and one manual refresh");
    assert.ok(contains(c.checkoutUnknown) && !find(c.checkout));

    availability = "available";
    checkoutMarker = "untrusted-deep-link";
    press(c.refresh);
    await flush();
    assert.ok(find(c.checkout));
    assert.equal(checkoutCalls.length, 0, "A URL alone cannot auto-open checkout");
    checkoutMarker = pendingIntent = "checkout-from-upsell";
    hooks.render();
    await flush();
    assert.deepEqual(checkoutCalls, [false], "A native upgrade press opens checkout once");
    assert.deepEqual(salesMessages, [c.upgradeMessage]);
    foreground("background");
    foreground("active");
    await flush();
    assert.deepEqual(checkoutCalls, [false], "Returning does not reopen checkout");

    failCheckout = true;
    press(c.checkout);
    press(c.checkout);
    await flush();
    assert.deepEqual(checkoutCalls, [false, false], "Double taps share the outstanding press");
    assert.equal(result(), c.linkError);
    failCheckout = false;
    signInOnWeb = true;
    press(c.checkout);
    await flush();
    assert.equal(result(), c.webSignInHint);
    assert.deepEqual(checkoutCalls, [false, false, false]);
    press(c.openOnWeb);
    await flush();
    assert.deepEqual(checkoutCalls, [false, false, false, true]);
    signInOnWeb = false;

    const backgrounded = deferred<void>();
    holdCheckout = backgrounded.promise;
    press(c.checkout);
    await settleUI();
    foreground("background");
    foreground("active");
    backgrounded.resolve();
    holdCheckout = undefined;
    await flush();
    assert.equal(checkoutCalls.length, 4, "A press from before backgrounding is cancelled");

    offline = true;
    press(c.refresh);
    await flush();
    assert.equal(result(), c.errorLocked, "Somebody who paid learns how to open it");
    press(c.statusHelp);
    await flush();
    assert.equal(supportMessages.at(-1), c.statusHelpMessage);
    offline = false;
    current = pending;
    press(c.tryAgain);
    await flush();
    assert.equal(result(), c.pending);
    assert.ok(find(c.reviewCheckout) && find(c.paymentHelp) && !find(c.checkout));
    press(c.reviewCheckout);
    await flush();
    assert.equal(salesMessages.at(-1), c.pendingHelpMessage);
    press(c.paymentHelp);
    await flush();
    assert.equal(supportMessages.at(-1), c.pendingHelpMessage);
    expired = true;
    press(c.refresh);
    await flush();
    assert.equal(result(), c.expired);
    assert.ok(find(c.reviewCheckout));
    orderOffline = true;
    press(c.refresh);
    await flush();
    assert.equal(result(), c.pendingCheck);
    assert.ok(find(c.reviewCheckout) && !find(c.checkout));
    orderOffline = false;

    current = paid;
    press(c.refresh);
    await flush();
    assert.ok(contains(c.active + " tomorrow"));
    assert.ok(find(c.renew));
    offline = true;
    press(c.refresh);
    await flush();
    assert.equal(result(), c.error, "Gold that is open here needs no such advice");
    offline = false;
    press(c.tryAgain);
    await flush();
    const beforeGrant = orderReads;
    current = { ...paid, paid_expires_at: null, pending_order_id: id };
    press(c.refresh);
    await flush();
    assert.ok(contains(c.complimentary) && !find(c.renew));
    assert.equal(orderReads, beforeGrant, "A valid grant does not wait for an abandoned payment");
    current = { ...trial, store_pending: true };
    await flush();
    assert.equal(result(), c.purchasePending);
    assert.ok(find(c.reviewCheckout));
    press(c.paymentHelp);
    await flush();
    assert.equal(supportMessages.at(-1), c.purchaseHelpMessage);

    current = { ...paid, active_store: os === "ios" ? "play_store" : "app_store" };
    await flush();
    assert.ok(find(c.manage) && !find(c.renew));
    press(c.manage);
    await flush();
    assert.deepEqual(openedURLs, [
      os === "ios"
        ? "https://play.google.com/store/account/subscriptions"
        : "https://apps.apple.com/account/subscriptions",
    ]);
    const shown = nodes(hooks.tree)
      .flatMap((node) => [node.props.label, node.props.children])
      .filter((value) => typeof value === "string")
      .join(" ");
    assert.doesNotMatch(shown, /App Store|Google Play/i);
    signedIn = false;
    hooks.render();
    press(c.signIn);
    assert.deepEqual(routes, [{ pathname: "/sign-in", params: { returnTo: "/pro" } }]);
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
