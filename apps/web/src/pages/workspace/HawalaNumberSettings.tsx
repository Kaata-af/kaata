import { ArrowDownLeft, ArrowUpRight, Settings2 } from "lucide-react";
import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useToast } from "../../components/Toast";
import { useI18n } from "../../lib/i18n";
import {
  HAWALA_PREFIX_MAX,
  hawalaCopy,
  hawalaPartner,
  hawalaPrefix,
  isUsualNumbering,
  nextHawalaNumber,
  sameHawalaCount,
  usualHawalaNumbering,
  type HawalaNumbering,
  type HawalaRecord,
  type HawalaToNumber,
} from "../../lib/mobile-domain";
import { WebApiError } from "../../lib/web-auth";
import { saveWebHawalaNumbering, type WebLedger } from "../../lib/web-ledger";
import { workspaceCopy } from "./copy";
import { HawalaCalendarChoice } from "./HawalaDateField";
import { useHawalaRows } from "./useHawalaRows";
import { Icon } from "./WorkspaceUI";
import "./HawalaDialog.css";
import "./HawalaNumberSettings.css";

export const hawalaNumberCopy = {
  en: {
    title: "Hawala numbers",
    intro: "Kaata suggests the next number. You can always type another one.",
    usual: "Usual numbers",
    own: "My own system",
    usualHint: "Sent and received hawalas are counted separately, each from its highest number.",
    count: "How to count",
    direction: "Sent and received separately",
    directionHint: "Each has its own 1, 2, 3.",
    book: "All hawalas together",
    bookHint: "Sent and received take their numbers from one list.",
    partner: "Each partner separately",
    partnerHint:
      "A partner is the saved account that pays out or sends the hawala. Two partners can have the same number.",
    letters: "Letters in front",
    lettersInvalid: "Use letters, digits and - / . only, beginning with a letter or a digit.",
    lettersPartner:
      "To give a partner letters, type them once in a hawala. After HRT-12, Kaata goes on with HRT-13.",
    restart: "Start again from 1",
    never: "Never",
    year: "Every year",
    month: "Every month",
    digits: "Zeros in front",
    next: "Next numbers",
    noPartners: "Your first hawala with each partner gets number 1.",
    paper:
      "Coming from a paper book? Type its next number in your next hawala, and Kaata goes on from there.",
    saved: "Hawala numbers saved.",
    stale: "Someone changed the hawala numbers. Check them before you save.",
    failed: "The hawala numbers could not be saved. Check your connection and try again.",
    nextWith: (name: string) => `Next number with ${name}`,
    choose: {
      sent: "Choose the recipient’s saved account to go on with its numbers.",
      received: "Choose the sender’s saved account to go on with its numbers.",
    },
    usedWith: "That number is already used with this account. Choose another number.",
    use: (number: string) => `Use ${number}`,
  },
  fa: {
    title: "نمبرهای حواله",
    intro: "کاتا نمبر بعدی را پیشنهاد می‌کند. همیشه می‌توانید نمبر دیگری بنویسید.",
    usual: "نمبرهای معمولی",
    own: "سیستم خودم",
    usualHint: "حواله‌های ارسالی و دریافتی جداگانه شمرده می‌شوند، هر کدام از بزرگ‌ترین نمبر خود.",
    count: "روش شمارش",
    direction: "ارسالی و دریافتی جداگانه",
    directionHint: "هر کدام ۱، ۲، ۳ خود را دارد.",
    book: "همهٔ حواله‌ها با هم",
    bookHint: "ارسالی و دریافتی از یک لیست نمبر می‌گیرند.",
    partner: "هر حساب جداگانه",
    partnerHint:
      "منظور حساب ثبت‌شدهٔ کسی است که حواله را می‌پردازد یا می‌فرستد. دو حساب می‌توانند نمبر یکسان داشته باشند.",
    letters: "حروف پیش از نمبر",
    lettersInvalid: "فقط حرف، رقم و - / . بنویسید و با حرف یا رقم شروع کنید.",
    lettersPartner:
      "اگر برای یک حساب حروف می‌خواهید، یک بار آن را در حواله بنویسید. بعد از HRT-12، کاتا با HRT-13 ادامه می‌دهد.",
    restart: "شروع دوباره از ۱",
    never: "هیچ‌وقت",
    year: "هر سال",
    month: "هر ماه",
    digits: "صفر پیش از نمبر",
    next: "نمبرهای بعدی",
    noPartners: "نخستین حواله با هر حساب نمبر ۱ می‌گیرد.",
    paper:
      "از کتابچهٔ کاغذی می‌آیید؟ نمبر بعدی آن را در حوالهٔ بعدی بنویسید تا کاتا از همان‌جا ادامه دهد.",
    saved: "نمبرهای حواله ثبت شد.",
    stale: "کسی نمبرهای حواله را تغییر داده است. پیش از ثبت، آنها را ببینید.",
    failed: "نمبرهای حواله ثبت نشد. انترنت را بررسی کنید و دوباره کوشش کنید.",
    nextWith: (name: string) => `نمبر بعدی با ${name}`,
    choose: {
      sent: "حساب ثبت‌شدهٔ گیرنده را انتخاب کنید تا نمبرهای آن ادامه یابد.",
      received: "حساب ثبت‌شدهٔ فرستنده را انتخاب کنید تا نمبرهای آن ادامه یابد.",
    },
    usedWith: "این نمبر قبلاً با همین حساب ثبت شده است. نمبر دیگری انتخاب کنید.",
    use: (number: string) => `نمبر ${number} را بگیر`,
  },
  ps: {
    title: "د حوالې شمېرې",
    intro: "کاټه راتلونکې شمېره وړاندیز کوي. تاسو تل بله شمېره لیکلی شئ.",
    usual: "عادي شمېرې",
    own: "زما خپل سیستم",
    usualHint:
      "لېږل شوې او ترلاسه شوې حوالې جلا شمېرل کېږي، هره یوه له خپلې تر ټولو لویې شمېرې وروسته.",
    count: "د شمېرلو طریقه",
    direction: "لېږل شوې او ترلاسه شوې جلا",
    directionHint: "هره یوه خپلې ۱، ۲، ۳ لري.",
    book: "ټولې حوالې یو ځای",
    bookHint: "لېږل شوې او ترلاسه شوې له یوه لېست څخه شمېرې اخلي.",
    partner: "هر حساب جلا",
    partnerHint:
      "موخه د هغه چا ثبت شوی حساب دی چې حواله ورکوي یا یې لېږي. دوه حسابونه یو شان شمېره لرلی شي.",
    letters: "د شمېرې مخکې توري",
    lettersInvalid: "یوازې توري، رقمونه او - / . ولیکئ او په توري یا رقم یې پیل کړئ.",
    lettersPartner:
      "که د یوه حساب لپاره توري غواړئ، یو ځل یې په حواله کې ولیکئ. له HRT-12 وروسته کاټه HRT-13 لیکي.",
    restart: "بیا له ۱ څخه پیل",
    never: "هېڅکله",
    year: "هر کال",
    month: "هره میاشت",
    digits: "د شمېرې مخکې صفرونه",
    next: "راتلونکې شمېرې",
    noPartners: "له هر حساب سره لومړۍ حواله ۱ شمېره اخلي.",
    paper:
      "له کاغذي کتابچې راځئ؟ د هغې راتلونکې شمېره په بله حواله کې ولیکئ، کاټه به له هماغه ځایه دوام ورکړي.",
    saved: "د حوالې شمېرې خوندي شوې.",
    stale: "چا د حوالې شمېرې بدلې کړې دي. له خوندي کولو مخکې یې وګورئ.",
    failed: "د حوالې شمېرې خوندي نه شوې. انټرنېټ وګورئ او بیا هڅه وکړئ.",
    nextWith: (name: string) => `له ${name} سره راتلونکې شمېره`,
    choose: {
      sent: "د اخیستونکي ثبت شوی حساب وټاکئ چې شمېرې یې دوام ومومي.",
      received: "د لېږونکي ثبت شوی حساب وټاکئ چې شمېرې یې دوام ومومي.",
    },
    usedWith: "دا شمېره له همدې حساب سره کارول شوې ده. بله شمېره وټاکئ.",
    use: (number: string) => `${number} شمېره واخلئ`,
  },
};

