import { getBackendUrl } from "./api";
import { applyForCurrentSession, type SessionSnapshot } from "./auth";
import { canCheckout } from "./pro-checkout";
import { openWhatsAppChat } from "./support";

async function readSalesContact() {
  const base = await getBackendUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(base + "/v1/pro/sales-contact", {
      headers: { "Cache-Control": "no-cache" },
      signal: controller.signal,
    });
    if (!response.ok) throw Error("sales_contact_unavailable");
    const phone: unknown = (await response.json())?.whatsapp_e164;
    if (typeof phone !== "string" || !/^\+[1-9][0-9]{7,14}$/.test(phone))
      throw Error("invalid_sales_contact");
    // The legacy message is shared across all languages and plans. Only the
    // destination is configurable for a customer-reviewed invoice request.
    return phone;
  } finally {
    clearTimeout(timer);
  }
}

export async function openGoldSalesWhatsApp(
  session: SessionSnapshot,
  invoiceRequest: string,
  canOpen: () => boolean,
) {
  if (!(await canCheckout())) return "ineligible";
  if (!canOpen()) return "cancelled";
  const recipient = await readSalesContact();
  await applyForCurrentSession(session, async () => {});
  if (!canOpen()) return "cancelled";
  const result = await openWhatsAppChat(recipient, invoiceRequest, canOpen);
  return !canOpen() && result === "failed" ? "cancelled" : result;
}
