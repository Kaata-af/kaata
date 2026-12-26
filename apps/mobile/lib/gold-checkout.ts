import { Linking } from "react-native";
import { applyForCurrentSession, type SessionSnapshot } from "./auth";
import { checkoutAvailability } from "./pro-checkout";
import { proRequest } from "./pro";

const checkoutURL = "https://kaata.af/app/checkout-from-app";

export async function openGoldCheckout(
  session: SessionSnapshot,
  lang: "en" | "fa" | "ps",
  canOpen: () => boolean,
  signInOnWeb = false,
) {
  if (!canOpen()) return "cancelled";
  const availability = await checkoutAvailability();
  if (!canOpen()) return "cancelled";
  if (availability !== "available") return availability;
  let destination = checkoutURL + "#" + new URLSearchParams({ lang });
  if (!signInOnWeb) {
    try {
      const result = (await proRequest(session, "/v1/auth/browser-handoff", {})) as {
        code?: unknown;
      } | null;
      if (typeof result?.code !== "string" || !/^[0-9a-f]{64}$/.test(result.code))
        throw new Error("invalid_checkout_handoff");
      destination = checkoutURL + "#" + new URLSearchParams({ code: result.code, lang });
    } catch (error) {
      if (!canOpen()) return "cancelled";
      if (error instanceof Error && /^pro_request_(401|403|404)$/.test(error.message))
        return "sign_in_on_web";
      throw error;
    }
  }
  return applyForCurrentSession(session, async () => {
    if (!canOpen()) return "cancelled";
    await Linking.openURL(destination);
    return "opened";
  });
}
