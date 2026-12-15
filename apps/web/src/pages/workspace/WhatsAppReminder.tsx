import { useId, useLayoutEffect, useRef, useState } from "react";
import { useI18n, type Lang } from "../../lib/i18n";
import { getWebSession, isSameWebSession, WebApiError } from "../../lib/web-auth";
import {
  buildWebBill,
  canPreviewWebBill,
  createWebBillLink,
  WebBillError,
} from "../../lib/web-bill";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import type { CurrencyBalance } from "./model";
import {
  whatsAppReminderMessage,
  whatsAppReminderURL,
  type WhatsAppReminderBill,
} from "./whatsapp-message";
import "./WhatsAppReminder.css";

const copy = {
  en: {
    button: "WhatsApp reminder",
    preparing: "Preparing reminder…",
    withBill:
      "Includes a permanent bill link. Anyone with the link can see the bill and its entry notes.",
    unavailable: "Reconnect and refresh your Kaata before sending this reminder.",
    changed: "This customer or bill changed. Refresh your Kaata and try again.",
    open: "Open WhatsApp",
    copy: "Copy message",
    copied: "Message copied.",
    manual: "Select and copy the message below.",
    message: "Reminder message",
  },
  fa: {
    button: "یادآوری در واتساپ",
    preparing: "یادآوری آماده می‌شود…",
    withBill:
      "لینک دایمی بیل ضمیمه می‌شود. هر کسی که لینک را داشته باشد می‌تواند بیل و یادداشت‌های ثبت را ببیند.",
    unavailable: "برای فرستادن یادآوری، به انترنت وصل شوید و کاتا را تازه کنید.",
    changed: "جزئیات مشتری یا بیل تغییر کرده است. کاتا را تازه کنید و دوباره کوشش کنید.",
    open: "باز کردن واتساپ",
    copy: "کاپی پیام",
    copied: "پیام کاپی شد.",
    manual: "پیام زیر را انتخاب و کاپی کنید.",
    message: "پیام یادآوری",
  },
  ps: {
    button: "په واټساپ کې یادونه",
    preparing: "یادونه چمتو کېږي…",
    withBill: "د بل دایمي لینک ورسره شته. هر څوک چې لینک ولري، بل او د ثبت یادښتونه لیدلی شي.",
    unavailable: "د یادونې لېږلو لپاره انټرنېټ سره ونښلئ او کاتا تازه کړئ.",
    changed: "د پېرودونکي یا بل معلومات بدل شوي دي. کاتا تازه کړئ او بیا هڅه وکړئ.",
    open: "واټساپ پرانیزئ",
    copy: "پیغام کاپي کړئ",
    copied: "پیغام کاپي شو.",
    manual: "لاندې پیغام وټاکئ او کاپي یې کړئ.",
    message: "د یادونې پیغام",
  },
} satisfies Record<Lang, Record<string, string>>;

type Props = {
  ledger: WebLedger;
  person: WebPerson;
  balances: readonly CurrencyBalance[];
  ready: boolean;
};

export function WhatsAppReminder(props: Props) {
  const { lang } = useI18n();
  const { ledger, person, balances, ready } = props;
  if (person.read_only_reason === "shared_tab" || !balances.length) return null;
  const hasHistory = (entries: WebLedger["entries"]) =>
    entries.some(
      (entry) =>
        entry.relationship_id === person.relationship_id &&
        !entry.is_deleted &&
        entry.disputed_at == null,
    );
  if (
    balances.every(({ balance }) => balance === 0n) &&
    !hasHistory(ledger.entries) &&
    !hasHistory(ledger.shared_private_entries ?? [])
  )
    return null;

  // An updated recipient, changed setting or sign-out invalidates any draft
  // that was prepared using the previous customer details.
  const scope = JSON.stringify([
    ledger.vault_id,
    ledger.name,
    person.relationship_id,
    person.name,
    person.phone_e164,
    ledger.bill_links_enabled,
    canPreviewWebBill(person),
    lang,
    ready,
  ]);
  return <ReminderControl key={scope} {...props} lang={lang} />;
}

type Attempt = { controller: AbortController; tab: Window | null };
type Draft = { href: string; message: string; opened: boolean };

