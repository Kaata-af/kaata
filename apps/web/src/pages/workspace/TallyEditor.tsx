// The form of a private tally: everything that can be wrong with it, in the order of
// the phone app. "Record again" opens the locks in the same form: it writes a new
// tally and deletes the old one after it.
import { Lock } from "lucide-react";
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  balanceWithout,
  canClassifyReceipt,
  isFineMetal,
  receiptForTally,
  type EntryFacts,
  type ReceiptMethod,
  type RecordQuestion,
  type Side,
} from "../../lib/mobile-domain";
import { getWebSession } from "../../lib/web-auth";
import { moveEntryToPerson } from "../../lib/web-entry-corrections";
import type { TallyStock } from "../../lib/web-inventory";
import {
  createWebEntry,
  deleteWebEntry,
  hasPendingWebWrite,
  saveTallyStock,
  updateWebEntry,
  WebStockError,
  type WebEntry,
  type WebEntryInput,
  type WebLedger,
  type WebPerson,
} from "../../lib/web-ledger";
import { waitsForLimit } from "../../lib/web-outbox";
import { limitedWebBook } from "../../lib/web-visibility";
import { workspaceCopy } from "./copy";
import { CurrencyPicker } from "./CurrencySettings";
import { EntryCalculator } from "./EntryCalculator";
import { inventoryCopy } from "./inventory-copy";
import { MetalWeight } from "./MetalWeight";
import { amountInput, entryTimestamp, localDateValue, localTimeValue } from "./model";
import { QuestionStep } from "./QuestionStep";
import { ReceiptMethodPicker } from "./ReceiptMethodPicker";
import { useStockPicker } from "./StockPicker";
import { forgetLeft, rememberLeft } from "./tally-again";
import { privateRecord } from "./tally-entry";
import {
  AmountField,
  DayField,
  FieldLabel,
  NoteField,
  SideTiles,
  TallyDialog,
  type FormLine,
} from "./TallyFields";
import { amountText, balanceWith, thenText, typedMinor } from "./tally-form-model";
import { refusedText } from "./tally-problem";
import { shortName, type TallyWords } from "./tally-words";
import { TallyPartyPicker } from "./TallyPartyPicker";
import { WebProAccess } from "./WebPro";
import { mutationError } from "./WorkspaceModal";

export type SavedTally = {
  id: string;
  /** A strict credit limit has to be checked first. */
  waits: boolean;
  /** The customer it was moved to. */
  movedTo?: WebPerson;
  /** The new one stands, and the old one could not be deleted. */
  left?: boolean;
};

