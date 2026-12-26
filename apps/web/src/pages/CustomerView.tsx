import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { flushSync } from "react-dom";
import { Link, useParams } from "react-router-dom";
import { BACKEND_URL } from "../env";
import { useI18n } from "../lib/i18n";
import { isRtlLanguage, languageForLocale, type Lang } from "../lib/language";
import { brand, ledger } from "../theme";
import { BillAttachments, BillToken } from "./BillAttachments";
import {
  billCurrencyLabel,
  isMultiCurrencyBill,
  isSharedDescription,
  parseSharedLedger,
  sharedEntryRecordedAt,
  type SharedEntry,
  type SharedHistoryGroup,
  type SharedLedger,
  type SingleCurrencyBill,
} from "../lib/shared-ledger";
import {
  formatBillDate as fmtDate,
  formatBillAmount as fmtAmount,
  formatBillMinorAmount,
  resolveBillCalendar,
  resolveQamariOffset,
  type BillCalendar,
} from "../lib/customer-dates";

// /v/:token — the customer-facing shared ledger ("see the full ledger on
// kaata.af"). The shopkeeper's app POSTs a small snapshot to the backend and
// shares the link over WhatsApp; this React page fetches the full snapshot from
// GET /v1/shared/<token> and renders it as a quiet, statement-style page.
//
// Information hierarchy mirrors the backend SSR shell (internal/shared/
// templates.go): the SHOP is the letterhead, the balance is the hero, and the
// counterparty is a clearly-labelled "Account" line — so the two names never
// compete. In production it's the fallback: when the share link resolves to the
// backend SSR (for per-customer WhatsApp previews) the customer sees that
// instead; the two are kept visually in sync.

type Phase = { kind: "loading" } | { kind: "error" } | { kind: "ready"; data: SharedLedger };

// Brand reading palette with the semantic pair from the shared
// ledger palette (src/theme.ts). owe = you owe (a liability), credit = you're
// owed (an asset) — read from the viewer's side; a refined red/green pair, not
// the generic bright primaries.
const C = {
  bg: brand.ivory,
  ink: brand.ink,
  sub: brand.sub,
  mut: brand.muted,
  line: brand.border,
  hair: brand.faint,
  owe: ledger.payStrong,
  oweBg: ledger.payBg,
  credit: ledger.collectStrong,
  creditBg: ledger.collectBg,
};

// Content language follows the SHOPKEEPER's locale (carried in the snapshot),
// not the viewer's browser — the message they're reading was composed in it.
const LABELS = {
  en: {
    owe: "owes",
    credit: "is owed",
    settled: "is settled",
    clearTitle: "All settled",
    clearBody: "nothing owed.",
    tx: "Transactions",
    empty: "No transactions yet.",
    error: "This shared ledger doesn’t exist.",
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
    tx: "معاملات",
    empty: "هنوز معامله‌ای نیست.",
    error: "این کاتای مشترک وجود ندارد.",
    debt: "دادم",
    payment: "گرفتم",
    totalGiven: "مجموع دادم",
    totalReceived: "مجموع گرفتم",
    givenCount: "{n} بار دادم",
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
    tx: "راکړې ورکړې",
    empty: "تر اوسه راکړه ورکړه نشته.",
    error: "دا شریکه کاټه نشته.",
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

// Match the mobile app's typography: Vazirmatn for text (one face for Latin +
// Persian), JetBrains Mono for numbers. Both are bundled by the web app
// (Fontsource, see main.tsx); the SSR shell self-hosts them at /fonts/.
const APP_SANS = '"Vazirmatn","Inter",system-ui,-apple-system,sans-serif';
const MONO = '"JetBrains Mono","Vazirmatn",ui-monospace,Menlo,monospace';

// Direction arrows, mirroring the app's EntryRow: up = "I gave", down =
// "I received" (no +/− signs). They inherit currentColor, which the tinted
// row chip sets to red (gave / money out) or green (received / money in).
function ArrowUp() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="12" y1="19" x2="12" y2="7" />
      <polyline points="6 13 12 7 18 13" />
    </svg>
  );
}
function ArrowDown() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="12" y1="5" x2="12" y2="17" />
      <polyline points="18 11 12 17 6 11" />
    </svg>
  );
}

