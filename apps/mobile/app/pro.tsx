import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../components/Button";
import { ScreenHeader } from "../components/SettingsScreen";
import { applyForCurrentSession, captureCurrentSession, getSessionUser } from "../lib/auth";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts, sansLineHeight } from "../lib/fonts";
import { formatDate } from "../lib/format";
import { openGoldSalesWhatsApp } from "../lib/gold-sales";
import { refreshPro, usePro } from "../lib/pro";
import {
  checkoutAvailability,
  openGoldPlansOnWeb,
  payWithHesabPay,
  pendingOrder,
} from "../lib/pro-checkout";
import { proCopy } from "../lib/pro-copy";
import type { Plan, ProStatus } from "../lib/pro-model";
import { openSupportWhatsApp } from "../lib/support";

type Action = "load" | "status" | "sales" | "help" | "pay" | "resume" | "web";
type Feedback = "checked" | "error" | "retry" | "linkError" | "browserOpened" | "salesUnavailable";

// Older servers omit paid_expires_at. Only treat a confirmed grant that
// extends beyond any paid time as complimentary.
function hasComplimentaryAccess(status?: ProStatus) {
  if (status?.status !== "active" || status.active_store || !status.subscription_expires_at)
    return false;
  const paid = status.paid_expires_at;
  return paid === null || (!!paid && Date.parse(paid) < Date.parse(status.subscription_expires_at));
}

export default function ProScreen() {
  const state = usePro();
  return <Membership key={state.account ?? "guest"} state={state} />;
}

