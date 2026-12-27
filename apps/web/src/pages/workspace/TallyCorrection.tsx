// "Record a correction", for everything that has to stay as it was written: how much
// should it have been? The difference becomes one new tally with today's date.
import { useRef, useState } from "react";
import { moneyOf, sideOf, tallyValue, type RecordEntry, type Side } from "../../lib/mobile-domain";
import { hasPendingWebWrite } from "../../lib/web-ledger";
import { EntryCalculator } from "./EntryCalculator";
import {
  AmountField,
  NoteField,
  SideTiles,
  TallyDialog,
  type FormLine,
} from "./TallyFields";
import {
  amountText,
  balanceWith,
  correctionOf,
  thenText,
  typedMinor,
  type Terms,
} from "./tally-form-model";
import type { TallyWords } from "./tally-words";

export function TallyCorrection({
  entry,
  name,
  person,
  balance,
  words,
  problem,
  onSave,
  onUnsure,
  onClose,
}: {
  entry: RecordEntry;
  /** Short, for the sentences. */
  name: string;
  /** In full, under the title. */
  person: string;
  /** What the account comes to now in this currency, or null when it is not known. */
  balance: number | null;
  words: TallyWords;
  /** What went wrong, in the person's language. */
  problem: (cause: unknown) => string;
  onSave: (terms: Terms, note: string | null) => Promise<void>;
  onUnsure: () => void;
  onClose: () => void;
}) {
  const { minor: written, currency } = moneyOf(entry);
  const [amount, setAmount] = useState(() => amountText(written));
  const [side, setSide] = useState<Side>(sideOf(entry));
  const [filled] = useState(() =>
    words
      .edit("correctionNote", {
        date: words.date(entry.created_at),
        amount: words.amount(written, currency),
      })
      // It is stored, so it carries no marks for the reading direction.
      .replace(/[\u2066-\u2069]/g, ""),
  );
  const [note, setNote] = useState(filled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const should = typedMinor(amount, true);
  const record =
    should === null
      ? null
      : correctionOf({ minor: written, side: sideOf(entry) }, { minor: should, side });
  const line = ((): FormLine => {
    if (error) return { text: error, alert: true };
    if (!record) return { text: words.edit("clearIfNothing") };
    const what = words.value({ tally: { ...record, currency } });
    const then = thenText(name, balanceWith(balance, record), currency);
    return {
      text: `${words.edit("records", { what })}.${then ? ` ${words.text(then)}.` : ""}`,
    };
  })();
  async function save() {
    if (!record || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      await onSave(record, note.trim() || null);
    } catch (cause) {
      if (hasPendingWebWrite()) return onUnsure();
      setError(problem(cause));
      setBusy(false);
    } finally {
      saving.current = false;
    }
  }
  return (
    <TallyDialog
      title={words.edit("recordCorrection")}
      name={person}
      submit={words.edit("saveNew")}
      ready={!!record}
      busy={busy}
      touched={!!record || note !== filled}
      line={line}
      onSubmit={() => void save()}
      onBack={onClose}
      onClose={onClose}
    >
      <p className="tally-form-help">
        {words.edit("wasWritten", {
          what: words.value(tallyValue(entry)),
          date: words.date(entry.created_at),
        })}
      </p>
      <AmountField
        label={words.edit("howMuch")}
        currency={currency}
        value={amount}
        onChange={(value) => {
          setAmount(value);
          setError("");
        }}
        words={words}
      />
      <EntryCalculator amount={amount} onApply={setAmount} disabled={busy} currency={currency} />
      <SideTiles value={side} onChange={setSide} words={words} />
      <NoteField value={note} onChange={setNote} words={words} />
    </TallyDialog>
  );
}