// A clipped note shows "more" on its preview line. The whole row toggles
// the note, matching the app's EntryRow and the server-rendered bill. Every
// row darkens on press for tactile feedback, just like the app's list rows, even
// when there's nothing to expand. Direction is carried by the arrow alone (the
// old "I gave/received" label is gone), exposed to screen readers via aria-label.
function Row(props: ComponentProps<typeof EntryRow>) {
  const token = useContext(BillToken);
  const files = props.e.attachments;
  if (!token || !files?.length) return <EntryRow {...props} />;
  // Keep native media controls outside the expandable note's button.
  return (
    <div className="border-b last:border-b-0" style={{ borderColor: C.hair }}>
      <EntryRow {...props} withFiles />
      <BillAttachments token={token} files={files} lang={props.lang} />
    </div>
  );
}

function EntryRow({
  e,
  currency,
  lang,
  calendar,
  qamariOffset,
  L,
  historicalBalance,
  withFiles,
}: {
  e: SharedEntry;
  currency: string;
  lang: Lang;
  /** Calendar frozen into the bill; threaded alongside language because the two
   *  are independent axes (calendar = which months, language = vocabulary and script). */
  calendar: BillCalendar;
  qamariOffset: number;
  L: ReturnType<typeof pickLabels>;
  historicalBalance?: number;
  withFiles?: boolean;
}) {
  const gave = e.type !== "payment"; // debt → "I gave" (up); payment → "I received" (down)
  const noteRef = useRef<HTMLParagraphElement>(null);
  const [clipped, setClipped] = useState(false);
  const [open, setOpen] = useState(false);
  // Single-line truncation → overflow is horizontal; measure width, not height.
  useLayoutEffect(() => {
    const el = noteRef.current;
    if (el) setClipped(el.scrollWidth > el.clientWidth + 1);
  }, [e.note]);
  const interactive = clipped;
  const toggle = () => setOpen((v) => !v);
  return (
    <div
      className={
        // Every row darkens on press (active) for tactile feedback — parity with
        // the app's rows — whether or not it expands. hover + pointer only when
        // there's a clipped note to open. The --hair icon chip stays visible on
        // the lighter active tint.
        "flex items-center gap-3 px-4 py-[13px] transition-colors active:bg-brand-faint" +
        (withFiles ? "" : " border-b last:border-b-0") +
        (interactive ? " cursor-pointer hover:bg-brand-ivory" : "")
      }
      style={{ borderColor: C.hair }}
      role={interactive ? "button" : undefined}
      aria-expanded={interactive ? open : undefined}
      tabIndex={interactive ? 0 : undefined}
      onClick={interactive ? toggle : undefined}
      onKeyDown={
        interactive
          ? (ev) => {
              if (ev.key === "Enter" || ev.key === " ") {
                ev.preventDefault();
                toggle();
              }
            }
          : undefined
      }
    >
      <div
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
        // Tinted chip carries direction (Khatabook flow): "I gave" = value out
        // → owe side; "I received" = value in → credit side. Same axis as the
        // balance, so one color always means "money toward you".
        style={
          gave ? { background: C.oweBg, color: C.owe } : { background: C.creditBg, color: C.credit }
        }
        role="img"
        aria-label={gave ? L.debt : L.payment}
      >
        {gave ? <ArrowUp /> : <ArrowDown />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <p className="flex items-baseline gap-1">
            {/* Bold (not semibold) — the amount is the row's anchor. */}
            <span
              className="text-[15px] font-bold tabular-nums"
              style={{ color: C.ink, fontFamily: MONO }}
            >
              {fmtAmount(e.amount, lang)}
            </span>
            <span className="text-[11px] font-medium" style={{ color: C.mut }}>
              {currency}
            </span>
          </p>
          {/* Date only — the arrow carries direction. */}
          <p className="shrink-0 whitespace-nowrap text-[12px]" style={{ color: C.mut }}>
            {fmtDate(e.date, lang, calendar, qamariOffset)}
          </p>
        </div>
        {historicalBalance != null ? (
          <p className="mt-1 text-[11px]" style={{ color: C.sub }}>
            {L.historyBalance}:{" "}
            <span dir="ltr" style={{ unicodeBidi: "isolate", fontFamily: MONO }}>
              {historicalBalance < 0 ? "-" : ""}
              {fmtAmount(historicalBalance, lang)} {currency}
            </span>
          </p>
        ) : null}
        {isSharedDescription(e.description) && e.description.trim() ? (
          <p
            dir="auto"
            className="mt-[5px] text-[13px] leading-[18px]"
            style={{ color: C.ink, overflowWrap: "anywhere" }}
          >
            {e.description}
          </p>
        ) : null}
        {e.note ? (
          <div className="mt-[5px] flex items-baseline gap-1.5">
            <p
              ref={noteRef}
              className={
                "min-w-0 flex-1 text-[13px] leading-[18px]" +
                (open ? " whitespace-normal break-words" : " truncate")
              }
              style={{ color: C.sub }}
            >
              {e.note}
            </p>
            {/* Collapsed: the note truncates to one line and the "more" cue
                trails it at the end of that line. */}
            {clipped && !open ? (
              <span className="shrink-0 text-[12px] font-semibold" style={{ color: C.ink }}>
                {L.more}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function pickLabels(locale: string) {
  return LABELS[languageForLocale(locale) ?? "en"];
}

export function CustomerView() {
  const { token } = useParams<{ token: string }>();
  return <CustomerBill key={token} token={token} />;
}

function CustomerBill({ token }: { token?: string }) {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });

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
      setPhase({ kind: "error" });
      return;
    }
    (async () => {
      try {
        const res = await fetch(`${BACKEND_URL}/v1/shared/${encodeURIComponent(token)}`);
        if (!res.ok) throw new Error("not ok");
        const data = parseSharedLedger(await res.json());
        if (!data) throw new Error("invalid bill");
        if (!cancelled) setPhase({ kind: "ready", data });
      } catch {
        if (!cancelled) setPhase({ kind: "error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <main className="min-h-screen" style={{ background: C.bg, color: C.ink }}>
      <div className="mx-auto w-full max-w-[520px] px-[22px] pb-14 pt-10">
        {phase.kind === "loading" ? (
          <LedgerSkeleton />
        ) : phase.kind === "error" ? (
          <LedgerError />
        ) : (
          <Ledger data={phase.data} token={token} />
        )}
      </div>
    </main>
  );
}

export function Ledger({ data, token }: { data: SharedLedger; token?: string }) {
  if (!isMultiCurrencyBill(data))
    return (
      <SingleLedger
        data={{ ...data, currency: billCurrencyLabel(data.currency_code, data.currency) }}
      />
    );
  return (
    <BillToken.Provider value={token}>
      {data.currencies.map((section, index) => (
        <SingleLedger
          key={section.currency_code}
          data={{
            ...section,
            shop: data.shop,
            person: data.person,
            locale: data.locale,
            calendar: data.calendar,
            qamari_offset: data.qamari_offset,
            generated_at: data.generated_at,
            v: 1,
            currency: billCurrencyLabel(section.currency_code, section.currency),
          }}
          header={index === 0}
          footer={index === data.currencies.length - 1}
          currencySection
          showCurrencyHeading={data.currencies.length > 1}
          history={data.v === 3 ? section.history : undefined}
        />
      ))}
    </BillToken.Provider>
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

function SingleLedger({
  data: d,
  header = true,
  footer = true,
  currencySection = false,
  showCurrencyHeading = false,
  history,
}: {
  data: SingleCurrencyBill;
  header?: boolean;
  footer?: boolean;
  currencySection?: boolean;
  showCurrencyHeading?: boolean;
  history?: readonly SharedHistoryGroup[] | null;
}) {
  const lang = languageForLocale(d.locale) ?? "en";
  const rtl = isRtlLanguage(lang);
  // Explicit snapshot value wins; absent (a bill cut before the calendar
  // setting shipped) falls back to the old language-derived rule.
  const calendar = resolveBillCalendar(d.calendar, rtl);
  const qamariOffset = resolveQamariOffset(d.qamari_offset);
  const L = pickLabels(d.locale);
  const dir = d.balance > 0 ? "owe" : d.balance < 0 ? "credit" : "settled";
  const accent = dir === "owe" ? C.owe : dir === "credit" ? C.credit : C.ink;

  // Settled-chapter collapse: the customer sees the CURRENT account; ruled-off
  // history sits behind one quiet row — mirroring the app's person screen.
  // COHERENCE RULE (parity with mobile): the collapse only engages while the
  // current chapter's sum exactly explains the balance — otherwise the view
  // falls open rather than hide entries that account for the number shown.
  // Legacy senders capped their snapshots at 100 entries. Such older partial
  // histories also fall open when they fail coherence. V2 sends complete sections.
  const boundary = d.settled_boundary_ms || null;
  const chapters = d.settled_chapters ?? 0;
  const [showSettled, setShowSettled] = useState(false);
  useEffect(() => {
    if (!currencySection) return;
    const before = () => flushSync(() => setShowSettled(true));
    window.addEventListener("beforeprint", before);
    return () => window.removeEventListener("beforeprint", before);
  }, [currencySection]);
  const currentEntries =
    boundary == null ? d.entries : d.entries.filter((e) => sharedEntryRecordedAt(e) > boundary);
  const settledEntries =
    boundary == null ? [] : d.entries.filter((e) => sharedEntryRecordedAt(e) <= boundary);
  // Keep the SSR transaction list's safe-prefix check for chapter visibility.
  const chapterSum = currentEntries.reduce((sum, e) => {
    const minor = typeof e.amount === "number" ? Math.round(e.amount * 100) : NaN;
    const next = sum + (e.type === "payment" ? -minor : minor);
    return Number.isSafeInteger(minor) && Number.isSafeInteger(next) ? next : NaN;
  }, 0);
  const balanceMinor = typeof d.balance === "number" ? Math.round(d.balance * 100) : NaN;
  const coherent = Number.isSafeInteger(balanceMinor) && chapterSum === balanceMinor;
  // Gross totals can exceed a safe JS number while the frozen balance is small.
  const allTallies = d.entries.length ? billTallies(d.entries) : null;
  const frozenBalance = billMinorAmount(d.balance);
  const scopeToChapter = coherent && frozenBalance !== null && settledEntries.length > 0;
  const tallies = allTallies && scopeToChapter ? billTallies(currentEntries) : allTallies;
  const totalsReconcile = tallies?.net === frozenBalance;
  const hasEarlierTallies = scopeToChapter || !!history?.length;
  const collapsed = coherent && !showSettled;
  const shownEntries = collapsed ? currentEntries : d.entries;

  // Expanded history interleaves each dated ruled-off line at its
  // chronological position (entries arrive newest-first) — the visible
  // lines of a paper khata, not one continuous list. Adjacent markers
  // (concurrent double-settle artifact) collapse to one.
  type LedgerItem = { kind: "entry"; e: SharedEntry } | { kind: "marker"; ms: number };
  const allBoundaries =
    d.settled_boundaries && d.settled_boundaries.length > 0
      ? d.settled_boundaries
      : boundary != null
        ? [boundary]
        : [];
  let shownItems: LedgerItem[];
  if (collapsed || allBoundaries.length === 0) {
    shownItems = shownEntries.map((e) => ({ kind: "entry" as const, e }));
  } else {
    const desc = [...allBoundaries].sort((a, b) => b - a);
    shownItems = [];
    let bi = 0;
    for (const e of [...shownEntries].sort(
      (a, b) => sharedEntryRecordedAt(b) - sharedEntryRecordedAt(a),
    )) {
      while (bi < desc.length && desc[bi] >= sharedEntryRecordedAt(e)) {
        if (shownItems.length === 0 || shownItems[shownItems.length - 1].kind !== "marker") {
          shownItems.push({ kind: "marker", ms: desc[bi] });
        }
        bi += 1;
      }
      shownItems.push({ kind: "entry", e });
    }
  }

  const balance = (
    <p
      className="mt-2 flex flex-wrap items-baseline gap-x-[7px] text-[38px] font-semibold leading-none tracking-[-0.02em] tabular-nums"
      style={{ color: accent, fontFamily: MONO }}
    >
      <bdi dir="ltr" className="min-w-0 [overflow-wrap:anywhere]">
        {fmtAmount(d.balance, lang)}
      </bdi>
      <span
        className="text-[16px] font-medium"
        dir="ltr"
        style={{ color: C.mut, fontFamily: APP_SANS }}
      >
        {d.currency}
      </span>
    </p>
  );

  return (
    <section dir={rtl ? "rtl" : "ltr"} lang={lang} style={{ fontFamily: APP_SANS }}>
      {/* Statement card — the shop name is the centered header; the counterparty
          + balance read as a plain "<person> owes <amount>" statement below it. */}
      <div className="rounded-2xl border bg-white px-6 py-[26px]" style={{ borderColor: C.line }}>
        {header && d.shop ? (
          <p
            className="text-center text-[17px] font-bold tracking-[-0.01em]"
            style={{ color: C.ink }}
          >
            {d.shop}
          </p>
        ) : null}

        {/* Bill issue date — LOAD-BEARING under the paper rule (2026-08-07):
            links live forever, so a two-year-old bill must read as "bill
            dated X", never as the current balance. Outside the settled fork
            so both layouts carry it. Older snapshots lack generated_at → 0
            → hidden. Mirrors the SSR shell's .billdate pill. */}
        {header && d.generated_at > 0 ? (
          <div className="mt-3 flex justify-center">
            <span
              className="rounded-full border px-3 py-1 text-[12px] font-semibold"
              style={{ borderColor: C.line, background: C.bg, color: C.sub }}
            >
              {L.billDated.replace("{date}", fmtDate(d.generated_at, lang, calendar, qamariOffset))}
            </span>
          </div>
        ) : null}

        {showCurrencyHeading ? (
          <p className="mt-3 text-center text-[13px] font-semibold" dir="ltr">
            {d.currency}
          </p>
        ) : null}
        {dir === "settled" ? (
          <div
            className="mt-[18px] flex flex-col items-center border-t pt-[22px] text-center"
            style={{ borderColor: C.line }}
          >
            <div
              className="flex h-12 w-12 items-center justify-center rounded-full"
              style={{ background: C.creditBg, color: C.credit }}
            >
              <svg
                viewBox="0 0 24 24"
                width="26"
                height="26"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </div>
            <p className="mt-3 text-[19px] font-bold tracking-[-0.01em]" style={{ color: C.ink }}>
              {L.clearTitle}
            </p>
            <p className="mt-1 text-[13px]" style={{ color: C.sub }}>
              <span className="font-semibold" style={{ color: C.ink }}>
                {d.person}
              </span>{" "}
              — {L.clearBody}
            </p>
            {tallies ? balance : null}
          </div>
        ) : (
          <div className="mt-[18px] border-t pt-[18px]" style={{ borderColor: C.line }}>
            <p className="text-[15px]" style={{ color: C.sub }}>
              <span className="font-semibold" style={{ color: C.ink }}>
                {d.person}
              </span>{" "}
              {L[dir]}
            </p>
            {balance}
          </div>
        )}
        {tallies ? (
          <>
            <dl className="mt-5 grid grid-cols-2 gap-2.5">
              {[
                {
                  ...tallies.given,
                  title: L.totalGiven,
                  countLabel: L.givenCount,
                  color: C.owe,
                  background: C.oweBg,
                  icon: <ArrowUp />,
                },
                {
                  ...tallies.received,
                  title: L.totalReceived,
                  countLabel: L.receivedCount,
                  color: C.credit,
                  background: C.creditBg,
                  icon: <ArrowDown />,
                },
              ].map(({ title, amount, count, countLabel, color, background, icon }) => (
                <div
                  key={title}
                  className="min-w-0 rounded-xl border px-3 py-2.5"
                  style={{ borderColor: C.line }}
                >
                  <dt
                    className="flex items-center gap-1.5 text-[12px] font-semibold"
                    style={{ color: C.sub }}
                  >
                    <span
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md"
                      style={{ background, color }}
                      aria-hidden="true"
                    >
                      {icon}
                    </span>
                    {title}
                  </dt>
                  <dd
                    className="mt-1 flex flex-wrap items-baseline gap-x-1 text-[16px] font-semibold tabular-nums"
                    style={{ color: C.ink, fontFamily: MONO }}
                  >
                    <bdi dir="ltr" className="min-w-0 [overflow-wrap:anywhere]">
                      {formatBillMinorAmount(amount, lang)}
                    </bdi>
                    <bdi
                      dir="ltr"
                      className="text-[11px] font-medium"
                      style={{ color: C.mut, fontFamily: APP_SANS }}
                    >
                      {d.currency}
                    </bdi>
                  </dd>
                  <dd className="mt-0.5 text-[12px]" style={{ color: C.sub }}>
                    {countLabel.replace("{n}", fmtAmount(count, lang))}
                  </dd>
                </div>
              ))}
            </dl>
            {!totalsReconcile || hasEarlierTallies ? (
              <p className="mt-2 text-[12px]" style={{ color: C.sub }}>
                {totalsReconcile ? L.totalsPeriod : L.totalsIncluded}
              </p>
            ) : null}
          </>
        ) : null}
      </div>

      {/* Transaction history */}
      <div className="mb-3 mt-7 flex items-baseline justify-between px-1">
        <p
          className="text-[11px] font-semibold uppercase tracking-[0.08em]"
          style={{ color: C.sub }}
        >
          {L.tx}
        </p>
        {shownEntries.length > 0 ? (
          <p
            className="text-[11px] font-medium tabular-nums"
            style={{ color: C.mut, fontFamily: MONO }}
          >
            {fmtAmount(shownEntries.length, lang)}
          </p>
        ) : null}
      </div>

      <div className="overflow-hidden rounded-2xl border bg-white" style={{ borderColor: C.line }}>
        {shownEntries.length === 0 ? (
          // Fresh page right after settling: the statement card already says
          // "all settled" — repeating anything here is clutter. The card
          // holds just the history toggle; the plain empty line only shows
          // for a genuinely never-used ledger.
          chapters > 0 ? null : (
            <p className="p-7 text-center text-sm" style={{ color: C.mut }}>
              {L.empty}
            </p>
          )
        ) : (
          shownItems.map((item, i) =>
            item.kind === "marker" ? (
              <div
                key={`m-${item.ms}-${i}`}
                className="flex items-center gap-2.5 border-b px-4 py-[11px]"
                style={{ borderColor: C.hair, background: C.bg }}
              >
                <div className="h-px flex-1" style={{ background: C.mut, opacity: 0.4 }} />
                <span className="text-[11px] font-medium" style={{ color: C.sub }}>
                  {L.settledOn.replace("{date}", fmtDate(item.ms, lang, calendar, qamariOffset))}
                </span>
                <div className="h-px flex-1" style={{ background: C.mut, opacity: 0.4 }} />
              </div>
            ) : (
              <Row
                key={i}
                e={item.e}
                currency={d.currency}
                lang={lang}
                calendar={calendar}
                qamariOffset={qamariOffset}
                L={L}
              />
            ),
          )
        )}
        {/* Settled-history collapse row — only when there are ruled-off
            entries AND the collapse is coherent (else the list is forced
            open and the toggle hides). One quiet line, exactly like the app. */}
        {settledEntries.length > 0 && coherent ? (
          <button
            type="button"
            onClick={() => setShowSettled((v) => !v)}
            className={
              "w-full px-4 py-[13px] text-center text-[12px] font-medium transition-colors hover:bg-brand-ivory active:bg-brand-faint" +
              (shownEntries.length > 0 ? " border-t" : "")
            }
            style={{ borderColor: C.hair, color: C.sub }}
          >
            {showSettled ? L.settledHide : L.settledShow.replace("{n}", fmtAmount(chapters, lang))}
          </button>
        ) : null}
      </div>

      {history?.map((group, index) => (
        <HistoricalLedger
          key={index}
          group={group}
          currency={d.currency}
          lang={lang}
          calendar={calendar}
          qamariOffset={qamariOffset}
          L={L}
        />
      ))}

      {/* Keep the English brand line LTR so its trailing period stays intact. */}
      {footer ? (
        <div className="mt-[26px] text-center text-[12px]" style={{ color: C.mut }}>
          <p dir="ltr">
            {L.tag} <b style={{ color: brand.primary }}>{L.wordmark}</b>
          </p>
          <Link
            to="/download?s=bill_share"
            reloadDocument
            rel="noreferrer"
            referrerPolicy="no-referrer"
            className="mt-1 inline-block font-bold underline underline-offset-2"
            style={{ color: brand.primary }}
          >
            {L.getApp}
          </Link>
        </div>
      ) : null}
    </section>
  );
}

function HistoricalLedger({
  group,
  currency,
  lang,
  calendar,
  qamariOffset,
  L,
}: {
  group: SharedHistoryGroup;
  currency: string;
  lang: Lang;
  calendar: BillCalendar;
  qamariOffset: number;
  L: ReturnType<typeof pickLabels>;
}) {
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
    <section className="mt-7" aria-label={title}>
      <h2 className="px-1 text-[13px] font-semibold" style={{ color: C.sub }}>
        {title}
      </h2>
      <p className="mb-3 mt-1 px-1 text-[12px]" style={{ color: C.sub }}>
        {L.historyNote}
      </p>
      <div className="overflow-hidden rounded-2xl border bg-white" style={{ borderColor: C.line }}>
        {items.map((item, index) =>
          item.kind === "entry" ? (
            <Row
              key={item.entry.id}
              e={item.entry}
              historicalBalance={item.balance}
              currency={currency}
              lang={lang}
              calendar={calendar}
              qamariOffset={qamariOffset}
              L={L}
            />
          ) : (
            <div
              key={`clearance-${index}`}
              className="border-b px-4 py-[11px] text-center text-[11px] font-medium"
              style={{ borderColor: C.hair, background: C.bg, color: C.sub }}
            >
              {L.settledOn.replace("{date}", fmtDate(item.date, lang, calendar, qamariOffset))}
            </div>
          ),
        )}
      </div>
    </section>
  );
}

// Mirrors the ready layout (statement card + three rows) so the page doesn't
// reflow when data lands. `animate-pulse` gives the placeholders a soft shimmer.
function Bar({ className }: { className: string }) {
  return <div className={`rounded ${className}`} style={{ background: C.hair }} />;
}

function LedgerSkeleton() {
  return (
    <section aria-hidden="true" className="animate-pulse">
      <div className="rounded-2xl border bg-white px-6 py-[26px]" style={{ borderColor: C.line }}>
        <div className="flex justify-center">
          <Bar className="h-4 w-44" />
        </div>
        {/* bill-date pill */}
        <div className="mt-3 flex justify-center">
          <Bar className="h-6 w-36 rounded-full" />
        </div>
        <div className="mt-[18px] border-t pt-[18px]" style={{ borderColor: C.line }}>
          <Bar className="h-3 w-32" />
          <Bar className="mt-2.5 h-10 w-40" />
        </div>
      </div>
      <Bar className="mb-3 mt-7 h-2.5 w-24" />
      <div className="overflow-hidden rounded-2xl border bg-white" style={{ borderColor: C.line }}>
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="flex items-center gap-3 border-b px-4 py-[13px] last:border-b-0"
            style={{ borderColor: C.hair }}
          >
            <div className="h-8 w-8 shrink-0 rounded-lg" style={{ background: C.hair }} />
            <div className="flex min-w-0 flex-1 items-center justify-between">
              <Bar className="h-3.5 w-16" />
              <Bar className="h-2.5 w-28" />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function LedgerError() {
  // Unknown link — there's no snapshot to carry the shopkeeper's
  // locale, so fall back to the site language (browser-derived, toggleable).
  const { lang } = useI18n();
  const L = pickLabels(lang);
  return (
    <section className="px-2 py-20 text-center">
      <p style={{ color: C.sub }}>{L.error}</p>
      <Link
        to="/"
        className="mt-6 inline-block text-sm font-semibold hover:underline"
        style={{ color: C.ink }}
      >
        {L.home}
      </Link>
    </section>
  );
}
