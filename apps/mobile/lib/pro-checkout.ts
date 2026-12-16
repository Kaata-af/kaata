import { Platform } from "react-native";
import { isRunningInExpoGo } from "expo";
import { randomUUID } from "expo-crypto";
import * as WebBrowser from "expo-web-browser";
import type { PurchasesPackage } from "react-native-purchases";
import { applyForCurrentSession, type SessionSnapshot } from "./auth";
import { proRequest, refreshPro } from "./pro";
import {
  billingID,
  checkoutURL,
  parseStatus,
  storePeriod,
  type ProStatus,
  type Plan,
} from "./pro-model";
import { Mutex } from "./util/mutex";

// Only the separate direct-distribution APK uses the web merchant.
// Expo Go and builds without a native billing key still honor existing Pro.
export const directBilling =
  Platform.OS === "android" && process.env.EXPO_PUBLIC_ANDROID_CHANNEL === "direct";
const key =
  Platform.OS === "ios"
    ? process.env.EXPO_PUBLIC_RC_APPLE_KEY
    : process.env.EXPO_PUBLIC_RC_GOOGLE_KEY;
export const hasStore =
  !directBilling &&
  !isRunningInExpoGo() &&
  (Platform.OS === "ios"
    ? key?.startsWith("appl_")
    : Platform.OS === "android" && key?.startsWith("goog_")) === true;
const storeLock = new Mutex();
async function storeClient(session: SessionSnapshot) {
  if (!hasStore || !key) throw Error("unavailable");
  const account = (await proRequest(session, "/v1/pro/store/customer", {})) as {
    customer_id: string;
  };
  if (!billingID(account.customer_id)) throw Error("invalid_customer");
  // Lazy import keeps local preview and older binaries free of native SDK initialization.
  const { default: Purchases } = await import("react-native-purchases");
  await applyForCurrentSession(session, async () => {});
  if (!(await Purchases.isConfigured()))
    Purchases.configure({ apiKey: key, appUserID: account.customer_id });
  else if ((await Purchases.getAppUserID()) !== account.customer_id)
    await Purchases.logIn(account.customer_id);
  if ((await Purchases.getAppUserID()) !== account.customer_id) throw Error("wrong_customer");
  await applyForCurrentSession(session, async () => {});
  return Purchases;
}
export type Offer = { months: 1 | 12; price: string; store?: PurchasesPackage; plan?: Plan };
export async function storeOffers(session: SessionSnapshot): Promise<Offer[]> {
  return storeLock.runExclusive(async () => {
    const purchases = await storeClient(session);
    // If a previous payment reached the store while Kaata was offline, recover
    // it before showing another purchase option. Only the server can grant Pro.
    if ((await purchases.getCustomerInfo()).entitlements.active.kaata_pro) {
      const verified = await refreshPro(true, session);
      if (verified?.status !== "active") throw Error("store_pending");
      return [];
    }
    const list = (await purchases.getOfferings()).current?.availablePackages ?? [];
    const offers: Offer[] = [];
    for (const item of list) {
      const months = storePeriod(item.product.identifier);
      if (!months || !item.product.priceString || offers.some((o) => o.months === months)) continue;
      const period = item.product.subscriptionPeriod;
      if (months === 1 ? period !== "P1M" : period !== "P1Y" && period !== "P12M") continue;
      offers.push({ months, price: item.product.priceString, store: item });
    }
    return offers.sort((a, b) => a.months - b.months);
  });
}
export async function storeAction(session: SessionSnapshot, offer?: Offer, reviewedOrder?: string) {
  return storeLock.runExclusive(async () => {
    const purchases = await storeClient(session);
    if (offer) {
      if (!offer.store || storePeriod(offer.store.product.identifier) !== offer.months)
        throw Error("invalid_product");
      const status = parseStatus(await proRequest(session, "/v1/web-pro"));
      if (
        !status.store_ready ||
        status.store_pending ||
        status.status === "active" ||
        (status.pending_order_id ?? undefined) !== reviewedOrder
      )
        throw Error("recheck_status");
      if (reviewedOrder && (await pendingOrder(session, status))?.can_start_new_checkout !== true)
        throw Error("pending");
      const hold = (await proRequest(session, "/v1/pro/store/reserve", {
        reviewed_order_id: reviewedOrder,
      })) as { checkout_id: string };
      if (!billingID(hold.checkout_id)) throw Error("invalid_reservation");
      try {
        await purchases.purchasePackage(offer.store);
      } catch (error) {
        // Only an explicit cancellation is unambiguous. A timed-out or pending
        // payment can still settle while the customer is away from the app.
        if ((error as { code?: string })?.code === "1")
          await proRequest(session, "/v1/pro/store/cancel", hold).catch(() => {});
        throw error;
      }
    } else await purchases.restorePurchases();
    return refreshPro(true, session);
  });
}
type Pending = {
  order_id: string;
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
    !["creating", "pending", "failed", "expired"].includes(order.status) ||
    typeof order.can_start_new_checkout !== "boolean"
  )
    throw Error("invalid_order");
  return order;
}
export async function payDirect(session: SessionSnapshot, plan?: Plan, replace?: string) {
  if (!directBilling) throw Error("unavailable");
  const status = parseStatus(await proRequest(session, "/v1/web-pro"));
  if (
    status.active_store ||
    status.store_pending ||
    status.status === "active" ||
    !status.checkout_ready
  )
    throw Error("unavailable");
  let url: string;
  if (!plan) {
    const prior = await pendingOrder(session, status);
    if (!prior || prior.can_start_new_checkout || prior.status !== "pending")
      throw Error("recheck_status");
    url = checkoutURL(prior.checkout_url, status.checkout_hosts);
  } else {
    if (
      (status.pending_order_id ?? undefined) !== replace ||
      !status.plans.some((p) => p.id === plan.id && p.amount_minor === plan.amount_minor)
    )
      throw Error("recheck_status");
    if (replace && (await pendingOrder(session, status))?.can_start_new_checkout !== true)
      throw Error("pending");
    const order = (await proRequest(session, "/v1/web-pro/checkout", {
      plan_id: plan.id,
      request_id: randomUUID(),
      ...(replace ? { replace_order_id: replace } : {}),
    })) as Pending;
    if (!billingID(order.order_id)) throw Error("invalid_order");
    url = checkoutURL(order.checkout_url, status.checkout_hosts);
  }
  await applyForCurrentSession(session, async () => {});
  // A redirect or a dismissed browser is never proof of payment.
  await WebBrowser.openBrowserAsync(url);
  return refreshPro(false, session);
}
