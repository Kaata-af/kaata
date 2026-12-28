import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  ChevronRight,
  History,
  Plus,
} from "lucide-react";
import { SelectField } from "../../components/ui/select-field";
import { useI18n, type Lang } from "../../lib/i18n";
import { webCustomerNumbersAvailable } from "../../lib/web-customer-numbers";
import { customerContact } from "./CustomerNumber";
import {
  draftHawalaFace,
  hawalaCommissionCopy,
  hawalaCopy,
  hawalaEditDraft,
  hawalaEffect,
  hawalaInputOf,
  type HawalaSettings,
  hawalaNumberUsed,
  hawalaPartner,
  hawalaSettlement,
  hawalaWhatsAppPhone,
  isMetal,
  makeHawala,
  nextHawalaNumber,
  normalizeHawalaText,
  previewHawalaAmounts,
  sameHawalaCount,
  sameHawalaInput,
  transferCopy,
  type HawalaChange,
  type HawalaInput,
  type HawalaDraft,
  type HawalaNumbering,
  type HawalaRecord,
  type HawalaParty,
  type HawalaToNumber,
} from "../../lib/mobile-domain";
import { getWebSession, WebApiError } from "../../lib/web-auth";
import { readLimitsCopy } from "../../lib/web-copies";
import { loadWebCreditPolicies } from "../../lib/web-credit";
import { holdOutboxItem } from "../../lib/web-outbox";
import { canActInWebBook, limitedWebBook } from "../../lib/web-visibility";
import {
  hawalaChangeNotes,
  hawalaDetails,
  hawalaNoteKey,
  hawalaNoteLanguage,
  openHawalaNote,
  rememberHawalaNoteLanguage,
  savedHawalaNote,
  type HawalaNote,
  type HawalaNotes,
} from "../../lib/web-hawala-notes";
import {
  changeWebHawala,
  createWebHawala,
  hasPendingWebWrite,
  WebLedgerError,
  type WebEntry,
  type WebLedger,
  type WebPerson,
} from "../../lib/web-ledger";
import { isTransferAccount } from "../../lib/web-transfer";
import { creditCopy } from "./CreditPanel";
import { asciiDigits, entryTimestamp, localDateValue, money, peopleInView } from "./model";
import { EnterKey, Icon } from "./WorkspaceUI";
import { HawalaActions } from "./HawalaActions";
import {
  HawalaAccountDialog,
  hawalaAccountSeed,
  type HawalaAccountSeed,
} from "./HawalaAccountDialog";
import { HawalaCalendarChoice, HawalaDateField } from "./HawalaDateField";
import { hawalaNumberCopy, HawalaNumberField } from "./HawalaNumberSettings";
import { hawalaCounts, validHawalaDay, type JournalRow } from "./hawala-journal-model";
import {
  HawalaImpacts,
  HawalaSummary,
  HawalaVersions,
  type HawalaSummaryRow,
} from "./HawalaDetails";
import {
  HawalaAccountNotes,
  HawalaNoteAccess,
  hawalaNoteCopy,
  HawalaNoteDialog,
  HawalaNoteField,
} from "./HawalaNotes";
import { RecordActions, recordBarButton } from "./RecordActions";
import { useTallyWords } from "./tally-words";
import { canReplaceUnsent, RemoveHawalaStep, UnsentHawalaNote } from "./HawalaUnsent";
import { exceedsHawalaCredit, reviewHawala, type HawalaReview } from "./hawala-review";
import { workspaceCopy } from "./copy";
import { refusalText } from "./unsent-copy";
import { useOutbox } from "./UnsentWork";
import { mutationError } from "./WorkspaceModal";
import { PHONE } from "./use-media";
import "./HawalaDialog.css";

type Side = "sender" | "recipient";
const sides = ["sender", "recipient"] as const;
type Props = {
  ledger: WebLedger;
  settings: HawalaSettings | null;
  numbering: HawalaNumbering;
  // Opens the rule behind the numbers, for someone who may change it.
  onNumbers?: () => void;
  rows: JournalRow[];
  existing: JournalRow | null;
  /** Another hawala has the same number. */
  repeated?: boolean;
  initialDirection: HawalaInput["direction"];
  initialRoute?: { origin: string; destination: string };
  /** Corrections, which need the server now. */
  canWrite: boolean;
  /** New hawalas, which can wait on this device. */
  canRecord?: boolean;
  online?: boolean;
  onClose: () => void;
  onRefreshAccounts: () => Promise<void>;
  /** With the id alone while the server has not answered yet. */
  onSettled: (record?: HawalaRecord, id?: string) => void;
  onDenied?: () => void;
  onLatest?: (record: HawalaRecord) => void;
};

const formCopy = {
  en: {
    recent: "Recent contacts",
    newAccount: "New account",
    swap: "Swap origin and destination",
    details: "Transfer details",
    amounts: "Amounts and commission",
    checkingCredit: "Checking credit limits…",
  },
  fa: {
    recent: "مخاطبان اخیر",
    newAccount: "حساب جدید",
    swap: "جابه‌جایی مبدأ و مقصد",
    details: "جزئیات حواله",
    amounts: "مبلغ‌ها و کمیشن",
    checkingCredit: "در حال بررسی سقف اعتبار…",
  },
  ps: {
    recent: "وروستي کسان",
    newAccount: "نوی حساب",
    swap: "د پیل او منزل ځایونه بدل کړئ",
    details: "د حوالې جزئیات",
    amounts: "مبلغونه او کمېشن",
    checkingCredit: "د پور حدونه کتل کېږي…",
  },
};

// Journal rows are newest first. Copy contact fields only, even when the
// previous transaction posted to an account. Namesakes can have different
// fathers or phone numbers, so keep those choices distinct.
export function recentCashContacts(rows: readonly HawalaRecord[], query: string) {
  const needle = normalizeHawalaText(query);
  const contacts: Pick<HawalaParty, "name" | "father_name" | "phone">[] = [];
  if (!needle) return contacts;
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.cancelled) continue;
    for (const side of sides) {
      const { name, father_name, phone } = row[side];
      const key = normalizeHawalaText(name);
      if (!key.includes(needle)) continue;
      const identity = JSON.stringify([
        key,
        normalizeHawalaText(father_name ?? ""),
        normalizeHawalaText(phone).replace(/[^0-9]/g, ""),
      ]);
      if (seen.has(identity)) continue;
      seen.add(identity);
      contacts.push({ name, ...(father_name ? { father_name } : {}), phone });
      if (contacts.length === 4) return contacts;
    }
  }
  return contacts;
}

