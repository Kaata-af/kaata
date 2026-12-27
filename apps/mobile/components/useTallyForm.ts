// What the form of a saved tally knows and does: what was typed, what differs, what
// Save writes and what happens when it is refused. How it looks is TallyForm.tsx, the
// sums are lib/tally-form.ts, the writing is lib/tally-save.ts.
//
// The tally is compared with what was on the screen. If it changed on another phone,
// the fields nobody touched follow it, what was typed stays, and Save works again.
import { randomUUID } from "expo-crypto";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { calculatorDraft, type CalculatorDraft } from "../lib/calculator-input";
import { useMoneyBack } from "./useMoneyBack";
import { dropDraft, keepDraft } from "../lib/correction-draft";
import { creditWarning, creditWarningForEdit } from "../lib/credit-limits";
import { getCurrencyLabel } from "../lib/currency";
import { getAccountIdSync, getActiveVaultIdSyncMaybe } from "../lib/db-tx";
import { fillEditCopy } from "../lib/edit-copy";
import { amountText, editText, recordText, shortName } from "../lib/edit-text";
import { formatDate, formatTimestamp } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import type { StockLine } from "../lib/inventory-model";
import { useLedgerRefresh } from "../lib/ledger-events";
import { isFineMetal } from "../lib/metal-weight";
import { formatMinorAmount, fromMinorUnits } from "../lib/money";
import { noteSavedEntry } from "../lib/recent-entry";
import {
  deleteQuestion,
  moneyOf,
  reachedAccount,
  recordRights,
  requestDeleteQuestion,
  sideOf,
  tallyValue,
  type RecordQuestion,
  type Side,
} from "../lib/record-view";
import {
  balancesOf,
  countsRightAway,
  isShared,
  knownCurrencies,
  openLink,
  readTarget,
  type TallyAccount,
  type Target,
} from "../lib/tally-account";
import { tallyChange } from "../lib/tally-change";
import { extraCopy, splitTallyNote, withBillReference } from "../lib/tally-extras";
import {
  balanceAfter,
  changedFields,
  correctionOf,
  fieldsOf,
  formLines,
  formLock,
  rebase,
  shouldBe,
  typedAmount,
  typeOf,
  type FormMode,
  type TallyFields,
  type TypedAmount,
} from "../lib/tally-form";
import {
  askToDelete,
  saveAgain,
  saveDelete,
  saveEdit,
  saveMove,
  saveNew,
  saveRefusal,
  saveRequest,
  saveShared,
  takeBackRequest,
  type Saved,
  type SaveContext,
  type SavedNew,
  type SavedRequest,
  type SaveRefusal,
  type SaveValues,
  type Waiting,
} from "../lib/tally-save";
import { isNotificationOnlyMode } from "../lib/tabs/recording-mode";
import type { TabLink } from "../lib/tabs/types";
import { ENTRY_NOTE_MAX_LENGTH, type Entry } from "../lib/types";
import { useSignedOut } from "../lib/use-signed-out";
import { peekVaultAction, useActiveVaultWriteCaps } from "../lib/use-vault-role";
import { useStockSelection } from "./StockPicker";
import type { SaveLine } from "./TallyFormParts";
import { queuePendingToast } from "./Toast";

/** A form of "Record again" as it was left. */
export type FormDraft = { now: TallyFields; stock?: StockLine[] };

export type TallyFormProps = {
  first: TallyAccount;
  mode: FormMode;
  vaultId: string;
  draft: FormDraft | null;
  /** The tally and its account as they are now. null: it isn't here any more.
   *  `fresh`: not the first time, so nothing that was handed over counts any more. */
  read: (fresh: boolean) => Promise<TallyAccount | null>;
  onClose: () => void;
};

type Form = {
  account: TallyAccount;
  /** The tally as it is stored, in the fields of the form. */
  before: TallyFields;
  now: TallyFields;
  /** The amount with its cursor. `now.amount` is what stands in it. */
  sum: CalculatorDraft;
};

const DRAFT_MS = 400;
const LIMIT_MS = 250;

/** In a shared account the note is one text, and so is the one of a correction. */
const oneNote = (mode: FormMode, entry: Entry) =>
  mode === "correction" || mode === "request" || (mode === "edit" && !!entry.tab);

