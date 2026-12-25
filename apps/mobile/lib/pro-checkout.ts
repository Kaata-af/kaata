import { Platform } from "react-native";
import { hesabPayAvailability, type CheckoutAvailability } from "kaata-storefront";
import type { SessionSnapshot } from "./auth";
import { proRequest } from "./pro";
import { billingID, type ProStatus, type Plan } from "./pro-model";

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

type Pending = {
  order_id: string;
  plan_id: Plan["id"];
  amount_minor: number;
  currency: string;
  status: string;
  can_start_new_checkout: boolean;
};
export async function pendingOrder(session: SessionSnapshot, status: ProStatus) {
  const id = status.pending_order_id;
  if (!id || !billingID(id)) return null;
  const order = (await proRequest(session, "/v1/web-pro/orders/" + id)) as Pending;
  if (
    !order ||
    order.order_id !== id ||
    !["creating", "pending", "paid", "failed", "expired"].includes(order.status) ||
    typeof order.can_start_new_checkout !== "boolean" ||
    !status.plans.some((p) => p.id === order.plan_id) ||
    order.currency !== "AFN" ||
    !Number.isSafeInteger(order.amount_minor) ||
    order.amount_minor <= 0
  )
    throw Error("invalid_order");
  return {
    order_id: order.order_id,
    plan_id: order.plan_id,
    amount_minor: order.amount_minor,
    currency: order.currency,
    status: order.status,
    can_start_new_checkout: order.can_start_new_checkout,
  };
}
