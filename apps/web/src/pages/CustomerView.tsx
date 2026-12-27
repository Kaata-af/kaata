import {
  Fragment,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { flushSync } from "react-dom";
import { Link, useParams } from "react-router-dom";
import { BACKEND_URL } from "../env";
import { useI18n } from "../lib/i18n";
import { isRtlLanguage, languageForLocale, type Lang } from "../lib/language";
import { CURRENCIES } from "../lib/mobile-domain";
import { currencyKey, openBill, playBill, swipeBill, turnBill } from "./bill-motion.js";
import { BillAttachments, BillToken } from "./BillAttachments";
import {
  billCurrencyLabel,
  isMultiCurrencyBill,
  isSharedDescription,
  parseSharedLedger,
  sharedEntryRecordedAt,
  type CurrencyStatement,
  type SharedEntry,
  type SharedHistoryGroup,
  type SharedLedger,
} from "../lib/shared-ledger";
import {
  billAmountWide,
  formatBillDate as fmtDate,
  formatBillAmount as fmtAmount,
  formatBillMinorAmount,
  resolveBillCalendar,
  resolveQamariOffset,
  type BillCalendar,
} from "../lib/customer-dates";
import "./CustomerView.css";

// /v/:token is the bill a customer opens from a WhatsApp link. The web app also
// shows this bill before it is sent (pages/workspace/WebBillShare.tsx).
//
// In production kaata.af answers these links from the Go backend
// (apps/backend/internal/shared/templates.go), so that WhatsApp can show the
// customer's name and balance on the link. This page opens when that server
// can't be reached. The two are one design: CustomerView.css here and bill.css
// there hold the same text, and so do bill-motion.js and bill.js. Both pages
// write the same class names. A change to one belongs in the other.
//
// From the top: who the bill is from and its date, the statement, then the
// tallies. A bill in several currencies has a strip that names them all with
// what is left in each, and shows one of them at a time. The shop is the
// letterhead and the balance is the largest thing on the page, so the two names
// never compete.

type Phase =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "failed" }
  | { kind: "ready"; data: SharedLedger };

// Content language follows the SHOPKEEPER's locale (carried in the snapshot),
// not the viewer's browser — the message they're reading was composed in it.
const LABELS = {
  en: {
    owe: "owes",
    credit: "is owed",
    settled: "is settled",
    clearTitle: "All settled",
    clearBody: "nothing owed.",
    currencies: "Currencies",
    tx: "Transactions",
    empty: "No transactions yet.",
    error: "This shared ledger doesn’t exist.",
    loadError: "Couldn’t load this ledger.",
    retry: "Try again",
    save: "Save as PDF",
    debt: "I gave",
    payment: "I received",
    totalGiven: "Total given",
    totalReceived: "Total received",
    givenCount: "{n} given",
    receivedCount: "{n} received",
    totalsPeriod: "Totals are for this period.",
    totalsIncluded: "Totals cover the tallies included in this bill.",
    home: "Go to kaata.af",
    tag: "Powered by",
    wordmark: "kaata.",
    getApp: "Download Kaata",
    more: "more",
    // The settled count lives HERE and only here (operator decision
    // 2026-07-27: the statement-card trust line came off entirely).
    settledShow: "View settled history ({n})",
    settledHide: "Hide settled history",
    settledOn: "Settled · {date}",
    // Bills are permanent (paper rule 2026-08-07): the issue date is
    // load-bearing — an old link must read as a dated bill, never as the
    // current balance.
    billDated: "Bill dated {date}",
    preLink: "Before this shared account",
    closedShared: "Earlier shared account",
    historyBalance: "Historical balance",
    historyNote:
      "Historical records only. These amounts are already carried by an opening tally and do not change the current balance.",
  },
  fa: {
    owe: "قرضدار است",
    credit: "طلبکار است",
    settled: "تصفیه شده",
    clearTitle: "حساب صاف است",
    clearBody: "چیزی باقی نمانده.",
    currencies: "واحدهای پول",
    tx: "معاملات",
    empty: "هنوز معامله‌ای نیست.",
    error: "این کاتای مشترک وجود ندارد.",
    loadError: "بارگذاری ناموفق بود",
    retry: "دوباره کوشش کنید",
    save: "ذخیرهٔ PDF",
    // Matee's wording (2026-12-27): what the shop gave is its "طلب".
    debt: "طلب",
    payment: "گرفتم",
    totalGiven: "مجموع طلب",
    totalReceived: "مجموع گرفتم",
    givenCount: "{n} بار طلب",
    receivedCount: "{n} بار گرفتم",
    totalsPeriod: "مجموع‌ها مربوط به همین دوره است.",
    totalsIncluded: "مجموع‌ها بر اساس معاملات درج‌شده در این بل است.",
    home: "رفتن به kaata.af",
    // Deliberately English for Dari too — the translated "قدرت‌گرفته از"
    // reads clunky (operator decision 2026-07-27); the brand line stays
    // "Powered by kaata." in both languages.
    tag: "Powered by",
    wordmark: "kaata.",
    getApp: "دانلود کاتا",
    more: "بیشتر",
    settledShow: "دیدن سابقهٔ تصفیه‌شده ({n})",
    settledHide: "پنهان کردن سابقهٔ تصفیه‌شده",
    settledOn: "تصفیه شد · {date}",
    billDated: "بل مورخ {date}",
    preLink: "پیش از این حساب مشترک",
    closedShared: "حساب مشترک پیشین",
    historyBalance: "باقی‌ماندهٔ تاریخی",
    historyNote:
      "این بخش فقط برای حفظ سابقه است. مبلغ‌ها در ثبت آغازین انتقال یافته‌اند و باقی‌ماندهٔ فعلی را تغییر نمی‌دهند.",
  },
  ps: {
    owe: "پوروړی دی",
    credit: "طلبکار دی",
    settled: "حساب یې تصفیه شوی",
    clearTitle: "حساب تصفیه دی",
    clearBody: "څه پاتې نه دي.",
    currencies: "اسعار",
    tx: "راکړې ورکړې",
    empty: "تر اوسه راکړه ورکړه نشته.",
    error: "دا شریکه کاټه نشته.",
    loadError: "کاټه پورته نه شوه.",
    retry: "بیا هڅه وکړئ",
    save: "د PDF په بڼه خوندي کړئ",
    debt: "ورکړل",
    payment: "ترلاسه کړل",
    totalGiven: "ټول ورکړل شوي",
    totalReceived: "ټول ترلاسه شوي",
    givenCount: "{n} ځله ورکړل شوي",
    receivedCount: "{n} ځله ترلاسه شوي",
    totalsPeriod: "ټولیزې شمېرې د همدې دورې دي.",
    totalsIncluded: "ټولیزې شمېرې د همدې بل د راکړو ورکړو پر بنسټ دي.",
    home: "kaata.af ته لاړ شئ",
    tag: "Powered by",
    wordmark: "kaata.",
    getApp: "کاټه ښکته کړئ",
    more: "نور",
    settledShow: "تصفیه شوې مخینه وګورئ ({n})",
    settledHide: "تصفیه شوې مخینه پټه کړئ",
    settledOn: "تصفیه شو · {date}",
    billDated: "د {date} نېټې بل",
    preLink: "تر دې ګډ حساب مخکې",
    closedShared: "پخوانی ګډ حساب",
    historyBalance: "د مخینې پاتې حساب",
    historyNote:
      "یوازې د مخینې لپاره دي. دا مبلغونه د پیل په راکړه ورکړه کې لېږدول شوي او اوسنی پاتې حساب نه بدلوي.",
  },
} as const;