function storedFields({ entry, person }: TallyAccount, mode: FormMode): TallyFields {
  if (mode === "correction") {
    const { minor, currency } = moneyOf(entry);
    // It is stored and read by others, so it carries no marks of direction.
    const text = fillEditCopy(getLocale(), "correctionNote", {
      date: formatDate(entry.created_at),
      amount: `${formatMinorAmount(minor)} ${getCurrencyLabel(currency)}`,
    });
    return fieldsOf(entry, person, { text, bill: "" });
  }
  return fieldsOf(
    entry,
    person,
    oneNote(mode, entry)
      ? { text: (entry.note ?? "").trim(), bill: "" }
      : splitTallyNote(entry.note),
  );
}

function begin(account: TallyAccount, mode: FormMode, draft: FormDraft | null): Form {
  const before = storedFields(account, mode);
  const now = draft?.now ?? before;
  return { account, before, now, sum: calculatorDraft(now.amount) };
}

/** What Save would write. null: nothing, or it can't be written like this. */
function nextTally(mode: FormMode, { account, now }: Form) {
  const typed = typedAmount(now.amount);
  if (mode === "correction") {
    const { minor, currency } = moneyOf(account.entry);
    const should = shouldBe(typed);
    const made =
      should === null
        ? null
        : correctionOf({ minor, side: sideOf(account.entry) }, { minor: should, side: now.side });
    return made && { ...made, currency };
  }
  return typed.problem || typed.minor === null
    ? null
    : { minor: typed.minor, currency: now.currency, side: now.side };
}

/** The day, or also the time when only that is different. */
function dayBefore(before: number, now: number): string {
  const day = formatDate(before);
  return day === formatDate(now) ? formatTimestamp(before) : day;
}

function sumProblem(typed: TypedAmount, mode: FormMode): string | null {
  if (!typed.problem || (mode === "correction" && shouldBe(typed) !== null)) return null;
  switch (typed.problem) {
    case "empty":
      return t("entry.invalidAmount");
    case "division_by_zero":
      return t("calculator.divisionByZero");
    case "too_complex":
      return t("calculator.tooComplex");
    case "overflow":
    case "amount_too_large":
      return t("calculator.tooLarge");
    case "non_positive":
      return t("calculator.positiveAmount");
    case "incomplete":
      return t("calculator.incomplete");
    case "invalid_expression":
      return t("calculator.invalid");
  }
}

