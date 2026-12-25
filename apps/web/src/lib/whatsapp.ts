import type { MouseEvent } from "react";
import { WHATSAPP_CONTACT_URL } from "../env";
import { currentPhonePlatform } from "./web-phone";

// WhatsApp opens straight from the page. Its web addresses (wa.me and
// api.whatsapp.com) pass the text through redirects that can turn emoji into
// question marks, so they only serve a device without the app.
export type WhatsAppDraft = { phone?: string | null; text?: string };
export type WhatsAppNotice = {
  // missing: the app did not open. paste: the text was too long for a link and
  // waits on the clipboard. copy: it was too long too, but the clipboard holds
  // a picture. web: this person uses WhatsApp Web on this computer.
  kind: "missing" | "paste" | "copy" | "web";
  draft: WhatsAppDraft;
  keepClipboard: boolean;
};

// Windows can cut a longer app link short without a word.
export const APP_LINK_LIMIT = 2000;
const OPENS_WITHIN = 2500;
const webKey = "kaata_whatsapp_web";

function query({ phone, text }: WhatsAppDraft) {
  const digits = phone?.replace(/\D/g, "");
  // Half an emoji cannot be encoded.
  const message = text?.replace(/\p{Surrogate}/gu, "");
  return [digits && "phone=" + digits, message && "text=" + encodeURIComponent(message)]
    .filter(Boolean)
    .join("&");
}
export function whatsAppLink(draft: WhatsAppDraft) {
  return "whatsapp://send?" + query(draft);
}
export function whatsAppWebLink(draft: WhatsAppDraft, phone = false) {
  return `https://${phone ? "api" : "web"}.whatsapp.com/send/?` + query(draft);
}

let notice: WhatsAppNotice | null = null;
const listeners = new Set<() => void>();
export function subscribeWhatsAppNotice(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const whatsAppNotice = () => notice;
export function showWhatsAppNotice(next: WhatsAppNotice | null) {
  notice = next;
  for (const listener of listeners) listener();
}

function webChosen() {
  try {
    return localStorage.getItem(webKey) === "1";
  } catch {
    return false;
  }
}
function chooseWeb(web: boolean) {
  try {
    if (web) localStorage.setItem(webKey, "1");
    else localStorage.removeItem(webKey);
  } catch {
    // The choice then lasts for this one message.
  }
}

export async function copyWhatsAppText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function launch(href: string) {
  // The page stays open behind the app, so nothing may ask about leaving it.
  const stay = (event: Event) => event.stopImmediatePropagation();
  window.addEventListener("beforeunload", stay, true);
  window.setTimeout(() => window.removeEventListener("beforeunload", stay, true), 500);
  const link = document.createElement("a");
  link.href = href;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
}

let stopWatching = () => {};
// A page is never told whether an app opened. The app takes the focus, and so
// does the browser's own question about opening it.
function watch(missing: () => void) {
  stopWatching();
  const seen = new AbortController();
  const timer = window.setTimeout(() => {
    seen.abort();
    missing();
  }, OPENS_WITHIN);
  stopWatching = () => {
    window.clearTimeout(timer);
    seen.abort();
  };
  window.addEventListener("blur", stopWatching, { signal: seen.signal });
  document.addEventListener("visibilitychange", stopWatching, { signal: seen.signal });
}

// keepClipboard: a picture for this chat is waiting there to be pasted.
export async function openWhatsApp(draft: WhatsAppDraft, keepClipboard = false) {
  if (webChosen()) return openWhatsAppWeb(draft, keepClipboard);
  showWhatsAppNotice(null);
  let link = whatsAppLink(draft);
  if (link.length > APP_LINK_LIMIT && /Windows/i.test(navigator.userAgent)) {
    const copied = !keepClipboard && (await copyWhatsAppText(draft.text ?? ""));
    showWhatsAppNotice({ kind: copied ? "paste" : "copy", draft, keepClipboard });
    link = whatsAppLink({ phone: draft.phone });
  }
  launch(link);
  watch(() => showWhatsAppNotice({ kind: "missing", draft, keepClipboard }));
}

// The way out for a device without the app. A computer remembers it.
export function openWhatsAppWeb(draft: WhatsAppDraft, keepClipboard = false) {
  const phone = currentPhonePlatform() !== null;
  const tab = window.open(whatsAppWebLink(draft, phone), "_blank");
  if (tab) tab.opener = null;
  if (!phone) chooseWeb(true);
  showWhatsAppNotice(phone || !tab ? null : { kind: "web", draft, keepClipboard });
}
export function openWhatsAppApp(draft: WhatsAppDraft, keepClipboard = false) {
  chooseWeb(false);
  return openWhatsApp(draft, keepClipboard);
}

/** Our own contact address, with a first line that says what it is about. */
export const contactHref = (text: string) =>
  `${WHATSAPP_CONTACT_URL}?text=${encodeURIComponent(text)}`;

// A phone already opens a plain wa.me link in the app.
export function openWhatsAppContact(event: MouseEvent<HTMLAnchorElement>) {
  const [, phone, text] =
    /^https:\/\/wa\.me\/(\d{7,15})\/?(?:\?text=([^&#]+))?$/.exec(event.currentTarget.href) ?? [];
  if (!phone || currentPhonePlatform()) return;
  event.preventDefault();
  void openWhatsApp({ phone, text: text && decodeURIComponent(text) });
}
