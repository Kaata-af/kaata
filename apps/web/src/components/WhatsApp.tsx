import { X } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../lib/i18n";
import { currentPhonePlatform } from "../lib/web-phone";
import {
  contactHref,
  copyWhatsAppText,
  openWhatsApp,
  openWhatsAppApp,
  openWhatsAppContact,
  openWhatsAppWeb,
  showWhatsAppNotice,
  subscribeWhatsAppNotice,
  whatsAppLink,
  whatsAppNotice,
  type WhatsAppDraft,
  type WhatsAppNotice as Notice,
} from "../lib/whatsapp";
import "./WhatsApp.css";

// WhatsApp's own mark. It takes the colour of the text beside it.
export function WhatsAppGlyph(props: ComponentProps<"svg">) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" {...props}>
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
    </svg>
  );
}

export function WhatsAppLink({ phone, text, ...props }: WhatsAppDraft & ComponentProps<"a">) {
  const draft = { phone, text };
  return (
    <a
      {...props}
      href={whatsAppLink(draft)}
      onClick={(event) => {
        event.preventDefault();
        void openWhatsApp(draft);
      }}
    />
  );
}

/** Our own chat, with its first lines written. A person answers there. */
export function ContactLink({
  text,
  onClick,
  ...props
}: { text: string } & Omit<ComponentProps<"a">, "href">) {
  return (
    <a
      target="_blank"
      rel="noopener noreferrer"
      {...props}
      href={contactHref(text)}
      onClick={(event) => {
        openWhatsAppContact(event);
        onClick?.(event);
      }}
    />
  );
}

/** For a page where somebody may be stuck. */
export function ContactHelp({ text, children }: { text: string; children: ReactNode }) {
  return (
    <p className="contact-help">
      <ContactLink text={text}>
        <WhatsAppGlyph />
        {children}
      </ContactLink>
    </p>
  );
}

const copy = {
  en: {
    missing: ["WhatsApp didn’t open?", "Try again, or use it in your browser."],
    paste: ["Message copied", "It’s too long to pass along. Paste it in the chat and send it."],
    copy: [
      "Copy the message too",
      "It’s too long to pass along. Send the picture first, then paste the message.",
    ],
    web: ["Opened in WhatsApp Web", "This browser will keep using it."],
    again: "Try again",
    openWeb: "WhatsApp Web",
    browser: "Open in browser",
    message: "Copy message",
    copied: "Copied",
    app: "Use the app instead",
    close: "Close",
  },
  fa: {
    missing: ["واتساپ باز نشد؟", "دوباره کوشش کنید یا آن را در مرورگر باز کنید."],
    paste: [
      "پیام کاپی شد",
      "پیام دراز است و خودش در چت نوشته نمی‌شود. آن را در چت بچسپانید و بفرستید.",
    ],
    copy: [
      "پیام را هم کاپی کنید",
      "پیام دراز است و خودش در چت نوشته نمی‌شود. اول عکس را بفرستید، بعد پیام را بچسپانید.",
    ],
    web: ["در واتساپ وب باز شد", "این مرورگر بعد از این هم از آن استفاده می‌کند."],
    again: "کوشش دوباره",
    openWeb: "واتساپ وب",
    browser: "باز کردن در مرورگر",
    message: "کاپی پیام",
    copied: "کاپی شد",
    app: "باز کردن در اپ",
    close: "بستن",
  },
  ps: {
    missing: ["واټساپ پرانیستل نه شو؟", "بیا هڅه وکړئ یا یې په براوزر کې پرانیزئ."],
    paste: [
      "پیغام کاپي شو",
      "پیغام اوږد دی او په خپله په چټ کې نه لیکل کېږي. په چټ کې یې ونښلوئ او ویې لېږئ.",
    ],
    copy: [
      "پیغام هم کاپي کړئ",
      "پیغام اوږد دی او په خپله په چټ کې نه لیکل کېږي. لومړی انځور ولېږئ، بیا پیغام ونښلوئ.",
    ],
    web: ["په واټساپ وېب کې پرانیستل شو", "دا براوزر به له دې وروسته هم همدا کاروي."],
    again: "بیا هڅه وکړئ",
    openWeb: "واټساپ وېب",
    browser: "په براوزر کې پرانیزئ",
    message: "پیغام کاپي کړئ",
    copied: "کاپي شو",
    app: "په اپ کې یې پرانیزئ",
    close: "تړل",
  },
} as const;
const lasts = { missing: 20_000, web: 8000, paste: 60_000, copy: 60_000 };

function NoticeCard({ notice }: { notice: Notice }) {
  const { lang, isRTL } = useI18n();
  const c = copy[lang];
  const { kind, draft, keepClipboard } = notice;
  const [title, body] = c[kind];
  const [copied, setCopied] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const onPhone = currentPhonePlatform() !== null;
  const close = () => showWhatsAppNotice(null);
  useLayoutEffect(() => {
    // The top layer keeps the card above an open dialog.
    card.current?.showPopover?.();
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(close, lasts[kind]);
    if (kind !== "missing") return () => window.clearTimeout(timer);
    // It did open after all.
    window.addEventListener("blur", close);
    document.addEventListener("visibilitychange", close);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("blur", close);
      document.removeEventListener("visibilitychange", close);
    };
  }, [kind]);
  return (
    <div
      ref={card}
      popover="manual"
      role="status"
      className="whatsapp-notice"
      dir={isRTL ? "rtl" : "ltr"}
    >
      <WhatsAppGlyph />
      <div>
        <strong>{title}</strong>
        <p>{body}</p>
        <div className="whatsapp-notice-actions">
          {kind === "web" ? (
            <button type="button" onClick={() => void openWhatsAppApp(draft, keepClipboard)}>
              {c.app}
            </button>
          ) : (
            <>
              {kind === "missing" && (
                <>
                  <button type="button" onClick={() => void openWhatsApp(draft, keepClipboard)}>
                    {c.again}
                  </button>
                  <button type="button" onClick={() => openWhatsAppWeb(draft, keepClipboard)}>
                    {onPhone ? c.browser : c.openWeb}
                  </button>
                </>
              )}
              {!!draft.text && (kind === "copy" || !keepClipboard) && (
                <button
                  type="button"
                  onClick={() => void copyWhatsAppText(draft.text!).then(setCopied)}
                >
                  {copied ? c.copied : c.message}
                </button>
              )}
            </>
          )}
        </div>
      </div>
      <button type="button" className="whatsapp-notice-close" aria-label={c.close} onClick={close}>
        <X aria-hidden="true" />
      </button>
    </div>
  );
}

// One card for the whole site. Everything outside an open dialog is out of
// reach, so the card joins the dialog it is about.
export function WhatsAppNotice() {
  const notice = useSyncExternalStore(subscribeWhatsAppNotice, whatsAppNotice, () => null);
  if (!notice) return null;
  const host = [...document.querySelectorAll("dialog[open]")].at(-1) ?? document.body;
  return createPortal(<NoticeCard key={notice.kind} notice={notice} />, host);
}
