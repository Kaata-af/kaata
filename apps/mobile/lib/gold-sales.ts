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
    const contact = await response.json();
    if (
      typeof contact?.whatsapp_e164 !== "string" ||
      !/^\+[1-9][0-9]{7,14}$/.test(contact.whatsapp_e164) ||
      typeof contact.message !== "string"
    )
      throw Error("invalid_sales_contact");
    return { recipient: contact.whatsapp_e164, message: contact.message.trim() };
  } finally {
    clearTimeout(timer);
  }
}

export async function openGoldSalesWhatsApp(
  session: SessionSnapshot,
  defaultMessage: string,
  canOpen: () => boolean,
) {
  if (!(await canCheckout())) return "ineligible";
  if (!canOpen()) return "cancelled";
  const contact = await readSalesContact();
  await applyForCurrentSession(session, async () => {});
  if (!canOpen()) return "cancelled";
  const result = await openWhatsAppChat(contact.recipient, contact.message || defaultMessage, canOpen);
  return !canOpen() && result === "failed" ? "cancelled" : result;
}
