// The desk behind a list of private tallies: which rows are open, what a button on
// one does, the question before it, the form, and the ones that just left the list.
// The history of a customer and the private part of a shared account both use it.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useToast } from "../../components/Toast";
import {
  canUndoDelete,
  deleteManyQuestion,
  deleteQuestion,
  NO_FACTS,
  recordView,
  undoTransferQuestion,
  type EntryFacts,
  type RecordAction,
  type RecordButton,
  type RecordEntry,
  type RecordQuestion as Question,
} from "../../lib/mobile-domain";
import {
  deleteEntriesWithUndo,
  undo,
  undoTransfer,
  type WebDeletionUndoToken,
} from "../../lib/web-entry-corrections";
import {
  createWebEntry,
  deleteWebEntries,
  deleteWebEntry,
  hasPendingWebWrite,
  restoreWebPerson,
  type WebEntry,
  type WebLedger,
  type WebPerson,
} from "../../lib/web-ledger";
import { outboxItems } from "../../lib/web-outbox";
import { canStoreOffline } from "../../lib/web-store";
import { canActInWebBook } from "../../lib/web-visibility";
import { RecordQuestion } from "./ConfirmDelete";
import { workspaceCopy } from "./copy";
import { leftBeside, forgetLeft, useLeftPairs } from "./tally-again";
import {
  changeKept,
  dropKept,
  keepTallies,
  keptTally,
  movedText,
  openUndo,
  useKeptTallies,
  type KeptTally,
} from "./tally-deletions";
import { privateFacts, privateRecord, type KnownFacts, type TallyPlaces } from "./tally-entry";
import { amountText, type Terms } from "./tally-form-model";
import { noteTallyChanged } from "./tally-hint";
import { refusedText, TallyProblem } from "./tally-problem";
import { shortName, useTallyWords } from "./tally-words";
import { TallyCorrection } from "./TallyCorrection";
import { TallyEditor, type SavedTally } from "./TallyEditor";
import { stayAt, type TallyRowProps } from "./TallyRow";
import { useOutbox } from "./UnsentWork";
import { unsentCopy } from "./unsent-copy";
import { useOnline } from "./use-feed";
import { workOnTallies } from "./use-tally-facts";
import { mutationError } from "./WorkspaceModal";

/** Where a transfer begins that is recorded once more. */
export type TransferStart = {
  conversion: boolean;
  from: { id: string; currency: string; amount: string };
  to: { id: string; currency: string; amount: string };
};

/** The ways out of this list. Missing where this person can't go there. */
export type TallyRoads = {
  person?: (id: string) => void;
  hawala?: (id: string) => void;
  bill?: (number: string) => void;
  transfer?: (start: TransferStart) => void;
};

type Form = { way: "edit" | "again" | "correct"; entry: WebEntry; hasOld: boolean; old: EntryFacts };
type Asked = { way: "delete" | "undoTransfer"; entries: readonly WebEntry[]; question: Question };

const NOBODY: ReadonlySet<string> = new Set();