function pickLabels(locale: string) {
  return LABELS[languageForLocale(locale) ?? "en"];
}

/** How a bill writes its words, dates and numbers. Frozen with the bill: the
 *  calendar says which months there are, the language how they are written. */
type Shown = {
  lang: Lang;
  calendar: BillCalendar;
  qamariOffset: number;
  L: ReturnType<typeof pickLabels>;
};

const line = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

// The arrow says which side a tally is on: up for what the shop gave, down for
// what it received. There are no plus and minus signs on a bill.
type ArrowProps = { size?: number; weight?: string };
function ArrowUp({ size = 16, weight = "2.2" }: ArrowProps) {
  return (
    <svg {...line} width={size} height={size} strokeWidth={weight}>
      <path d="M12 19V7m-6 6 6-6 6 6" />
    </svg>
  );
}
function ArrowDown({ size = 16, weight = "2.2" }: ArrowProps) {
  return (
    <svg {...line} width={size} height={size} strokeWidth={weight}>
      <path d="M12 5v12m6-6-6 6-6-6" />
    </svg>
  );
}

/** CustomerView.css picks the size of an amount from how many digits wide it is. */
const wide = (digits: number) => ({ "--wide": digits }) as CSSProperties;

// A note is cut to one line. Whether it is cut depends on the width of the page
// and on the font, and both can change after a row is drawn: the font arrives
// late on a slow connection, and a phone gets turned. A phone's address bar
// changes only the height, all through a scroll, and that cuts no note.
const noteChecks = new Set<() => void>();
const checkNotes = () => noteChecks.forEach((run) => run());
let watchingNotes = false;
function watchNotes(check: () => void) {
  noteChecks.add(check);
  if (!watchingNotes) {
    watchingNotes = true;
    let width = window.innerWidth;
    window.addEventListener("resize", () => {
      if (window.innerWidth === width) return;
      width = window.innerWidth;
      checkNotes();
    });
    document.fonts?.addEventListener?.("loadingdone", checkNotes);
  }
  return () => {
    noteChecks.delete(check);
  };
}