const directions = ["sent", "received"] as const;
const lengths = [0, 2, 3, 4, 5].map((digits) => [digits, "1".padStart(digits, "0")] as const);
const PARTNERS_SHOWN = 4;

// What the next hawalas would be called, with the partners of the newest ones
// as examples when each partner has a count of their own.
function examples(rows: HawalaRecord[], rule: HawalaNumbering, ledger: WebLedger) {
  const now = Date.now();
  const anyone = { sender: {}, recipient: {}, occurred_at_ms: now };
  const found: (HawalaToNumber & { name: string })[] = [];
  if (rule.count !== "partner") {
    for (const direction of directions) found.push({ ...anyone, direction, name: "" });
  } else {
    for (const { direction, sender, recipient } of rows) {
      const hawala = { direction, sender, recipient, occurred_at_ms: now };
      const partner = ledger.people.find((p) => p.relationship_id === hawalaPartner(hawala));
      if (!partner || found.some((other) => sameHawalaCount(rule, other, hawala))) continue;
      found.push({ ...hawala, name: partner.name });
      if (found.length === PARTNERS_SHOWN) break;
    }
  }
  return found.map((hawala) => ({
    name: hawala.name,
    direction: hawala.direction,
    number: nextHawalaNumber(rows, rule, hawala),
  }));
}

