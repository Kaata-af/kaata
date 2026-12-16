import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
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
import {
  directBilling,
  hasStore,
  payDirect,
  pendingOrder,
  storeAction,
  storeOffers,
  type Offer,
} from "../lib/pro-checkout";
import { proCopy } from "../lib/pro-copy";

type Action = "load" | "status" | "restore" | "pay" | "resume";
type Feedback = "checked" | "none" | "pending" | "cancelled" | "error" | "unavailable" | "retry";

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
  const [options, setOptions] = useState<Offer[]>([]);
  const [index, setIndex] = useState(0);
  const [working, setWorking] = useState<Action | null>(state.account ? "load" : null);
  const [notice, setNotice] = useState<Feedback | null>(null);
  const busy = working !== null;
  const [pending, setPending] = useState<Awaited<ReturnType<typeof pendingOrder>>>(null);
  const [replace, setReplace] = useState<string>();
  const live = useRef(false);
  const running = useRef(false);
  const { account, active, status } = state;
  const plan = options[index];
  const waiting = status?.pending_order_id;
  const prior = waiting && waiting === pending?.order_id ? pending : null;
  const store = status?.active_store;
  const manageURL =
    store === "app_store"
      ? "https://apps.apple.com/account/subscriptions"
      : "https://play.google.com/store/account/subscriptions";
  const manageLocally = store === (Platform.OS === "ios" ? "app_store" : "play_store");
  const canRestore = hasStore && status?.store_ready;
  const visibleOffers =
    !!plan &&
    !active &&
    !store &&
    !status?.store_pending &&
    !state.unavailable &&
    (!waiting || waiting === replace);
  const checking = working === "load" || working === "status";
  const canResume = directBilling && !!prior?.checkout_url && !prior.can_start_new_checkout;
  const canReplace = !!prior?.can_start_new_checkout && options.length > 0;
  const hasPaymentAction = visibleOffers || canResume || canReplace;
  const noPlans = !active && !waiting && !status?.store_pending && !visibleOffers;
  const unavailable = noPlans && !state.unavailable && !!status && notice !== "error";
  const pendingPayment = !active && (status?.store_pending || (waiting && replace !== waiting));
  const result = notice === "checked"
    ? active ? c.checked : pendingPayment ? c.pending : c.free
    : notice && (!active || notice === "error" || notice === "unavailable")
      ? c[notice]
      : !busy && pendingPayment ? c.pending : null;
  async function run(action: Action) {
    if (!account || running.current) return;
    running.current = true;
    setWorking(action);
    setNotice(null);
    try {
      const session = await captureCurrentSession();
      if (!live.current) return;
      if (session.accountId !== account) throw Error("session_changed");
      let current;
      if (action === "restore" || action === "pay" || action === "resume") {
        if (action === "pay" && (!visibleOffers || !plan)) throw Error("recheck_status");
        current = directBilling
          ? await payDirect(session, action === "pay" ? plan?.plan : undefined, replace)
          : await storeAction(session, action === "pay" ? plan : undefined, replace);
        if (!live.current) return;
        if (!current) throw Error("unverified");
        if (current.status !== "active") setNotice(action === "restore" ? "none" : "pending");
      } else {
        current = await refreshPro(false, session);
      }
      if (
        current?.store_pending &&
        current.store_ready &&
        current.status !== "active" &&
        (action === "load" || action === "status")
      ) {
        current = (await refreshPro(true, session)) ?? current;
      }
      if (!live.current) return;
      if (!current) {
        setOptions([]);
        setNotice("error");
        return;
      }
      setReplace(undefined);
      setPending(null);
      setIndex(0);
      setOptions([]);
      if (current.status === "active") {
        if (action !== "load") setNotice("checked");
        return;
      }
      if (current.store_pending) {
        setNotice("pending");
        return;
      }
      const prior = await pendingOrder(session, current);
      if (!live.current) return;
      setPending(prior);
      if (directBilling && current.checkout_ready) {
        setOptions(
          current.plans.map((p) => ({
            months: p.duration_months,
            price: formatAmount(p.amount_minor / 100) + " AFN",
            plan: p,
          })),
        );
      } else if (
        hasStore &&
        current.store_ready &&
        (!current.pending_order_id || prior?.can_start_new_checkout)
      ) {
        const offers = await storeOffers(session);
        if (!live.current) return;
        setOptions(offers);
      }
      if (action === "status") setNotice("checked");
    } catch (error) {
      if (!live.current) return;
      const code = (error as { code?: string })?.code;
      if (code === "1" && (action === "pay" || action === "restore")) {
        setNotice("cancelled");
      } else {
        setOptions([]);
        setNotice(
          code === "20" || (error as Error)?.message === "store_pending"
            ? "pending"
            : action === "load" || action === "status"
              ? "error"
              : "retry",
        );
      }
      if (action !== "load" && action !== "status") void refreshPro();
    } finally {
      running.current = false;
      if (live.current) setWorking(null);
    }
  }
  useEffect(() => {
    live.current = true;
    void run("load");
    return () => {
      live.current = false;
    };
  }, [account]);
  // Give the verified callback time to arrive after the store sheet/browser
  // closes. Stop automatically and leave a manual check for slower payments.
  useEffect(() => {
    if (!account || active || !(status?.store_pending || waiting)) return;
    const checks = [4000, 10000, 22000].map((delay) =>
      setTimeout(() => {
        if (live.current && !running.current) void refreshPro();
      }, delay),
    );
    return () => checks.forEach(clearTimeout);
  }, [account, active, status?.store_pending, waiting]);
  function open(url: string) {
    void Linking.openURL(url).catch(() => {
      if (live.current) setNotice("unavailable");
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
          <View style={row}>
            <Ionicons name="attach-outline" size={28} color={colors.textEmphasis} />
          </View>
          <Text style={[s.title, dir]}>{c.media}</Text>
          <Text style={[s.small, dir]}>
            {active ? c.active + " " + formatDate(state.until) : c.same}
          </Text>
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
            {!active && !!waiting && replace !== waiting && (
              <>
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
                    }}
                  />
                )}
              </>
            )}
            {visibleOffers && (
              <View style={s.options}>
                {options.map((o, i) => (
                  <Pressable
                    key={o.months}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: index === i, disabled: busy }}
                    disabled={busy}
                    style={[s.plan, row, index === i && s.selected]}
                    onPress={() => setIndex(i)}
                  >
                    <Ionicons
                      name={index === i ? "radio-button-on" : "radio-button-off"}
                      size={20}
                      color={colors.textEmphasis}
                    />
                    <Text style={[s.text, dir]}>{o.months === 1 ? c.month : c.year}</Text>
                    <Text style={s.price}>{o.price}</Text>
                  </Pressable>
                ))}
                <Text style={[s.small, dir]}>{directBilling ? c.manual : c.renew}</Text>
                <Button
                  variant="primary"
                  size="hero"
                  fullWidth
                  label={directBilling ? c.pay : c.buy}
                  loading={working === "pay"}
                  showLabelWhileLoading
                  disabled={busy}
                  onPress={() => void run("pay")}
                />
              </View>
            )}
            {unavailable && (
              <View style={[s.info, row]}>
                <Ionicons name="information-circle-outline" color={colors.textDefault} size={21} />
                <Text style={[s.text, dir]}>
                  {!directBilling && !hasStore ? c.noBilling : c.unavailable}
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
            <Button
              label={checking ? c.checking : notice === "error" ? c.tryAgain : c.refresh}
              loading={checking}
              showLabelWhileLoading
              icon="refresh-outline"
              disabled={busy}
              variant={hasPaymentAction || (active && store) ? "secondary" : "primary"}
              size={hasPaymentAction || (active && store) ? "md" : "hero"}
              fullWidth
              onPress={() => void run("status")}
            />
            {canRestore && !active && (
              <Button
                label={c.restore}
                variant="secondary"
                disabled={busy}
                loading={working === "restore"}
                showLabelWhileLoading
                onPress={() => void run("restore")}
              />
            )}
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
  result: { fontFamily: fonts.sansMedium, fontSize: 15, lineHeight: 23, color: colors.textEmphasis },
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
