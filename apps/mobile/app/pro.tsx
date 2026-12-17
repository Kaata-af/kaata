import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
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
import { BalanceCardGlass } from "../components/BalanceCardGlass";
import { Button } from "../components/Button";
import { ScreenHeader } from "../components/SettingsScreen";
import { captureCurrentSession } from "../lib/auth";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { formatDate, formatAmount } from "../lib/format";
import { refreshPro, usePro } from "../lib/pro";
import { canCheckout, payWithHesabPay, pendingOrder } from "../lib/pro-checkout";
import { proCopy } from "../lib/pro-copy";

type Action = "load" | "status" | "pay" | "resume";
type Feedback = "checked" | "error" | "retry" | "linkError";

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
  const [eligible, setEligible] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [working, setWorking] = useState<Action | null>(account ? "load" : null);
  const [notice, setNotice] = useState<Feedback | null>(null);
  const [pending, setPending] = useState<Awaited<ReturnType<typeof pendingOrder>>>(null);
  const [replace, setReplace] = useState<string>();
  const [extend, setExtend] = useState(false);
  const [wake, setWake] = useState(0);
  const live = useRef(false);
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
  const plan = options.find((option) => option.id === selected) ?? options[0];
  const failed = notice === "error" || state.unavailable;
  const ready = eligible && status?.checkout_ready && !store && !status.store_pending && !failed;
  const unresolved = !!waiting && replace !== waiting;
  const canResume =
    ready &&
    unresolved &&
    prior?.status === "pending" &&
    !!prior.checkout_url &&
    !prior.can_start_new_checkout;
  const canReplace = ready && unresolved && !!prior?.can_start_new_checkout;
  // Paid time extends the paid expiry. Don't offer to "extend" a longer
  // complimentary grant that would overlap the purchased period.
  const paid = status?.paid_expires_at;
  const renewable = paid === undefined || (!!paid && Date.parse(paid) >= state.until);
  const canExtend = ready && active && renewable && !unresolved && !extend;
  const visibleOffers = ready && !!plan && !unresolved && (!active || (renewable && extend));
  const hasAction = visibleOffers || canResume || canReplace || canExtend || (active && store);
  const pendingPayment = status?.store_pending || unresolved;
  const showInfo =
    !active && !pendingPayment && !ready && !checking && !failed && !!status && notice !== "retry";
  const checked = active ? c.checked : c.free;
  let result: string | null = null;
  if (failed) result = c.error;
  else if (notice === "linkError") result = c.linkError;
  else if (notice === "retry") result = c.retry;
  else if (pendingPayment) result = c.pending;
  else if (notice === "checked") result = checked;

  async function run(action: Action) {
    if (!account || running.current) return;
    running.current = true;
    setWorking(action);
    setNotice(null);
    try {
      const session = await captureCurrentSession();
      if (!live.current) return;
      if (session.accountId !== account) throw Error("session_changed");
      const paying = action === "pay" || action === "resume";
      let paymentError = false;
      if (paying) {
        if (!status) throw Error("recheck_status");
        try {
          if (action === "pay" && visibleOffers) {
            await payWithHesabPay(session, status, { plan, reviewedOrder: replace });
          } else if (action === "resume" && canResume && prior) {
            await payWithHesabPay(session, status, { resume: prior.order_id });
          } else throw Error("recheck_status");
        } catch {
          // A lost checkout response can still leave an order on the server.
          // Always reconcile it before offering another payment.
          paymentError = true;
        }
        if (!live.current) return;
        setExtend(false);
      }
      const [allowed, current] = await Promise.all([
        paying ? eligible : canCheckout(),
        refreshPro(session),
      ]);
      if (!live.current) return;
      setEligible(allowed && !paymentError);
      setReplace(undefined);
      setPending(null);
      if (!current) {
        setNotice("error");
        return;
      }
      if (allowed && current.checkout_ready && current.pending_order_id) {
        const order = await pendingOrder(session, current);
        if (!live.current) return;
        if (order?.status === "paid" || order?.status === "failed") {
          // Payment settled between the membership and order reads.
          await refreshPro(session);
          if (!live.current) return;
        } else setPending(order);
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
  useEffect(() => {
    live.current = true;
    void run("load");
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") {
        setEligible(false);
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
    if (!account || !(status?.store_pending || waiting)) return;
    const checks = [4000, 10000, 22000].map((delay) =>
      setTimeout(() => {
        if (live.current && !running.current && AppState.currentState === "active")
          void refreshPro();
      }, delay),
    );
    return () => checks.forEach(clearTimeout);
  }, [account, status?.store_pending, waiting, wake]);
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
        <View style={s.hero}>
          <BalanceCardGlass />
          <Text style={[s.title, dir]}>{c.same}</Text>
          {(
            [
              ["scale-outline", c.metals],
              ["cube-outline", c.stock],
              ["swap-horizontal-outline", c.transfer],
              ["bar-chart-outline", c.combined],
              ["attach-outline", c.media],
            ] as const
          ).map(([icon, label]) => (
            <View key={icon} style={[row, s.feature]}>
              <Ionicons name={icon} size={19} color={colors.textEmphasis} />
              <Text style={[s.text, dir]}>{label}</Text>
            </View>
          ))}
          {active && <Text style={[s.small, dir]}>{c.active + " " + formatDate(state.until)}</Text>}
        </View>
        <Text style={[s.small, dir]}>{c.viewing}</Text>
        {!account ? (
          <Button label={c.signIn} onPress={() => router.push("/sign-in")} />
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
            {canExtend && (
              <Button
                variant="primary"
                size="hero"
                label={c.extend}
                disabled={busy}
                onPress={() => setExtend(true)}
              />
            )}
            {unresolved && (
              <>
                {canResume && prior && (
                  <Text style={[s.result, dir]}>
                    {prior.plan_id === "web_pro_yearly" ? c.year : c.month}
                    {" · "}
                    {formatAmount(prior.amount_minor / 100)} AFN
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
                {canReplace && prior && (
                  <Button
                    variant="primary"
                    label={c.confirm}
                    disabled={busy}
                    onPress={() => {
                      setNotice(null);
                      setReplace(prior.order_id);
                      setExtend(true);
                    }}
                  />
                )}
              </>
            )}
            {visibleOffers && (
              <View style={s.options}>
                {options.map((o) => (
                  <Pressable
                    key={o.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: plan.id === o.id, disabled: busy }}
                    disabled={busy}
                    style={[s.plan, row, plan.id === o.id && s.selected]}
                    onPress={() => setSelected(o.id)}
                  >
                    <Ionicons
                      name={plan.id === o.id ? "radio-button-on" : "radio-button-off"}
                      size={20}
                      color={colors.textEmphasis}
                    />
                    <Text style={[s.text, dir]}>{o.duration_months === 1 ? c.month : c.year}</Text>
                    <Text style={s.price}>{formatAmount(o.amount_minor / 100)} AFN</Text>
                  </Pressable>
                ))}
                <Text style={[s.small, dir]}>{c.manual}</Text>
                <Button
                  variant="primary"
                  size="hero"
                  fullWidth
                  label={c.pay}
                  loading={working === "pay"}
                  showLabelWhileLoading
                  disabled={busy}
                  onPress={() => void run("pay")}
                />
              </View>
            )}
            {showInfo && (
              <View style={[s.info, row]}>
                <Ionicons name="information-circle-outline" color={colors.textDefault} size={21} />
                <Text style={[s.text, dir]}>{eligible ? c.unavailable : c.noBilling}</Text>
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
            <Button
              label={checking ? c.checking : failed ? c.tryAgain : c.refresh}
              loading={checking}
              showLabelWhileLoading
              icon="refresh-outline"
              disabled={busy}
              variant={hasAction ? "secondary" : "primary"}
              size={hasAction ? "md" : "hero"}
              fullWidth
              onPress={() => void run("status")}
            />
          </>
        )}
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
    borderColor: colors.borderBalanceGlass,
    gap: 12,
  },
  title: { fontSize: 23, lineHeight: 34, fontFamily: fonts.sansSemi, color: colors.textEmphasis },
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
