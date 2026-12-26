import * as Popover from "@radix-ui/react-popover";
import {
  ArrowUpRight,
  Check,
  CircleHelp,
  Copy,
  Headset,
  Lightbulb,
  Phone,
  TriangleAlert,
} from "lucide-react";
import { useState } from "react";
import { useLocation } from "react-router-dom";
import supportPortrait from "../../assets/marketing/support-person.jpg";
import { GoldIcon } from "../../components/GoldIcon";
import { ContactLink, WhatsAppGlyph } from "../../components/WhatsApp";
import { useI18n, type Lang } from "../../lib/i18n";
import { WEB_PRO_CONTACT, webProAccountLine } from "../../lib/web-pro";
import { copyWhatsAppText } from "../../lib/whatsapp";
import { MenuSheet, usePanel } from "./MenuSheet";
import "./SupportMenu.css";

export const SUPPORT_TOPICS = ["question", "problem", "gold", "idea"] as const;
type SupportTopic = (typeof SUPPORT_TOPICS)[number];

// Each topic is what the person presses, then the first line they send.
const copy = {
  en: {
    help: "Help",
    title: "Talk to the maker of Kaata",
    body: "Write on WhatsApp, or send a voice message. A person answers, not a robot.",
    question: ["I have a question", "Hello, I have a question about Kaata."],
    problem: ["Something doesn’t work", "Hello, something in Kaata doesn’t work."],
    gold: ["Kaata Gold and payment", "Hello, I have a question about Kaata Gold."],
    idea: ["I have an idea", "Hello, I have an idea for Kaata."],
    page: "Page: ",
    copy: "Copy",
    copied: "Copied",
  },
  fa: {
    help: "کمک",
    title: "با سازندهٔ کاتا گپ بزنید",
    body: "در واتساپ بنویسید یا پیام صوتی بفرستید. یک انسان جواب می‌دهد، نه روبات.",
    question: ["سوال دارم", "سلام، دربارهٔ کاتا یک سوال دارم."],
    problem: ["یک چیز کار نمی‌کند", "سلام، در کاتا یک چیز کار نمی‌کند."],
    gold: ["کاتا گولد و پرداخت", "سلام، دربارهٔ کاتا گولد یک سوال دارم."],
    idea: ["یک پیشنهاد دارم", "سلام، برای کاتا یک پیشنهاد دارم."],
    page: "صفحه: ",
    copy: "کاپی",
    copied: "کاپی شد",
  },
  ps: {
    help: "مرسته",
    title: "د کاټې له جوړوونکي سره خبرې وکړئ",
    body: "په واټساپ کې ولیکئ یا غږیز پیغام ولېږئ. یو انسان ځواب درکوي، نه روبوټ.",
    question: ["پوښتنه لرم", "سلام، د کاټې په اړه یوه پوښتنه لرم."],
    problem: ["یو څه کار نه کوي", "سلام، په کاټه کې یو څه کار نه کوي."],
    gold: ["کاټه ګولډ او تادیه", "سلام، د کاټه ګولډ په اړه یوه پوښتنه لرم."],
    idea: ["یو وړاندیز لرم", "سلام، د کاټې لپاره یو وړاندیز لرم."],
    page: "پاڼه: ",
    copy: "کاپي",
    copied: "کاپي شو",
  },
} as const;

/** The words that wait in WhatsApp. The person reads them before sending. */
export function supportText(topic: SupportTopic, lang: Lang, path: string, code: string) {
  const c = copy[lang];
  const lines: string[] = [c[topic][1]];
  // An answer starts with where it happened and to whom.
  if (topic === "problem") lines.push(`${c.page}kaata.af${path}`);
  if (topic === "problem" || topic === "gold") lines.push(webProAccountLine(code, lang));
  // They go on writing below.
  return lines.join("\n") + "\n";
}

const topicIcons = {
  question: CircleHelp,
  problem: TriangleAlert,
  gold: GoldIcon,
  idea: Lightbulb,
};
const shownNumber = WEB_PRO_CONTACT.replace(/^(\+93)(\d\d)(\d{3})(\d{4})$/, "$1 $2 $3 $4");

/** Help from a person. The rail has it on a computer, the page's bar on a phone. */
export function SupportMenu({
  code,
  bar,
  onNavigate,
}: {
  // What we find the account by (webProAccountCode).
  code: string;
  bar?: boolean;
  onNavigate?: () => void;
}) {
  const { lang, isRTL } = useI18n();
  const { pathname } = useLocation();
  const c = copy[lang];
  const panel = usePanel(onNavigate);
  const [copied, setCopied] = useState(false);
  return (
    <MenuSheet
      label={c.title}
      panel={{
        ...panel,
        change: (open) => {
          setCopied(false);
          panel.change(open);
        },
      }}
      side={bar ? "bottom" : isRTL ? "left" : "right"}
      className="support-card"
      trigger={
        <Popover.Trigger asChild>
          <button
            type="button"
            ref={panel.button}
            className={bar ? "support-button" : "nav-product support-button"}
            aria-label={bar ? c.help : undefined}
            data-support=""
          >
            {bar ? (
              <Headset />
            ) : (
              <>
                <span className="nav-product-icon">
                  <Headset />
                </span>
                <span className="nav-product-label">{c.help}</span>
              </>
            )}
          </button>
        </Popover.Trigger>
      }
    >
      <div className="support-person">
        <span>
          <span className="support-avatar">
            <img src={supportPortrait} alt="" width="56" height="56" decoding="async" />
          </span>
          <WhatsAppGlyph />
        </span>
        <div>
          <strong>{c.title}</strong>
          <p>{c.body}</p>
        </div>
      </div>
      <div className="nav-menu-separator" />
      {SUPPORT_TOPICS.map((topic) => {
        const Icon = topicIcons[topic];
        return (
          <ContactLink
            key={topic}
            className="nav-menu-row"
            text={supportText(topic, lang, pathname, code)}
            onClick={panel.leave}
          >
            <Icon />
            {c[topic][0]}
            <ArrowUpRight className="nav-end" />
          </ContactLink>
        );
      })}
      <div className="nav-menu-separator" />
      <button
        type="button"
        className="nav-menu-row support-number"
        onClick={() => void copyWhatsAppText(WEB_PRO_CONTACT).then(setCopied)}
      >
        <Phone />
        <bdi dir="ltr">{shownNumber}</bdi>
        <span>
          {copied ? <Check /> : <Copy />}
          {copied ? c.copied : c.copy}
        </span>
      </button>
    </MenuSheet>
  );
}