// Opening a picker leaves the existing draft intact. Selecting a different
// customer never copies a prior person's private details or balance choice.
export function chooseHawalaAccount(
  party: HawalaParty,
  account: WebPerson | null,
  seed?: HawalaAccountSeed,
): HawalaParty {
  if (!account) {
    const { name, phone, father_name } = party;
    return { name, phone, ...(father_name ? { father_name } : {}), settlement: "cash" };
  }
  if (party.relationship_id === account.relationship_id) return { ...party, name: account.name };
  const sameWalkIn =
    !party.relationship_id &&
    seed?.name === account.name &&
    (!seed.phone || seed.phone === account.phone_e164);
  return {
    name: account.name,
    phone: account.phone_e164 ?? "",
    ...(sameWalkIn && seed.father_name ? { father_name: seed.father_name } : {}),
    relationship_id: account.relationship_id,
    settlement: "cash",
  };
}

export function HawalaPartyFields({
  side,
  party,
  accounts,
  showNumbers = false,
  rows,
  choosing,
  setChoosing,
  onAddAccount,
  onChange,
  children,
}: {
  side: Side;
  party: HawalaParty;
  accounts: WebPerson[];
  rows: HawalaRecord[];
  showNumbers?: boolean;
  choosing: boolean;
  setChoosing: (open: boolean) => void;
  onAddAccount?: (seed: HawalaAccountSeed) => void;
  onChange: (party: HawalaParty) => void;
  children?: ReactNode;
}) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const [query, setQuery] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  const contactList = useRef<HTMLDivElement>(null);
  const [suggesting, setSuggesting] = useState(false);
  const linked = !!party.relationship_id;
  const settlement = hawalaSettlement(party);
  const phoneHint =
    (side === "recipient" || party.phone.trim()) && !hawalaWhatsAppPhone(party.phone);
  const contacts = useMemo(
    () => (!linked && !choosing && suggesting ? recentCashContacts(rows, party.name) : []),
    [rows, linked, choosing, suggesting, party.name],
  );
  const matches = useMemo(
    () => choosing ? peopleInView(accounts, new Map(), query, "all", lang, { showNumbers }).slice(0, 40) : [],
    [accounts, query, choosing, lang, showNumbers],
  );
  // The list opens below its field, which on a phone is often behind the footer.
  useEffect(() => {
    contactList.current?.scrollIntoView({ block: "nearest" });
  }, [contacts.length]);
  function pickAccount() {
    setSuggesting(false);
    setQuery(linked ? "" : party.name);
    setChoosing(true);
  }
  return (
    <fieldset className="hawala-party" aria-label={t[side]}>
      <legend>
        {t[side]}
        {onAddAccount && (
          <button
            type="button"
            className="hawala-add-account"
            aria-label={formCopy[lang].newAccount + " · " + t[side]}
            aria-haspopup="dialog"
            onClick={() => {
              setSuggesting(false);
              onAddAccount(hawalaAccountSeed(party, choosing ? query : undefined));
            }}
          >
            <Plus aria-hidden="true" />
            {formCopy[lang].newAccount}
          </button>
        )}
      </legend>
      <div role="group" aria-label={t[side]} className="workspace-segments">
        <button
          type="button"
          aria-pressed={!linked && !choosing}
          title={linked ? t.clearAccount : undefined}
          onClick={() => {
            if (linked) onChange(chooseHawalaAccount(party, null));
            setChoosing(false);
          }}
        >
          {t.walkIn}
        </button>
        <button
          type="button"
          aria-pressed={linked || choosing}
          onClick={() => {
            if (!choosing) pickAccount();
          }}
        >
          {t.savedAccount}
        </button>
      </div>
      {!linked && !choosing ? (
        <div
          className="hawala-contact"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setSuggesting(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && contacts.length) {
              e.preventDefault();
              nameInput.current?.focus();
              setSuggesting(false);
            }
          }}
        >
          <label>
            {t.name}
            <input
              ref={nameInput}
              required
              dir="auto"
              autoComplete="off"
              maxLength={100}
              value={party.name}
              onChange={(e) => {
                setSuggesting(true);
                onChange({ ...party, name: e.target.value });
              }}
            />
          </label>
          {contacts.length > 0 && (
            <div
              ref={contactList}
              className="hawala-contacts"
              role="group"
              aria-label={formCopy[lang].recent}
            >
              <small>{formCopy[lang].recent}</small>
              {contacts.map((contact) => (
                <button
                  type="button"
                  key={JSON.stringify(contact)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    nameInput.current?.focus();
                    setSuggesting(false);
                    onChange({ ...contact, settlement: "cash" });
                  }}
                >
                  <bdi>{contact.name}</bdi>
                  {contact.father_name && (
                    <small>
                      {t.fatherName} · <bdi>{contact.father_name}</bdi>
                    </small>
                  )}
                  {contact.phone && <small dir="ltr">{contact.phone}</small>}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : !choosing ? (
        <label>
          {t.name}
          <button
            type="button"
            className="workspace-button hawala-selected"
            onClick={pickAccount}
            title={t.changeAccount}
            aria-label={t.changeAccount + " · " + party.name}
          >
            <bdi>{party.name}</bdi>
            <Icon name="edit" />
          </button>
        </label>
      ) : (
        <div>
          <label>
            {t.choose}
            <input
              type="search"
              dir="auto"
              autoFocus
              placeholder={transferCopy[lang].search}
              value={query}
              data-latin-digits={showNumbers || undefined}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="hawala-matches">
            {matches.map((p) => (
              <button
                type="button"
                key={p.relationship_id}
                aria-pressed={p.relationship_id === party.relationship_id}
                onClick={() => {
                  onChange(chooseHawalaAccount(party, p));
                  setChoosing(false);
                }}
              >
                <bdi>{p.name}</bdi>
                <bdi dir="ltr">{customerContact(p, showNumbers)}</bdi>
              </button>
            ))}
            {!matches.length && <small>{accounts.length ? t.noMatches : t.noAccounts}</small>}
          </div>
          <button
            type="button"
            className="workspace-button hawala-pick-back"
            onClick={() => setChoosing(false)}
          >
            {t.back}
          </button>
        </div>
      )}
      {!choosing && (
        <>
          <div className="hawala-contact-details">
            <label>
              {t.fatherName}
              <input
                dir="auto"
                autoComplete="off"
                maxLength={100}
                placeholder={t.optional}
                value={party.father_name ?? ""}
                onChange={(e) => onChange({ ...party, father_name: e.target.value })}
              />
            </label>
            <label>
              {t.phone}
              <input
                type="tel"
                aria-describedby={phoneHint ? "hawala-phone-" + side : undefined}
                dir="ltr"
                autoComplete="off"
                maxLength={32}
                placeholder={t.optional}
                value={party.phone}
                onChange={(e) => onChange({ ...party, phone: e.target.value })}
              />
            </label>
            {phoneHint && <small id={"hawala-phone-" + side}>{t.whatsappPhone}</small>}
          </div>
          <div className="hawala-settlement">
            <span>{t.settlement}</span>
            <div
              role="group"
              aria-label={t[side] + " · " + t.settlement}
              aria-describedby={"hawala-settlement-" + side}
              className="workspace-segments"
            >
              {(["cash", "ledger"] as const).map((method) => (
                <button
                  type="button"
                  key={method}
                  aria-pressed={settlement === method}
                  disabled={method === "ledger" && !linked}
                  onClick={() => onChange({ ...party, settlement: method })}
                >
                  {t[method]}
                </button>
              ))}
            </div>
            <small id={"hawala-settlement-" + side} aria-live="polite">
              {t[hawalaEffect(side, party)]} ·{" "}
              {!linked ? t.chooseAccountFirst : settlement === "cash" ? t.cashHint : t.ledgerHint}
            </small>
          </div>
          {children}
        </>
      )}
    </fieldset>
  );
}

export function HawalaDialog({
  ledger,
  settings,
  numbering,
  onNumbers,
  rows,
  existing,
  repeated = false,
  initialDirection,
  initialRoute,
  canWrite,
  canRecord = canWrite,
  online = true,
  onClose,
  onRefreshAccounts,
  onSettled,
  onDenied,
  onLatest,
}: Props) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const outbox = useOutbox();
  const words = useTallyWords();
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const amount = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const reviewedAt = useRef(0);
  const currencies = ledger.enabled_currencies.filter((c) => !isMetal(c));
  const accounts = useMemo(() => ledger.people.filter(isTransferAccount), [ledger.people]);
  const [again, setAgain] = useState(false);
  const [draft, setDraft] = useState<HawalaDraft>(() => ({
    id: existing?.id ?? crypto.randomUUID(),
    calendar: settings?.calendar ?? (lang === "en" ? "miladi" : "shamsi"),
    direction: initialDirection,
    number: nextHawalaNumber(rows, numbering, {
      direction: initialDirection,
      occurred_at_ms: Date.now(),
      sender: {},
      recipient: {},
    }),
    currency: currencies.includes(ledger.default_entry_currency)
      ? ledger.default_entry_currency
      : (currencies[0] ?? ""),
    occurred_at_ms: Date.now(),
    origin: initialRoute?.origin ?? "",
    destination: initialRoute?.destination ?? "",
    district: "",
    amount: "",
    amountMode: settings?.amount_mode ?? "commission",
    sender: { name: "", phone: "", settlement: "cash" },
    recipient: { name: "", phone: "", settlement: "cash" },
  }));
  // A stray tap outside must not throw away a hawala that was started.
  const [touched, setTouched] = useState(false);
  const [picker, setPicker] = useState<Side | null>(null);
  const [adding, setAdding] = useState<{ side: Side; seed: HawalaAccountSeed } | null>(null);
  const [date, setDate] = useState(() => localDateValue(draft.occurred_at_ms));
  const day = validHawalaDay(date, localDateValue())
    ? new Date(date + "T12:00:00").getTime()
    : draft.occurred_at_ms;
  const { direction, sender, recipient } = draft;
  const toNumber: HawalaToNumber = { direction, sender, recipient, occurred_at_ms: day };
  // The suggestion follows the direction, the partner and the date, but only
  // into another count. New rows from a colleague never change it silently.
  const [suggested, setSuggested] = useState(() => ({
    revision: numbering.revision,
    hawala: toNumber,
    number: draft.number,
  }));
  if (
    (!existing || again) &&
    (suggested.revision !== numbering.revision ||
      !sameHawalaCount(numbering, suggested.hawala, toNumber))
  ) {
    const number = nextHawalaNumber(rows, numbering, toNumber);
    setSuggested({ revision: numbering.revision, hawala: toNumber, number });
    // A number that somebody typed stays.
    if (draft.number === suggested.number) setDraft({ ...draft, number });
  }
  // An unsent hawala that is changed is saved in place of the first one.
  const [replacing, setReplacing] = useState<JournalRow | null>(null);
  const [removing, setRemoving] = useState("");
  const others = useMemo(
    () => (replacing ? rows.filter((row) => row.id !== replacing.id) : rows),
    [rows, replacing],
  );
  const partner = hawalaPartner(toNumber);
  const numberTaken = useMemo(() => {
    const number = asciiDigits(draft.number.trim());
    const party = { relationship_id: partner || undefined };
    const hawala = { id: draft.id, number, direction, sender: party, recipient: party };
    return !!number && hawalaNumberUsed(others, numbering, hawala);
  }, [others, numbering, draft.id, draft.number, direction, partner]);
  const numberCopy = hawalaNumberCopy[lang];
  const byPartner = numbering.count === "partner";
  const duplicate = byPartner ? numberCopy.usedWith : t.duplicate;
  const numberHint =
    (existing && !again) || !byPartner || draft.number !== suggested.number
      ? ""
      : partner
        ? numberCopy.nextWith((direction === "sent" ? recipient : sender).name)
        : numberCopy.choose[direction];
  const calendar = draft.calendar ?? settings?.calendar ?? (lang === "en" ? "miladi" : "shamsi");
  const fee = hawalaCommissionCopy[lang];
  const bySides = draft.amountMode === "sides";
  const amountError = bySides ? fee.invalidSides : fee.invalid;
  let split: ReturnType<typeof previewHawalaAmounts> = null;
  let invalidFee = false;
  try {
    split = previewHawalaAmounts(draft);
  } catch {
    invalidFee = true;
  }
  // A note belongs to the customer it was written for. Settling in cash and
  // back keeps it, and choosing somebody else starts a new one.
  const [ownNotes, setOwnNotes] = useState<Partial<Record<Side, HawalaNote>>>({});
  const noteLanguage = useRef<Lang | null>(null);
  const [editingNote, setEditingNote] = useState<WebEntry | null>(null);
  const noteSource = { number: draft.number.trim(), about: hawalaDetails(draft) };
  function noteFor(side: Side): HawalaNote {
    const { relationship_id } = draft[side];
    return (
      ownNotes[side] ?? {
        language: hawalaNoteLanguage(
          ledger,
          accounts.find((account) => account.relationship_id === relationship_id),
        ),
        follows: "all",
        words: "",
      }
    );
  }
  const [review, setReview] = useState<{
    input: HawalaInput;
    book: WebLedger;
    change?: HawalaChange;
    impacts: HawalaReview;
    notes?: HawalaNotes;
  } | null>(null);
  const [history, setHistory] = useState(false);
  const [confirmedRevision, setConfirmedRevision] = useState(0);
  const [recordedID, setRecordedID] = useState("");
  const [correction, setCorrection] = useState<{
    previous: HawalaRecord;
    action: HawalaChange["action"];
  } | null>(null);
  const [reason, setReason] = useState("");
  const saved = correction || replacing || again ? null : existing;
  const unsent = existing?.unsent;
  const cancelling = correction?.action === "cancel";
  const [busy, setBusy] = useState(false);
  const stale =
    (!!correction && existing?.revision !== correction.previous.revision) ||
    // While it is saved, the new one takes its place in the journal.
    (!!replacing && !busy && !canReplaceUnsent(unsent));
  const [error, setError] = useState("");
  const [credit, setCredit] = useState<"ok" | "loading" | "over" | "unavailable">("ok");
  const details = saved ?? review?.input;
  const phase = history
    ? "history"
    : saved
      ? "details"
      : review
        ? "review"
        : cancelling
          ? "cancel"
          : correction || replacing
            ? "edit"
            : "create";
  const previousPhase = useRef(phase);
  const places = useMemo(
    () => [
      ...new Set(
        rows.flatMap((row) => (row.cancelled ? [] : [row.origin, row.destination])).filter(Boolean),
      ),
    ],
    [rows],
  );
  const writable = !limitedWebBook(ledger) && canActInWebBook(ledger, "entry.create");
  const canEdit = writable && canActInWebBook(ledger, "entry.amend");
  const canCancel = writable && canActInWebBook(ledger, "entry.delete");
  const allowed = correction ? canWrite : canRecord;
  const canAddAccount =
    allowed &&
    !busy &&
    !stale &&
    (correction ? canEdit : writable) &&
    canActInWebBook(ledger, "person.add");
  const disabled =
    busy ||
    adding !== null ||
    picker !== null ||
    !allowed ||
    stale ||
    !(correction ? (cancelling ? canCancel : canEdit) : writable) ||
    credit === "loading";
  function openDraft(row: HawalaRecord) {
    setDraft({
      ...hawalaEditDraft(row, settings?.amount_mode ?? draft.amountMode ?? "commission"),
      occurred_at_ms: Date.now(),
    });
    setDate(localDateValue(row.occurred_at_ms));
    setError("");
  }
  function startCorrection(action: HawalaChange["action"]) {
    if (
      !saved ||
      unsent ||
      saved.cancelled ||
      !canWrite ||
      !(action === "edit" ? canEdit : canCancel)
    )
      return;
    if (action === "cancel") {
      // Show what will come off each account on the question itself. Keep the
      // version, notes and credit checks of an ordinary review.
      try {
        const input = hawalaInputOf(saved);
        const impacts = reviewHawala(ledger, saved, null);
        const notes = ledger.hawala_notes && impacts.accounts.length
          ? hawalaChangeNotes(ledger, saved, null, impacts.accounts) : undefined;
        reviewedAt.current = performance.now();
        setCredit(impacts.accounts.length ? "loading" : "ok");
        setReview({ input, book: ledger, impacts, notes, change: {
          action, id: crypto.randomUUID(), reason: "", expected_revision: saved.revision,
        } });
      } catch {
        setError(t.changed);
        return;
      }
    }
    openDraft(saved);
    setReason("");
    setCorrection({ previous: saved, action });
  }
  function recordAgain() {
    if (!saved?.cancelled || !canRecord || !writable) return;
    const copy = hawalaEditDraft(saved, settings?.amount_mode ?? "commission");
    const number = nextHawalaNumber(rows, numbering, saved);
    setSuggested({ revision: numbering.revision, hawala: saved, number });
    setDraft({ ...copy, id: crypto.randomUUID(), number });
    setDate(localDateValue(copy.occurred_at_ms));
    setOwnNotes({});
    setReason("");
    setError("");
    setAgain(true);
  }
  // The server never had it, so it needs no correction in the history.
  function startReplacing() {
    if (!saved || !canReplaceUnsent(unsent) || !canRecord || !writable) return;
    openDraft(saved);
    const work = outbox.items.find((item) => item.id === unsent!.id)?.op;
    const written: Partial<Record<Side, HawalaNote>> = {};
    for (const side of sides) {
      const { relationship_id: id = "" } = saved[side];
      const text = work?.action === "hawala" && work.notes?.[hawalaNoteKey(id, saved.currency)];
      if (!text) continue;
      const about = { ...hawalaDetails(saved), number: saved.number };
      const account = accounts.find((row) => row.relationship_id === id);
      written[side] = openHawalaNote(
        { note: text, hawala_description: about },
        hawalaNoteLanguage(ledger, account),
      ).note;
    }
    setOwnNotes(written);
    setReplacing(saved);
  }
  function change(values: Partial<HawalaDraft>) {
    setError("");
    setTouched(true);
    setDraft((old) => ({ ...old, ...values }));
  }
  function changeParty(side: Side, party: HawalaParty) {
    if (party.relationship_id !== draft[side].relationship_id)
      setOwnNotes((old) => ({ ...old, [side]: undefined }));
    change({ [side]: party });
  }
  const shown: HawalaSummaryRow = {
    ...draft,
    amount_minor: null,
    ...draftHawalaFace(draft),
    calendar,
    occurred_at_ms: day,
  };

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    // Start with the amount, except on a phone, where the keyboard would
    // cover half of the form before anyone has seen it.
    (window.matchMedia(PHONE).matches ? title.current : (amount.current ?? title.current))?.focus();
    return () => node.close();
  }, []);
  useEffect(() => {
    if (previousPhase.current === phase) return;
    previousPhase.current = phase;
    if (content.current) content.current.scrollTop = 0;
    title.current?.focus();
  }, [phase]);
  useEffect(
    () => (replacing?.unsent ? holdOutboxItem(replacing.unsent.id) : undefined),
    [replacing],
  );
  useEffect(() => {
    if (!review?.impacts.accounts.length) return;
    const { vault_id: vault } = review.book;
    const controller = new AbortController();
    let left = false;
    // Without a server nobody should wait here. The last limits still help.
    const timer = outbox.enabled ? setTimeout(() => controller.abort(), 4_000) : undefined;
    void loadWebCreditPolicies(vault, controller.signal)
      .catch(async (cause) => {
        const session = outbox.enabled && getWebSession();
        const kept = session && !left && (await readLimitsCopy(session, vault));
        if (!kept) throw cause;
        return kept;
      })
      .then((policies) => {
        if (!left) setCredit(exceedsHawalaCredit(review.impacts, policies) ? "over" : "ok");
      })
      .catch(() => {
        if (!left) setCredit("unavailable");
      });
    return () => {
      left = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [review, outbox.enabled]);

  // Exactly what each account will say, so the review can show it.
  function notesFor(input: HawalaInput, impacts: HawalaReview): HawalaNotes | undefined {
    if (ledger.hawala_notes !== true || !(impacts.accounts.length || replacing)) return;
    if (correction)
      return hawalaChangeNotes(
        ledger,
        correction.previous,
        cancelling ? null : input,
        impacts.accounts,
      );
    const notes: HawalaNotes = {};
    const source = { number: input.number, about: hawalaDetails(input) };
    for (const side of sides) {
      const { relationship_id } = input[side];
      if (!relationship_id || hawalaSettlement(input[side]) !== "ledger") continue;
      notes[hawalaNoteKey(relationship_id, input.currency)] = savedHawalaNote(
        noteFor(side),
        source,
      );
    }
    return notes;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled || submitting.current || saved) return;
    setError("");
    const explanation = reason.trim();
    if (correction && (!explanation || Array.from(explanation).length > 240 ||
        /[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069]/u.test(explanation)))
      return setError(t.reasonRequired);
    if (!review) {
      if (
        draft.sender.relationship_id &&
        draft.sender.relationship_id === draft.recipient.relationship_id
      )
        return setError(t.sameCustomer);
      // Another device can archive or share a customer while a hawala waits here.
      const gone = sides.find((side) => {
        const { relationship_id: id } = draft[side];
        return id && !accounts.some((account) => account.relationship_id === id);
      });
      if (gone && !correction)
        return setError(`${draft[gone].name}: ${refusalText("person_read_only", lang)}`);
      try {
        if (!cancelling && invalidFee) {
          dialog.current
            ?.querySelector<HTMLInputElement>('.hawala-basics input[aria-invalid="true"]')
            ?.focus();
          return;
        }
        const previous = correction?.previous ?? null;
        const before = previous ?? replacing;
        const input =
          cancelling && previous
            ? hawalaInputOf(previous)
            : makeHawala(
                {
                  ...draft,
                  occurred_at_ms:
                    entryTimestamp(date, draft.occurred_at_ms, before?.occurred_at_ms) ?? 0,
                },
                currencies,
              );
        if (hawalaNumberUsed(others, numbering, input)) return setError(duplicate);
        if (previous && !cancelling && sameHawalaInput(previous, input))
          return setError(t.noChanges);
        const change: HawalaChange | undefined =
          correction && previous
            ? {
                id: crypto.randomUUID(),
                action: correction.action,
                expected_revision: previous.revision,
                reason: explanation,
              }
            : undefined;
        // The balances have the one it replaces already, if that one counts.
        const counted = replacing && hawalaCounts(replacing) ? replacing : previous;
        const impacts = reviewHawala(ledger, counted, cancelling ? null : input);
        reviewedAt.current = event.timeStamp;
        setCredit(impacts.accounts.length ? "loading" : "ok");
        setReview({ input, book: ledger, change, impacts, notes: notesFor(input, impacts) });
      } catch {
        setError(t.invalid);
      }
      return;
    }
    // The second half of a double tap on Review must not also confirm.
    if (event.timeStamp - reviewedAt.current < 500) return;
    submitting.current = true;
    setBusy(true);
    try {
      let finished = false;
      function finish(record?: HawalaRecord, id = record?.id ?? "") {
        finished = true;
        if (record) setConfirmedRevision(record.revision);
        setRecordedID(id);
        setAgain(false);
        setCorrection(null);
        setReplacing(null);
        setReview(null);
        setCredit("ok");
        setReason("");
        onSettled(record, id);
      }
      const confirmed = (record: HawalaRecord) => finish(record);
      if (review.change && correction) {
        await changeWebHawala(
          review.book,
          correction.previous,
          review.input,
          cancelling ? { ...review.change, reason: explanation } : review.change,
          confirmed,
          review.notes,
        );
      } else {
        const replaces = replacing ? unsent?.id : undefined;
        const { book, input, notes } = review;
        const id = await createWebHawala(book, input, confirmed, notes, replaces);
        // It is saved here, and the journal shows how far it got.
        if (!finished) finish(undefined, id);
        if (noteLanguage.current) rememberHawalaNoteLanguage(ledger.vault_id, noteLanguage.current);
      }
    } catch (cause) {
      onSettled();
      if (hasPendingWebWrite()) {
        onClose();
        return;
      }
      const code =
        cause instanceof WebApiError || cause instanceof WebLedgerError ? cause.code : "";
      if (!cancelling) {
        setReview(null);
        setCredit("ok");
      }
      if (code === "transaction_forbidden" && onDenied) return onDenied();
      const messages: Record<string, string> = {
        hawala_upgrade_required: t.upgrade,
        hawala_conflict: t.stale,
        hawala_cancelled: t.stale,
        hawala_number_taken: duplicate,
        transfer_customer_pending: t.customerPending,
        credit_limit_exceeded: t.credit,
        stale_hawala: t.changed,
        person_read_only: t.changed,
        transfer_requires_private_accounts: t.changed,
        transaction_forbidden: t.access,
        permission_denied: t.access,
        insufficient_role: t.access,
        invalid_hawala: t.invalid,
        invalid_hawala_change: t.invalid,
      };
      if (Object.hasOwn(messages, code)) return setError(messages[code]);
      // Work that this device keeps was not saved at all after an error.
      const lost = outbox.enabled && !review.change;
      if (!lost) return setError(t.storage);
      setError(refusalText(code, lang) ?? mutationError(cause, workspaceCopy[lang]));
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  }
  function stepBack() {
    if (picker) return setPicker(null);
    if (history) return setHistory(false);
    if (!review && !correction && !replacing && !again) return onClose();
    if (!review) setAgain(false);
    if (!review || stale || cancelling) {
      setCorrection(null);
      setReplacing(null);
    }
    setError("");
    setReview(null);
    setCredit("ok");
  }
  function heading() {
    if (history) return t.history;
    if (cancelling) return t.cancelHawala;
    if (review) return t.review;
    if (again || replacing?.unsent?.state === "refused") return words.edit("recordAgain");
    if (correction || replacing) return t.edit;
    if (saved?.unsent) return saved.unsent.state === "refused" ? t.refused : t.notSent;
    if (
      saved &&
      !saved.cancelled &&
      (saved.revision === confirmedRevision || saved.id === recordedID)
    )
      return t.saved;
    return existing ? t.title : t.new;
  }
  const sharing =
    !!settings && !!details && !cancelling && !history && (!saved || hawalaCounts(saved));
  const editing = phase === "create" || phase === "edit";
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog hawala-dialog"
      data-layout={editing ? "edit" : sharing ? "share" : "single"}
      data-keep={saved ? "false" : touched || undefined}
      data-steps={1 + [picker, history, correction ?? replacing ?? again, (!cancelling && review), removing].filter(Boolean).length}
      data-peek={picker || history || review ? "" : undefined}
      aria-labelledby="hawala-title"
      onCancel={(event) => {
        event.preventDefault();
        if (removing && !busy) setRemoving("");
        else if (!adding && !editingNote && !busy) stepBack();
      }}
    >
      {removing ? (
        <RemoveHawalaStep
          id={removing}
          current={saved?.unsent}
          busy={busy}
          setBusy={setBusy}
          onRemoved={onClose}
          onClose={() => setRemoving("")}
        />
      ) : (
      <form onSubmit={submit}>
        <div className="workspace-dialog-heading">
          <div className="workspace-dialog-path">
            <span className="workspace-dialog-crumb">
              <Icon name="transfer" />
              <span>{existing && !again ? <bdi>#{existing.number}</bdi> : t.title}</span>
            </span>
            <ChevronRight aria-hidden="true" />
            <h2 id="hawala-title" ref={title} tabIndex={-1}>
              {heading()}
            </h2>
          </div>
          <button
            type="button"
            className="workspace-icon-button"
            aria-label={t.close}
            disabled={busy}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="hawala-panel-content" ref={content}>
          <div className="hawala-main">
            {history && saved ? (
              <HawalaVersions
                key={saved.revision}
                vault={ledger.vault_id}
                row={saved}
                calendar={settings?.calendar}
                onDenied={onDenied}
                onLatest={onLatest}
              />
            ) : details ? (
              <>
                {saved?.cancelled && <p className="hawala-cancelled-label">{t.cancelled}</p>}
                {saved && <UnsentHawalaNote unsent={saved.unsent} repeated={repeated} />}
                {correction && !cancelling && (
                  <>
                    <h3>{t.previous}</h3>
                    <HawalaSummary row={correction.previous} calendar={settings?.calendar} />
                    <h3>{t.current}</h3>
                  </>
                )}
                <HawalaSummary
                  row={details}
                  cancelled={saved?.cancelled}
                  calendar={settings?.calendar}
                />
                {saved && !unsent && (
                  <button type="button" className="workspace-button ghost hawala-history-link"
                    disabled={!online} onClick={() => setHistory(true)}>
                    <History aria-hidden="true" />{words.edit("hawalaHistory")}
                  </button>
                )}
                {review?.change && !cancelling && (
                  <p className="hawala-reason">
                    {t.reason} · <bdi>{review.change.reason}</bdi>
                  </p>
                )}
                {review && (
                  <HawalaImpacts
                    review={review.impacts}
                    calendar={details.calendar ?? settings?.calendar}
                    notes={review.notes}
                  />
                )}
                {saved && (
                  <HawalaNoteAccess.Provider
                    value={
                      canWrite && canEdit && !unsent && ledger.hawala_notes === true
                        ? { ledger, edit: setEditingNote, refresh: onRefreshAccounts }
                        : undefined
                    }
                  >
                    <HawalaAccountNotes ledger={ledger} hawala={saved.id} />
                  </HawalaNoteAccess.Provider>
                )}
                {saved && !unsent && !online && outbox.enabled && (
                  <p className="workspace-dialog-description">{t.needsInternet}</p>
                )}
                {!saved && (
                  <>
                    {credit === "loading" && (
                      <p className="workspace-dialog-description" role="status">
                        {formCopy[lang].checkingCredit}
                      </p>
                    )}
                    {credit === "over" && (
                      <p className="workspace-form-error" role="alert">
                        {transferCopy[lang].creditWarning}
                      </p>
                    )}
                    {credit === "unavailable" && <p role="status">{creditCopy[lang].loadError}</p>}
                    <p className="workspace-dialog-description">
                      {cancelling ? words.edit("hawalaCancelBody") : correction ? t.changeWarning : t.recordOnly}
                    </p>
                  </>
                )}
              </>
            ) : (
              <>
                <section className="hawala-fields hawala-start" aria-label={formCopy[lang].details}>
                  <div className="hawala-field">
                    <span>{t.direction}</span>
                    <div
                      className="workspace-segments hawala-direction"
                      role="group"
                      aria-label={t.direction}
                    >
                      {(["sent", "received"] as const).map((direction) => (
                        <button
                          key={direction}
                          type="button"
                          className={direction}
                          aria-pressed={draft.direction === direction}
                          onClick={() => change({ direction })}
                        >
                          {direction === "sent" ? (
                            <ArrowUpRight aria-hidden="true" />
                          ) : (
                            <ArrowDownLeft aria-hidden="true" />
                          )}
                          {t[direction]}
                        </button>
                      ))}
                    </div>
                  </div>
                  <HawalaNumberField
                    value={draft.number}
                    wide={!!numberHint || suggested.number.length > 9}
                    hint={numberHint}
                    used={numberTaken ? duplicate : ""}
                    next={numberTaken ? nextHawalaNumber(rows, numbering, toNumber) : ""}
                    onChange={(number) => change({ number })}
                    onSettings={onNumbers}
                  />
                  <div className="hawala-when">
                    <HawalaDateField
                      label={t.date}
                      value={date}
                      calendar={calendar}
                      today={localDateValue()}
                      onChange={(value) => {
                        setDate(value);
                        setTouched(true);
                      }}
                    />
                    <HawalaCalendarChoice
                      value={calendar}
                      onChange={(value) => {
                        change({ calendar: value });
                        if (!validHawalaDay(date, localDateValue()))
                          setDate(localDateValue(draft.occurred_at_ms));
                      }}
                    />
                  </div>
                </section>
                <section
                  className="hawala-fields hawala-basics"
                  aria-label={formCopy[lang].amounts}
                >
                  <div className="hawala-field">
                    <label htmlFor="hawala-amount">{bySides ? fee.senderAmount : t.amount}</label>
                    <div className="workspace-joined">
                      <input
                        id="hawala-amount"
                        ref={amount}
                        required
                        dir="ltr"
                        autoComplete="off"
                        placeholder="0.00"
                        inputMode="decimal"
                        maxLength={24}
                        aria-invalid={bySides && invalidFee}
                        value={(bySides ? draft.senderAmount : draft.amount) ?? ""}
                        onChange={(e) =>
                          change({ [bySides ? "senderAmount" : "amount"]: e.target.value })
                        }
                      />
                      <SelectField
                        dir="ltr"
                        aria-label={t.currency}
                        value={draft.currency}
                        options={currencies.map((value) => ({ value, label: value }))}
                        onValueChange={(currency) => change({ currency })}
                      />
                    </div>
                  </div>
                  {bySides ? (
                    <label>
                      {fee.recipientAmount}
                      <input
                        required
                        dir="ltr"
                        autoComplete="off"
                        placeholder="0.00"
                        inputMode="decimal"
                        maxLength={24}
                        aria-invalid={invalidFee}
                        value={draft.recipientAmount ?? ""}
                        onChange={(e) => change({ recipientAmount: e.target.value })}
                      />
                    </label>
                  ) : (
                    <label>
                      {fee.commission}
                      <input
                        dir="ltr"
                        autoComplete="off"
                        placeholder="0.00"
                        inputMode="decimal"
                        maxLength={24}
                        aria-invalid={invalidFee}
                        value={draft.commission ?? ""}
                        onChange={(e) => change({ commission: e.target.value })}
                      />
                    </label>
                  )}
                  {invalidFee && (
                    <small className="hawala-fee-error" role="alert">
                      {amountError}
                    </small>
                  )}
                  {(bySides ? split : draft.commission?.trim()) && (
                    <div className="hawala-split">
                      {bySides ? (
                        <div className="hawala-auto-fee">
                          <span>{fee.automatic}</span>
                          <output dir="ltr" aria-label={fee.automatic} aria-live="polite">
                            {split && money(BigInt(split.commission)) + " " + draft.currency}
                          </output>
                        </div>
                      ) : (
                        <label className="hawala-deduct">
                          {fee.deduct}
                          <input
                            type="checkbox"
                            role="switch"
                            className="workspace-switch"
                            checked={draft.deductCommission ?? true}
                            onChange={(event) => change({ deductCommission: event.target.checked })}
                          />
                        </label>
                      )}
                      {!bySides && split && (
                        <div className="hawala-legs" aria-live="polite">
                          {sides.map((side) => (
                            <div key={side}>
                              <span>{side === "sender" ? fee.collect : fee.pay}</span>
                              <strong
                                className={side === "sender" ? "hawala-collect" : "hawala-pay"}
                                dir="ltr"
                              >
                                {money(BigInt(split[side]))} {draft.currency}
                              </strong>
                            </div>
                          ))}
                        </div>
                      )}
                      {split && <small>{fee.slip}</small>}
                    </div>
                  )}
                </section>
                <section className="hawala-route" aria-label={t.route}>
                  <div className="hawala-places">
                    {(["origin", "swap", "destination"] as const).map((key) =>
                      key === "swap" ? (
                        <button
                          type="button"
                          className="workspace-button icon-only hawala-swap"
                          key={key}
                          title={formCopy[lang].swap}
                          aria-label={formCopy[lang].swap}
                          disabled={!draft.origin.trim() || !draft.destination.trim()}
                          onClick={() =>
                            change({
                              origin: draft.destination,
                              destination: draft.origin,
                              district: "",
                              address: "",
                            })
                          }
                        >
                          <ArrowLeftRight aria-hidden="true" />
                        </button>
                      ) : (
                        <label key={key}>
                          {t[key]}
                          <input
                            type="text"
                            dir="auto"
                            maxLength={80}
                            required={key === "destination"}
                            placeholder={key !== "destination" ? t.optional : ""}
                            list="hawala-places"
                            value={draft[key]}
                            onChange={(e) => change({ [key]: e.target.value })}
                          />
                        </label>
                      ),
                    )}
                    <datalist id="hawala-places">
                      {places.map((place) => (
                        <option key={place} value={place} />
                      ))}
                    </datalist>
                  </div>
                  <div className="hawala-fields hawala-delivery">
                    <label>
                      {t.district}
                      <input
                        type="text"
                        dir="auto"
                        maxLength={80}
                        placeholder={t.optional}
                        value={draft.district}
                        onChange={(e) => change({ district: e.target.value })}
                      />
                    </label>
                    <label>
                      {t.address}
                      <input
                        type="text"
                        dir="auto"
                        maxLength={240}
                        value={draft.address ?? ""}
                        placeholder={t.optional}
                        onChange={(e) => change({ address: e.target.value })}
                      />
                    </label>
                  </div>
                </section>
                <div className="hawala-parties">
                  {sides.map((side) => (
                    <HawalaPartyFields
                      key={side}
                      side={side}
                      party={draft[side]}
                      accounts={accounts}
                      showNumbers={webCustomerNumbersAvailable(ledger)}
                      rows={rows}
                      choosing={picker === side}
                      setChoosing={(open) =>
                        setPicker((current) => (open ? side : current === side ? null : current))
                      }
                      onAddAccount={canAddAccount ? (seed) => setAdding({ side, seed }) : undefined}
                      onChange={(party) => changeParty(side, party)}
                    >
                      {!correction &&
                        ledger.hawala_notes === true &&
                        hawalaSettlement(draft[side]) === "ledger" && (
                          <HawalaNoteField
                            label={hawalaNoteCopy[lang].field(draft[side].name)}
                            hint={hawalaNoteCopy[lang].hint(draft[side].name)}
                            note={noteFor(side)}
                            source={noteSource}
                            onChange={(note) => {
                              if (note.language !== noteFor(side).language)
                                noteLanguage.current = note.language;
                              setTouched(true);
                              setOwnNotes((old) => ({ ...old, [side]: note }));
                            }}
                          />
                        )}
                    </HawalaPartyFields>
                  ))}
                </div>
              </>
            )}
            {correction && (!review || cancelling) && (
              <label className="hawala-reason">
                {cancelling ? words.edit("hawalaReason") : t.reason}
                <input
                  type="text"
                  dir="auto"
                  autoComplete="off"
                  autoFocus={cancelling}
                  required
                  maxLength={240}
                  placeholder={t.reasonHint}
                  value={reason}
                  onChange={(event) => {
                    setReason(event.target.value);
                    setTouched(true);
                    setError("");
                  }}
                />
              </label>
            )}
          </div>
          {editing && (
            <aside className="hawala-side" aria-label={t.preview}>
              <h3>{t.preview}</h3>
              <HawalaSummary row={shown} calendar={settings?.calendar} />
            </aside>
          )}
          {sharing && (
            <HawalaActions
              key={details.id}
              row={details}
              settings={settings}
              previewOnly={!saved}
            />
          )}
        </div>
        <div className="hawala-panel-end">
          {(error || stale) && (
            <p className="workspace-form-error" role="alert">
              {stale ? t.stale : error}
            </p>
          )}
          {/* The keys keep each button its own element. Without them, a pressed
              "Cancel hawala" turns into the submit button and submits the form. */}
          <div className="workspace-dialog-footer">
            {history ? (
              <button type="button" className="workspace-button" onClick={() => setHistory(false)}>
                {t.back}
              </button>
            ) : saved?.unsent ? (
              canReplaceUnsent(unsent) && (
                <RecordActions
                  start={writable ? recordBarButton(
                    { action: unsent?.state === "refused" ? "recordAgain" : "edit" },
                    words, startReplacing, { disabled: !canRecord }) : null}
                  end={recordBarButton({ action: "delete" }, words, () => setRemoving(saved.unsent!.id))}
                />
              )
            ) : saved ? (
              <RecordActions
                start={saved.cancelled
                  ? writable ? recordBarButton({ action: "recordAgain" }, words, recordAgain, { disabled: !canRecord }) : null
                  : canEdit ? recordBarButton({ action: "edit" }, words,
                    () => startCorrection("edit"), { disabled: !canWrite }) : null}
                end={!saved.cancelled && canCancel ? {
                  label: words.edit("cancelHawala"), icon: "close", red: true, disabled: !canWrite,
                  onPress: () => startCorrection("cancel"),
                } : null}
              />
            ) : (
              <>
                <button
                  key="back"
                  type="button"
                  className="workspace-button"
                  disabled={busy}
                  onClick={stepBack}
                >
                  {cancelling ? words.edit("keep") : review || correction || replacing || picker || again ? t.back : t.cancel}
                </button>
                <button
                  key="submit"
                  type="submit"
                  className={`workspace-button ${review && cancelling ? "danger" : "primary"}`}
                  disabled={disabled}
                >
                  {busy
                    ? workspaceCopy[lang].saving
                    : review
                      ? cancelling
                        ? t.confirmCancel
                        : correction
                          ? t.saveChanges
                          : t.confirm
                      : t.review}
                  {!busy && <EnterKey />}
                </button>
              </>
            )}
          </div>
        </div>
      </form>
      )}
      {adding && (
        <HawalaAccountDialog
          side={adding.side}
          seed={adding.seed}
          ledger={ledger}
          canAdd={canAddAccount}
          onRefresh={onRefreshAccounts}
          onClose={() => setAdding(null)}
          onSelect={(account) => {
            changeParty(adding.side, chooseHawalaAccount(draft[adding.side], account, adding.seed));
            setPicker((current) => (current === adding.side ? null : current));
            setAdding(null);
          }}
        />
      )}
      {editingNote && (
        <HawalaNoteDialog
          ledger={ledger}
          entry={editingNote}
          onClose={() => setEditingNote(null)}
          onRefresh={onRefreshAccounts}
        />
      )}
    </dialog>
  );
}
