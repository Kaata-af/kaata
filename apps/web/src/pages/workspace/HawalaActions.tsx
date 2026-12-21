import { useState, useEffect } from "react";
import { createPortal, flushSync } from "react-dom";
import { Copy, Download, Image as ImageIcon, Printer, Send, Share2 } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import {
  hawalaCopy,
  hawalaLink,
  hawalaChatLink,
  hawalaMessage,
  hawalaWhatsAppPhone,
  type HawalaInput,
  type HawalaSettings,
  type HawalaWhatsAppTarget,
} from "../../lib/mobile-domain";
import { renderHawalaImage, downloadHawalaImage, shareHawalaImage } from "../../lib/hawala-image";
import { WhatsAppGlyph } from "./WhatsAppGlyph";
import "./HawalaSlip.css";

type Props = {
  row: HawalaInput & { cancelled?: boolean };
  settings: HawalaSettings;
  compact?: boolean;
  onPreview?: () => void;
  previewOnly?: boolean;
  fixedFormat?: boolean;
};
type Preview = { row: HawalaInput; settings: HawalaSettings } & (
  | { file: File; url: string }
  | { failed: true }
);

// Prepare the image while the slip is open. A later click can invoke the
// native share sheet synchronously, during the browser's user activation.
function useSlipImage(
  enabled: boolean,
  row: HawalaInput,
  settings: HawalaSettings,
  attempt: number,
) {
  const [preview, setPreview] = useState<Preview>();
  useEffect(() => {
    setPreview(undefined);
    if (!enabled) return;
    let active = true;
    let url: string | undefined;
    const timer = window.setTimeout(() => {
      void renderHawalaImage(row, settings)
        .then((file) => {
          if (!active) return;
          url = URL.createObjectURL(file);
          setPreview({ row, settings, file, url });
        })
        .catch(() => {
          if (active) setPreview({ row, settings, failed: true });
        });
    }, 120);
    return () => {
      active = false;
      window.clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [enabled, row, settings, attempt]);
  return enabled && preview?.row === row && preview.settings === settings ? preview : undefined;
}

function supportsFileShare(file: File) {
  try {
    return !!navigator.share && !!navigator.canShare?.({ files: [file] });
  } catch {
    return false;
  }
}

export function HawalaActions({
  row,
  settings,
  compact = false,
  onPreview,
  previewOnly = false,
  fixedFormat = false,
}: Props) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const [format, setFormat] = useState<HawalaSettings["format"]>();
  const [attempt, setAttempt] = useState(0);
  const [fallback, setFallback] = useState<File>();
  const image = (format ?? settings.format) === "image";
  const preview = useSlipImage(!compact && image && !row.cancelled, row, settings, attempt);
  const png = preview && "file" in preview ? preview : undefined;
  const [status, setStatus] = useState("");
  const [printing, setPrinting] = useState(false);
  const [sharing, setSharing] = useState(false);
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
  const button = compact ? "workspace-icon-button" : "workspace-button";
  if (compact && image)
    return (
      <div className="report-actions hawala-actions">
        <button
          type="button"
          className={button}
          title={t.preview}
          aria-label={t.preview + " #" + row.number}
          onClick={onPreview}
        >
          <ImageIcon />
        </button>
      </div>
    );
  const canShare = png && supportsFileShare(png.file);
  const recipient = hawalaWhatsAppPhone(row.recipient.phone);
  const sender = compact ? null : hawalaWhatsAppPhone(row.sender.phone);
  const primary = recipient ? "recipient" : "choose";

  async function copy() {
    try {
      await navigator.clipboard.writeText(hawalaMessage(row, settings));
      setStatus(t.copied);
    } catch {
      setStatus(t.shareFailed);
    }
  }
  async function share() {
    if (!png || sharing) return;
    setSharing(true);
    try {
      const result = await shareHawalaImage(png.file);
      if (result === "downloaded") setFallback(png.file);
    } catch {
      setStatus(t.shareFailed);
    } finally {
      setSharing(false);
    }
  }
  function download() {
    if (!png) return;
    try {
      downloadHawalaImage(png.file);
    } catch {
      setStatus(t.imageFailed);
    }
  }
  function print() {
    flushSync(() => setPrinting(true));
    window.print();
  }
  function whatsapp(target: HawalaWhatsAppTarget) {
    const phone = target === "recipient" ? recipient : target === "sender" ? sender : null;
    const name = target === "choose" ? null : row[target].name;
    const label =
      target === "choose"
        ? t.chooseChat
        : [
            image ? t.openChat : t.whatsappTo,
            "\u2068" + name + "\u2069",
            t[target],
            "\u2066+" + phone + "\u2069",
          ].join(" · ");
    return (
      <a
        className={button + (!compact && !image && target === primary ? " primary" : "")}
        href={image ? hawalaChatLink(row, target) : hawalaLink(row, "whatsapp", target, settings)}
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
              {image ? t.openChat : t.whatsappTo} <bdi>{name}</bdi>
              <span>
                {t[target]} · <bdi dir="ltr">+{phone}</bdi>
              </span>
            </span>
          ))}
      </a>
    );
  }
  return (
    <>
      {!compact && (
        <section className="hawala-share-preview" aria-label={t.preview}>
          {!fixedFormat && (
            <div className="report-segments" role="group" aria-label={t.preview}>
              {(["image", "text"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={(format ?? settings.format) === mode}
                  onClick={() => {
                    setFormat(mode);
                    setStatus("");
                  }}
                >
                  {mode === "image" ? <ImageIcon /> : <Send />}
                  {t[mode]}
                </button>
              ))}
            </div>
          )}
          {image ? (
            <div className="hawala-image-preview" aria-live="polite">
              {png ? (
                <img src={png.url} alt={t.preview + " #" + row.number} />
              ) : preview ? (
                <>
                  <span role="alert">{t.imageFailed}</span>
                  <button
                    type="button"
                    className="workspace-button"
                    onClick={() => setAttempt((n) => n + 1)}
                  >
                    {t.retry}
                  </button>
                </>
              ) : (
                <span role="status">{t.preview}…</span>
              )}
            </div>
          ) : (
            <div className="hawala-message">
              <strong>{t.message}</strong>
              <p lang="fa" dir="rtl">
                {hawalaMessage(row, settings)}
              </p>
            </div>
          )}
          {!fixedFormat && <small>{settings.include_contacts ? t.contactsHint : t.private}</small>}
        </section>
      )}
      {!previewOnly && (
        <div className="report-actions hawala-actions">
          {image ? (
            <>
              {canShare && (
                <button
                  type="button"
                  className={button + " primary"}
                  disabled={sharing}
                  onClick={share}
                >
                  <Share2 />
                  {t.shareImage}
                </button>
              )}
              <button
                type="button"
                className={button + (canShare ? "" : " primary")}
                disabled={!png}
                onClick={download}
              >
                <Download />
                {t.downloadImage}
              </button>
            </>
          ) : (
            <>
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
                href={hawalaLink(row, "telegram", "choose", settings)}
                target="_blank"
                rel="noopener noreferrer"
                title="Telegram"
                aria-label="Telegram"
              >
                <Send />
                {!compact && "Telegram"}
              </a>
              <button
                type="button"
                className={button}
                onClick={copy}
                title={t.copy}
                aria-label={t.copy}
              >
                <Copy />
                {!compact && t.copy}
              </button>
            </>
          )}
          <button
            type="button"
            className={button}
            onClick={print}
            title={t.print}
            aria-label={t.print}
            disabled={image && !png}
          >
            <Printer />
            {!compact && t.print}
          </button>
          {png && <small>{canShare && fallback !== png.file ? t.imageHint : t.downloadHint}</small>}
          {png && (!canShare || fallback === png.file) && (recipient || sender) && (
            <div className="hawala-chats">
              {recipient && whatsapp("recipient")}
              {sender && sender !== recipient && whatsapp("sender")}
            </div>
          )}
          {status && <span role="status">{status}</span>}
          {printing &&
            createPortal(
              <article className="hawala-print" lang="fa" dir="rtl">
                {png ? (
                  <img src={png.url} alt={t.preview} />
                ) : (
                  <>
                    <header>
                      <strong>کاتا · حوالهٔ {hawalaCopy.fa[row.direction]}</strong>
                    </header>
                    <p>{hawalaMessage(row, settings)}</p>
                  </>
                )}
              </article>,
              document.body,
            )}
        </div>
      )}
    </>
  );
}
