import { CheckCircle2, Download, Printer, Share2, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { BrandLogo } from "../../components/BrandLogo";
import { WhatsAppGlyph, WhatsAppLink } from "../../components/WhatsApp";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import type { Lang } from "../../lib/language";
import { hawalaWhatsAppPhone } from "../../lib/web-hawala";
import {
  canShareImage,
  copyImageToWhatsApp,
  downloadSlipImage,
  shareSlipImage,
  whatsAppImageDraft,
  type ImageChatResult,
} from "../../lib/whatsapp-image";
import {
  goldSlip,
  SLIP_TONES,
  type GoldDocument,
  type GoldSlip,
  type SlipContext,
} from "./gold-slip";
import { renderGoldSlip } from "./gold-slip-image";
import "./AdminProDocument.css";

const languages = { en: "English", fa: "دری", ps: "پښتو" };
const titles = { invoice: "Invoice", receipt: "Receipt", grant: "Gold access" };

// Text stays selectable in print/PDF and available to assistive technology.
// gold-slip-image.ts draws the same sheet as the picture for WhatsApp.
function DocumentPaper({ slip, title }: { slip: GoldSlip; title: string }) {
  const tone = SLIP_TONES[slip.tone];
  return (
    <article
      className="kaata-pro-document"
      lang={slip.lang}
      dir={slip.dir}
      aria-label={slip.number ? `${title} ${slip.number}` : slip.title}
      style={
        {
          "--slip-surface": tone.surface,
          "--slip-border": tone.border,
          "--slip-mark": tone.mark,
          "--slip-text": tone.text,
        } as CSSProperties
      }
    >
      <header dir="ltr">
        <strong lang="en">
          <BrandLogo className="size-7" />
          kaata.
        </strong>
        <span className="kaata-pro-document-state" dir={slip.dir}>
          {slip.status}
        </span>
      </header>
      <h2>{slip.title}</h2>
      <p className="kaata-pro-document-customer">
        <span className="sr-only">{slip.customerLabel}: </span>
        <bdi>{slip.name || "—"}</bdi>
      </p>
      {slip.email && (
        <p className="kaata-pro-document-email">
          <bdi dir="ltr">{slip.email}</bdi>
        </p>
      )}
      <p className="kaata-pro-document-total">
        {slip.totalLabel} <strong>{slip.total}</strong>
      </p>
      <dl>
        {slip.details.map((row) => (
          <DocumentRow key={row.label} row={row} />
        ))}
      </dl>
      {slip.pay && (
        <section className="kaata-pro-document-pay">
          <h3>{slip.pay.title}</h3>
          <p>{slip.pay.methods}</p>
          <dl>
            {slip.pay.rows.map((row) => (
              <DocumentRow key={row.label} row={row} />
            ))}
          </dl>
        </section>
      )}
      <footer>
        {slip.number && (
          <p>
            {slip.numberLabel} <bdi dir="ltr">{slip.number}</bdi>
          </p>
        )}
        <p>
          <bdi>kaata.af</bdi>
          <bdi>hello@kaata.af</bdi>
        </p>
      </footer>
    </article>
  );
}

function DocumentRow({ row }: { row: GoldSlip["details"][number] }) {
  return (
    <div>
      <dt>{row.label}</dt>
      <dd>{row.code || row.ltr ? <bdi dir="ltr">{row.value}</bdi> : row.value}</dd>
    </div>
  );
}

type PreviewImage = { slip: GoldSlip; file: File; url: string } | { slip: GoldSlip; failed: true };

// Prepare the exact file before the click, while this language and document are open.
function useSlipImage(slip: GoldSlip) {
  const [preview, setPreview] = useState<PreviewImage>();
  useEffect(() => {
    let active = true;
    const reader = new FileReader();
    function failed() {
      if (active) setPreview({ slip, failed: true });
    }
    void renderGoldSlip(slip)
      .then((file) => {
        if (!active) return;
        reader.onerror = failed;
        reader.onload = () => {
          if (active && typeof reader.result === "string")
            setPreview({ slip, file, url: reader.result });
        };
        // The admin host allows data images, while blob URLs are restricted.
        reader.readAsDataURL(file);
      })
      .catch(failed);
    return () => {
      active = false;
      reader.abort();
    };
  }, [slip]);
  return preview?.slip === slip ? preview : undefined;
}

export function AdminProDocument({
  data,
  accountPhone = "",
  paidExpiresAt,
  currentAccessUntil,
  activatedAt,
  recipient,
  language = "fa",
  onMarkPaid,
  onClose,
}: Omit<SlipContext, "now"> & {
  data: GoldDocument;
  accountPhone?: string;
  // The customer's own language. A document starts in Dari when it is unknown.
  language?: Lang;
  onMarkPaid?: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const hint = useId();
  const title = titles[data.kind];
  const [chosen, setLang] = useState<Lang>();
  const lang = chosen ?? language;
  const [number, setNumber] = useState(() => {
    const phone = hawalaWhatsAppPhone(accountPhone);
    return phone ? "+" + phone : "";
  });
  const phone = hawalaWhatsAppPhone(number);
  const invalid = !!number.trim() && !phone;
  const [asOf, setAsOf] = useState(Date.now);
  const slip = useMemo(
    () =>
      goldSlip(data, lang, {
        paidExpiresAt,
        currentAccessUntil,
        activatedAt,
        recipient,
        now: asOf,
      }),
    [data, lang, paidExpiresAt, currentAccessUntil, activatedAt, recipient, asOf],
  );
  const { messageExpiresAt } = slip;
  const preview = useSlipImage(slip);
  const image = preview && "file" in preview ? preview : undefined;
  const failed = preview && "failed" in preview;
  const [feedback, setFeedback] = useState<ImageChatResult | { status: "pending" }>();
  const pending = useRef<AbortController | null>(null);
  const copying = feedback?.status === "pending";
  const chat = invalid ? null : whatsAppImageDraft(phone, slip.message);
  const [printing, setPrinting] = useState(false);
  const beforePrint = useCallback(() => flushSync(() => setPrinting(true)), []);
  useEffect(() => {
    dialog.current?.showModal();
    const afterPrint = () => setPrinting(false);
    window.addEventListener("beforeprint", beforePrint);
    window.addEventListener("afterprint", afterPrint);
    return () => {
      window.removeEventListener("beforeprint", beforePrint);
      window.removeEventListener("afterprint", afterPrint);
    };
  }, [beforePrint]);

  // A preview can outlive the subscription. Refresh the slip and message
  // together when current access ends, or close a standalone grant slip.
  useEffect(() => {
    if (!messageExpiresAt) return;
    let timer: number;
    const checkExpiry = () => {
      const remaining = messageExpiresAt - Date.now();
      if (remaining > 0) timer = window.setTimeout(checkExpiry, Math.min(remaining, 2_147_483_647));
      else if (data.kind === "grant") dialog.current?.close();
      else setAsOf(Date.now());
    };
    checkExpiry();
    return () => window.clearTimeout(timer);
  }, [data.kind, messageExpiresAt]);

  useLayoutEffect(() => {
    setFeedback(undefined);
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [slip, number]);

  async function openChat() {
    if (!image || invalid || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setFeedback({ status: "pending" });
    const result = await copyImageToWhatsApp(
      image.file,
      chat,
      controller.signal,
      () => !!dialog.current?.open && (!messageExpiresAt || Date.now() < messageExpiresAt),
    );
    if (controller.signal.aborted) return;
    pending.current = null;
    setFeedback(result.status === "stale" ? undefined : result);
  }

  const copied = feedback?.status === "copied";
  const denied = feedback?.status === "unavailable" || feedback?.status === "failed";
  return (
    <>
      <dialog
        ref={dialog}
        aria-labelledby={heading}
        onClose={onClose}
        className="kaata-document-preview"
      >
        <div className="kaata-document-toolbar">
          <h4 id={heading}>{title} preview</h4>
          {data.kind === "invoice" && data.invoice.status === "unpaid" && onMarkPaid && (
            <Button
              type="button"
              size="sm"
              onClick={onMarkPaid}
              disabled={copying}
              aria-label="Mark as paid"
              title="Mark as paid"
            >
              <CheckCircle2 aria-hidden /> <span>Mark as paid</span>
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!image}
            onClick={() => image && downloadSlipImage(image.file)}
            aria-label="Download PNG"
            title="Download PNG"
          >
            <Download aria-hidden /> <span>Download PNG</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Print / save PDF"
            title="Print / save PDF"
            onClick={() => {
              beforePrint();
              window.print();
            }}
          >
            <Printer aria-hidden /> <span>Print / save PDF</span>
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Close preview"
            onClick={() => dialog.current?.close()}
          >
            <X aria-hidden />
          </Button>
        </div>
        <div className="kaata-document-layout">
          <div
            className="kaata-document-language"
            role="group"
            aria-label="Document and message language"
          >
            {(Object.keys(languages) as Lang[]).map((code) => (
              <button
                key={code}
                type="button"
                lang={code}
                aria-pressed={lang === code}
                disabled={copying}
                onClick={() => setLang(code)}
              >
                {languages[code]}
              </button>
            ))}
          </div>
          <div className="kaata-document-stage">
            <div className="kaata-document-sheet">
              {image && <img src={image.url} alt="" />}
              <div className={image ? "sr-only" : undefined}>
                <DocumentPaper slip={slip} title={title} />
              </div>
            </div>
          </div>
          <div className="kaata-document-share">
            <label>
              WhatsApp number
              <Input
                type="tel"
                autoComplete="off"
                dir="ltr"
                value={number}
                placeholder="Choose in WhatsApp"
                disabled={copying}
                aria-invalid={invalid}
                aria-describedby={hint}
                onChange={(event) => setNumber(event.target.value)}
              />
            </label>
            <div>
              <h5>Message</h5>
              <p className="kaata-document-message" lang={lang} dir={slip.dir}>
                {slip.message}
              </p>
            </div>
            <div>
              <Button
                type="button"
                className="w-full h-auto min-h-10 whitespace-normal px-2"
                onClick={() => void openChat()}
                disabled={!image || invalid || copying}
                aria-describedby={hint}
              >
                <WhatsAppGlyph />
                {copying ? "Copying image…" : "Copy image & open WhatsApp"}
              </Button>
              {image && canShareImage(image.file) && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full mt-2 h-auto min-h-10 whitespace-normal px-2"
                  onClick={() => void shareSlipImage(image.file, slip.message)}
                  disabled={copying}
                >
                  <Share2 aria-hidden /> Share image and message together
                </Button>
              )}
              <p className="kaata-document-hint" id={hint} role="status">
                {invalid
                  ? "Enter a valid number with country code, or clear it to choose a contact."
                  : failed
                    ? "Couldn’t create an image. Save the PDF and attach it in WhatsApp."
                    : denied
                      ? "Couldn’t copy the image. Download the PNG and attach it in WhatsApp."
                      : copied
                        ? "Image copied. Paste it in the chat, check the message and send."
                        : feedback?.status === "busy"
                          ? "Another image is being copied. Try again in a moment."
                          : "Paste the image in WhatsApp, review the message and send."}
                {chat && (copied || denied || failed) && (
                  <>
                    {" "}
                    <WhatsAppLink {...chat}>Open WhatsApp</WhatsAppLink>
                  </>
                )}
              </p>
            </div>
          </div>
        </div>
      </dialog>
      {printing &&
        createPortal(
          <div className="kaata-pro-print" dir={slip.dir} lang={slip.lang}>
            <DocumentPaper slip={slip} title={title} />
          </div>,
          document.body,
        )}
    </>
  );
}