export function TallyEditor({
  ledger,
  person,
  entry,
  live,
  facts,
  again: startAgain = false,
  hasOld = true,
  canMove,
  removal,
  balanceOf,
  hideTotals,
  words,
  onMoving,
  onSaved,
  onUnsure,
  onClose,
}: {
  ledger: WebLedger;
  person: WebPerson;
  /** The tally as it was pressed. */
  entry: WebEntry;
  /** The same one in the list now, or null when it is gone. */
  live: WebEntry | null;
  facts: EntryFacts;
  /** It opens as "Record again". */
  again?: boolean;
  /** The old one still stands, and saving deletes it. */
  hasOld?: boolean;
  /** This person may take it to another customer: delete here and write there. */
  canMove: boolean;
  /** The question before deleting, asked inside the form. */
  removal: { question: RecordQuestion; confirm: (question: RecordQuestion) => Promise<void> } | null;
  /** What the account comes to now, in cents, or null for a seat that may not see it. */
  balanceOf: (currency: string) => number | null;
  hideTotals: boolean;
  words: TallyWords;
  /** It is about to leave this customer. The answer takes that back. */
  onMoving: (to: WebPerson) => () => void;
  onSaved: (saved: SavedTally) => void;
  /** The save got no answer. The page offers to check it. */
  onUnsure: () => void;
  onClose: () => void;
}) {
  const { lang } = words;
  const c = workspaceCopy[lang];
  const t = inventoryCopy[lang];
  const gold = useContext(WebProAccess) === "active";
  const [again, setAgain] = useState(startAgain);
  // What the form compares with. It follows a change from another device.
  const [base, setBase] = useState(entry);
  const [party, setParty] = useState(person);
  const [amount, setAmount] = useState(() => amountText(moneyMinor(entry)));
  const [side, setSide] = useState<Side>(sideOfEntry(entry));
  const [code, setCode] = useState(entry.currency);
  const [method, setMethod] = useState<ReceiptMethod | null>(entry.receipt_method ?? null);
  const [date, setDate] = useState(() => localDateValue(entry.created_at));
  const [time, setTime] = useState(() => localTimeValue(entry.created_at));
  const [note, setNote] = useState(entry.note ?? "");
  const [openedAt] = useState(Date.now);
  const [cover, setCover] = useState<"party" | "question" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [asked, setAsked] = useState("");
  /** The tally itself is saved, and its products are not. */
  const [partial, setPartial] = useState<WebStockError | null>(null);
  const submitting = useRef(false);

  const type = side === "gave" ? "debt" : "payment";
  const stock = useStockPicker({
    vaultID: limitedWebBook(ledger) ? "" : ledger.vault_id,
    source: { kind: "private", entryID: entry.id },
    direction: type === "debt" ? "out" : "in",
    currency: code,
    amount,
    setAmount,
    disabled: busy || !!partial,
  });

  const changedElsewhere = !!live && live.current_event_id !== base.current_event_id;
  useEffect(() => {
    // The new values stand beside the fields, and what was typed stays.
    if (!live || !changedElsewhere || submitting.current) return;
    setBase(live);
    setError(words.edit("changedElsewhere"));
  }, [live, changedElsewhere, words]);
  const goneElsewhere = hasOld && !live;

  const before = privateRecord(base);
  const wasMinor = moneyMinor(base);
  const wasSide = sideOfEntry(base);
  const minor = typedMinor(amount);
  const terms = minor === null ? null : { minor, side };
  const occurred = entryTimestamp(date, openedAt, base.created_at, time);
  const text = note.trim() || null;
  const receipt = receiptForTally(type, code, !!stock.lines.length, method);
  const moves = party.relationship_id !== base.relationship_id;
  const different = {
    amount: minor !== wasMinor || code !== base.currency,
    side: side !== wasSide,
    date: occurred !== base.created_at,
    note: text !== (base.note?.trim() || null),
  };
  const changed =
    Object.values(different).some(Boolean) ||
    moves ||
    receipt !== (base.receipt_method ?? null) ||
    stock.changed;

  // What can't change on a saved tally. "Record again" opens all of it.
  const products = facts.stock.length > 0 || stock.locked;
  const lock = again
    ? null
    : products && !stock.checkingLink
      ? "stock"
      : facts.photos
        ? "photo"
        : facts.cash
          ? "cash"
          : null;
  const currencies = useMemo(
    () => [...new Set([base.currency, code, ...ledger.enabled_currencies])],
    [base.currency, code, ledger.enabled_currencies],
  );
  const movable = canMove && ledger.enabled_currencies.includes(base.currency);

  const line = ((): FormLine => {
    if (partial) return { text: partial.retryable ? t.partial : t.failedLink, alert: true };
    if (error) return { text: error, alert: true };
    if (goneElsewhere) return { text: words.edit("whyGone"), alert: true };
    if (!again && !changed) return { text: words.edit("unchanged") };
    if (!terms) return { text: c.amountInvalid };
    if (occurred === null) return { text: c.dateInvalid };
    const start = again && hasOld ? words.edit("againHow") : "";
    const here = shortName(person.name);
    // What stays here once the old one no longer counts.
    const rest = (currency: string) => {
      const now = balanceOf(currency);
      return now === null || !hasOld || currency !== base.currency
        ? now
        : balanceWithout(now, [before]);
    };
    const then = moves
      ? thenText(here, rest(base.currency), base.currency)
      : thenText(here, balanceWith(rest(code), terms), code);
    const last = then ? words.text(then) : "";
    if (!moves) return { text: [start, last].filter(Boolean).join(" ") };
    return {
      text: [start, `${words.edit("moves", { name: party.name })}.`, last]
        .filter(Boolean)
        .join(" "),
    };
  })();

  const ready = partial
    ? partial.retryable
    : !!terms && occurred !== null && !stock.invalid && !goneElsewhere && (again || changed);

  function failed(cause: unknown) {
    if (cause instanceof WebStockError) return setPartial(cause);
    if (hasPendingWebWrite()) return onUnsure();
    const reason = (cause as { code?: unknown } | null)?.code;
    setError(
      /stale|conflict|changed|read_only/.test(String(reason ?? ""))
        ? words.edit("changedElsewhere")
        : mutationError(cause, c),
    );
  }

  async function finish(id: string) {
    if (!again) return onSaved({ id, waits: waitsForLimit(id) });
    if (!hasOld) return onSaved({ id, waits: waitsForLimit(id) });
    rememberLeft({ vault: ledger.vault_id, old: base.id, new: id });
    // While the limit is not checked the new one does not count, so the old one stays.
    if (waitsForLimit(id)) return onSaved({ id, waits: true, left: true });
    try {
      await deleteWebEntry(ledger, base);
    } catch {
      return onSaved({ id, waits: false, left: true });
    }
    forgetLeft(ledger.vault_id, base.id);
    onSaved({ id, waits: false });
  }

  async function save() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      if (partial) {
        const session = getWebSession();
        if (!session) throw new Error(c.sessionEnded);
        await saveTallyStock(session, ledger.vault_id, partial.change);
        setPartial(null);
        return await finish(partial.change.id);
      }
      const parsed = amountInput(amount);
      if (!parsed || occurred === null) return;
      const value: WebEntryInput = {
        type,
        amount: parsed,
        currency: code,
        note: text,
        receipt_method: receipt,
        occurred_at_ms: occurred,
      };
      if (again) {
        const inventory: TallyStock | undefined = stock.lines.length
          ? {
              kind: "private",
              stock: stock.lines,
              direction: type === "debt" ? "out" : "in",
              date,
              base_revision: 0,
              voided: false,
            }
          : undefined;
        return await finish(
          await createWebEntry(ledger, party, { ...value, ...(inventory ? { inventory } : {}) }),
        );
      }
      if (moves) {
        const { updated_at, current_event_id } = base;
        const stay = onMoving(party);
        const result = await moveEntryToPerson(
          ledger,
          base.id,
          party.user_id,
          {
            type,
            amountAfn: parsed,
            currency: code,
            note: text,
            occurredAtMs: occurred,
            receiptMethod: receipt,
          },
          { updated_at, current_event_id },
          { stock: facts.stock.length > 0, attachment: !!facts.photos, cash: facts.cash },
        );
        if (!result.ok || result.credit_pending) stay();
        if (!result.ok)
          return setError(refusedText(words, result.reason, { doing: "move", name: party.name }));
        return onSaved({ id: result.entryId, waits: result.credit_pending, movedTo: party });
      }
      const inventory = stock.link(date, date === localDateValue(base.created_at));
      await updateWebEntry(ledger, base, { ...(inventory ? { inventory } : {}), ...value });
      await finish(base.id);
    } catch (cause) {
      failed(cause);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function remove(question: RecordQuestion) {
    if (submitting.current || !removal) return;
    submitting.current = true;
    setBusy(true);
    setAsked("");
    try {
      await removal.confirm(question);
    } catch (cause) {
      if (hasPendingWebWrite()) onUnsure();
      else setAsked(mutationError(cause, c));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const switchToAgain = (
    <button
      type="button"
      className="workspace-button"
      onClick={() => {
        setError("");
        setAgain(true);
      }}
    >
      {words.edit("recordAgain")}
    </button>
  );
  const why = (sentence: string): ReactNode => (
    <div className="tally-form-why">
      <p>{sentence}</p>
      {switchToAgain}
    </div>
  );

  return (
    <TallyDialog
      title={words.edit(again ? "recordAgain" : "editTitle")}
      submit={partial ? c.retry : words.edit(again ? "saveNew" : "save")}
      ready={ready}
      busy={busy}
      touched={changed}
      line={line}
      more={again && facts.photos ? words.edit("againPhotos") : null}
      remove={
        removal && !again && !goneElsewhere
          ? { label: words.edit("delete"), onPress: () => setCover("question") }
          : null
      }
      cover={
        cover === "party"
          ? (titleId) => (
              <TallyPartyPicker
                ledger={ledger}
                current={party.relationship_id}
                hideTotals={hideTotals}
                words={words}
                titleId={titleId}
                onBack={() => setCover(null)}
                onPick={(next) => {
                  setParty(next);
                  setError("");
                  setCover(null);
                }}
              />
            )
          : cover === "question" && removal
            ? (titleId) => (
                <QuestionStep
                  question={removal.question}
                  words={words}
                  titleId={titleId}
                  busy={busy}
                  error={asked}
                  onKeep={() => {
                    setAsked("");
                    setCover(null);
                  }}
                  onConfirm={(question) => void remove(question)}
                />
              )
            : undefined
      }
      onBack={() => setCover(null)}
      onSubmit={() => void save()}
      onClose={partial ? () => void finish(partial.change.id) : onClose}
    >
      <div className="tally-form-person">
        <FieldLabel was={moves ? words.edit("was", { value: person.name }) : null}>
          {words.edit("customer")}
        </FieldLabel>
        <div>
          <strong>
            <bdi dir="auto">{party.name}</bdi>
          </strong>
          {lock ? (
            <Lock className="tally-form-lock" aria-hidden="true" />
          ) : (
            (again || movable) && (
              <button
                type="button"
                className="workspace-button"
                aria-label={words.edit("changeCustomer")}
                onClick={() => setCover("party")}
              >
                {words.edit("change")}
              </button>
            )
          )}
        </div>
        {lock === "stock" && why(words.edit("lockBoth"))}
        {lock === "photo" && why(words.text(lockText("whatPhoto")))}
        {lock === "cash" && why(words.text(lockText("whatCash")))}
      </div>
      <AmountField
        label={words.edit("amount")}
        currency={code}
        named={currencies.length > 1}
        value={amount}
        onChange={stock.manualAmount}
        was={different.amount && code === base.currency ? wasMinor : null}
        words={words}
      />
      <EntryCalculator
        amount={amount}
        onApply={stock.manualAmount}
        disabled={busy}
        currency={code}
      />
      {currencies.length > 1 && (
        <CurrencyPicker
          label={
            code === base.currency
              ? c.currency
              : `${c.currency} · ${words.edit("was", { value: words.amount(wasMinor, base.currency) })}`
          }
          value={code}
          codes={currencies}
          disabled={busy || stock.locked || !!partial}
          onChange={(next) => {
            if (code !== next && (isFineMetal(code) || isFineMetal(next))) stock.manualAmount("");
            setCode(next);
          }}
        />
      )}
      {gold && (
        <MetalWeight
          key={code}
          code={code}
          amount={amount}
          disabled={busy || stock.checkingLink || !!partial}
          onApply={stock.manualAmount}
        />
      )}
      <SideTiles
        value={side}
        onChange={setSide}
        was={different.side ? wasSide : null}
        locked={!again && stock.locked}
        words={words}
      />
      {!stock.checkingLink && canClassifyReceipt(type, code, !!stock.lines.length) && (
        <ReceiptMethodPicker value={method} onChange={setMethod} disabled={busy || !!partial} />
      )}
      <DayField
        date={date}
        time={time}
        onDate={setDate}
        onTime={setTime}
        was={different.date && !again ? base.created_at : null}
        words={words}
        disabled={stock.checkingLink}
      />
      <NoteField
        value={note}
        onChange={setNote}
        was={different.note && !again ? (base.note ?? "") : null}
        words={words}
      />
      {stock.picker}
    </TallyDialog>
  );
}

const lockText = (what: "whatPhoto" | "whatCash") =>
  ({ key: "lockMove", values: { what: { word: what } } }) as const;

export const sideOfEntry = (entry: Pick<WebEntry, "type">): Side =>
  entry.type === "debt" ? "gave" : "received";

/** The amount without a sign, in cents. */
export function moneyMinor(entry: Pick<WebEntry, "amount_afn">): number {
  const text = amountInput(String(entry.amount_afn).replace(/^-/, ""));
  return typedMinor(text ?? "0", true) ?? 0;
}
