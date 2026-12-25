import { useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { useI18n, type Lang } from "../../lib/i18n";
import { getWebSession, isSameWebSession, WebApiError, type WebSession } from "../../lib/web-auth";
import {
  buildWebBill,
  canPreviewWebBill,
  createWebBillLink,
  WebBillError,
} from "../../lib/web-bill";
import { onlyUnusedInvitations, type WebLedger, type WebPerson } from "../../lib/web-ledger";
import { resolveBillLanguage, webBillSettings } from "../../lib/web-bill-settings";
import { openWebRouteDialog } from "../../lib/web-route-dialog";
import { hawalaDescription } from "../../lib/web-hawala-description";
import { BillLanguageDialog } from "./BillLanguageDialog";
import { useBillMediaChoice } from "./BillMediaChoice";
import { OpenHawala } from "./EntryNote";
import { WhatsAppGlyph } from "./WhatsAppGlyph";
import { workspaceCopy } from "./copy";
import type { CurrencyBalance } from "./model";
import {
  whatsAppReminderBody,
  whatsAppReminderFooter,
  whatsAppReminderMessage,
  whatsAppReminderURL,
  type WhatsAppReminderBill,
} from "./whatsapp-message";
import { Icon } from "./WorkspaceUI";
import "./WhatsAppReminder.css";

const copy = {
  en: {
    button: "WhatsApp reminder",
    preparing: "Preparing reminder…",
    withBill:
      "Includes a permanent bill link. Anyone with the link can see the bill and its entry notes.",
    withHawalaDetails: "The bill also shows names and destinations from hawala descriptions.",
    unavailable: "Reconnect and refresh your Kaata before sending this reminder.",
    changed: "This customer or bill changed. Refresh your Kaata and try again.",
    open: "Open WhatsApp",
    copy: "Copy message",
    copied: "Message copied.",
    manual: "Select and copy the message below.",
    message: "Reminder message",
    reset: "Restore default",
  },
  fa: {
    button: "یادآوری در واتساپ",
    preparing: "یادآوری آماده می‌شود…",
    withBill:
      "لینک دایمی بیل ضمیمه می‌شود. هر کسی که لینک را داشته باشد می‌تواند بیل و یادداشت‌های ثبت را ببیند.",
    withHawalaDetails: "نام‌ها و مقصدهای شرح حواله‌ها نیز در بیل نمایش داده می‌شوند.",
    unavailable: "برای فرستادن یادآوری، به انترنت وصل شوید و کاتا را تازه کنید.",
    changed: "جزئیات مشتری یا بیل تغییر کرده است. کاتا را تازه کنید و دوباره کوشش کنید.",
    open: "باز کردن واتساپ",
    copy: "کاپی پیام",
    copied: "پیام کاپی شد.",
    manual: "پیام زیر را انتخاب و کاپی کنید.",
    message: "پیام یادآوری",
    reset: "بازگرداندن متن اصلی",
  },
  ps: {
    button: "په واټساپ کې یادونه",
    preparing: "یادونه چمتو کېږي…",
    withBill: "د بل دایمي لینک ورسره شته. هر څوک چې لینک ولري، بل او د ثبت یادښتونه لیدلی شي.",
    withHawalaDetails: "په بل کې د حوالو نومونه او منزلونه هم ښکاري.",
    unavailable: "د یادونې لېږلو لپاره انټرنېټ سره ونښلئ او کاتا تازه کړئ.",
    changed: "د پېرودونکي یا بل معلومات بدل شوي دي. کاتا تازه کړئ او بیا هڅه وکړئ.",
    open: "واټساپ پرانیزئ",
    copy: "پیغام کاپي کړئ",
    copied: "پیغام کاپي شو.",
    manual: "لاندې پیغام وټاکئ او کاپي یې کړئ.",
    message: "د یادونې پیغام",
    reset: "اصلي متن بېرته راوړئ",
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
  const includeHawalaDetails = !!useContext(OpenHawala);
  const { ledger, person, balances, ready } = props;
  if (
    (person.read_only_reason === "shared_tab" && !onlyUnusedInvitations(person)) ||
    !balances.length
  )
    return null;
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
    person.user_id,
    person.name,
    person.phone_e164,
    balances.map(({ currency, balance }) => [currency, balance.toString()]),
    webBillSettings(ledger, person),
    canPreviewWebBill(person),
    includeHawalaDetails,
    lang,
    ready,
  ]);
  return (
    <ReminderControl
      key={scope}
      {...props}
      lang={lang}
      includeHawalaDetails={includeHawalaDetails}
    />
  );
}

type Attempt = { controller: AbortController; tab: Window | null };
type Draft = { href: string; message: string; opened: boolean };
type Editor = {
  session: WebSession;
  ledger: WebLedger;
  language: Lang;
  original: string;
  body: string;
};