function ReminderControl({ ledger, person, balances, ready, lang }: Props & { lang: Lang }) {
  const c = copy[lang];
  const hintId = useId();
  const active = useRef<Attempt | null>(null);
  const draftField = useRef<HTMLTextAreaElement>(null);
  const [preparing, setPreparing] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [refreshNeeded, setRefreshNeeded] = useState(false);
  const [copyStatus, setCopyStatus] = useState<"copied" | "manual" | "">("");
  const linksEnabled = ledger.bill_links_enabled === true;
  const canAttach = linksEnabled && canPreviewWebBill(person);
  const hint = ready ? (canAttach ? c.withBill : undefined) : c.unavailable;

  useLayoutEffect(
    () => () => {
      const attempt = active.current;
      active.current = null;
      attempt?.controller.abort();
      attempt?.tab?.close();
    },
    [],
  );

  useLayoutEffect(() => {
    if (copyStatus !== "manual") return;
    draftField.current?.focus();
    draftField.current?.select();
  }, [copyStatus]);

  async function openReminder() {
    const session = getWebSession();
    if (!ready || active.current || !session) return;
    const controller = new AbortController();
    const attempt: Attempt = { controller, tab: null };
    active.current = attempt;
    setPreparing(true);
    setDraft(null);
    setCopyStatus("");
    setRefreshNeeded(false);

    try {
      // Reserve the tab during the click so popup blockers cannot swallow the
      // handoff after the bill request. The fallback link covers blocked tabs.
      attempt.tab = window.open("about:blank", "_blank");
      if (attempt.tab) {
        attempt.tab.opener = null;
        attempt.tab.document.title = "Kaata";
        attempt.tab.document.documentElement.lang = lang;
        attempt.tab.document.documentElement.dir = lang === "en" ? "ltr" : "rtl";
        attempt.tab.document.body.textContent = c.preparing;
      }
    } catch {
      attempt.tab?.close();
      attempt.tab = null;
    }

    const timer = window.setTimeout(() => controller.abort(), 8_000);
    let bill: WhatsAppReminderBill = { status: linksEnabled ? "unavailable" : "disabled" };
    try {
      if (canAttach) {
        const reviewed = buildWebBill(ledger, person.relationship_id, lang);
        const url = await createWebBillLink(
          session,
          ledger.vault_id,
          person.relationship_id,
          lang,
          reviewed,
          controller.signal,
          person.phone_e164,
        );
        bill = { status: "ready", url };
      }
    } catch (error) {
      const changed =
        (error instanceof WebBillError && ["stale", "unavailable"].includes(error.code)) ||
        (error instanceof WebApiError && [401, 403, 404, 410].includes(error.status));
      if (changed) {
        if (active.current === attempt) {
          active.current = null;
          attempt.tab?.close();
          setPreparing(false);
          setRefreshNeeded(true);
        }
        return;
      }
    } finally {
      window.clearTimeout(timer);
    }

    // A timeout may still produce a usable balance-only draft. A customer
    // switch or credential change cancels the handoff entirely.
    if (active.current !== attempt) return;
    active.current = null;
    setPreparing(false);
    if (!isSameWebSession(getWebSession(), session)) {
      attempt.tab?.close();
      return;
    }

    const input = { lang, person, shop: ledger.name, balances, bill };
    const message = whatsAppReminderMessage(input);
    const href = whatsAppReminderURL(input);
    let opened = false;
    try {
      if (attempt.tab && !attempt.tab.closed) {
        attempt.tab.location.replace(href);
        opened = true;
      }
    } catch {
      attempt.tab?.close();
    }
    setDraft({ href, message, opened });
  }

  async function copyMessage() {
    if (!draft) return;
    try {
      await navigator.clipboard.writeText(draft.message);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("manual");
    }
  }

  return (
    <>
      <button
        type="button"
        className="workspace-button workspace-whatsapp"
        disabled={!ready || preparing}
        aria-busy={preparing}
        aria-describedby={hint ? hintId : undefined}
        title={hint}
        onClick={() => void openReminder()}
      >
        <WhatsAppGlyph />
        {preparing ? c.preparing : c.button}
      </button>
      {hint && (
        <span className="sr-only" id={hintId}>
          {hint}
        </span>
      )}
      {refreshNeeded && (
        <p className="workspace-reminder-followup" role="alert">
          {c.changed}
        </p>
      )}
      {draft && (
        <div className="workspace-reminder-followup">
          <div className="workspace-reminder-links">
            {!draft.opened && (
              <a href={draft.href} target="_blank" rel="noreferrer">
                {c.open}
              </a>
            )}
            <button type="button" onClick={() => void copyMessage()}>
              {c.copy}
            </button>
            {copyStatus && <span role="status">{c[copyStatus]}</span>}
          </div>
          {copyStatus === "manual" && (
            <textarea
              ref={draftField}
              aria-label={c.message}
              readOnly
              rows={4}
              value={draft.message}
            />
          )}
        </div>
      )}
    </>
  );
}

function WhatsAppGlyph() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M20.2 11.7a8.2 8.2 0 0 1-12.3 7.1L3 20l1.3-4.6a8.2 8.2 0 1 1 15.9-3.7Z" />
      <path d="M8.5 8.1c.4-.8.8-.8 1.2-.8l.8 1.7c.1.3.1.5-.1.7l-.6.7c.7 1.4 1.7 2.4 3.2 3l.6-.7c.2-.2.4-.3.7-.1l1.6.8c.3.1.4.4.3.7-.2 1-1 1.7-2 1.8-2.7-.3-6.5-3.7-6.9-6.4-.1-.5.3-1.1 1.2-1.4Z" />
    </svg>
  );
}
