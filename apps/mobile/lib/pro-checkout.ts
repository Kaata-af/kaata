import { Linking, Platform } from "react-native";
import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from "expo-crypto";
import * as WebBrowser from "expo-web-browser";
import { hesabPayAvailability, type CheckoutAvailability } from "kaata-storefront";
import { applyForCurrentSession, type SessionSnapshot } from "./auth";
import { getLocale } from "./i18n";
import { proRequest } from "./pro";
import { billingID, checkoutURL, parseStatus, type ProStatus, type Plan } from "./pro-model";

const GOLD_PLANS_URL = "https://kaata.af/app/subscription";

// Only the standalone APK bypasses the store-account check. The device's
// language, IP address, and Kaata currency never determine eligibility.
export async function checkoutAvailability(): Promise<CheckoutAvailability> {
  if (Platform.OS === "android" && process.env.EXPO_PUBLIC_ANDROID_CHANNEL === "direct")
    return "available";
  if (Platform.OS !== "android" && Platform.OS !== "ios") return "unverified";
  return hesabPayAvailability();
}

export async function canCheckout() {
  return (await checkoutAvailability()) === "available";
}

export async function openGoldPlansOnWeb(session: SessionSnapshot) {
  if (!(await canCheckout())) throw Error("storefront_changed");
  await applyForCurrentSession(session, async () => {});
  await Linking.openURL(GOLD_PLANS_URL);
}

type Pending = {
  order_id: string;
  plan_id: Plan["id"];
  amount_minor: number;
  currency: string;
  status: string;
  checkout_url?: string;
  can_start_new_checkout: boolean;
};
export async function pendingOrder(session: SessionSnapshot, status: ProStatus) {
  const id = status.pending_order_id;
  if (!id || !billingID(id)) return null;
  const order = (await proRequest(session, "/v1/web-pro/orders/" + id)) as Pending;
  if (
    order.order_id !== id ||
    !["creating", "pending", "paid", "failed", "expired"].includes(order.status) ||
    typeof order.can_start_new_checkout !== "boolean" ||
    !status.plans.some((p) => p.id === order.plan_id) ||
    order.currency !== "AFN" ||
    !Number.isSafeInteger(order.amount_minor) ||
    order.amount_minor <= 0
  )
    throw Error("invalid_order");
  return order;
}

type Selection = { plan: Plan; reviewedOrder?: string } | { resume: string };

export async function payWithHesabPay(
  session: SessionSnapshot,
  displayed: ProStatus,
  selection: Selection,
  browser: "auto" | "external" = "auto",
) {
  const [eligible, status] = await Promise.all([
    canCheckout(),
    proRequest(session, "/v1/web-pro").then(parseStatus),
  ]);
  if (!eligible) throw Error("storefront_changed");
  if (
    status.active_store ||
    status.store_pending ||
    !status.checkout_ready ||
    status.status !== displayed.status ||
    status.subscription_expires_at !== displayed.subscription_expires_at ||
    status.paid_expires_at !== displayed.paid_expires_at ||
    status.pending_order_id !== displayed.pending_order_id
  )
    throw Error("recheck_status");

  let order: { order_id: string; checkout_url?: string };
  if ("resume" in selection) {
    if (selection.resume !== status.pending_order_id) throw Error("recheck_status");
    const prior = await pendingOrder(session, status);
    if (!prior || prior.can_start_new_checkout || prior.status !== "pending")
      throw Error("recheck_status");
    order = prior;
  } else {
    const { plan, reviewedOrder } = selection;
    if (
      (status.pending_order_id ?? undefined) !== reviewedOrder ||
      !status.plans.some((p) => p.id === plan.id && p.amount_minor === plan.amount_minor)
    )
      throw Error("recheck_status");
    if (reviewedOrder) {
      const prior = await pendingOrder(session, status);
      if (!prior?.can_start_new_checkout || prior.status === "paid") throw Error("recheck_status");
    }
    order = (await proRequest(session, "/v1/web-pro/checkout", {
      plan_id: plan.id,
      request_id: randomUUID(),
      ...(reviewedOrder ? { replace_order_id: reviewedOrder } : {}),
    })) as typeof order;
  }
  if (!billingID(order.order_id)) throw Error("invalid_order");
  const url = checkoutURL(order.checkout_url, status.checkout_hosts);
  // The verified web origin can resolve this one pending order without asking
  // for the user's password. Keep the capability out of HTTP request URLs.
  const proof = await digestStringAsync(
    CryptoDigestAlgorithm.SHA256,
    "kaata.pro.handoff.v1\n" + order.order_id + "\n" + url,
  );
  const handoff =
    "https://kaata.af/app/hesabpay#order=" +
    order.order_id +
    "&lang=" +
    getLocale() +
    "&proof=" +
    proof;
  await applyForCurrentSession(session, async () => {});
  if (Platform.OS === "android" && browser === "auto") {
    try {
      await WebBrowser.openBrowserAsync(handoff);
      return;
    } catch {
      // If Android cannot open a Custom Tab, hand off the same order to the
      // device browser. A normal browser close must never start another launch.
      await applyForCurrentSession(session, async () => {});
    }
  }
  await Linking.openURL(handoff);
  // Neither launching a browser nor returning from it grants membership.
}