function ReminderControl({
  ledger,
  person,
  balances,
  ready,
  lang,
  includeHawalaDetails,
}: Props & { lang: Lang; includeHawalaDetails: boolean }) {
  const c = copy[lang];
  const hintId = useId();
  const headingId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef<Attempt | null>(null);
  const draftField = useRef<HTMLTextAreaElement>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [refreshNeeded, setRefreshNeeded] = useState(false);
  const [mediaFailed, setMediaFailed] = useState(false);
  const [copyStatus, setCopyStatus] = useState<"copied" | "manual" | "">("");
  const linksEnabled = ledger.bill_links_enabled === true;
  const canAttach = linksEnabled && canPreviewWebBill(person);
  const showsHawalaDetails =
    canAttach &&
    includeHawalaDetails &&
    editor &&
    [editor.ledger.entries, editor.ledger.shared_private_entries ?? []].some((entries) =>
      entries.some(
        (entry) =>
          entry.relationship_id === person.relationship_id &&
          entry.disputed_at == null &&
          !!hawalaDescription(entry, editor.language),
      ),
    );
  const attachments = useBillMediaChoice(
    editor?.session,
    editor?.ledger,
    person.relationship_id,
    canAttach,
  );
  const hint = ready ? (canAttach ? c.withBill : undefined) : c.unavailable;
  const editing = editor !== null;

  useLayoutEffect(() => {
    if (!editing || !dialog.current) return;
    const close = openWebRouteDialog(dialog.current);
    dialog.current.querySelector("textarea")?.focus({ preventScroll: true });
    return close;
  }, [editing]);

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

  function editReminder(language: Lang | null) {
    const session = getWebSession();
    setChoosing(language === null);
    if (language === null) return;
    if (!ready || active.current || !session) return;
    const body = whatsAppReminderBody({
      lang: language,
      person,
      shop: ledger.name,
      balances,
      template: ledger.bill_messages?.[language],
    });
    setMediaFailed(false);
    setEditor({ session, ledger, language, original: body, body });
  }

  async function openReminder() {
    if (!ready || active.current || !editor?.body.trim() || attachments.blocked) return;
    const { session, body, language } = editor;
    const sendingFiles = !!attachments.media?.files.length;
    setEditor(null);
    if (!isSameWebSession(getWebSession(), session)) {
      setRefreshNeeded(true);
      return;
    }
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

    const timer = window.setTimeout(() => controller.abort(), sendingFiles ? 25_000 : 8_000);
    let bill: WhatsAppReminderBill = { status: linksEnabled ? "unavailable" : "disabled" };
    try {
      if (canAttach) {
        // Revalidate exactly the statement that was current when editing
        // began, including any notes which changed without moving a balance.
        const reviewed = buildWebBill(
          editor.ledger,
          person.relationship_id,
          language,
          Date.now(),
          false,
          includeHawalaDetails,
        );
        const url = await createWebBillLink(
          session,
          ledger.vault_id,
          person.relationship_id,
          language,
          reviewed,
          controller.signal,
          person.phone_e164,
          webBillSettings(editor.ledger, person),
          attachments.media,
        );
        bill = { status: "ready", url };
      }
    } catch (error) {
      const changed =
        (error instanceof WebBillError && ["stale", "unavailable"].includes(error.code)) ||
        (error instanceof WebApiError && [401, 403, 404, 410].includes(error.status));
      // A person who included files must never be handed a silent balance-only fallback.
      if (changed || sendingFiles) {
        if (active.current === attempt) {
          active.current = null;
          attempt.tab?.close();
          setPreparing(false);
          if (changed || !isSameWebSession(getWebSession(), session)) setRefreshNeeded(true);
          else {
            setEditor(editor);
            setMediaFailed(true);
          }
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

    const input = { lang: language, person, shop: ledger.name, balances, bill, body };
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
        aria-haspopup="dialog"
        aria-describedby={hint ? hintId : undefined}
        title={hint}
        onClick={() =>
          editReminder(resolveBillLanguage(webBillSettings(ledger, person).language, lang))
        }
      >
        <WhatsAppGlyph />
        {preparing ? c.preparing : c.button}
      </button>
      {hint && (
        <span className="sr-only" id={hintId}>
          {hint}
        </span>
      )}
      {choosing && (
        <BillLanguageDialog onSelect={editReminder} onClose={() => setChoosing(false)} />
      )}
      {editor && (
        <dialog
          ref={dialog}
          className="workspace-dialog workspace-reminder-dialog"
          aria-labelledby={headingId}
          onCancel={(event) => {
            event.preventDefault();
            setEditor(null);
          }}
        >
          <div className="workspace-dialog-heading">
            <h2 id={headingId}>{c.button}</h2>
            <button
              type="button"
              className="workspace-icon-button"
              aria-label={workspaceCopy[lang].close}
              onClick={() => setEditor(null)}
            >
              <Icon name="close" />
            </button>
          </div>
          <p className="workspace-dialog-person">
            <bdi>{person.name}</bdi>
            {person.phone_e164 && (
              <>
                {" "}
                · <bdi dir="ltr">{person.phone_e164}</bdi>
              </>
            )}
          </p>
          <label>
            {c.message}
            <textarea
              dir="auto"
              lang={editor.language}
              rows={7}
              value={editor.body}
              onChange={(event) => setEditor({ ...editor, body: event.target.value })}
            />
          </label>
          <p className="workspace-dialog-description">
            {canAttach
              ? c.withBill
              : whatsAppReminderFooter(editor.language, {
                  status: linksEnabled ? "unavailable" : "disabled",
                })}
            {showsHawalaDetails ? " " + c.withHawalaDetails : null}
          </p>
          {attachments.control}
          {mediaFailed && (
            <p role="alert" className="workspace-form-error">
              {attachments.sendFailed}
            </p>
          )}
          <div className="workspace-dialog-footer">
            <button
              type="button"
              className="workspace-button"
              disabled={editor.body === editor.original}
              onClick={() => setEditor({ ...editor, body: editor.original })}
            >
              {c.reset}
            </button>
            <button
              type="button"
              className="workspace-button primary"
              disabled={!editor.body.trim() || attachments.blocked}
              onClick={() => void openReminder()}
            >
              <WhatsAppGlyph />
              {c.open}
            </button>
          </div>
        </dialog>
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
