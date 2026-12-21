import { useState, useEffect } from "react";
import { createPortal, flushSync } from "react-dom";
import { Copy, Printer, Send } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import {
  hawalaCopy,
  hawalaLink,
  hawalaMessage,
  hawalaWhatsAppPhone,
  type HawalaInput,
  type HawalaWhatsAppTarget,
} from "../../lib/mobile-domain";
import { localDateValue } from "./model";
import { WhatsAppGlyph } from "./WhatsAppGlyph";

export function HawalaActions({
  row,
  compact = false,
}: {
  row: HawalaInput & { cancelled?: boolean };
  compact?: boolean;
}) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const [status, setStatus] = useState("");
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done);
    return () => window.removeEventListener("afterprint", done);
  }, [printing]);
  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(""), 3500);
    return () => window.clearTimeout(timer);
  }, [status]);
  if (row.cancelled) return null;
  async function copy() {
    try {
      await navigator.clipboard.writeText(hawalaMessage(row));
      setStatus(t.copied);
    } catch {
      setStatus(t.shareFailed);
    }
  }
  function print() {
    // Use the same print-only portal as bills. The workspace disallows
    // embedded frames, and the private journal must stay off the slip.
    flushSync(() => setPrinting(true));
    window.print();
  }
  const button = compact ? "workspace-icon-button" : "workspace-button";
  const recipient = hawalaWhatsAppPhone(row.recipient.phone);
  const sender = compact ? null : hawalaWhatsAppPhone(row.sender.phone);
  const primary = recipient ? "recipient" : "choose";
  function whatsapp(target: HawalaWhatsAppTarget) {
    const phone = target === "recipient" ? recipient : target === "sender" ? sender : null;
    const name = target === "choose" ? null : row[target].name;
    const label =
      target === "choose"
        ? t.chooseChat
        : `${t.whatsappTo} \u2068${name}\u2069 · ${t[target]} · \u2066+${phone}\u2069`;
    return (
      <a
        className={button + (!compact && target === primary ? " primary" : "")}
        href={hawalaLink(row, "whatsapp", target)}
        target="_blank"
        rel="noopener noreferrer"
        title={label}
        aria-label={label}
      >
        <WhatsAppGlyph />
        {!compact &&
          (target === "choose" ? (
            t.chooseChat
          ) : (
            <span>
              {t.whatsappTo} <bdi>{name}</bdi>
              <span>
                {t[target]} · <bdi dir="ltr">+{phone}</bdi>
              </span>
            </span>
          ))}
      </a>
    );
  }
  return (
    <div className="report-actions hawala-actions">
      {compact ? (
        whatsapp(primary)
      ) : (
        <>
          <div className="hawala-chats">
            {whatsapp(primary)}
            {sender && sender !== recipient && whatsapp("sender")}
          </div>
          <small>{t.whatsappHint}</small>
          {recipient && whatsapp("choose")}
        </>
      )}
      <a
        className={button}
        href={hawalaLink(row, "telegram")}
        target="_blank"
        rel="noopener noreferrer"
        title="Telegram"
        aria-label="Telegram"
      >
        <Send />
        {!compact && "Telegram"}
      </a>
      <button type="button" className={button} onClick={copy} title={t.copy} aria-label={t.copy}>
        <Copy />
        {!compact && t.copy}
      </button>
      <button type="button" className={button} onClick={print} title={t.print} aria-label={t.print}>
        <Printer />
        {!compact && t.print}
      </button>
      {status && <span role="status">{status}</span>}
      {printing &&
        createPortal(
          <article className="hawala-print" lang="fa" dir="rtl">
            <header>
              <strong>کاتا · حوالهٔ {hawalaCopy.fa[row.direction]}</strong>
              <bdi dir="ltr">{localDateValue(row.occurred_at_ms)}</bdi>
            </header>
            <p>{hawalaMessage(row)}</p>
            <footer>
              <span>
                {row.origin && (
                  <>
                    از <bdi>{row.origin}</bdi>{" "}
                  </>
                )}
                به <bdi>{row.destination}</bdi>
              </span>
              <bdi>{row.currency}</bdi>
            </footer>
          </article>,
          document.body,
        )}
    </div>
  );
}
