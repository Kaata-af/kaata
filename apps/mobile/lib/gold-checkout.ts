import { Linking } from "react-native";
import { SUPPORT_WHATSAPP_E164 } from "../constants/env";
import { getBackendUrl } from "./api";
import { applyForCurrentSession, type SessionSnapshot } from "./auth";
import { checkoutAvailability } from "./pro-checkout";
import { proRequest } from "./pro";
import { openWhatsAppChat } from "./support";

const checkoutURL = "https://kaata.af/app/checkout-from-app";
const salesPhone = /^\+[1-9][0-9]{7,14}$/;
const telegramName = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;

type GoldContact = {
  destination: "website" | "whatsapp" | "telegram";
  whatsapp: string;
  telegram: string | null;
  salesDraft: string;
  helpDraft: string;
};

const defaultContact: GoldContact = {
  destination: "website",
  whatsapp: SUPPORT_WHATSAPP_E164,
  telegram: null,
  salesDraft: "",
  helpDraft: "",
};

function readDraft(value: unknown): string {
  if (typeof value !== "string") return "";
  const draft = value.trim();
  if (
    Array.from(draft).length > 500 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\uD800-\uDFFF\uFFFD]/u.test(draft)
  )
    return "";
  return draft;
}

async function goldContact(): Promise<GoldContact> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const base = (await getBackendUrl()).replace(/\/+$/, "");
    const response = await fetch(base + "/v1/pro/sales-contact", {
      headers: { "Cache-Control": "no-cache" },
      signal: controller.signal,
    });
    if (!response.ok) return defaultContact;
    const data: unknown = await response.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) return defaultContact;
    const value = data as Record<string, unknown>;
    const whatsapp = typeof value.whatsapp_e164 === "string" ? value.whatsapp_e164.trim() : "";
    const telegram =
      typeof value.telegram_username === "string" ? value.telegram_username.trim() : "";
    const validPhone = salesPhone.test(whatsapp);
    const validTelegram = telegramName.test(telegram);
    const destination =
      value.destination === "whatsapp" && validPhone
        ? "whatsapp"
        : value.destination === "telegram" && validTelegram
          ? "telegram"
          : "website";
    return {
      destination,
      whatsapp: validPhone ? whatsapp : defaultContact.whatsapp,
      telegram: validTelegram ? telegram : null,
      salesDraft: readDraft(value.message),
      helpDraft: readDraft(value.help_message),
    };
  } catch {
    return defaultContact;
  } finally {
    clearTimeout(timeout);
  }
}

async function openGoldChat(contact: GoldContact, draft: string, canOpen: () => boolean) {
  if (!canOpen()) return "cancelled";
  if (contact.destination === "telegram" && contact.telegram) {
    const text = encodeURIComponent(draft);
    try {
      await Linking.openURL(`tg://resolve?domain=${contact.telegram}&text=${text}`);
    } catch {
      if (!canOpen()) return "cancelled";
      await Linking.openURL(`https://t.me/${contact.telegram}?text=${text}`);
    }
  } else if ((await openWhatsAppChat(contact.whatsapp, draft, canOpen)) === "failed") {
    if (!canOpen()) return "cancelled";
    throw Error("gold_chat_unavailable");
  }
  return "opened";
}

export async function openGoldCheckout(
  session: SessionSnapshot,
  lang: "en" | "fa" | "ps",
  canOpen: () => boolean,
  options: { signInOnWeb?: boolean; fallbackDraft: string; paymentHelp?: boolean },
) {
  if (!canOpen()) return "cancelled";
  const availability = await checkoutAvailability();
  if (!canOpen()) return "cancelled";
  if (availability !== "available") return availability;
  let destination = checkoutURL + "#" + new URLSearchParams({ lang });
  if (!options.signInOnWeb) {
    const contact = await goldContact();
    if (!canOpen()) return "cancelled";
    if (contact.destination !== "website") {
      const draft = options.paymentHelp ? contact.helpDraft : contact.salesDraft;
      return applyForCurrentSession(session, () =>
        openGoldChat(contact, draft || options.fallbackDraft, canOpen),
      );
    }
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

export async function openGoldHelp(
  session: SessionSnapshot,
  fallbackDraft: string,
  canOpen: () => boolean,
) {
  if (!canOpen()) return "cancelled";
  const contact = await goldContact();
  return applyForCurrentSession(session, () =>
    openGoldChat(contact, contact.helpDraft || fallbackDraft, canOpen),
  );
}
