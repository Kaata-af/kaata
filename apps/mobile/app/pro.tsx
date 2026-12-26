import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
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
import { GoldIcon } from "../components/GoldIcon";
import { ScreenHeader } from "../components/SettingsScreen";
import { applyForCurrentSession, captureCurrentSession, getSessionUser } from "../lib/auth";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts, sansLineHeight } from "../lib/fonts";
import { formatDate } from "../lib/format";
import { openGoldCheckout, openGoldHelp } from "../lib/gold-checkout";
import { takeGoldCheckoutIntent } from "../lib/gold-checkout-intent";
import { getLocale } from "../lib/i18n";
import { refreshPro, usePro } from "../lib/pro";
import { checkoutAvailability, pendingOrder } from "../lib/pro-checkout";
import { proCopy } from "../lib/pro-copy";
import type { ProStatus } from "../lib/pro-model";

type Action = "load" | "status" | "checkout" | "browser" | "help";
type Feedback = "checked" | "error" | "linkError" | "webSignIn";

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
  const { checkout } = useLocalSearchParams<{ checkout?: string }>();
  return <Membership key={state.account ?? "guest"} state={state} checkout={checkout} />;
}

function Membership({ state, checkout }: { state: ReturnType<typeof usePro>; checkout?: string }) {
  const router = useRouter();
  const isFocused = useIsFocused();
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const row = rowDir(rtl);
  const c = proCopy();
  const { account, active, status } = state;
  const [availability, setAvailability] =
    useState<Awaited<ReturnType<typeof checkoutAvailability>>>("unverified");
  const [contact, setContact] = useState("");
  const [working, setWorking] = useState<Action | null>(account ? "load" : null);
  const [notice, setNotice] = useState<Feedback | null>(null);
  const [pending, setPending] = useState<Awaited<ReturnType<typeof pendingOrder>>>(null);
  const [wake, setWake] = useState(0);
  const live = useRef(false);
  const focused = useRef<symbol | null>(null);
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
  const failed = notice === "error" || state.unavailable;
  // Access and orders are independent. An abandoned checkout can predate a
  // complimentary grant, and must never make that account look unpaid.
  const complimentary = active && hasComplimentaryAccess(status);
  const showCheckout = availability === "available" && !checking && !store && !complimentary;
  const showOrder = !!waiting && !complimentary && !store && !status?.store_pending;
  const paymentHelp = !complimentary && ((!store && !!waiting) || status?.store_pending);
  const paymentMessage = status?.store_pending
    ? c.purchaseHelpMessage
    : prior?.can_start_new_checkout
      ? c.expiredHelpMessage
      : prior?.status === "pending"
        ? c.pendingHelpMessage
        : c.paymentHelpMessage;
  const availabilityHelp = !!status && availability !== "available" && !store && !failed;
  const showHelp = !checking && (paymentHelp || (!active && (failed || availabilityHelp)));
  const primaryHelp = paymentHelp && !showCheckout && !(active && store);
  const showInfo =
    !active &&
    !status?.store_pending &&
    !store &&
    !showCheckout &&
    !checking &&
    !failed &&
    !!status;
  const info = availability === "unverified" ? c.checkoutUnknown : c.checkoutUnavailable;
  const checked = active ? c.checked : c.free;
  let result: string | null = null;
  if (notice === "linkError") result = c.linkError;
  else if (notice === "webSignIn") result = c.webSignInHint;
  else if (failed) result = c.error;
  else if (status?.store_pending && !active) result = c.purchasePending;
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
      ((action === "checkout" || action === "browser") && !showCheckout) ||
      (action === "help" && !showHelp)
    )
      return;
    running.current = true;
    const openedInFocus = focused.current;
    setWorking(action);
    // Opening support doesn't clear a failed check or an uncertain payment.
    if (action !== "help") setNotice(null);
    try {
      const session = await captureCurrentSession();
      if (!live.current) return;
      if (session.accountId !== account) throw Error("session_changed");
      const canOpen = () =>
        live.current &&
        openedInFocus !== null &&
        openedInFocus === focused.current &&
        AppState.currentState === "active";
      if (action === "checkout" || action === "browser") {
        try {
          const handoff = await openGoldCheckout(session, getLocale(), canOpen, {
            signInOnWeb: action === "browser",
            paymentHelp,
            fallbackDraft: paymentHelp
              ? paymentMessage
              : active
                ? c.renewMessage
                : c.upgradeMessage,
          });
          if (!canOpen()) return;
          if (handoff === "sign_in_on_web") setNotice("webSignIn");
          if (handoff === "unsupported" || handoff === "unverified") setAvailability(handoff);
        } catch {
          if (canOpen()) setNotice("linkError");
        }
        return;
      }
      if (action === "help") {
        if (!canOpen()) return;
        try {
          await openGoldHelp(
            session,
            paymentHelp ? paymentMessage : failed ? c.statusHelpMessage : c.availabilityMessage,
            canOpen,
          );
        } catch {
          if (canOpen()) setNotice("linkError");
        }
        return;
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
        } else setPending(order);
      }
      if (action !== "load") setNotice("checked");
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
      focused.current = Symbol();
      return () => {
        focused.current = null;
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
        if (focused.current !== null) focused.current = Symbol();
        setAvailability("unverified");
        return;
      }
      // Re-read membership and checkout availability when the user returns,
      // even if a previous read is finishing.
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
      setNotice((value) => (value === "error" ? null : value));
    }
  }, [status, state.unavailable]);
  useEffect(() => {
    if (!account || busy || !isFocused || !takeGoldCheckoutIntent(checkout, account)) return;
    if (showCheckout) void run("checkout");
  }, [account, busy, checkout, isFocused, showCheckout]);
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
            {active ? (
              <Ionicons name="checkmark-circle" size={24} color={colors.goldBlack} />
            ) : (
              <GoldIcon size={24} color={colors.goldBlack} />
            )}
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
                label={c.manage}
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
            {showCheckout && (
              <Button
                label={
                  notice === "webSignIn"
                    ? c.openOnWeb
                    : waiting || status?.store_pending
                      ? c.reviewCheckout
                      : active
                        ? c.renew
                        : c.checkout
                }
                size="hero"
                icon="open-outline"
                loading={working === "checkout" || working === "browser"}
                showLabelWhileLoading
                disabled={busy}
                fullWidth
                onPress={() => void run(notice === "webSignIn" ? "browser" : "checkout")}
              />
            )}
            {showHelp && (
              <Button
                label={paymentHelp ? c.paymentHelp : failed ? c.statusHelp : c.availabilityHelp}
                variant={primaryHelp ? "primary" : "secondary"}
                size={primaryHelp ? "hero" : "md"}
                icon="chatbubble-outline"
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
              ["eye-off-outline", c.noAdBanner],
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
  links: { justifyContent: "center", gap: 20 },
  link: { minHeight: 44, justifyContent: "center" },
});