// A photo or a voice note stands below its tally, outside the part that opens
// a note, so playing one never toggles it.
function Row({ fresh, ...props }: ComponentProps<typeof EntryRow>) {
  const token = useContext(BillToken);
  const files = props.e.attachments;
  if (!token || !files?.length) return <EntryRow {...props} fresh={fresh} />;
  return (
    <div className="filed" data-new={fresh ? "" : undefined}>
      <EntryRow {...props} />
      <BillAttachments token={token} files={files} lang={props.shown.lang} />
    </div>
  );
}

// A note that doesn't fit its line ends in "more", and the whole row then opens
// and closes it. Which side the tally is on is said by the arrow alone, and by
// its label to a screen reader.
function EntryRow({
  e,
  currency,
  shown,
  historicalBalance,
  fresh,
}: {
  e: SharedEntry;
  currency: string;
  shown: Shown;
  /** An earlier account's own balance after this tally. */
  historicalBalance?: number;
  /** It came in when settled history was opened. */
  fresh?: boolean;
}) {
  const { L, lang } = shown;
  const side = e.type === "payment" ? "recv" : "gave";
  const note = useRef<HTMLParagraphElement>(null);
  const [clipped, setClipped] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = note.current;
    // An open note is whole, so it says nothing about its one closed line.
    if (!el || open) return;
    const measure = () => setClipped(el.scrollWidth > el.clientWidth + 1);
    measure();
    return watchNotes(measure);
  }, [e.note, open]);
  const toggle = () => setOpen((value) => !value);
  return (
    <div
      className="row"
      data-new={fresh ? "" : undefined}
      role={clipped ? "button" : undefined}
      aria-expanded={clipped ? open : undefined}
      tabIndex={clipped ? 0 : undefined}
      onClick={clipped ? toggle : undefined}
      onKeyDown={
        clipped
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                toggle();
              }
            }
          : undefined
      }
    >
      <div className={"ic " + side} role="img" aria-label={side === "gave" ? L.debt : L.payment}>
        {side === "gave" ? <ArrowUp /> : <ArrowDown />}
      </div>
      <div className="rmid">
        <div className="rtop">
          <div className={"ramtrow " + side}>
            <span className="ramt">{fmtAmount(e.amount, lang)}</span>
            <span className="rcur">{currency}</span>
          </div>
          <span className="rwhen">{fmtDate(e.date, lang, shown.calendar, shown.qamariOffset)}</span>
        </div>
        {isSharedDescription(e.description) && e.description.trim() ? (
          <p className="rdescription" dir="auto">
            {e.description}
          </p>
        ) : null}
        {e.note ? (
          <div className="rnoterow">
            <p ref={note} className="rnote">
              {e.note}
            </p>
            {clipped ? <span className="rmore">{L.more}</span> : null}
          </div>
        ) : null}
        {historicalBalance != null ? (
          <p className="rbal">
            {L.historyBalance}:{" "}
            <bdi dir="ltr">
              {(historicalBalance < 0 ? "-" : "") +
                fmtAmount(historicalBalance, lang) +
                " " +
                currency}
            </bdi>
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The line an account was settled at. */
function SettledLine({ date, shown, fresh }: { date: number; shown: Shown; fresh?: boolean }) {
  return (
    <div className="chline" data-new={fresh ? "" : undefined}>
      <span className="chrule" />
      <span className="chtext">
        {shown.L.settledOn.replace(
          "{date}",
          fmtDate(date, shown.lang, shown.calendar, shown.qamariOffset),
        )}
      </span>
      <span className="chrule" />
    </div>
  );
}

export function CustomerView() {
  const { token } = useParams<{ token: string }>();
  return <CustomerBill key={token} token={token} />;
}

function CustomerBill({ token }: { token?: string }) {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  // iOS Safari only fires :active on an element if some ancestor has a touch
  // listener; this empty one lets every row show its tap-darken on iOS (Android
  // applies :active on tap regardless). Harmless on desktop.
  useEffect(() => {
    const noop = () => {};
    document.addEventListener("touchstart", noop, { passive: true });
    return () => document.removeEventListener("touchstart", noop);
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!token) {
      setPhase({ kind: "missing" });
      return;
    }
    (async () => {
      let next: Phase;
      try {
        const res = await fetch(`${BACKEND_URL}/v1/shared/${encodeURIComponent(token)}`);
        if (res.ok) {
          const data = parseSharedLedger(await res.json());
          next = data ? { kind: "ready", data } : { kind: "missing" };
        } else {
          // A link that was never made is missing for good. A server that is
          // down or busy may answer the next time.
          const busy = res.status >= 500 || res.status === 408 || res.status === 429;
          next = { kind: busy ? "failed" : "missing" };
        }
      } catch {
        // A weak connection is the usual reason a bill doesn't load.
        next = { kind: "failed" };
      }
      if (!cancelled) setPhase(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [token, attempt]);

  return (
    <main className="min-h-screen">
      <div className="mx-auto w-full max-w-[520px] px-5 pb-12 pt-7 min-[600px]:pt-14 print:max-w-none print:p-0">
        {phase.kind === "ready" ? (
          <Ledger data={phase.data} token={token} standalone />
        ) : phase.kind === "loading" ? (
          <LedgerSkeleton />
        ) : (
          <LedgerError
            missing={phase.kind === "missing"}
            retry={() => {
              setPhase({ kind: "loading" });
              setAttempt((count) => count + 1);
            }}
          />
        )}
      </div>
    </main>
  );
}

function billMinorAmount(amount: number): bigint | null {
  const minor = typeof amount === "number" ? amount * 100 : NaN;
  const rounded = Math.round(minor);
  return Math.abs(minor) <= Number.MAX_SAFE_INTEGER && Math.abs(minor - rounded) < 0.000001
    ? BigInt(rounded)
    : null;
}

function billTallies(entries: SharedEntry[]) {
  const given = { amount: 0n, count: 0 };
  const received = { amount: 0n, count: 0 };
  for (const entry of entries) {
    const minor = billMinorAmount(entry.amount);
    if (minor === null || entry.amount < 0 || (entry.type !== "debt" && entry.type !== "payment")) {
      return null;
    }
    const direction = entry.type === "debt" ? given : received;
    direction.amount += minor;
    direction.count++;
  }
  return { given, received, net: given.amount - received.amount };
}

/** A tally with its place in the bill, which stays its key however the list is ordered. */
type Recorded = { entry: SharedEntry; key: string; at: number };

type Item =
  | { kind: "entry"; key: string; entry: SharedEntry; settled: boolean }
  | { kind: "marker"; key: string; date: number };

const symbols = new Map(CURRENCIES.map(({ code, symbol }) => [code, symbol]));
/** The short sign people know their money by. Metals go by their element. */
function badgeSymbol(code: string | undefined) {
  if (code === "AUM") return "Au";
  if (code === "AGM") return "Ag";
  return (code && symbols.get(code)) || code || "";
}

/** One currency of a bill, read once: what is left, both totals and the tallies. */
function readStatement(
  statement: CurrencyStatement,
  history: readonly SharedHistoryGroup[] | null | undefined,
  key: string,
) {
  // Settled-chapter collapse: the customer sees the CURRENT account; ruled-off
  // history sits behind one quiet row — mirroring the app's person screen.
  // COHERENCE RULE (parity with mobile): the collapse only engages while the
  // current chapter's sum exactly explains the balance — otherwise the view
  // falls open rather than hide entries that account for the number shown.
  // Legacy senders capped their snapshots at 100 entries. Such older partial
  // histories also fall open when they fail coherence. V2 sends complete sections.
  const boundary = statement.settled_boundary_ms || null;
  const all: Recorded[] = statement.entries.map((entry, index) => ({
    entry,
    key: "e" + index,
    at: sharedEntryRecordedAt(entry),
  }));
  const current = boundary == null ? all : all.filter(({ at }) => at > boundary);
  const settled = boundary == null ? [] : all.filter(({ at }) => at <= boundary);
  const currentEntries = current.map(({ entry }) => entry);
  // Keep the SSR transaction list's safe-prefix check for chapter visibility.
  const chapterSum = currentEntries.reduce((sum, e) => {
    const minor = typeof e.amount === "number" ? Math.round(e.amount * 100) : NaN;
    const next = sum + (e.type === "payment" ? -minor : minor);
    return Number.isSafeInteger(minor) && Number.isSafeInteger(next) ? next : NaN;
  }, 0);
  const { balance } = statement;
  const balanceMinor = typeof balance === "number" ? Math.round(balance * 100) : NaN;
  const coherent = Number.isSafeInteger(balanceMinor) && chapterSum === balanceMinor;
  // Gross totals can exceed a safe JS number while the frozen balance is small.
  const allTallies = statement.entries.length ? billTallies(statement.entries) : null;
  const frozenBalance = billMinorAmount(balance);
  const scopeToChapter = coherent && frozenBalance !== null && settled.length > 0;
  const tallies = allTallies && scopeToChapter ? billTallies(currentEntries) : allTallies;
  const totalsReconcile = tallies?.net === frozenBalance;
  return {
    key,
    currency: billCurrencyLabel(statement.currency_code, statement.currency),
    symbol: badgeSymbol(statement.currency_code),
    balance,
    direction:
      balance > 0 ? ("owe" as const) : balance < 0 ? ("credit" as const) : ("settled" as const),
    all,
    current,
    /** The collapse is offered only while it is coherent and hides something. */
    folds: coherent && settled.length > 0,
    coherent,
    boundary,
    // Every dated boundary, for the ruled-off lines of the opened history.
    // Older bills carry only the latest one.
    boundaries: statement.settled_boundaries?.length
      ? statement.settled_boundaries
      : boundary != null
        ? [boundary]
        : [],
    chapters: statement.settled_chapters ?? 0,
    tallies,
    /** Says which tallies the totals count, when that is not all of the account. */
    scope: !tallies
      ? null
      : !totalsReconcile
        ? ("totalsIncluded" as const)
        : scopeToChapter || history?.length
          ? ("totalsPeriod" as const)
          : null,
    history: history ?? [],
  };
}
type StatementView = ReturnType<typeof readStatement>;

/** The tallies on the page for one currency, with its settled history open or closed. */
function statementItems(view: StatementView, open: boolean): Item[] {
  const collapsed = view.coherent && !open;
  const shownRows = collapsed ? view.current : view.all;
  const entry = ({ entry, key, at }: Recorded): Item => ({
    kind: "entry",
    key,
    entry,
    settled: view.boundary != null && at <= view.boundary,
  });
  if (collapsed || view.boundaries.length === 0) return shownRows.map(entry);
  // Expanded history interleaves each dated ruled-off line at its
  // chronological position (entries arrive newest-first) — the visible
  // lines of a paper khata, not one continuous list. Adjacent markers
  // (concurrent double-settle artifact) collapse to one.
  const lines = [...view.boundaries].sort((a, b) => b - a);
  const items: Item[] = [];
  let next = 0;
  for (const row of [...shownRows].sort((a, b) => b.at - a.at)) {
    while (next < lines.length && lines[next] >= row.at) {
      if (items[items.length - 1]?.kind !== "marker") {
        items.push({ kind: "marker", key: "m" + lines[next], date: lines[next] });
      }
      next += 1;
    }
    items.push(entry(row));
  }
  return items;
}

/** The first letter of the shop's name, for the round mark beside it. */
function shopMark(shop: string) {
  for (const letter of shop) if (/[\p{L}\p{Nd}]/u.test(letter)) return letter.toUpperCase();
  return "";
}

export function Ledger({
  data,
  token,
  standalone = false,
}: {
  data: SharedLedger;
  token?: string;
  /** The bill is the whole page: it leads with a heading and can save itself as a PDF. */
  standalone?: boolean;
}) {
  const lang = languageForLocale(data.locale) ?? "en";
  const rtl = isRtlLanguage(lang);
  const L = pickLabels(data.locale);
  const shown: Shown = {
    lang,
    // Explicit snapshot value wins; absent (a bill cut before the calendar
    // setting shipped) falls back to the old language-derived rule.
    calendar: resolveBillCalendar(data.calendar, rtl),
    qamariOffset: resolveQamariOffset(data.qamari_offset),
    L,
  };
  const sectioned = isMultiCurrencyBill(data);
  const statements = useMemo(
    () =>
      isMultiCurrencyBill(data)
        ? data.currencies.map((statement, index) =>
            readStatement(
              statement,
              data.v === 3 ? statement.history : undefined,
              statement.currency_code ?? String(index),
            ),
          )
        : [readStatement(data, undefined, "0")],
    [data],
  );

  // Which currencies show their settled history. `fresh` is the one a tap just
  // opened: its tallies come in, and all the others stay still from then on.
  const [history, setHistory] = useState<{
    open: ReadonlySet<number>;
    fresh: number | null;
    still: boolean;
  }>({ open: new Set(), fresh: null, still: false });
  const toggle = (index: number) =>
    setHistory(({ open }) => {
      const next = new Set(open);
      const opening = !next.delete(index);
      if (opening) next.add(index);
      return { open: next, fresh: opening ? index : null, still: true };
    });
  // Settled history is drawn on demand, so print styles alone can't show it,
  // and a bill printed without it would be a partial account. Open all of it
  // before the page is taken, without anything moving.
  const count = statements.length;
  useEffect(() => {
    const before = () =>
      flushSync(() =>
        setHistory({
          open: new Set(Array.from({ length: count }, (_, index) => index)),
          fresh: null,
          still: true,
        }),
      );
    window.addEventListener("beforeprint", before);
    return () => window.removeEventListener("beforeprint", before);
  }, [count]);

  // One currency at a time, with a strip that names them all. Paper gets the
  // whole bill, so the styles bring back there what is hidden here.
  const id = useId();
  const bill = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState(0);
  const at = chosen < count ? chosen : 0;
  const many = count > 1;
  function choose(next: number) {
    if (next !== at && bill.current)
      turnBill(bill.current, () => {
        // A voice note must not go on where nobody can stop it.
        bill.current!.querySelectorAll("audio").forEach((audio) => audio.pause());
        flushSync(() => setChosen(next));
      });
  }
  const turn = useRef<(by: number) => void>(() => {});
  turn.current = (by) => choose((at + by + count) % count);
  useLayoutEffect(checkNotes, [at]);
  useLayoutEffect(() => openBill(bill.current!), [data]);
  useEffect(() => {
    if (!many) return;
    const stop = playBill(bill.current!, area.current!, () => turn.current(1));
    const release = swipeBill(area.current!, (by) => {
      stop();
      turn.current(by);
    });
    return () => {
      stop();
      release();
    };
  }, [many]);
  function step(event: KeyboardEvent<HTMLElement>) {
    const next = currencyKey(event.key, at, count, rtl);
    if (next < 0) return;
    event.preventDefault();
    choose(next);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  }

  // One settled currency is good news and says so. Beside other currencies a
  // settled one reads like the rest, so opposite balances never look cancelled.
  const confirmed = statements.length === 1 && statements[0].direction === "settled";
  const inView = statements[at];
  const shownCount =
    (inView.coherent && !history.open.has(at) ? inView.current.length : inView.all.length) +
    inView.history.reduce((earlier, group) => earlier + group.entries.length, 0);
  const mark = data.shop ? shopMark(data.shop) : "";
  const Shop = standalone ? "h1" : "p";

  return (
    <BillToken.Provider value={sectioned ? token : undefined}>
      <div className="bill" dir={rtl ? "rtl" : "ltr"} lang={lang} ref={bill}>
        {data.shop || data.generated_at > 0 ? (
          <div className="billhead">
            {mark ? (
              <div className="shopmark" aria-hidden="true">
                {mark}
              </div>
            ) : null}
            <div className="shopid">
              {data.shop ? <Shop className="shophead">{data.shop}</Shop> : null}
              {/* The bill's date. LOAD-BEARING under the paper rule (2026-08-07):
                  a link lives for good, so a two-year-old bill must read as
                  "bill dated X" and never as today's balance. Older snapshots
                  have no generated_at and show none. */}
              {data.generated_at > 0 ? (
                <div className="billdate">
                  {L.billDated.replace(
                    "{date}",
                    fmtDate(data.generated_at, lang, shown.calendar, shown.qamariOffset),
                  )}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {many ? (
          <div className="currencies" role="tablist" aria-label={L.currencies} onKeyDown={step}>
            {statements.map((view, index) => (
              <button
                key={view.key}
                type="button"
                className={"currency " + view.direction}
                role="tab"
                aria-selected={index === at}
                aria-controls={id + index}
                tabIndex={index === at ? 0 : -1}
                onClick={() => choose(index)}
              >
                <span className="tile" aria-hidden="true" />
                <span
                  className="badge"
                  aria-hidden="true"
                  data-long={Array.from(view.symbol).length > 2 ? "" : undefined}
                >
                  {view.symbol}
                </span>
                <bdi className="code">{view.currency}</bdi>
                <span className="left">
                  <span className="said">{L[view.direction]} </span>
                  {view.direction === "owe" ? (
                    <ArrowUp size={13} weight="2.6" />
                  ) : view.direction === "credit" ? (
                    <ArrowDown size={13} weight="2.6" />
                  ) : null}
                  <bdi dir="ltr">{fmtAmount(view.balance, lang)}</bdi>
                </span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="statements" ref={area}>
          {statements.map((view, index) => (
            <Statement
              key={view.key}
              id={many ? id + index : undefined}
              hidden={index !== at}
              view={view}
              person={data.person}
              confirmed={confirmed}
              shown={shown}
            />
          ))}
        </div>

        <div className="listhead">
          <h2 className="listtitle">
            <span>{L.tx}</span>
            {many ? <bdi className="listcur">{inView.currency}</bdi> : null}
            <span className="listcount">{shownCount ? fmtAmount(shownCount, lang) : null}</span>
          </h2>
          {/* Save as PDF is the browser's own print dialog. The web app has its
              own Print button beside the bill, so only the page shows this one. */}
          {standalone ? (
            <button type="button" className="dl on" onClick={() => window.print()}>
              <svg {...line} width="16" height="16" strokeWidth="2">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              {L.save}
            </button>
          ) : null}
        </div>

        <div className="groups">
          {statements.map((view, index) => (
            <Fragment key={view.key}>
              {many ? (
                <h3 className="sectionhead" data-currency="" hidden={index !== at}>
                  {view.currency}
                </h3>
              ) : null}
              <StatementRows
                hidden={index !== at}
                view={view}
                open={history.open.has(index)}
                fresh={history.fresh === index}
                still={history.still}
                onToggle={() => toggle(index)}
                shown={shown}
              />
              {view.history.map((group, order) => (
                <HistoricalLedger
                  key={order}
                  hidden={index !== at}
                  group={group}
                  currency={view.currency}
                  shown={shown}
                />
              ))}
            </Fragment>
          ))}
        </div>

        <div className="foot">
          {/* Keep the English brand line LTR so its trailing period stays intact. */}
          <div className="foottag" dir="ltr">
            {L.tag} <b>{L.wordmark}</b>
          </div>
          <Link
            to="/download?s=bill_share"
            reloadDocument
            rel="noreferrer"
            referrerPolicy="no-referrer"
          >
            {L.getApp}
          </Link>
        </div>
      </div>
    </BillToken.Provider>
  );
}

// What is left in one currency, then both sides of it. Rose adds to what the
// customer owes and green takes from it. What is left is the difference, so it
// wears a lighter shade of its side.
function Statement({
  id,
  hidden,
  view,
  person,
  confirmed,
  shown,
}: {
  /** Names the panel that a tile of the strip opens. */
  id?: string;
  hidden: boolean;
  view: StatementView;
  person: string;
  confirmed: boolean;
  shown: Shown;
}) {
  const { L, lang } = shown;
  const amount = fmtAmount(view.balance, lang);
  const balance = (
    <div className="balance">
      <bdi dir="ltr" className="figure">
        {amount}
      </bdi>
      <span className="cur unit">{view.currency}</span>
    </div>
  );
  const { tallies } = view;
  const given = tallies ? formatBillMinorAmount(tallies.given.amount, lang) : "";
  const received = tallies ? formatBillMinorAmount(tallies.received.amount, lang) : "";
  // Both totals take their size from the longer one, so the pair reads alike.
  // Two long ones don't fit side by side on a phone: nine digits is what fits
  // in half of the narrowest screen at a size that still reads.
  const longer = Math.max(billAmountWide(given), billAmountWide(received));
  return (
    <div
      className={"statement " + view.direction}
      data-currency={view.currency}
      id={id}
      role={id ? "tabpanel" : undefined}
      aria-label={id ? view.currency : undefined}
      hidden={hidden}
    >
      <div className="hero paper" style={wide(billAmountWide(amount))}>
        {confirmed ? (
          <>
            <div className="clearhead">
              <span className="clearic" aria-hidden="true">
                <svg {...line} width="14" height="14" strokeWidth="3">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </span>
              <div className="cleartitle">{L.clearTitle}</div>
            </div>
            <p className="clearsub">
              <b>{person}</b> — {L.clearBody}
            </p>
            {tallies ? balance : null}
          </>
        ) : (
          <>
            <p className="stmt">
              <span className="who">{person}</span> {L[view.direction]}
            </p>
            {balance}
            {tallies ? (
              <BalanceBar given={tallies.given.amount} received={tallies.received.amount} />
            ) : null}
          </>
        )}
      </div>
      {tallies ? (
        <dl className={longer > 9 ? "flowtotals stack" : "flowtotals"} style={wide(longer)}>
          <div className="flowtotal gave paper">
            <dt className="flowlabel">
              <ArrowUp size={14} />
              {L.totalGiven}
            </dt>
            <dd className="flowvalue">
              <bdi dir="ltr" className="flowamount figure">
                {given}
              </bdi>
              <bdi dir="ltr" className="flowcurrency unit">
                {view.currency}
              </bdi>
            </dd>
            <dd className="flowcount">
              {L.givenCount.replace("{n}", fmtAmount(tallies.given.count, lang))}
            </dd>
          </div>
          <div className="flowtotal recv paper">
            <dt className="flowlabel">
              <ArrowDown size={14} />
              {L.totalReceived}
            </dt>
            <dd className="flowvalue">
              <bdi dir="ltr" className="flowamount figure">
                {received}
              </bdi>
              <bdi dir="ltr" className="flowcurrency unit">
                {view.currency}
              </bdi>
            </dd>
            <dd className="flowcount">
              {L.receivedCount.replace("{n}", fmtAmount(tallies.received.count, lang))}
            </dd>
          </div>
        </dl>
      ) : null}
      {view.scope ? <p className="flowscope">{L[view.scope]}</p> : null}
    </div>
  );
}

/** How much of what the shop gave has come back. */
function BalanceBar({ given, received }: { given: bigint; received: bigint }) {
  const moved = given + received;
  if (!moved) return null;
  const share = Number((given * 1000n) / moved) / 10;
  return (
    <div className="bar" aria-hidden="true" style={{ "--share": share } as CSSProperties}>
      {share > 0 ? <i className="gave" /> : null}
      {share < 100 ? <i className="recv" /> : null}
    </div>
  );
}

function StatementRows({
  hidden,
  view,
  open,
  fresh,
  still,
  onToggle,
  shown,
}: {
  hidden: boolean;
  view: StatementView;
  open: boolean;
  fresh: boolean;
  still: boolean;
  onToggle: () => void;
  shown: Shown;
}) {
  const { L, lang } = shown;
  const items = statementItems(view, open);
  // What opening the history adds comes in, and what was there stays still.
  // Only the first few move: the rest are below the screen.
  let moved = 0;
  const comesIn = (settled: boolean) => fresh && settled && moved++ < 6;
  return (
    <div className="rows" data-still={still ? "" : undefined} hidden={hidden}>
      {/* Right after settling the statement already says "all settled", so the
          list holds just the history row. The plain line is for a kaata that
          has no tallies at all. */}
      {items.length === 0 && !view.folds ? <p className="empty">{L.empty}</p> : null}
      {items.map((item) =>
        item.kind === "marker" ? (
          <SettledLine key={item.key} date={item.date} shown={shown} fresh={comesIn(true)} />
        ) : (
          <Row
            key={item.key}
            e={item.entry}
            currency={view.currency}
            shown={shown}
            fresh={comesIn(item.settled)}
          />
        ),
      )}
      {/* Settled history is one quiet row, exactly like the app. It shows only
          when there are ruled-off tallies and hiding them is coherent. */}
      {view.folds ? (
        <button type="button" className="histbtn" aria-expanded={open} onClick={onToggle}>
          {open ? L.settledHide : L.settledShow.replace("{n}", fmtAmount(view.chapters, lang))}
          <svg {...line} width="14" height="14" strokeWidth="2.2">
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>
      ) : null}
    </div>
  );
}

function HistoricalLedger({
  hidden,
  group,
  currency,
  shown,
}: {
  hidden: boolean;
  group: SharedHistoryGroup;
  currency: string;
  shown: Shown;
}) {
  const { L } = shown;
  const positions = new Map(group.entries.map((entry, index) => [entry.id, index]));
  const markers = new Map<number, number>();
  for (const marker of group.settlements ?? []) {
    const position = marker.after_entry_id == null ? -1 : positions.get(marker.after_entry_id);
    if (position != null) markers.set(position, marker.date);
  }
  // Membership order is frozen in the snapshot. A date edited later must not
  // move a tally across its saved clearance anchor.
  let minor = 0;
  const items: (
    | { kind: "entry"; entry: SharedEntry; balance: number }
    | { kind: "marker"; date: number }
  )[] = [];
  if (markers.has(-1)) items.push({ kind: "marker", date: markers.get(-1)! });
  for (const [position, entry] of group.entries.entries()) {
    minor += (entry.type === "payment" ? -1 : 1) * Math.round(entry.amount * 100);
    items.push({ kind: "entry", entry, balance: minor / 100 });
    if (markers.has(position)) items.push({ kind: "marker", date: markers.get(position)! });
  }
  const title = group.kind === "pre_link" ? L.preLink : L.closedShared;
  return (
    <section aria-label={title} hidden={hidden}>
      <h3 className="sectionhead">
        {title} · <bdi>{currency}</bdi>
      </h3>
      <div className="rows historical-rows">
        <p className="histnote">{L.historyNote}</p>
        {items.map((item, index) =>
          item.kind === "entry" ? (
            <Row
              key={item.entry.id ?? index}
              e={item.entry}
              historicalBalance={item.balance}
              currency={currency}
              shown={shown}
            />
          ) : (
            <SettledLine key={`clearance-${index}`} date={item.date} shown={shown} />
          ),
        )}
      </div>
    </section>
  );
}

// Stands in for the bill until it arrives: the same parts, as tall as they will
// be, so the page doesn't jump when it does. Nothing here slides in. The bill
// itself does that once.
function LedgerSkeleton() {
  const bar = (width: number, height: number, margin?: string, className = "sk") => (
    <span className={className} style={{ width, height, margin }} />
  );
  const still: CSSProperties = { animation: "none" };
  return (
    <div className="bill" aria-hidden="true">
      <div className="billhead" style={still}>
        <div className="shopmark" />
        <div className="shopid">
          {bar(150, 17, "4px 0")}
          {bar(104, 21)}
        </div>
      </div>
      <div className="hero paper">
        {bar(150, 13, "4px 0 0")}
        {bar(190, 31, "15px 0 7px")}
      </div>
      <div className="flowtotals">
        {[0, 1].map((tile) => (
          <div key={tile} className="flowtotal paper">
            {bar(72, 12, "4px 0 0")}
            {bar(92, 18, "12px 0 0")}
            {bar(52, 10, "9px 0 4px")}
          </div>
        ))}
      </div>
      <div className="listhead" style={still}>
        {bar(96, 16)}
      </div>
      <div className="rows" data-still="">
        {[
          [64, 84],
          [76, 78],
          [56, 88],
        ].map(([amount, date]) => (
          <div key={amount} className="row">
            <div className="ic" />
            <div className="rmid">
              <div className="rtop">
                {bar(amount, 14)}
                {bar(date, 11, undefined, "sk rwhen")}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function LedgerError({ missing, retry }: { missing: boolean; retry: () => void }) {
  // There is no bill to say which language the shop writes in, so this follows
  // the site's own language.
  const { lang } = useI18n();
  const L = pickLabels(lang);
  return (
    <div className="bill" dir={isRtlLanguage(languageForLocale(lang) ?? "en") ? "rtl" : "ltr"}>
      <div className="rows" data-still="">
        {missing ? (
          // Bills never expire, so a link that opens nothing is simply wrong.
          <div className="err">
            {L.error}
            <Link className="retry" to="/">
              {L.home}
            </Link>
          </div>
        ) : (
          // The page offers another try, so nobody has to find the link in the
          // chat again.
          <div className="err">
            {L.loadError}
            <button type="button" className="retry" onClick={retry}>
              {L.retry}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