function Choice<T extends string | number>({
  label,
  value,
  options,
  dir,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  dir?: "ltr";
  onChange: (value: T) => void;
}) {
  return (
    <div className="hawala-number-choice">
      <span>{label}</span>
      <div className="workspace-segments" role="group" aria-label={label} dir={dir}>
        {options.map(([option, text]) => (
          <button
            type="button"
            key={option}
            aria-pressed={option === value}
            onClick={() => onChange(option)}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

export function HawalaNumberSettings({
  ledger,
  rows,
  numbering,
  online,
  inline = false,
  onSaved,
  onStale,
  onDenied,
  onClose,
}: {
  ledger: WebLedger;
  // Newest first.
  rows: HawalaRecord[];
  numbering: HawalaNumbering;
  online: boolean;
  inline?: boolean;
  onSaved: (rule: HawalaNumbering) => void;
  // Asks for the rule that somebody else has saved in the meantime.
  onStale: () => void;
  onDenied: () => void;
  onClose?: () => void;
}) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const c = hawalaNumberCopy[lang];
  const id = useId();
  const toast = useToast();
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState(numbering);
  const [own, setOwn] = useState(!isUsualNumbering(numbering));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function start() {
    setDraft(numbering);
    setOwn(!isUsualNumbering(numbering));
  }
  if (draft.revision !== numbering.revision) start();
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => {
      request.current?.abort();
      node?.close();
    };
  }, []);

  const lettered = own && draft.count !== "partner";
  const invalid = lettered && directions.some((side) => hawalaPrefix(draft[side]) === null);
  // Whatever the form doesn't show is not saved either.
  const rule = useMemo((): HawalaNumbering => {
    const { revision, calendar } = draft;
    if (!own) return { ...usualHawalaNumbering, revision, calendar };
    const letters = (side: "sent" | "received") => (lettered && hawalaPrefix(draft[side])) || "";
    return { ...draft, sent: letters("sent"), received: letters("received") };
  }, [own, lettered, draft]);
  const dirty =
    invalid ||
    (["count", "restart", "digits", "sent", "received"] as const).some(
      (key) => rule[key] !== numbering[key],
    ) ||
    (rule.restart !== "never" && rule.calendar !== numbering.calendar);
  const next = useMemo(() => examples(rows, rule, ledger), [rows, rule, ledger]);
  function change(values: Partial<HawalaNumbering>) {
    setError("");
    setDraft((old) => ({ ...old, ...values }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!dirty || invalid || busy || !online || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const saved = await saveWebHawalaNumbering(ledger.vault_id, rule, controller.signal);
      if (controller.signal.aborted) return;
      toast.push(c.saved, "success");
      onSaved(saved);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof WebApiError && [401, 403, 410].includes(cause.status)) return onDenied();
      const stale = cause instanceof WebApiError && cause.status === 409;
      setError(stale ? c.stale : c.failed);
      if (stale) onStale();
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const form = (
    <form
      onSubmit={save}
      className={inline ? "settings-card hawala-settings-inline" : undefined}
      aria-labelledby={id + "-title"}
    >
      {!inline && (
        <div className="workspace-dialog-heading">
          <h2 id={id + "-title"}>{c.title}</h2>
          <button
            type="button"
            className="workspace-icon-button"
            disabled={busy}
            aria-label={t.close}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
      )}
      <div className="hawala-panel-content hawala-profile hawala-numbering">
        <fieldset disabled={busy}>
          <div className="hawala-form-section">
            <div>
              {inline && <h3 id={id + "-title"}>{c.title}</h3>}
              <small>{c.intro}</small>
            </div>
            <div className="workspace-segments" role="group" aria-label={c.title}>
              {[false, true].map((mine) => (
                <button
                  type="button"
                  key={String(mine)}
                  aria-pressed={own === mine}
                  onClick={() => {
                    setError("");
                    setOwn(mine);
                  }}
                >
                  {mine ? c.own : c.usual}
                </button>
              ))}
            </div>
            {!own && <small>{c.usualHint}</small>}
          </div>
          {own && (
            <div className="hawala-form-section">
              <div className="hawala-number-choice">
                <span id={id + "-count"}>{c.count}</span>
                <div
                  className="workspace-choices"
                  role="radiogroup"
                  aria-labelledby={id + "-count"}
                >
                  {(["direction", "book", "partner"] as const).map((count) => (
                    <label key={count}>
                      <input
                        type="radio"
                        name={id + "-count"}
                        checked={draft.count === count}
                        onChange={() => change({ count })}
                      />
                      <span>
                        {c[count]}
                        <small>{c[`${count}Hint`]}</small>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
              {lettered ? (
                <div className="hawala-number-choice" role="group" aria-label={c.letters}>
                  <span>
                    {c.letters} · <small>{t.optional}</small>
                  </span>
                  <div className="hawala-number-letters">
                    {directions.map((direction) => (
                      <label key={direction}>
                        <small>{t[direction]}</small>
                        <input
                          type="text"
                          dir="auto"
                          autoComplete="off"
                          maxLength={HAWALA_PREFIX_MAX}
                          placeholder={direction === "sent" ? "KBL-" : ""}
                          value={draft[direction]}
                          aria-invalid={hawalaPrefix(draft[direction]) === null}
                          aria-describedby={invalid ? id + "-letters" : undefined}
                          onChange={(event) => change({ [direction]: event.target.value })}
                        />
                      </label>
                    ))}
                  </div>
                  {invalid && (
                    <small id={id + "-letters"} className="hawala-fee-error" role="alert">
                      {c.lettersInvalid}
                    </small>
                  )}
                </div>
              ) : (
                <small>{c.lettersPartner}</small>
              )}
              <Choice
                label={c.restart}
                value={draft.restart}
                options={(["never", "year", "month"] as const).map((key) => [key, c[key]])}
                onChange={(restart) => change({ restart })}
              />
              {draft.restart !== "never" && (
                <HawalaCalendarChoice
                  value={draft.calendar}
                  onChange={(calendar) => change({ calendar })}
                />
              )}
              <Choice
                dir="ltr"
                label={c.digits}
                value={draft.digits}
                options={lengths}
                onChange={(digits) => change({ digits })}
              />
            </div>
          )}
        </fieldset>
        <div className="hawala-sample">
          <h3>{c.next}</h3>
          {!invalid && (
            <ul className="hawala-number-next" aria-live="polite">
              {next.map(({ name, direction, number }) => (
                <li key={name + direction}>
                  <span className={direction}>
                    {direction === "sent" ? (
                      <ArrowUpRight aria-hidden="true" />
                    ) : (
                      <ArrowDownLeft aria-hidden="true" />
                    )}
                    <span>
                      {name ? <bdi>{name}</bdi> : t[direction]}
                      {name && <small>{t[direction]}</small>}
                    </span>
                  </span>
                  <strong>
                    <bdi>{number || "—"}</bdi>
                  </strong>
                </li>
              ))}
            </ul>
          )}
          {!invalid && !next.length && <small>{c.noPartners}</small>}
          <small>{c.paper}</small>
        </div>
      </div>
      <div className="hawala-panel-end">
        {error && (
          <p className="workspace-form-error" role="alert">
            {error}
          </p>
        )}
        <div className={inline ? "settings-card-footer" : "workspace-dialog-footer"}>
          <button
            type="button"
            className="workspace-button"
            disabled={busy || (inline && !dirty)}
            onClick={
              inline
                ? () => {
                    setError("");
                    start();
                  }
                : onClose
            }
          >
            {t.cancel}
          </button>
          <button
            type="submit"
            className="workspace-button primary"
            disabled={busy || !online || !dirty || invalid}
          >
            {t.save}
          </button>
        </div>
      </div>
    </form>
  );
  if (inline) return form;
  return (
    <dialog
      ref={dialog}
      aria-labelledby={id + "-title"}
      className="workspace-dialog hawala-dialog hawala-settings-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose?.();
      }}
    >
      {form}
    </dialog>
  );
}

// The numbers stand above the slip settings, because the whole kaata shares
// them. Both appear together, so nothing moves away under a finger.
export function HawalaSettingsCards({
  ledger,
  online,
  refreshVersion,
  onDenied,
  ready,
  children,
}: {
  ledger: WebLedger;
  online: boolean;
  refreshVersion: number;
  onDenied: () => void;
  // Whether the slip settings below are loaded.
  ready: boolean;
  children: ReactNode;
}) {
  const { lang } = useI18n();
  const journal = useHawalaRows(ledger, online, refreshVersion, onDenied);
  if (online && (!ready || (!journal.rows && !journal.error)))
    return (
      <div className="workspace-loading" role="status">
        <span className="workspace-spinner" />
        {workspaceCopy[lang].loading}
      </div>
    );
  return (
    <div className="settings-card-stack">
      {journal.rows && journal.managesNumbers && (
        <HawalaNumberSettings
          inline
          ledger={ledger}
          rows={journal.rows}
          numbering={journal.numbering}
          online={online}
          onSaved={journal.acceptNumbering}
          onStale={journal.reload}
          onDenied={onDenied}
        />
      )}
      {children}
    </div>
  );
}

// The number in a new hawala, with its rule one tap away.
export function HawalaNumberField({
  value,
  wide,
  hint,
  used,
  next,
  onChange,
  onSettings,
}: {
  value: string;
  // Long numbers and hints get a line of their own on a phone.
  wide: boolean;
  hint: string;
  used: string;
  next: string;
  onChange: (number: string) => void;
  onSettings?: () => void;
}) {
  const { lang } = useI18n();
  const c = hawalaNumberCopy[lang];
  const id = useId();
  return (
    <>
      <div className="hawala-number" data-wide={wide || undefined}>
        <label>
          {hawalaCopy[lang].number}
          <input
            type="text"
            data-latin-digits
            required
            dir="ltr"
            autoComplete="off"
            maxLength={32}
            value={value}
            aria-invalid={!!used}
            aria-describedby={used || hint ? id : undefined}
            onChange={(event) => onChange(event.target.value)}
          />
        </label>
        {onSettings && (
          <button
            type="button"
            className="hawala-number-settings"
            title={c.title}
            aria-label={c.title}
            aria-haspopup="dialog"
            onClick={onSettings}
          >
            <Settings2 aria-hidden="true" />
          </button>
        )}
      </div>
      {(used || hint) && (
        <small
          id={id}
          className={"hawala-number-hint" + (used ? " hawala-fee-error" : "")}
          role={used ? "alert" : undefined}
        >
          {used || hint}
          {used && next && (
            <button type="button" onClick={() => onChange(next)}>
              {c.use(next)}
            </button>
          )}
        </small>
      )}
    </>
  );
}
