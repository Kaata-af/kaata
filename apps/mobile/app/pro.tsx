import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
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
import { ProBadge } from "../components/ProBadge";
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
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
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
  async function run(action: "status" | "restore" | "pay" | "resume") {
    if (!account || running.current) return;
    running.current = true;
    setBusy(true);
    setNotice("");
    try {
      const session = await captureCurrentSession();
      if (!live.current || session.accountId !== account) return;
      if (action === "restore" || action === "pay" || action === "resume") {
        const confirmed = directBilling
          ? await payDirect(session, action === "pay" ? plan?.plan : undefined, replace)
          : await storeAction(session, action === "pay" ? plan : undefined, replace);
        if (!live.current) return;
        if (confirmed?.status !== "active") {
          setNotice(action === "restore" && confirmed ? c.none : c.pending);
        }
      }
      let current = await refreshPro(false, session);
      if (
        current?.store_pending &&
        current.store_ready &&
        current.status !== "active" &&
        action === "status"
      ) {
        current = (await refreshPro(true, session)) ?? current;
      }
      if (!live.current) return;
      if (!current) {
        setNotice(c.error);
        return;
      }
      setReplace(undefined);
      setPending(null);
      setIndex(0);
      setOptions([]);
      if (current.status === "active") {
        setNotice("");
        return;
      }
      if (current.store_pending) {
        setNotice(c.pending);
        return;
      }
      const prior = await pendingOrder(session, current);
      setPending(prior);
      if (!live.current) return;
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
        if (live.current) setOptions(offers);
      }
    } catch (error) {
      if (!live.current) return;
      const code = (error as { code?: string })?.code;
      if (code !== "1") {
        setOptions([]);
        setNotice(
          code === "20" || (error as Error)?.message === "store_pending"
            ? c.pending
            : action === "status"
              ? c.unavailable
              : c.retry,
        );
      }
      if (action !== "status") void refreshPro();
    } finally {
      running.current = false;
      if (live.current) setBusy(false);
    }
  }
  useEffect(() => {
    live.current = true;
    void run("status");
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
    void Linking.openURL(url).catch(() => setNotice(c.unavailable));
  }
  const features = [
    ["images-outline", c.media],
    ["eye-off-outline", c.ads],
    ["ribbon-outline", c.badge],
  ] as const;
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
            {active ? (
              <ProBadge />
            ) : (
              <Ionicons name="ribbon-outline" size={28} color={colors.textEmphasis} />
            )}
          </View>
          <Text style={[s.title, dir]}>
            {active ? c.active + " " + formatDate(state.until) : c.same}
          </Text>
        </View>
        {features.map(([name, label]) => (
          <View key={name} style={[s.benefit, row]}>
            <Ionicons name={name} color={colors.textEmphasis} size={20} />
            <Text style={[s.text, dir]}>{label}</Text>
          </View>
        ))}
        <Text style={[s.small, dir]}>{c.privacyNote}</Text>
        {!account ? (
          <Button label={c.signIn} onPress={() => router.push("/sign-in")} />
        ) : (
          <>
            {busy && <ActivityIndicator color={colors.textEmphasis} />}
            {!!notice && !active && (
              <Text accessibilityLiveRegion="polite" style={[s.small, dir]}>
                {notice}
              </Text>
            )}
            {!active && status?.store_pending && !notice && (
              <Text style={[s.small, dir]}>{c.pending}</Text>
            )}
            {active && store && (
              <Button
                variant="secondary"
                label={
                  manageLocally ? c.manage : store === "app_store" ? "App Store" : "Google Play"
                }
                onPress={() => open(manageURL)}
              />
            )}
            {!active && !!waiting && replace !== waiting && (
              <>
                {!notice && <Text style={[s.small, dir]}>{c.pending}</Text>}
                {directBilling && prior?.checkout_url && !prior.can_start_new_checkout && (
                  <Button label={c.resume} disabled={busy} onPress={() => void run("resume")} />
                )}
                {prior?.can_start_new_checkout && options.length > 0 && (
                  <Button
                    variant="secondary"
                    label={c.confirm}
                    disabled={busy}
                    onPress={() => setReplace(prior.order_id)}
                  />
                )}
              </>
            )}
            {visibleOffers ? (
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
                  label={directBilling ? c.pay : c.buy}
                  disabled={busy}
                  onPress={() => void run("pay")}
                />
              </View>
            ) : (
              !active &&
              !waiting &&
              !busy &&
              !notice &&
              !status?.store_pending && (
                <Text style={[s.small, dir]}>{state.unavailable ? c.error : c.unavailable}</Text>
              )
            )}
            {canRestore && !active && (
              <Button
                label={c.restore}
                variant="secondary"
                disabled={busy}
                onPress={() => void run("restore")}
              />
            )}
            <Button
              label={c.refresh}
              disabled={busy}
              variant="muted"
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
  benefit: { gap: 12, alignItems: "center" },
  text: {
    fontFamily: fonts.sansRegular,
    fontSize: 15,
    lineHeight: 23,
    color: colors.textDefault,
    flex: 1,
  },
  small: { fontFamily: fonts.sansRegular, fontSize: 13, lineHeight: 21, color: colors.textSubtle },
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
