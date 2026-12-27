// The form of a shared tally. Without an answer, or in an account that needs none, it
// changes at once. After an answer the same form sends a request, and nothing changes
// until the other side agrees. Which of the two it is comes from the account, also when
// they answer while the form is open.
import { useEffect, useRef, useState } from "react";
import {
  balanceWithout,
  moneyOf,
  sideOf,
  type RecordEntry,
  type RecordQuestion,
  type Side,
} from "../../lib/mobile-domain";
import { hasPendingWebWrite } from "../../lib/web-ledger";
import { workspaceCopy } from "./copy";
import { EntryCalculator } from "./EntryCalculator";
import { entryTimestamp, localDateValue, localTimeValue } from "./model";
import { QuestionStep } from "./QuestionStep";
import {
  AmountField,
  DayField,
  NoteField,
  SideTiles,
  TallyDialog,
  type FormLine,
} from "./TallyFields";
import { amountText, balanceWith, thenText, typedMinor, type Terms } from "./tally-form-model";
import type { TallyWords } from "./tally-words";

export type SharedDraft = Terms & { occurred: number; note: string | null };
/** "direct": it changes now. "ask": they have to agree. "again": it is a new tally. */
export type SharedEditWay = "direct" | "ask" | "again";

export function SharedTallyEditor({
  entry,
  live,
  way,
  name,
  person,
  balance,
  counted,
  removal,
  words,
  problem,
  onSave,
  onUnsure,
  onClose,
}: {
  /** The tally as it was pressed. */
  entry: RecordEntry;
  /** The same one now, or null when it is gone. */
  live: RecordEntry | null;
  way: SharedEditWay | null;
  name: string;
  person: string;
  /** What the account comes to now, or null when it is not known. */
  balance: number | null;
  /** The tally is a part of that balance. One without an answer is not. */
  counted: boolean;
  removal: {
    label: string;
    question: RecordQuestion;
    confirm: () => Promise<void>;
  } | null;
  words: TallyWords;
  problem: (cause: unknown) => { text: string; linked?: boolean };
  onSave: (draft: SharedDraft, way: SharedEditWay) => Promise<void>;
  onUnsure: () => void;
  onClose: () => void;
}) {
  const c = workspaceCopy[words.lang];
  const again = way === "again";
  const [base, setBase] = useState(entry);
  const { minor: wasMinor, currency } = moneyOf(base);
  const wasSide = sideOf(base);
  const [amount, setAmount] = useState(() => amountText(moneyOf(entry).minor));
  const [side, setSide] = useState<Side>(sideOf(entry));
  const [date, setDate] = useState(() => localDateValue(entry.created_at));
  const [time, setTime] = useState(() => localTimeValue(entry.created_at));
  const [note, setNote] = useState(entry.note ?? "");
  const [openedAt] = useState(Date.now);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Their products or cash hang on it, so only deleting can be asked for. */
  const [linked, setLinked] = useState(false);
  const saving = useRef(false);

  const rev = live?.tab?.rev;
  useEffect(() => {
    if (!live || again || saving.current || rev === base.tab?.rev) return;
    setBase(live);
    setError(words.edit(live.tab?.status !== base.tab?.status ? "tooLate" : "changedElsewhere", { name }));
    // `busy`: what arrived during my own save counts when that did not work.
  }, [live, again, rev, base, words, name, busy]);
  // My own save may arrive here before this form has closed.
  const over = !busy && !again && (!live || !!live.tab?.voided || !way);

  const minor = typedMinor(amount);
  const terms = minor === null ? null : { minor, side };
  const occurred = entryTimestamp(date, openedAt, base.created_at, time);
  const text = note.trim() || null;
  const different = {
    amount: minor !== wasMinor,
    side: side !== wasSide,
    date: occurred !== base.created_at,
    note: text !== (base.note?.trim() || null),
  };
  const changed = Object.values(different).some(Boolean);
  const line = ((): FormLine => {
    if (error) return { text: error, alert: true };
    if (over) return { text: words.edit(live ? "changedElsewhere" : "whyGone"), alert: true };
    if (!again && !changed) return { text: words.edit("unchanged") };
    if (!terms) return { text: c.amountInvalid };
    if (occurred === null) return { text: c.dateInvalid };
    // Without an answer it is not in the balance yet, before and after.
    if (!counted || balance === null) return { text: "" };
    const then = thenText(
      name,
      balanceWith(again ? balance : balanceWithout(balance, [base]), terms),
      currency,
    );
    return { text: then ? words.text(then) : "" };
  })();
  const ready = !!terms && occurred !== null && !over && !linked && (again || changed);

  async function work(run: () => Promise<void>) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      await run();
    } catch (cause) {
      if (hasPendingWebWrite()) return onUnsure();
      const { text, linked } = problem(cause);
      setAsking(false);
      setError(text);
      if (linked) setLinked(true);
      setBusy(false);
    } finally {
      saving.current = false;
    }
  }
  const title = way === "ask" ? "askCorrect" : again ? "recordAgain" : "editTitle";
  return (
    <TallyDialog
      title={words.edit(title)}
      name={person}
      submit={words.edit(way === "ask" ? "sendRequest" : again ? "saveNew" : "save")}
      ready={ready}
      busy={busy}
      touched={changed}
      line={line}
      remove={
        removal && !again && !over
          ? { label: removal.label, onPress: () => setAsking(true) }
          : null
      }
      cover={
        asking && removal
          ? (titleId) => (
              <QuestionStep
                question={removal.question}
                words={words}
                titleId={titleId}
                busy={busy}
                onKeep={() => setAsking(false)}
                onConfirm={() => void work(removal.confirm)}
              />
            )
          : undefined
      }
      onBack={() => setAsking(false)}
      onSubmit={() => {
        if (terms && occurred !== null && way)
          void work(() => onSave({ ...terms, occurred, note: text }, way));
      }}
      onClose={onClose}
    >
      {way === "ask" ? (
        <p className="tally-form-help">{words.edit("fixHow", { name })}</p>
      ) : (
        way === "direct" &&
        base.tab?.status === "pending" &&
        !base.tab.local_pending && (
          <p className="tally-form-help">{words.edit("whyPendingMine", { name })}</p>
        )
      )}
      <AmountField
        label={words.edit("amount")}
        currency={currency}
        value={amount}
        onChange={(value) => {
          setAmount(value);
          if (!linked) setError("");
        }}
        was={different.amount && !again ? wasMinor : null}
        words={words}
      />
      <EntryCalculator amount={amount} onApply={setAmount} disabled={busy} currency={currency} />
      <SideTiles
        value={side}
        onChange={setSide}
        was={different.side && !again ? wasSide : null}
        words={words}
      />
      <DayField
        date={date}
        time={time}
        onDate={setDate}
        onTime={setTime}
        was={different.date && !again ? base.created_at : null}
        words={words}
      />
      <NoteField
        value={note}
        onChange={setNote}
        was={different.note && !again ? (base.note ?? "") : null}
        words={words}
      />
    </TallyDialog>
  );
}