export function usePrivateTallies({
  ledger,
  person,
  entries,
  known,
  places,
  left,
  balanceOf,
  hideTotals,
  opened,
  roads,
  onCorrect,
  onSettled,
}: {
  ledger: WebLedger;
  person: WebPerson;
  /** The tallies of this list as the kaata has them now. */
  entries: readonly WebEntry[];
  known: KnownFacts;
  places: TallyPlaces;
  /** What was left after each of them. */
  left: ReadonlyMap<string, number>;
  balanceOf: (currency: string) => number | null;
  hideTotals: boolean;
  /** A tally that was saved a moment ago. It stands open when it comes. */
  opened?: string;
  roads: TallyRoads;
  /** Where a correction is written, when that is not this private list. */
  onCorrect?: (entry: WebEntry, terms: Terms, note: string | null) => Promise<void>;
  /** A save ended, or got no answer. */
  onSettled: (saved: boolean) => void;
}) {
  const words = useTallyWords();
  const c = workspaceCopy[words.lang];
  const { push } = useToast();
  const vault = ledger.vault_id;
  const online = useOnline();
  const { items } = useOutbox();
  const { gone, rows, visit, account } = useKeptTallies(
    vault,
    person.relationship_id,
    entries,
  );
  const work = useMemo(() => workOnTallies(items, ledger, online), [items, ledger, online]);
  const pairs = useLeftPairs();
  const beside = useMemo(() => leftBeside(pairs, vault, entries), [pairs, vault, entries]);
  const facts = useMemo(
    () =>
      privateFacts(ledger, entries, {
        ...known,
        move: (id) => work.moves.get(id) ?? null,
        draft: (id) => (beside.has(id) ? "left" : null),
      }),
    [ledger, entries, known, work.moves, beside],
  );
  const factsOf = (id: string) => facts.get(id) ?? gone.get(id)?.facts ?? NO_FACTS;

  // ─── Open rows ────────────────────────────────────────────────────────────
  const [open, setOpen] = useState<ReadonlySet<string>>(() => (opened ? new Set([opened]) : NOBODY));
  const show = useCallback(
    (id: string) => setOpen((now) => (now.has(id) ? now : new Set(now).add(id))),
    [],
  );
  const wasOpened = useRef(opened);
  // While drawing, so that the new row is open in the first picture of it.
  if (opened && opened !== wasOpened.current) {
    wasOpened.current = opened;
    setOpen(new Set(open).add(opened));
  }
  const onToggle = useCallback((id: string) => {
    setOpen((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  const [asked, setAsked] = useState<Asked | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [acting, setActing] = useState<{ id: string; action: RecordAction } | null>(null);
  const running = useRef(false);
  /** Ends the selecting once the tallies are deleted. */
  const finished = useRef<(() => void) | null>(null);
  /** The first of several that were deleted: the buttons below the list are gone. */
  const leaving = useRef("");
  useEffect(() => {
    if (asked || !leaving.current) return;
    stayAt(leaving.current);
    leaving.current = "";
  }, [asked]);

  // ─── Deleting ─────────────────────────────────────────────────────────────
  const canKeep = canStoreOffline();
  const cannotReturn = (entry: WebEntry) => ({
    currencyOff: !canKeep || !ledger.enabled_currencies.includes(entry.currency),
  });
  const accountName = shortName(person.name);
  const questionFor = (chosen: readonly WebEntry[]): Question => {
    const one = chosen.length === 1 ? chosen[0] : null;
    const currencies = new Set(chosen.map((entry) => entry.currency));
    const [currency] = currencies;
    const now = currencies.size === 1 ? balanceOf(currency) : null;
    const balance = now === null ? null : { minor: now, currency };
    const name = { name: accountName };
    if (one)
      return deleteQuestion(
        privateRecord(one),
        factsOf(one.id),
        name,
        balance,
        cannotReturn(one),
      );
    return deleteManyQuestion(
      chosen.map(privateRecord),
      0,
      name,
      balance,
      chosen.every((entry) =>
        canUndoDelete(privateRecord(entry), factsOf(entry.id), cannotReturn(entry)),
      ),
    );
  };

  const latest = useRef({ ledger, onSettled });
  latest.current = { ledger, onSettled };

  async function takeBack(token: WebDeletionUndoToken) {
    const result = await undo(token);
    if (result.ok) {
      dropKept(token.vaultId, token.entryIds);
      latest.current.onSettled(true);
      return;
    }
    changeKept(token.vaultId, token.entryIds, { way: "again", token: undefined });
    push(words.edit("restoreFailed"), "error");
  }

  /** `question` is what the person read, so its answer about Undo counts. */
  async function remove(chosen: readonly WebEntry[], question: Question) {
    const ids = chosen.map((entry) => entry.id);
    const many = chosen.length > 1;
    keepTallies(
      chosen.map(
        (entry): KeptTally => ({
          account,
          vault,
          entry,
          facts: factsOf(entry.id),
          left: left.get(entry.id),
          // Several have one Undo, and it stands in the message.
          way: question.undo && !many ? "undo" : "gone",
          several: many,
          visit,
        }),
      ),
    );
    if (many) setOpen((now) => new Set([...now].filter((id) => !ids.includes(id))));
    let undoing: WebDeletionUndoToken | undefined;
    try {
      if (question.undo) {
        const expected = Object.fromEntries(
          chosen.map(({ id, updated_at, current_event_id }) => [id, { updated_at, current_event_id }]),
        );
        const result = await deleteEntriesWithUndo(ledger, ids, expected);
        if (!result.ok)
          throw new TallyProblem(
            refusedText(words, result.reason, { doing: "delete", name: accountName }),
          );
        openUndo(result.token);
        undoing = result.token;
      } else {
        await (many ? deleteWebEntries(ledger, chosen) : deleteWebEntry(ledger, chosen[0]));
        changeKept(vault, ids, { saved: true });
      }
    } catch (cause) {
      dropKept(vault, ids);
      throw cause;
    }
    for (const id of ids) if (beside.has(id)) forgetLeft(vault, id);
    // A strict limit has to be checked first. Until then the tally counts, and it says so.
    const { limited } = workOnTallies(outboxItems(), ledger, true);
    const waiting = ids.filter((id) => limited.has(id));
    if (waiting.length) dropKept(vault, waiting);
    if (many)
      push(
        waiting.length
          ? unsentCopy[words.lang].limitWaits
          : words.edit("deletedMany", { count: chosen.length }),
        "success",
        undoing && {
          label: words.edit("undo"),
          until: undoing.undoUntil,
          run: () => void takeBack(undoing),
        },
      );
  }

  // The second step of "Record again" that did not happen on an earlier visit.
  const [before] = useState(pairs);
  const tried = useRef(new Set<string>());
  useEffect(() => {
    for (const [old, next] of leftBeside(before, vault, entries)) {
      const entry = entries.find((row) => row.id === old);
      const { limited } = workOnTallies(outboxItems(), ledger, true);
      if (!entry || entry.read_only || tried.current.has(old) || limited.has(next)) continue;
      tried.current.add(old);
      void deleteWebEntry(ledger, entry).then(
        () => {
          forgetLeft(vault, old);
          latest.current.onSettled(true);
        },
        () => latest.current.onSettled(false),
      );
    }
  }, [before, vault, entries, ledger]);

  // ─── What a button does ───────────────────────────────────────────────────
  const transferStart = (entry: WebEntry, back: boolean): TransferStart | null => {
    const { peer } = factsOf(entry.id);
    if (!peer) return null;
    const here = {
      id: entry.relationship_id,
      currency: entry.currency,
      amount: amountText(Number(privateMinor(entry))),
    };
    const there = {
      id: peer.personId,
      currency: peer.currency,
      amount: amountText(peer.minor),
    };
    const out = (entry.transfer_side === "from") !== back;
    return { conversion: peer.same, from: out ? here : there, to: out ? there : here };
  };

  async function run(id: string, action: RecordAction, job: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setActing({ id, action });
    try {
      await job();
    } catch (cause) {
      if (!hasPendingWebWrite()) push(mutationError(cause, c), "error");
      onSettled(false);
    } finally {
      running.current = false;
      setActing(null);
    }
  }

  function act(record: RecordEntry, { action, target }: RecordButton) {
    const entry = rows.find((row) => row.id === record.id);
    if (!entry || running.current) return;
    const old = factsOf(entry.id);
    if (action === "edit" || action === "delete") noteTallyChanged();
    switch (action) {
      case "edit":
        return setForm({ way: "edit", entry, hasOld: true, old });
      case "delete":
        return setAsked({ way: "delete", entries: [entry], question: questionFor([entry]) });
      case "undo": {
        const token = keptTally(vault, entry.id)?.token;
        if (token) void run(entry.id, action, () => takeBack(token));
        return;
      }
      case "recordCorrection":
        return setForm({ way: "correct", entry, hasOld: true, old });
      case "recordAgain":
      case "newTransfer": {
        if (!entry.transfer_id) return setForm({ way: "again", entry, hasOld: false, old });
        const start = transferStart(entry, action === "newTransfer");
        if (start) roads.transfer?.(start);
        return;
      }
      case "undoTransfer":
        return setAsked({
          way: "undoTransfer",
          entries: [entry],
          question: undoTransferQuestion(record, old, { name: accountName }),
        });
      case "openPerson":
        return target ? roads.person?.(target) : undefined;
      case "openHawala":
        return target ? roads.hawala?.(target) : undefined;
      case "openBill":
        return roads.bill?.(old.source?.number ?? "");
      case "bringBack": {
        const who = target
          ? ledger.people.find((row) => row.relationship_id === target)
          : person;
        if (who)
          void run(entry.id, action, async () => {
            await restoreWebPerson(ledger, who);
            onSettled(true);
          });
        return;
      }
    }
  }
  const press = useRef(act);
  press.current = act;
  const onAction = useCallback(
    (record: RecordEntry, button: RecordButton) => press.current(record, button),
    [],
  );

  // ─── The rows ─────────────────────────────────────────────────────────────
  const { lang } = words;
  /** Every value stays the same between two pictures, so that a row stays as it is. */
  const rowOf = (entry: WebEntry): TallyRowProps => {
    const record = privateRecord(entry);
    const kept = gone.get(entry.id);
    const place = places.private(entry);
    const own = factsOf(entry.id);
    const refusal = kept ? undefined : work.refused.get(entry.id);
    return {
      entry: record,
      facts: own,
      ...place,
      settled: entry.settled_at,
      words,
      open: open.has(entry.id),
      onToggle,
      onAction,
      busy: acting?.id === entry.id ? acting.action : null,
      left: kept ? kept.left : left.get(entry.id),
      message: kept
        ? null
        : work.limited.has(entry.id)
          ? unsentCopy[lang].limitWaits
          : refusal
            ? words.edit(refusal)
            : null,
      ...(kept && kept.way !== "moved" && { deleted: kept.way, told: kept.several }),
      ...(kept?.way === "moved" && { moved: true, view: movedView(kept, own, work.moves) }),
    };
  };
  // A moved row has a view of its own. It is made once for each step of the move.
  const views = useRef(new Map<string, { step: string; view: ReturnType<typeof recordView> }>());
  function movedView(kept: KeptTally, own: EntryFacts, moves: typeof work.moves) {
    const { id } = kept.entry;
    const move = moves.get(id);
    const step = move?.state ?? "done";
    const known = views.current.get(id);
    if (known?.step === step) return known.view;
    const { account, rights } = places.private(kept.entry);
    const to = kept.to!;
    const view = recordView(
      privateRecord(kept.entry),
      { ...own, move: move ?? { name: to.name, personId: to.id, state: "going" } },
      rights,
      null,
      account,
    );
    const shown = move ? view : { ...view, reasons: [movedText(to.name)] };
    views.current.set(id, { step, view: shown });
    return shown;
  }

  // ─── The question and the form ────────────────────────────────────────────
  const settle = (saved: boolean) => onSettled(saved);
  function saved({ id, waits, movedTo, left: stands }: SavedTally) {
    const again = form?.way === "again" || stands;
    setForm(null);
    if (movedTo) {
      const name = shortName(movedTo.name);
      push(waits ? unsentCopy[lang].limitWaits : words.edit("moved", { name }), "success", {
        label: words.edit("openPerson", { name }),
        run: () => roads.person?.(movedTo.relationship_id),
      });
    } else if (stands && !waits) push(words.edit("againLeft"), "error");
    else push(waits ? unsentCopy[lang].limitWaits : c.saved, "success");
    if (again || form?.way === "correct") show(id);
    settle(true);
  }
  const live = form && entries.find((entry) => entry.id === form.entry.id);
  const may = (permission: "entry.create" | "entry.delete") => canActInWebBook(ledger, permission);
  let dialogs: ReactNode = null;
  if (asked)
    dialogs = (
      <RecordQuestion
        question={asked.question}
        words={words}
        onConfirm={async (question) => {
          if (asked.way === "delete") return remove(asked.entries, question);
          const [entry] = asked.entries;
          const { peer } = factsOf(entry.id);
          const result = await undoTransfer(ledger, entry.transfer_id!);
          if (!result.ok)
            throw new TallyProblem(
              refusedText(words, result.reason, {
                doing: "undoTransfer",
                name: shortName(peer?.name ?? person.name),
              }),
            );
          const start = transferStart(entry, false);
          push(
            result.credit_pending ? unsentCopy[lang].limitWaits : words.edit("transferUndone"),
            "success",
            start && roads.transfer && !result.credit_pending
              ? { label: words.edit("recordAgain"), run: () => roads.transfer?.(start) }
              : undefined,
          );
        }}
        onClose={(done) => {
          setAsked(null);
          if (done || hasPendingWebWrite()) settle(done);
          if (done && asked.entries.length > 1) {
            finished.current?.();
            leaving.current = asked.entries[0].id;
          }
        }}
      />
    );
  else if (form?.way === "correct")
    dialogs = (
      <TallyCorrection
        entry={privateRecord(form.entry)}
        name={accountName}
        person={person.name}
        balance={balanceOf(form.entry.currency)}
        words={words}
        problem={(cause) => mutationError(cause, c)}
        onSave={async (terms, note) => {
          if (onCorrect) {
            await onCorrect(form.entry, terms, note);
            setForm(null);
            return;
          }
          const id = await createWebEntry(ledger, person, {
            type: terms.side === "gave" ? "debt" : "payment",
            amount: amountText(terms.minor),
            currency: form.entry.currency,
            note,
            occurred_at_ms: Date.now(),
          });
          saved({ id, waits: outboxItems().some((item) => item.result === id && !!item.deferred) });
        }}
        onUnsure={() => {
          setForm(null);
          settle(false);
        }}
        onClose={() => setForm(null)}
      />
    );
  else if (form)
    dialogs = (
      <TallyEditor
        ledger={ledger}
        person={person}
        entry={form.entry}
        live={live ?? null}
        facts={form.hasOld ? factsOf(form.entry.id) : form.old}
        again={form.way === "again"}
        hasOld={form.hasOld}
        canMove={may("entry.delete") && may("entry.create")}
        removal={
          form.hasOld && may("entry.delete")
            ? {
                question: questionFor([form.entry]),
                confirm: async (question) => {
                  await remove([form.entry], question);
                  setForm(null);
                  settle(true);
                },
              }
            : null
        }
        balanceOf={balanceOf}
        hideTotals={hideTotals}
        words={words}
        onMoving={(to) => {
          const { entry } = form;
          keepTallies([
            {
              account,
              vault,
              entry,
              facts: factsOf(entry.id),
              left: left.get(entry.id),
              way: "moved",
              to: { id: to.relationship_id, name: to.name },
              visit,
            },
          ]);
          return () => dropKept(vault, [entry.id]);
        }}
        onSaved={saved}
        onUnsure={() => {
          setForm(null);
          settle(false);
        }}
        onClose={() => setForm(null)}
      />
    );

  return {
    words,
    /** With the ones that just left. */
    rows,
    gone,
    facts,
    rowOf,
    dialogs,
    /** Asks once for all of them. `done` ends the selecting. */
    deleteMany(chosen: readonly WebEntry[], done: () => void) {
      if (!chosen.length) return;
      finished.current = done;
      setAsked({ way: "delete", entries: chosen, question: questionFor(chosen) });
    },
  };
}

const privateMinor = (entry: WebEntry) => Math.abs(Math.round(Number(entry.amount_afn) * 100));