export function useTallyForm({
  first,
  mode: asked,
  vaultId,
  draft,
  read,
  onClose,
}: TallyFormProps) {
  const router = useRouter();
  const caps = useActiveVaultWriteCaps(vaultId);
  const [mode, setMode] = useState(asked);
  const [form, draw] = useState<Form>(() => begin(first, asked, draft));
  // Two quick keys, or a key and then Save, never work on an old number.
  const latest = useRef(form);
  const put = (next: Form) => {
    latest.current = next;
    draw(next);
  };
  const [unlocked, setUnlocked] = useState(false);
  const [refusedLock, setRefusedLock] = useState<SaveRefusal["lock"] | null>(null);
  /** Why it was not saved. `final`: and it can't be, whatever is typed. */
  const [problem, setProblem] = useState<{ text: string; final?: boolean } | null>(null);
  /** Products or cash hang on it. Deleting it, or asking for that, is all there is. */
  const [linked, setLinked] = useState<"delete" | "ask" | null>(null);
  const [lostSignIn, setLostSignIn] = useState(false);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [question, setQuestion] = useState<RecordQuestion | null>(null);
  const [target, setTarget] = useState<(Target & { id: string }) | null>(null);
  const [overLimit, setOverLimit] = useState(false);
  const alive = useRef(true);
  const running = useRef(false);
  const finished = useRef(false);

  const { account, before, now, sum } = form;
  const { entry, facts, person, link } = account;
  const old = moneyOf(entry);
  const shared = !!entry.tab;
  const single = oneNote(mode, entry);
  const typed = typedAmount(now.amount);
  const changed = changedFields(now, before);
  const moved = changed.customer;
  // Record again: the old one goes, unless it isn't there any more.
  const oldGoes =
    mode === "again" ? account.live || (unlocked && !account.read) : mode !== "correction";
  /** A new tally of its own, which goes where every new tally of the customer goes. */
  const isNew = mode === "correction" || (mode === "again" && !oldGoes);
  const there = moved ? (target?.id === now.personId ? target : null) : account;
  const newLink = isNew ? openLink(there?.open ?? [], now.currency) : link;

  // ─── What was read ────────────────────────────────────────────────────────

  /** true: it looks different now. */
  function take(next: TallyAccount): boolean {
    const { account: seen, before, now, sum } = latest.current;
    const stored = storedFields(next, mode);
    const fields = rebase(now, before, stored);
    put({
      account: next,
      before: stored,
      now: fields,
      sum: fields.amount === now.amount ? sum : calculatorDraft(fields.amount),
    });
    const [a, b] = [seen.entry.tab, next.entry.tab];
    return (
      changedFields(stored, before).any ||
      a?.status !== b?.status ||
      a?.proposal?.request_id !== b?.proposal?.request_id
    );
  }

  const reading = useRef<Promise<"same" | "changed" | "gone" | "failed"> | null>(null);
  function readNow() {
    reading.current ??= read(latest.current.account.read)
      .then((next) => {
        if (!alive.current || finished.current) return "same" as const;
        if (next) {
          const different = take(next);
          return next.gone
            ? ("gone" as const)
            : different
              ? ("changed" as const)
              : ("same" as const);
        }
        const { current } = latest;
        put({ ...current, account: { ...current.account, live: false, gone: true, read: true } });
        return "gone" as const;
      })
      .catch((error) => {
        console.warn("[entry/edit] read failed", error);
        return "failed" as const;
      })
      .finally(() => {
        reading.current = null;
      });
    return reading.current;
  }

  /** Says what happened to the tally while it was open. Record again needs no old
   *  one: then it is simply a new tally. */
  async function look() {
    const state = await readNow();
    if (!alive.current || finished.current) return;
    if (state === "gone" && mode !== "again")
      setProblem({ text: editText("whyGone"), final: true });
    else if (state === "changed") sayChanged(false);
  }

  /** The tally is different. In a shared account it can be that it has to be asked
   *  for now, or that nothing can be changed any more. `refused`: the account said so
   *  when it was sent. */
  function sayChanged(refused: boolean) {
    const { entry, facts, link, person } = latest.current.account;
    const other = editText("changedElsewhere");
    if (!entry.tab || (mode !== "edit" && mode !== "request")) return setProblem({ text: other });
    const may = link ? tallyChange(link, entry, caps, facts).edit : null;
    // Nobody answers in an account that needs no yes, or one that is still mine to change.
    const answered =
      may !== "direct" &&
      !isNotificationOnlyMode(entry.tab.recording_mode) &&
      (mode === "edit" || refused);
    const text = answered ? editText("tooLate", { name: person.name }) : other;
    // What was typed goes on as a request.
    if (may === "ask" && mode === "edit") setMode("request");
    setProblem({ text, final: may === null || (mode === "request" && may !== "ask") });
  }

  useEffect(() => {
    alive.current = true;
    if (!latest.current.account.read) void look();
    return () => {
      alive.current = false;
    };
    // Once: the page of another tally is another form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLedgerRefresh(vaultId, () => {
    if (!running.current && !finished.current) void look();
  });
  useEffect(() => {
    if (!moved) return setTarget(null);
    let live = true;
    const id = now.personId;
    void readTarget(vaultId, id).then(
      (next) => {
        if (live) setTarget({ id, ...next });
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [vaultId, moved, now.personId]);

  // ─── What was typed ───────────────────────────────────────────────────────

  function change(fields: Partial<TallyFields>) {
    if (running.current) return;
    const { current } = latest;
    put({ ...current, now: { ...current.now, ...fields } });
    if (!linked) setProblem((said) => (said?.final ? said : null));
  }
  function changeSum(next: CalculatorDraft) {
    if (running.current) return;
    latest.current = { ...latest.current, sum: next };
    change({ amount: next.expression });
  }

  const stock = useStockSelection({
    scope: JSON.stringify([vaultId, entry.id]),
    direction: now.side === "gave" ? "out" : "in",
    currency: now.currency,
    originalCurrency: single ? undefined : old.currency,
    entryId: single ? undefined : entry.id,
    saleToday: false,
  });
  const products = !single;
  const stockChanged = products && stock.dirty;
  // Recorded again, the products come along as they were.
  const stockWrong = products && stock.invalid && (mode === "edit" || stock.dirty);
  const differs = changed.any || stockChanged;
  const exit = useMoneyBack(differs, busy !== null);

  // The products of a form that was begun, or of a deleted tally: Kaata knows them
  // once the stock was read.
  const filled = useRef(false);
  const kept = stock.original?.kind === "private" && stock.original.voided ? stock.original : null;
  useEffect(() => {
    const { inventory, gold } = stock;
    if (filled.current || !products || mode !== "again" || !inventory.ready) return;
    filled.current = true;
    if (!gold || !inventory.canUse || inventory.unavailable) return;
    const lines = draft?.stock ?? (kept && !draft ? kept.stock : null);
    if (lines?.length || draft?.stock) stock.apply(lines ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stock.inventory.ready, mode, products]);

  function changeCurrency(code: string) {
    const { currency } = latest.current.now;
    if (code === currency || running.current) return;
    // The amount of products and of gold belongs to the old currency.
    if (stock.lines.length || isFineMetal(code) || isFineMetal(currency))
      changeSum(calculatorDraft());
    change({ currency: code });
  }

  // ─── Record again ─────────────────────────────────────────────────────────

  const lock = formLock(mode, entry, facts, refusedLock ?? null);
  function recordAgain() {
    if (running.current) return;
    setMode("again");
    setUnlocked(true);
    setRefusedLock(null);
    setProblem((said) => (said?.final ? said : null));
  }

  const keeps = mode === "again" && oldGoes;
  const keep = useRef(() => {});
  keep.current = () => {
    if (!keeps || finished.current) return;
    const { now, before, account } = latest.current;
    if (changedFields(now, before).any || stockChanged) {
      const value: FormDraft = stockChanged ? { now, stock: stock.lines } : { now };
      keepDraft(vaultId, { id: account.entry.id, kind: "tally", value });
    } else if (account.read) dropDraft(vaultId, account.entry.id);
  };
  useEffect(() => {
    if (!keeps) return;
    const timer = setTimeout(() => keep.current(), DRAFT_MS);
    return () => clearTimeout(timer);
  }, [keeps, now, stockChanged, stock.lines, account.read]);
  useEffect(() => () => keep.current(), []);

  function keepOld() {
    if (running.current) return;
    finished.current = true;
    dropDraft(vaultId, entry.id);
    exit.finish(onClose);
  }

  // ─── The note, the balance, the limit ─────────────────────────────────────

  function noteToSave({ now, before, account }: Form): { text: string | null; tooLong: boolean } {
    const { note } = account.entry;
    if (mode !== "correction" && !changedFields(now, before).note)
      return { text: note, tooLong: false };
    const text = single
      ? now.note.trim() || null
      : withBillReference(
          now.note,
          now.bill,
          splitTallyNote(note).prefix ?? extraCopy[getLocale()].prefix,
        );
    return { text, tooLong: (text?.length ?? 0) > ENTRY_NOTE_MAX_LENGTH };
  }

  const next = nextTally(mode, form);
  const { tooLong } = noteToSave(form);
  const balances = useMemo(() => balancesOf(person), [person]);
  const counts =
    mode === "request" || countsRightAway(account, now.currency, mode === "edit" ? shared : isNew);
  const name = shortName(person.name);

  const minor = next?.minor ?? null;
  const askLimit = !!next && (isNew || !shared) && (mode !== "edit" || differs);
  const side = next?.side ?? now.side;
  const nextCurrency = next?.currency ?? now.currency;
  useEffect(() => {
    if (!askLimit || minor === null) return setOverLimit(false);
    let live = true;
    const timer = setTimeout(() => {
      const oldMinor = old.minor;
      const stays = oldGoes && !moved && nextCurrency === old.currency;
      const amount = (value: number) => fromMinorUnits(value);
      (stays && side === sideOf(entry)
        ? creditWarningForEdit(entry.id, amount(minor), vaultId, nextCurrency)
        : creditWarning(
            now.personId,
            typeOf(side),
            // The old one turns around too.
            amount(stays ? minor + oldMinor : minor),
            vaultId,
            nextCurrency,
          )
      ).then(
        (over) => {
          if (live) setOverLimit(over);
        },
        () => {},
      );
    }, LIMIT_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [
    askLimit,
    minor,
    side,
    nextCurrency,
    now.personId,
    moved,
    oldGoes,
    entry,
    old.minor,
    old.currency,
    vaultId,
  ]);

  const signedOut =
    useSignedOut(
      isNew ? (moved || account.read ? !!newLink : isShared(person)) : shared,
      newLink,
      isNew ? "entry.create" : "entry.amend",
    ) || lostSignIn;

  const hint = sumProblem(typed, mode) ?? (tooLong ? extraCopy[getLocale()].tooLong : null);
  const sentences: SaveLine[] = formLines({
    mode,
    changed: { ...changed, any: differs },
    oldGoes,
    counts,
    name,
    newName: now.personName,
    next,
    balance: next && balanceAfter({ balances, entry, oldGoes, counts, moved, next }),
  }).map(({ strong, ...line }) => ({ text: recordText(line), strong }));
  const lines: SaveLine[] = signedOut
    ? [{ text: editText("signedOut") }]
    : hint
      ? [{ text: hint }]
      : overLimit
        ? [
            { text: editText("overLimit", { name: moved ? shortName(now.personName) : name }) },
            ...sentences.slice(0, 1),
          ]
        : sentences;

  const ready = mode === "correction" || (mode === "again" && !oldGoes) || differs;
  const canSave = !!next && ready && !tooLong && !stockWrong && !problem?.final && !busy;

  // ─── Writing ──────────────────────────────────────────────────────────────

  const context = (): SaveContext => ({
    vaultId,
    name: latest.current.account.person.name,
    rights: recordRights({
      write: caps.canCreate,
      amend: caps.canAmend,
      delete: caps.canDelete,
      books: true,
    }),
    current: () => alive.current && getActiveVaultIdSyncMaybe() === vaultId,
  });

  async function run(kind: "save" | "delete", work: () => Promise<void>) {
    if (running.current || finished.current) return;
    running.current = true;
    setBusy(kind);
    setProblem((said) => (said?.final || linked ? said : null));
    try {
      await work();
    } catch (error) {
      console.warn("[entry/edit]", kind, error);
      await refused(saveRefusal(error, context()));
    } finally {
      running.current = false;
      if (alive.current) setBusy(null);
    }
  }

  async function refused({ kind, text, lock }: SaveRefusal) {
    if (!alive.current) return;
    if (kind === "signedOut") return setLostSignIn(true);
    if (kind === "linked") setLinked(mode === "request" ? "ask" : "delete");
    if (kind === "lock" && lock) setRefusedLock(lock);
    if (kind === "gone" || kind === "changed" || kind === "answered") {
      const state = await readNow();
      if (!alive.current) return;
      if (kind === "gone" || state === "gone")
        return setProblem({ text: editText("whyGone"), final: mode !== "again" });
      return sayChanged(kind === "answered");
    }
    setProblem({ text });
  }

  /** It is written. The page can go, and what is said stands on the next one. */
  function finish(say: () => void) {
    finished.current = true;
    dropDraft(vaultId, latest.current.account.entry.id);
    say();
    if (alive.current) exit.finish(onClose);
  }

  function write(
    values: SaveValues,
    { account, now, before }: Form,
  ): Promise<Saved | SavedNew | SavedRequest | SaveRefusal> {
    const { entry, person, link } = account;
    const to = { id: now.personId, name: now.personName };
    const inventory = stockChanged ? { stock: stock.lines } : undefined;
    if (mode === "correction") {
      const { minor, currency, side, note } = values;
      return saveNew(person.id, { minor, currency, side, note }, context());
    }
    if (mode === "again")
      return oldGoes
        ? saveAgain(entry, values, to, context(), inventory)
        : saveNew(to.id, values, context(), {
            notSent: account.notSent && link ? { id: entry.id, link } : null,
            inventory: inventory?.stock.length ? inventory : undefined,
          });
    if (entry.tab) {
      if (!link)
        return Promise.resolve({ ok: false, kind: "changed", text: editText("changedElsewhere") });
      const send = mode === "request" ? saveRequest : saveShared;
      return send(link, entry, values, person.id, context());
    }
    // A move takes no products along that were only chosen now.
    if (to.id !== before.personId)
      return inventory
        ? saveAgain(entry, values, to, context(), inventory)
        : saveMove(entry, values, to, context());
    // The products move with the day of their tally.
    const stockMoves = stockChanged || (stock.lines.length > 0 && values.date !== entry.created_at);
    return saveEdit(
      entry,
      values,
      person.id,
      context(),
      stockMoves ? { stock: stock.lines, original: stock.original } : undefined,
    );
  }

  function save() {
    if (!canSave) return;
    const pressed = latest.current;
    void run("save", async () => {
      if (!pressed.account.read) {
        const state = await (reading.current ?? readNow());
        if (!alive.current) return;
        // What stands above Save says what is different now.
        if (state === "changed") return sayChanged(false);
        if (state === "failed") return setProblem({ text: editText("failed") });
        if (state === "gone" && mode !== "again") return;
      }
      const form = latest.current;
      const next = nextTally(mode, form);
      const note = noteToSave(form);
      if (!next || note.tooLong) return;
      const accountId = getAccountIdSync();
      const answer = await write({ ...next, date: form.now.date, note: note.text }, form);
      if (!answer.ok) return refused(answer);
      const refusedByLimit = "refused" in answer && answer.refused;
      if (!refusedByLimit)
        await noteSavedEntry(answer.personId, answer.entryId, { accountId, vaultId });
      finish(() => saySaved(answer, next.side, form));
    });
  }

  function saySaved(answer: Saved | SavedNew | SavedRequest, side: Side, { account, now }: Form) {
    const { person } = account;
    if ("requestId" in answer) return saySent(answer.requestId, answer.later);
    if ("refused" in answer) {
      if (answer.refused) return queuePendingToast(t("credit.blocked"), "error");
      if (answer.waiting)
        // Goods handed over now cannot be taken back if the server refuses.
        return queuePendingToast(
          t(side === "gave" ? "credit.pendingHold" : "credit.pending"),
          "info",
        );
      if (answer.unsentTo)
        return queuePendingToast(t("tab.savedSignIn", { name: answer.unsentTo }), "info");
      queuePendingToast(t("entry.saved"), "success");
      if (answer.overLimit) queuePendingToast(t("credit.warning"), "info");
      return;
    }
    if (answer.waiting) return queuePendingToast(waits(answer.waiting), "info");
    if (answer.personId !== person.id) {
      const to = { name: now.personName };
      return queuePendingToast(editText("moved", to), "success", {
        label: editText("openPerson", to),
        run: () => router.push({ pathname: "/person/[id]", params: { id: answer.personId } }),
      });
    }
    queuePendingToast(t(mode === "again" ? "entry.saved" : "entry.updated"), "success");
  }

  function saySent(requestId: string, later: boolean) {
    const { entry, link, person } = latest.current.account;
    const values = { name: person.name };
    const at = { ...context(), current: () => true };
    queuePendingToast(
      editText(later ? "sentLater" : "sent", values),
      "success",
      link
        ? {
            label: editText("takeBack"),
            run: () => void takeBack(link, entry.id, requestId, at),
          }
        : undefined,
    );
  }

  // ─── Deleting ─────────────────────────────────────────────────────────────

  // Of my own that is still on this phone, or leaving it at this moment.
  const unsent = !!entry.tab?.local_pending && !reachedAccount(entry.tab);
  const may = shared && link ? tallyChange(link, entry, caps, facts) : null;
  const canDelete =
    mode === "edit" &&
    !problem?.final &&
    (shared
      ? !may ||
        may.remove === "direct" ||
        (unsent && !!entry.tab?.dispatch_pending && may.reason === "local_pending")
      : caps.resolved
        ? caps.canDelete
        : peekVaultAction(vaultId, getAccountIdSync(), "entry.delete") !== false);

  const balanceNow = () => {
    const { entry, person } = latest.current.account;
    const { currency } = moneyOf(entry);
    const minor = balancesOf(person)[currency];
    return Number.isSafeInteger(minor) ? { minor, currency } : null;
  };

  /** `forGood`: Undo turned out not to be possible, so it is asked with the true words. */
  async function askDelete(forGood = false) {
    if (running.current || finished.current) return;
    // Everything the question says is known before it opens.
    if (!latest.current.account.read) await (reading.current ?? readNow());
    if (!alive.current || running.current) return;
    const { entry, facts, currencies, person } = latest.current.account;
    setQuestion(
      deleteQuestion(
        entry,
        forGood ? { ...facts, photos: facts.photos || null } : facts,
        { name: shortName(person.name) },
        balanceNow(),
        { currencyOff: currencies.length > 0 && !currencies.includes(moneyOf(entry).currency) },
      ),
    );
  }

  /** The other side has linked products or cash: a request to delete is all there is. */
  function askRequest() {
    const { entry, person } = latest.current.account;
    setQuestion(requestDeleteQuestion(entry, { name: shortName(person.name) }, balanceNow()));
  }

  async function answer({ confirm, undo }: RecordQuestion) {
    setQuestion(null);
    let again = false;
    await run(confirm === "sendRequest" ? "save" : "delete", async () => {
      const { entry, person, link } = latest.current.account;
      if (confirm === "sendRequest") {
        if (!link) return;
        const id = randomUUID();
        const sent = await askToDelete(link, entry, id, context());
        return sent.ok ? finish(() => saySent(id, false)) : refused(sent);
      }
      const gone = await saveDelete(entry, person.id, link, undo, context());
      if (gone.ok)
        return finish(() => {
          if (gone.waiting) queuePendingToast(waits(gone.waiting, true), "info");
        });
      if (gone.kind === "final") again = true;
      else await refused(gone);
    });
    if (again && alive.current) void askDelete(true);
  }

  // ─── What is shown ────────────────────────────────────────────────────────

  const notice =
    mode === "correction"
      ? recordText({
          key: "wasWritten",
          values: { what: tallyValue(entry), date: { date: entry.created_at } },
        })
      : mode === "request"
        ? editText("fixHow", { name: person.name })
        : mode === "edit" && unsent
          ? editText("whySending")
          : mode === "edit" && entry.tab?.status === "pending"
            ? editText("whyPendingMine", { name: person.name })
            : mode === "again" && !oldGoes && facts.photos
              ? editText("againPhotos")
              : null;
  const codes = there?.currencies ?? knownCurrencies(vaultId, now.personId);
  const was = (value: string) => editText("was", { value });

  return {
    mode,
    account,
    now,
    sum,
    exit,
    getSum: () => latest.current.sum,
    typed,
    changed,
    lock: {
      // What was refused can always be put back.
      customer: lock.customer && !moved,
      side: lock.side && !changed.side,
      reason: lock.reason && recordText(lock.reason),
    },
    hasCustomer: !single,
    canMoveToShared: isNew,
    notice,
    was: {
      customer: moved ? was(before.personName) : null,
      amount: changed.amount
        ? was(amountText(typedAmount(before.amount).minor ?? 0, before.currency))
        : null,
      date: changed.date ? was(dayBefore(before.date, now.date)) : null,
      note:
        now.note !== before.note && before.note && mode !== "correction"
          ? was(before.note.split("\n", 1)[0])
          : null,
    },
    currencies: single
      ? [now.currency]
      : isNew
        ? codes
        : // A saved tally can't go into a shared account. The unit it was written in can
          // always be put back, also when it was switched off since.
          [...new Set(moved ? codes : [...codes, old.currency])].filter(
            (code) => code === old.currency || !openLink(there?.open ?? [], code),
          ),
    lines,
    problem: problem?.text ?? null,
    signedOut,
    signedIn: () => setLostSignIn(false),
    linked,
    canSave,
    busy,
    canDelete,
    canKeepOld: keeps && account.live,
    products: products ? { stock, facts: facts.stock } : null,
    question,
    change,
    changeSum,
    changeCurrency,
    recordAgain,
    keepOld,
    save,
    askDelete: () => void askDelete(),
    askRequest,
    keepIt: () => setQuestion(null),
    answer: (question: RecordQuestion) => void answer(question),
  };
}

/** Nothing says "changed" or "deleted" while the old amount still counts. */
const waits = (waiting: Waiting, deleting = false) =>
  waiting === "limit"
    ? t("credit.pendingChange")
    : editText(deleting ? "whyDeleting" : "savedLater");

async function takeBack(link: TabLink, entryId: string, requestId: string, context: SaveContext) {
  const answer = await takeBackRequest(link, entryId, requestId, context);
  if (answer.ok) queuePendingToast(editText("takenBack"), "success");
  else queuePendingToast(answer.text, "error");
}
