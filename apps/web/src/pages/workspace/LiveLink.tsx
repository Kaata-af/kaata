// The live link of a customer: the same faces, words and rules as the phone's
// sheet (apps/mobile/components/LiveLinkSheet.tsx). What it shows and does comes
// from the phone's own files, only the drawing is the website's.
import {
  Check,
  CircleAlert,
  CircleCheck,
  Clock3,
  Copy,
  Eye,
  Link2,
  Lock,
  LogIn,
  Power,
  RefreshCw,
  RotateCw,
  Share2,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { WhatsAppGlyph } from "../../components/WhatsApp";
import { useI18n, type Lang } from "../../lib/i18n";
import {
  createLiveLink,
  readLiveLink,
  renewLiveLink,
  setLiveLinkNotes,
  turnOffLiveLink,
} from "../../lib/live-link";
import { resolveBillLanguage, webBillSettings } from "../../lib/web-bill-settings";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import { subscribeOutbox } from "../../lib/web-outbox";
import { copyWhatsAppText, openWhatsApp } from "../../lib/whatsapp";
import {
  liveLinkCopy,
  liveLinkText,
  type LiveLinkKey,
} from "../../../../mobile/lib/live-link-copy";
import {
  linkDesk,
  linkView,
  startLink,
  type LinkBusy,
  type LinkMemory,
  type LinkWay,
} from "../../../../mobile/lib/live-link-view";
import { ARM_MS, useArmedPress } from "./armed-press";
import { FormDialog } from "./FormDialog";
import "./LiveLink.css";

/** While something is on its way, the dialog looks again this often. */
const WAIT_MS = 5000;

type Props = { ledger: WebLedger; person: WebPerson };

/** The button beside "Customer bill". */
export function LiveLink({ ledger, person }: Props) {
  const { lang } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="workspace-button"
        aria-haspopup="dialog"
        title={liveLinkCopy[lang].linkSays}
        onClick={() => setOpen(true)}
      >
        <RefreshCw aria-hidden="true" />
        {liveLinkCopy[lang].name}
      </button>
      {open && (
        <LiveLinkDialog
          key={`${ledger.vault_id}:${person.relationship_id}`}
          ledger={ledger}
          person={person}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

export type LinkQuestion = { what: "notes_on" | "renew" | "off"; seen: number };
const questions = {
  notes_on: { title: "askNotes", text: "askNotesSays", yes: "yesNotes", no: "noNotes" },
  renew: { title: "askRenew", text: "askRenewSays", yes: "yesRenew", no: "noRenew" },
  off: { title: "askOff", text: "askOffSays", yes: "yesOff", no: "noOff" },
} as const;

/** The message goes out in the language of this customer's bills. */
export function liveLinkMessage(lang: Lang, way: LinkWay, name: string, url: string): string {
  return `${liveLinkText(lang, way === "others" ? "messageOthers" : "message", { name })}\n${url}`;
}

function LiveLinkDialog({ ledger, person, onClose }: Props & { onClose: () => void }) {
  const { lang } = useI18n();
  const [question, setQuestion] = useState<LinkQuestion | null>(null);
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState("");
  const [, redraw] = useState(0);
  const { vault_id: vault } = ledger;
  const { relationship_id: rel, name, phone_e164: phone } = person;
  const settings = webBillSettings(ledger, person);
  const [desk] = useState(() =>
    linkDesk(
      {
        read: () => readLiveLink(vault, rel),
        create: (review) => createLiveLink(vault, rel, review),
        renew: (review) => renewLiveLink(vault, rel, review),
        off: (request) => turnOffLiveLink(vault, rel, request),
        showNotes: (review) => setLiveLinkNotes(vault, rel, true, review),
        hideNotes: (request) => setLiveLinkNotes(vault, rel, false, request),
      },
      startLink(null, false),
      () => redraw((count) => count + 1),
    ),
  );
  const { memory, busy } = desk;
  const { waits } = linkView(memory, settings.linksEnabled);
  useLayoutEffect(() => {
    desk.enter();
    const look = () => void desk.look();
    const seen = () => {
      if (document.visibilityState === "visible") look();
    };
    look();
    window.addEventListener("online", look);
    document.addEventListener("visibilitychange", seen);
    return () => {
      desk.leave();
      window.removeEventListener("online", look);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [desk]);
  useEffect(() => {
    if (!waits) return;
    const look = () => void desk.look();
    const timer = window.setInterval(look, WAIT_MS);
    const stop = subscribeOutbox(look);
    return () => {
      window.clearInterval(timer);
      stop();
    };
  }, [desk, waits]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const shownAt = useRef(0);
  useLayoutEffect(() => {
    shownAt.current = performance.now();
  }, [question]);

  const hand = async (way: LinkWay, url: string) => {
    const text = liveLinkMessage(resolveBillLanguage(settings.language, lang) ?? lang, way, name, url);
    if (way === "whatsapp") return openWhatsApp({ phone, text });
    if (way === "others") return navigator.share({ text });
    const done = await copyWhatsAppText(url);
    if (!desk.open) return;
    setCopied(done);
    setManual(done ? "" : url);
  };
  const asked = question && questions[question.what];
  const say = (key: LiveLinkKey) => liveLinkText(lang, key, { name });
  return (
    <FormDialog
      title={say(asked ? asked.title : "name")}
      step={question?.what ?? "link"}
      busy={!!question && !!busy}
      noCancel={!asked}
      cancel={asked ? say(asked.no) : undefined}
      submit={asked ? say(asked.yes) : undefined}
      onSubmit={() => {
        // The answer stands where "Turn off" was a moment ago.
        if (!question || performance.now() - shownAt.current < ARM_MS) return;
        void desk.change(question.what, question.seen).then(() => {
          if (desk.open) setQuestion(null);
        });
      }}
      onClose={question ? () => setQuestion(null) : () => {
        desk.leave();
        onClose();
      }}
    >
      {asked ? (
        <p className="workspace-dialog-description">{say(asked.text)}</p>
      ) : (
        <LiveLinkBody
          memory={memory}
          busy={busy}
          linksOn={settings.linksEnabled}
          name={name}
          copied={copied}
          // An address that is not the newest any more is not left standing here.
          manual={manual && manual === memory.url ? manual : ""}
          canShare={typeof navigator !== "undefined" && !!navigator.share}
          onSend={(way, make) => {
            setManual("");
            void desk.send(way, (url) => hand(way, url), make, memory.state?.generation ?? 0);
          }}
          onAsk={(what) => setQuestion({ what, seen: memory.state?.generation ?? 0 })}
          onHideNotes={() => void desk.change("notes_off")}
          onAgain={() => void desk.again()}
        />
      )}
    </FormDialog>
  );
}

export function LiveLinkBody({
  memory,
  busy,
  linksOn,
  name,
  copied,
  manual,
  canShare,
  onSend,
  onAsk,
  onHideNotes,
  onAgain,
}: {
  memory: LinkMemory;
  busy: LinkBusy | null;
  linksOn: boolean;
  name: string;
  copied: boolean;
  /** The address to copy by hand, when the browser wouldn't do it. */
  manual: string;
  canShare: boolean;
  onSend: (way: LinkWay, make: boolean) => void;
  onAsk: (what: LinkQuestion["what"]) => void;
  onHideNotes: () => void;
  onAgain: () => void;
}) {
  const { lang } = useI18n();
  const view = linkView(memory, linksOn);
  const { face, notice } = view;
  const armed = useArmedPress(face);
  const say = (key: LiveLinkKey) =>
    liveLinkText(lang, key, { name: `\u2068${name}\u2069`, count: String(memory.waiting) });
  const blocked = !view.can || !!busy;
  const spinner = <span className="workspace-spinner" aria-hidden="true" />;
  const status = (Sign: LucideIcon, title: LiveLinkKey, text: LiveLinkKey, on = false) => (
    <div className="live-link-status" data-on={on || undefined}>
      <span aria-hidden="true">
        <Sign />
      </span>
      <div>
        <strong>{say(title)}</strong>
        <p>{say(text)}</p>
      </div>
    </div>
  );
  const button = (
    label: LiveLinkKey,
    Sign: LucideIcon | typeof WhatsAppGlyph,
    press: () => void,
    more: { primary?: boolean; busy?: boolean; disabled?: boolean } = {},
  ) => (
    <button
      type="button"
      className={`workspace-button${more.primary ? " primary" : ""}`}
      disabled={more.disabled ?? blocked}
      onClick={(event) => {
        if (armed.takes(event)) press();
      }}
    >
      {more.busy ? spinner : <Sign aria-hidden="true" />}
      {say(label)}
    </button>
  );
  const make = (label: LiveLinkKey) =>
    button(label, WhatsAppGlyph, () => onSend("whatsapp", true), {
      primary: true,
      busy: busy === "create",
    });
  const off = button("off", Power, () => onAsk("off"), { disabled: !!busy });
  const trouble = notice && (
    <div className="live-link-notice" role="status" data-calm={notice.calm || view.waits || undefined}>
      {notice.calm ? (
        <CircleCheck aria-hidden="true" />
      ) : view.waits ? (
        <Clock3 aria-hidden="true" />
      ) : (
        <CircleAlert aria-hidden="true" />
      )}
      <div>
        {notice.title && <strong>{say(notice.title)}</strong>}
        <p>{say(notice.text)}</p>
        {notice.retry && (
          <button type="button" className="live-link-again" disabled={!!busy} onClick={onAgain}>
            {say("tryAgain")}
            {busy === "look" && spinner}
          </button>
        )}
      </div>
    </div>
  );
  return (
    <div className="live-link" onPointerDown={armed.onPointerDown}>
      {face === "loading" ? (
        <p className="live-link-loading" role="status">
          {spinner}
          {say("loading")}
        </p>
      ) : face === "signIn" ? (
        status(LogIn, "signIn", "signInSays")
      ) : face === "barred" ? (
        linksOn ? (
          status(Lock, "barred", "barredSays")
        ) : (
          status(Lock, "linksOff", "linksOffSays")
        )
      ) : face === "closed" ? (
        <>
          {status(Lock, "closed", linksOn ? "closedSays" : "closedLinks")}
          <div className="live-link-pair">{off}</div>
        </>
      ) : face === "off" ? (
        <>
          {status(Power, "isOff", "isOffSays")}
          {trouble}
          {make("makeNew")}
        </>
      ) : face === "new" ? (
        <>
          <ul className="live-link-facts">
            <li>
              <RefreshCw aria-hidden="true" />
              {say("factNew")}
            </li>
            <li>
              <Eye aria-hidden="true" />
              {say("factWho")}
            </li>
            <li>
              <Power aria-hidden="true" />
              {say("factOff")}
            </li>
          </ul>
          {trouble}
          {make("make")}
        </>
      ) : (
        <>
          {status(Link2, "isOn", "isOnSays", true)}
          {trouble}
          {button("sendWhatsApp", WhatsAppGlyph, () => onSend("whatsapp", false), {
            primary: true,
            busy: busy === "whatsapp",
          })}
          <div className="live-link-pair">
            {button(copied ? "copied" : "copy", copied ? Check : Copy, () => onSend("copy", false), {
              busy: busy === "copy",
            })}
            {canShare &&
              button("others", Share2, () => onSend("others", false), { busy: busy === "others" })}
          </div>
          {manual && (
            <input
              className="live-link-address"
              dir="ltr"
              readOnly
              aria-label={say("copy")}
              value={manual}
              onFocus={(event) => event.target.select()}
            />
          )}
          <label className="settings-switch">
            <span>
              {say("notes")}
              <small>{say(view.notes ? "notesOn" : "notesOff")}</small>
            </span>
            {busy === "notes_off" && spinner}
            <input
              type="checkbox"
              role="switch"
              className="workspace-switch"
              checked={view.notes}
              disabled={!!busy || (!view.notes && !view.can)}
              onChange={() => (view.notes ? onHideNotes() : onAsk("notes_on"))}
            />
          </label>
          <div className="live-link-pair">
            {button("renew", RotateCw, () => onAsk("renew"))}
            {off}
          </div>
        </>
      )}
    </div>
  );
}