function Membership({ state }: { state: ReturnType<typeof usePro> }) {
  const router = useRouter();
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const row = rowDir(rtl);
  const c = proCopy();
  const { account, active, status } = state;
  const reviewKey = account ? `pro.reviewed-checkout.${account}` : null;
  const [availability, setAvailability] =
    useState<Awaited<ReturnType<typeof checkoutAvailability>>>("unverified");
  const [contact, setContact] = useState("");
  const [selected, setSelected] = useState<{ plan: Plan; renew: boolean }>();
  const [working, setWorking] = useState<Action | null>(account ? "load" : null);
  const [notice, setNotice] = useState<Feedback | null>(null);
  const [pending, setPending] = useState<Awaited<ReturnType<typeof pendingOrder>>>(null);
  const [replace, setReplace] = useState<string>();
  const [showOnline, setShowOnline] = useState(false);
  const [wake, setWake] = useState(0);
  const live = useRef(false);
  const focused = useRef(false);
  const running = useRef(false);
  const reload = useRef(false);
  const busy = working !== null;
  const checking = working === "load" || working === "status";
  const waiting = status?.pending_order_id;
  const prior = waiting && waiting === pending?.order_id ? pending : null;
  const store = status?.active_store;
  const manageURL =
    store === "app_store"
      ? "https://apps.apple.com/account/subscriptions"
      : "https://play.google.com/store/account/subscriptions";
  const manageLocally = store === (Platform.OS === "ios" ? "app_store" : "play_store");
  const options = status?.plans ?? [];
  // Never turn a default, a changed quote or a newly active membership
  // into a purchase or renewal request the customer didn't select.
  const plan = options.find(
    (option) =>
      selected?.renew === active &&
      option.id === selected.plan.id &&
      option.amount_minor === selected.plan.amount_minor,
  );
  const failed = notice === "error" || state.unavailable;
  // Access and orders are independent. An abandoned checkout can predate a
  // complimentary grant, and must never make that account look unpaid.
  const complimentary = active && hasComplimentaryAccess(status);
  const externalAllowed =
    availability === "available" && !store && !status?.store_pending && !complimentary;
  const ready = externalAllowed && status?.checkout_ready && !failed;
  const canStart = ready && notice !== "retry" && notice !== "browserOpened";
  // An acknowledgement only applies when the current server order is known to
  // be expired. Unavailable order details must not enable a second payment.
  const reviewedOrder = prior?.can_start_new_checkout && replace === waiting ? waiting : undefined;
  const unresolved = !!waiting && !reviewedOrder;
  const canResume =
    ready &&
    unresolved &&
    prior?.status === "pending" &&
    !!prior.checkout_url &&
    !prior.can_start_new_checkout;
  const salesAvailable = externalAllowed && !!status && !checking && !failed;
  const showPlans =
    salesAvailable && !unresolved && notice !== "retry" && notice !== "browserOpened";
  const canBuy = showPlans && !!plan;
  const showOrder = unresolved && !complimentary && !store && !status?.store_pending;
  const canAcknowledge = !checking && !failed && showOrder && !!prior?.can_start_new_checkout;
  const paymentHelp =
    !complimentary && ((!store && !!waiting) || status?.store_pending || notice === "retry");
  const paymentMessage = status?.store_pending
    ? c.storeHelpMessage
    : prior?.can_start_new_checkout
      ? c.expiredHelpMessage
      : prior?.status === "pending"
        ? c.pendingHelpMessage
        : c.paymentHelpMessage;
  const availabilityHelp = !!status && availability !== "available" && !store && !failed;
  const showHelp = !checking && (paymentHelp || (!active && (failed || availabilityHelp)));
  const canChooseOnline = canStart && canBuy;
  const showPayment = canChooseOnline && showOnline;
  const showWeb =
    externalAllowed &&
    !checking &&
    !failed &&
    (canResume || notice === "retry" || (!unresolved && showOnline && !!plan));
  const hasCheckoutAction = showPayment || canResume || canAcknowledge;
  const primaryHelp =
    paymentHelp &&
    !canBuy &&
    !canResume &&
    !showWeb &&
    !(active && store) &&
    !(canAcknowledge && externalAllowed);
  const showInfo =
    !active &&
    !status?.store_pending &&
    !store &&
    !externalAllowed &&
    !checking &&
    !failed &&
    !!status &&
    notice !== "retry";
  const info =
    availability === "unverified"
      ? c.storeUnknown
      : Platform.OS === "ios"
        ? c.appleUnavailable
        : c.playUnavailable;
  const checked = active ? c.checked : c.free;
  let result: string | null = null;
  if (notice === "linkError") result = c.linkError;
  else if (notice === "salesUnavailable") result = c.salesUnavailable;
  else if (failed) result = c.error;
  else if (notice === "retry" && !complimentary) result = c.retry;
  else if (notice === "browserOpened" && !complimentary) result = c.browserOpened;
  else if (status?.store_pending && !active) result = c.storePending;
  else if (showOrder)
    result = prior?.can_start_new_checkout
      ? c.expired
      : prior?.status === "pending"
        ? c.pending
        : c.pendingCheck;
  else if (notice === "checked") result = checked;

  async function run(action: Action) {
    if (
      !account ||
      running.current ||
      (action === "sales" && !canBuy) ||
      (action === "help" && !showHelp)
    )
      return;
    running.current = true;
    setWorking(action);
    // Opening support doesn't clear a failed check or an uncertain payment.
    if (action !== "help") setNotice(null);
    try {
      const session = await captureCurrentSession();
      if (!live.current) return;
      if (session.accountId !== account) throw Error("session_changed");
      const canOpen = () => live.current && focused.current && AppState.currentState === "active";
      if (action === "sales") {
        try {
          if (!plan) return;
          const request = c.invoiceRequest(
            active,
            plan.duration_months,
            c.price(plan.amount_minor),
          );
          const handoff = await openGoldSalesWhatsApp(session, request, canOpen);
          if (!canOpen()) return;
          if (handoff === "ineligible") setAvailability("unverified");
          if (handoff === "failed") setNotice("salesUnavailable");
        } catch {
          if (canOpen()) setNotice("salesUnavailable");
        }
        return;
      }
      if (action === "help") {
        const handoff = await openSupportWhatsApp(
          paymentHelp
            ? paymentMessage
            : failed
              ? c.statusHelpMessage
              : c.availabilityMessage(
                  Platform.OS === "ios" ? "App Store" : "Google Play",
                  availability === "unverified",
                ),
          canOpen,
        ).catch(() => "failed");
        if (handoff === "failed" && canOpen()) setNotice("linkError");
        return;
      }
      if (action === "web") {
        try {
          if (canResume && status && prior) {
            // Continue the same order without making the user sign in again.
            await payWithHesabPay(session, status, { resume: prior.order_id }, "external").catch(
              () => openGoldPlansOnWeb(session),
            );
          } else {
            await openGoldPlansOnWeb(session);
          }
          if (live.current) setNotice("browserOpened");
        } catch {
          if (live.current) setNotice("linkError");
        }
        return;
      }
      const paying = action === "pay" || action === "resume";
      let paymentError = false;
      if (paying) {
        if (!status) throw Error("recheck_status");
        try {
          if (action === "pay" && showPayment && plan) {
            await payWithHesabPay(session, status, { plan, reviewedOrder });
          } else if (action === "resume" && canResume && prior) {
            await payWithHesabPay(session, status, { resume: prior.order_id });
          } else throw Error("recheck_status");
          if (live.current) {
            setShowOnline(false);
            setNotice("browserOpened");
          }
          // The browser opening is not a payment result. Recheck when the
          // user returns, rather than reloading the plans as checkout opens.
          return;
        } catch {
          // A lost checkout response can still leave an order on the server.
          // Always reconcile it before offering another payment.
          paymentError = true;
        }
        if (!live.current) return;
        setShowOnline(false);
      }
      const [availabilityNow, current] = await Promise.all([
        checkoutAvailability(),
        refreshPro(session),
      ]);
      if (!live.current) return;
      setAvailability(availabilityNow);
      setPending(null);
      if (!current) {
        setNotice("error");
        return;
      }
      if (
        current.pending_order_id &&
        !current.active_store &&
        !current.store_pending &&
        !hasComplimentaryAccess(current)
      ) {
        // Order details are safe to read even when this store cannot start
        // a purchase. A lookup failure must not erase a valid membership.
        const order = await pendingOrder(session, current).catch(() => null);
        if (!live.current) return;
        if (order?.status === "paid" || order?.status === "failed") {
          // Payment settled between the membership and order reads.
          await refreshPro(session);
          if (!live.current) return;
        } else {
          const savedReview =
            order?.can_start_new_checkout && reviewKey
              ? await SecureStore.getItemAsync(reviewKey).catch(() => null)
              : null;
          if (!live.current) return;
          if (order && savedReview === order.order_id) setReplace(order.order_id);
          setPending(order);
        }
      }
      const activated =
        current.status === "active" &&
        current.subscription_expires_at !== status?.subscription_expires_at;
      if (paymentError && !activated) setNotice("retry");
      else if (action !== "load") setNotice("checked");
    } catch {
      if (live.current) setNotice("error");
    } finally {
      running.current = false;
      if (live.current) {
        setWorking(null);
        if (reload.current) {
          reload.current = false;
          void run("load");
        }
      }
    }
  }
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      return () => {
        focused.current = false;
      };
    }, []),
  );
  useEffect(() => {
    live.current = true;
    if (account) {
      // Only display the identity from the session that owns this screen.
      void (async () => {
        const session = await captureCurrentSession();
        if (!live.current || session.accountId !== account) return;
        const user = await getSessionUser();
        const value = user?.email?.trim() || user?.phone?.trim() || user?.username?.trim();
        if (!value) return;
        await applyForCurrentSession(session, async () => {
          if (live.current) setContact(value);
        });
      })().catch(() => {});
    }
    void run("load");
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") {
        setAvailability("unverified");
        return;
      }
      // Re-read the current storefront when the user returns from a browser
      // or switches store accounts, even if a previous read is finishing.
      setWake((value) => value + 1);
      if (running.current) reload.current = true;
      else void run("load");
    });
    return () => {
      live.current = false;
      subscription.remove();
    };
  }, [account]);
  useEffect(() => {
    if (status && !state.unavailable) {
      setNotice((value) => (value === "error" || (active && value === "retry") ? null : value));
    }
  }, [status, active, state.unavailable]);
  useEffect(() => {
    if (selected && (!plan || unresolved || store || status?.store_pending || complimentary)) {
      setSelected(undefined);
      setShowOnline(false);
    }
  }, [selected, plan, unresolved, store, status?.store_pending, complimentary]);
  useEffect(() => {
    if (
      !account ||
      complimentary ||
      !(status?.store_pending || waiting) ||
      prior?.can_start_new_checkout
    )
      return;
    const checks = [4000, 10000, 22000].map((delay) =>
      setTimeout(() => {
        if (live.current && !running.current && AppState.currentState === "active")
          void refreshPro();
      }, delay),
    );
    return () => checks.forEach(clearTimeout);
  }, [account, status?.store_pending, waiting, wake, complimentary, prior?.can_start_new_checkout]);
  function open(url: string) {
    void Linking.openURL(url).catch(() => {
      if (live.current) setNotice("linkError");
    });
  }
  function acknowledge() {
    if (!canAcknowledge || !prior || !reviewKey || running.current) return;
    setNotice(null);
    setReplace(prior.order_id);
    void SecureStore.setItemAsync(reviewKey, prior.order_id).catch(() => {});
  }
  return (
    <SafeAreaView style={s.page}>
      <ScreenHeader
        title={c.title}
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}
        isRTL={rtl}
      />
      <ScrollView contentContainerStyle={s.body}>
        <View testID="gold-status-card" style={s.hero}>
          <View style={[row, s.feature]}>
            <Ionicons
              name={active ? "checkmark-circle" : "diamond-outline"}
              size={24}
              color={colors.goldBlack}
            />
            <Text testID="gold-access" style={[s.title, dir]}>
              {active
                ? c.activePlan
                : !account
                  ? c.same
                  : status && !failed
                    ? c.freePlan
                    : checking
                      ? c.checking
                      : c.title}
            </Text>
          </View>
          {active && (
            <Text style={[s.result, s.heroEmphasis, dir]}>
              {c.active + " " + formatDate(state.until)}
            </Text>
          )}
          {complimentary && <Text style={[s.small, s.heroSecondary, dir]}>{c.complimentary}</Text>}
          {!active && !waiting && !status?.store_pending && (
            <Text style={[s.small, s.heroSecondary, dir]}>{c.comparison}</Text>
          )}
          {contact ? (
            <View style={s.account}>
              <Text style={[s.small, s.heroSecondary, dir]}>{c.account}</Text>
              <Text testID="gold-account" selectable style={[s.result, s.heroEmphasis, dir]}>
                {contact}
              </Text>
            </View>
          ) : null}
        </View>
        {!account ? (
          <Button
            label={c.signIn}
            onPress={() => router.push({ pathname: "/sign-in", params: { returnTo: "/pro" } })}
          />
        ) : (
          <>
            {active && store && (
              <Button
                variant="primary"
                size="hero"
                label={
                  manageLocally ? c.manage : store === "app_store" ? "App Store" : "Google Play"
                }
                onPress={() => open(manageURL)}
              />
            )}
            {showInfo && (
              <View style={[s.info, row]}>
                <Ionicons name="information-circle-outline" color={colors.textDefault} size={21} />
                <Text style={[s.text, dir]}>{info}</Text>
              </View>
            )}
            {showOrder && prior && !checking && (
              <View style={s.account}>
                <Text style={[s.small, dir]}>{c.previous}</Text>
                <Text style={[s.result, dir]}>
                  {prior.plan_id === "web_pro_yearly" ? c.year : c.month}
                  {" · "}
                  {c.price(prior.amount_minor)}
                </Text>
              </View>
            )}
            {!checking && !!result && (
              <Text
                testID="pro-result"
                accessibilityLiveRegion="polite"
                accessibilityRole="alert"
                style={[s.result, dir]}
              >
                {result}
              </Text>
            )}
            {canResume && (
              <Button
                label={c.resume}
                size="hero"
                disabled={busy}
                loading={working === "resume"}
                onPress={() => void run("resume")}
              />
            )}
            {canAcknowledge && (
              <Button
                variant={externalAllowed ? "primary" : "secondary"}
                label={c.confirm}
                disabled={busy}
                onPress={acknowledge}
              />
            )}
            {showPlans && !options.length && <Text style={[s.small, dir]}>{c.noOffers}</Text>}
            {showPlans && options.length > 0 && (
              <View style={s.options}>
                <Text style={[s.result, dir]}>{c.choose}</Text>
                {options.map((o) => {
                  const checked = plan?.id === o.id;
                  return (
                    <Pressable
                      key={o.id}
                      accessibilityRole="radio"
                      accessibilityState={{ checked, disabled: busy }}
                      disabled={busy}
                      style={[s.plan, row, checked && s.selected]}
                      onPress={() => setSelected({ plan: o, renew: active })}
                    >
                      <Ionicons
                        name={checked ? "radio-button-on" : "radio-button-off"}
                        size={20}
                        color={colors.textEmphasis}
                      />
                      <Text style={[s.text, dir]}>
                        {o.duration_months === 1 ? c.month : c.year}
                      </Text>
                      <Text style={[s.price, dir]}>{c.price(o.amount_minor)}</Text>
                    </Pressable>
                  );
                })}
                <Text style={[s.small, dir]}>{c.invoiceHint}</Text>
                <Button
                  label={active ? c.renewWhatsApp : c.buyWhatsApp}
                  size="hero"
                  icon="logo-whatsapp"
                  loading={working === "sales"}
                  showLabelWhileLoading
                  disabled={busy || !canBuy}
                  fullWidth
                  onPress={() => void run("sales")}
                />
              </View>
            )}
            {canChooseOnline && !showOnline && (
              <Button
                label={c.payOnline}
                variant="secondary"
                disabled={busy}
                onPress={() => setShowOnline(true)}
              />
            )}
            {showPayment && (
              <View style={s.options}>
                <Text style={[s.small, dir]}>{c.manual}</Text>
                <Button
                  variant="secondary"
                  fullWidth
                  label={c.pay}
                  loading={working === "pay"}
                  showLabelWhileLoading
                  disabled={busy}
                  onPress={() => void run("pay")}
                />
              </View>
            )}
            {showWeb && (
              <Button
                label={c.openOnWeb}
                variant={canBuy || hasCheckoutAction ? "secondary" : "primary"}
                size={canBuy || hasCheckoutAction ? "md" : "hero"}
                icon="open-outline"
                loading={working === "web"}
                showLabelWhileLoading
                disabled={busy}
                fullWidth
                onPress={() => void run("web")}
              />
            )}
            {showHelp && (
              <Button
                label={paymentHelp ? c.paymentHelp : failed ? c.statusHelp : c.availabilityHelp}
                variant={primaryHelp ? "primary" : "secondary"}
                size={primaryHelp ? "hero" : "md"}
                icon="logo-whatsapp"
                loading={working === "help"}
                showLabelWhileLoading
                disabled={busy}
                fullWidth
                onPress={() => void run("help")}
              />
            )}
            {!active && !checking && !failed && !showHelp && (
              <Text style={[s.small, dir]}>{c.checkAccount}</Text>
            )}
            <Button
              label={checking ? c.checking : failed ? c.tryAgain : c.refresh}
              loading={checking}
              showLabelWhileLoading
              icon="refresh-outline"
              disabled={busy}
              variant={
                !paymentHelp && (failed || availability === "unverified") ? "primary" : "secondary"
              }
              fullWidth
              onPress={() => void run("status")}
            />
          </>
        )}
        <View style={s.benefits}>
          <Text style={[s.result, dir]}>{c.included}</Text>
          {(
            [
              ["scale-outline", c.metals],
              ["cube-outline", c.stock],
              ["bar-chart-outline", c.combined],
              ["attach-outline", c.media],
            ] as const
          ).map(([icon, label]) => (
            <View key={icon} style={[row, s.feature]}>
              <Ionicons name={icon} size={19} color={colors.textEmphasis} />
              <Text style={[s.text, dir]}>{label}</Text>
            </View>
          ))}
          <Text style={[s.small, dir]}>{c.viewing}</Text>
          {account && <Text style={[s.small, dir]}>{c.same}</Text>}
        </View>
        <View style={[s.links, row]}>
          <Pressable
            accessibilityRole="link"
            onPress={() => open("https://kaata.af/privacy")}
            style={s.link}
          >
            <Text style={s.small}>{c.privacy}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="link"
            onPress={() =>
              open(
                Platform.OS === "ios"
                  ? "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/"
                  : "https://kaata.af/terms",
              )
            }
            style={s.link}
          >
            <Text style={s.small}>{c.terms}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  body: { padding: 20, gap: 16, paddingBottom: 40 },
  hero: {
    borderRadius: 20,
    overflow: "hidden",
    padding: 22,
    borderWidth: 1,
    borderColor: "#D5AD58",
    backgroundColor: colors.goldLight,
    gap: 12,
  },
  heroEmphasis: { color: colors.goldBlack },
  heroSecondary: { color: colors.goldBg },
  title: {
    flex: 1,
    fontSize: 23,
    lineHeight: sansLineHeight(23, 34),
    fontFamily: fonts.sansSemi,
    color: colors.goldBlack,
  },
  account: { gap: 3 },
  benefits: {
    gap: 12,
    paddingTop: 18,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderDefault,
  },
  feature: { alignItems: "center", gap: 10 },
  text: {
    fontFamily: fonts.sansRegular,
    fontSize: 15,
    lineHeight: 23,
    color: colors.textDefault,
    flex: 1,
  },
  small: { fontFamily: fonts.sansRegular, fontSize: 13, lineHeight: 21, color: colors.textSubtle },
  info: {
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: 14,
    padding: 14,
    alignItems: "flex-start",
    gap: 10,
  },
  result: {
    fontFamily: fonts.sansMedium,
    fontSize: 15,
    lineHeight: 23,
    color: colors.textEmphasis,
  },
  price: { fontFamily: fonts.sansSemi, fontSize: 16, color: colors.textEmphasis, flexShrink: 1 },
  options: { gap: 10 },
  plan: {
    gap: 10,
    borderRadius: 14,
    padding: 15,
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  selected: { borderColor: colors.textEmphasis, backgroundColor: colors.bgMuted },
  links: { justifyContent: "center", gap: 20 },
  link: { minHeight: 44, justifyContent: "center" },
});
