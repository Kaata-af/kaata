// The desk behind the tallies of a shared account: what a button on one does, the
// question before it, the form, and the ones that were just deleted. What may be done
// comes from the account (`getTallyChangeCapabilities`), never from here.
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useToast } from "../../components/Toast";
import {
  deletedView,
  deleteQuestion,
  NO_FACTS,
  notSentView,
  requestDeleteQuestion,
  tallyValue,
  yesDeleteQuestion,
  type RecordAction,
  type RecordButton,
  type RecordEntry,
  type RecordQuestion as Question,
} from "../../lib/mobile-domain";
import { getWebSession } from "../../lib/web-auth";
import {
  hasPendingWebWrite,
  restoreWebPerson,
  type WebLedger,
  type WebPerson,
} from "../../lib/web-ledger";
import {
  outboxItems,
  removeOutboxItem,
  subscribeOutbox,
  waitsForLimit,
} from "../../lib/web-outbox";
import {
  removeTallyDirect,
  replaceTallyDirect,
  saveShared,
  withdrawDirectChange,
} from "../../lib/web-shared-work";
import {
  decideCorrection,
  decideRemoval,
  requestCorrection,
  requestRemoval,
  webSharedAmount,
  withdrawProposal,
  type WebTabEntry,
  type WebTabReplacement,
  type WebTabResponse,
} from "../../lib/web-tabs";
import { canActInWebBook } from "../../lib/web-visibility";
import { RecordQuestion } from "./ConfirmDelete";
import { workspaceCopy } from "./copy";
import { FormDialog } from "./FormDialog";
import { sharedTalliesCopy } from "./shared-tallies-copy";
import { sharedDirectionFor } from "./shared-tallies-model";
import { SharedTallyEditor, type SharedDraft, type SharedEditWay } from "./SharedTallyEditor";
import {
  settledOn,
  sharedChange,
  sharedFacts,
  sharedRecord,
  type KnownFacts,
  type TallyPlaces,
} from "./tally-entry";
import { noteTallyChanged } from "./tally-hint";
import { maybeSaved, sharedProblem, TallyProblem } from "./tally-problem";
import { shortName, useTallyWords } from "./tally-words";
import { TallyCorrection } from "./TallyCorrection";
import { showTally, stayAt, type TallyRowProps } from "./TallyRow";
import { UnsentRows, useOutbox } from "./UnsentWork";
import { unsentCopy } from "./unsent-copy";
import { lostShared, refusedShared } from "./use-tally-facts";

/** Runs one save after the other and brings the answer into the page. `kept`: this
 *  browser stores it first, so it also works without internet. */
export type SharedSave = (
  work: (signal: AbortSignal) => Promise<WebTabResponse | void>,
  kept: boolean,
) => Promise<void>;

type Form = {
  way: "edit" | "again" | "correct";
  entry: WebTabEntry;
  unsent: boolean;
  /** A new tally keeps its time when the same save goes out once more. */
  at: number;
};
type Asked = {
  action: "delete" | "askDelete" | "yesDelete" | "forget";
  entry: WebTabEntry;
  question: Question;
};
/** A row that is being saved. It stays as it was until the answer is here. */
type Work = { action: RecordAction; entry: WebTabEntry; unsent: boolean };

const NOBODY: ReadonlySet<string> = new Set();
const answers: readonly RecordAction[] = ["accept", "keep", "keepOld", "useNew"];
const NO_ROWS: readonly WebTabEntry[] = [];
const NO_KNOWN = new Map<string, never>();

/** The other half of a deletion or a correction is a line of its own on the server.
 *  The list tells both on the tally itself. */
export function shownRows(entries: readonly WebTabEntry[]): readonly WebTabEntry[] {
  const ids = new Set(entries.map((entry) => entry.id));
  return entries.filter(
    (entry) => entry.kind !== "void" || !entry.voids_entry_id || !ids.has(entry.voids_entry_id),
  );
}

/** It is off the account for good, and no corrected one took its place. */
const deletedRow = (entry: WebTabEntry) =>
  entry.voided_by_entry_id != null && !entry.replaced_by_entry_id;

/** My change of this tally is still in this browser. */
const waitsHere = (vault: string, id: string) =>
  outboxItems().some(
    ({ vault: book, op, state }) =>
      book === vault &&
      op.action === "shared" &&
      op.change.entry.id === id &&
      (state === "waiting" || state === "uncertain"),
  );

/** A new tally that is leaving this browser at this moment can be changed a moment
 *  later. False when the answer takes too long. */
function arrival(vault: string, id: string): Promise<boolean> {
  return new Promise((resolve) => {
    let stop = () => {};
    const end = (there: boolean) => {
      clearTimeout(timer);
      stop();
      resolve(there);
    };
    const timer = setTimeout(() => end(false), 4_000);
    const look = () => {
      if (!waitsHere(vault, id)) end(true);
    };
    stop = subscribeOutbox(look);
    look();
  });
}

export function useSharedTallies({
  ledger,
  person,
  period,
  latest,
  places,
  known,
  balance,
  left,
  keeps,
  canRecord,
  online,
  opened,
  onSave,
  onRecord,
  onRestored,
}: {
  ledger: WebLedger;
  person: WebPerson;
  /** The part of the account on the page, with my unsent work in it. */
  period: WebTabResponse | undefined;
  /** It is the newest part of the account in this currency. */
  latest: boolean;
  places: TallyPlaces;
  known: KnownFacts;
  /** What the account comes to now, in cents from my side. */
  balance: number | null;
  left: ReadonlyMap<string, number>;
  /** This browser stores new work first. */
  keeps: boolean;
  canRecord: boolean;
  online: boolean;
  /** A tally that was saved a moment ago. It stands open when it comes. */
  opened?: string;
  onSave: SharedSave;
  /** A new tally in the account that is open now with this customer. The id of it. */
  onRecord: (currency: string, draft: SharedDraft, request: string) => Promise<string>;
  onRestored: () => void;
}) {
  const words = useTallyWords();
  const { lang } = words;
  const c = workspaceCopy[lang];
  const { push } = useToast();
  const vault = ledger.vault_id;
  const unsent = useContext(UnsentRows);
  const { items } = useOutbox();
  const tab = period?.tab;
  const name = shortName(person.name);

  // ─── What each tally is ───────────────────────────────────────────────────
  const refused = useMemo(() => refusedShared(items, vault), [items, vault]);
  const limited = useMemo(
    () =>
      new Set(
        items.flatMap(({ vault: book, op, deferred, state }) =>
          book === vault && op.action === "shared" && deferred && state === "waiting"
            ? [op.change.entry.id]
            : [],
        ),
      ),
    [items, vault],
  );
  const facts = useMemo(
    () =>
      period
        ? sharedFacts(period, { ...known, refused: (id) => refused.get(id) ?? null })
        : NO_KNOWN,
    [period, known, refused],
  );
  const factsOf = (id: string) => facts.get(id) ?? NO_FACTS;

  const [working, setWorking] = useState<ReadonlyMap<string, Work>>(() => new Map());
  const running = useRef(new Set<string>());
  /** Deleted on this visit, as they stood. One that never left this browser is gone
   *  from the account, and the page still shows where it was. */
  const [removed, setRemoved] = useState<
    ReadonlyMap<string, { tab: string; entry: WebTabEntry; lost: boolean }>
  >(() => new Map());
  const rows = useMemo(() => {
    if (!period) return NO_ROWS;
    const list = shownRows(period.entries);
    const ids = new Set(list.map((entry) => entry.id));
    const missing = new Map<string, WebTabEntry>();
    for (const [id, row] of removed)
      if (row.tab === period.tab.id && !row.lost && !ids.has(id)) missing.set(id, row.entry);
    for (const [id, { entry }] of working)
      if (!ids.has(id) && entry.seq > 0) missing.set(id, entry);
    return missing.size ? [...list, ...missing.values()] : list;
  }, [period, removed, working]);
  // What the account did not take stands above it, until it is recorded again or deleted.
  const lost = useMemo(() => {
    const all = tab && latest ? lostShared(items, vault, person.relationship_id, tab) : NO_KNOWN;
    return new Map(
      [...all].map(([item, { reason, entry }]) => [entry.id, { item, reason, entry }] as const),
    );
  }, [items, vault, person.relationship_id, tab, latest]);
  const lostRows = useMemo(
    () => [
      ...Array.from(lost.values(), ({ entry }) => entry),
      ...[...removed.values()].flatMap((row) =>
        row.lost && row.tab === tab?.id && !lost.has(row.entry.id) ? [row.entry] : [],
      ),
    ],
    [lost, removed, tab?.id],
  );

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
  const reveal = (id: string) => {
    show(id);
    requestAnimationFrame(() => showTally(id));
  };
  // A corrected tally goes on as a new one. It opens in the same picture in which the
  // old one says so.
  const [corrected, setCorrected] = useState("");
  useLayoutEffect(() => {
    if (!corrected) return;
    setCorrected("");
    const next = period?.entries.find((entry) => entry.id === corrected)?.replaced_by_entry_id;
    if (!next || !period?.entries.some((entry) => entry.id === next)) return;
    setOpen((now) => {
      const other = new Set(now).add(next);
      other.delete(corrected);
      return other;
    });
    requestAnimationFrame(() => showTally(next));
  }, [corrected, period]);

  const [asked, setAsked] = useState<Asked | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [rejecting, setRejecting] = useState<WebTabEntry | null>(null);

  // ─── Saving ───────────────────────────────────────────────────────────────
  /** An answer to an opening balance is a part of joining, so it cannot wait. */
  const kept = (entry: WebTabEntry, direct: boolean) =>
    keeps && latest && (direct || entry.kind !== "opening");
  /** Why it can't be done now, before anything opens. */
  const away = (stores: boolean, answer = false) =>
    (stores ? canRecord : online)
      ? null
      : words.edit(answer ? "answerOffline" : "needsInternet");

  /** The same request keeps its name until there is a clear answer to it. */
  const names = useRef(new Map<string, string>());
  async function named<T>(what: string, job: (request: string) => Promise<T>): Promise<T> {
    const request = names.current.get(what) ?? crypto.randomUUID();
    names.current.set(what, request);
    try {
      const answer = await job(request);
      names.current.delete(what);
      return answer;
    } catch (cause) {
      if (!maybeSaved(cause)) names.current.delete(what);
      throw cause;
    }
  }
  const context = (keep: boolean, signal: AbortSignal) => ({
    ledger,
    person,
    tab: tab!,
    keep,
    signal,
  });
  const problem = (cause: unknown, direct = false, answer = false) =>
    cause instanceof TallyProblem
      ? { text: cause.message, linked: false }
      : sharedProblem(words, cause, {
          name,
          rights: tab && places.shared(tab).rights,
          direct,
          noAnswer: answer || tab?.recording_mode !== "review",
        });

  /** One save at a time for each tally, and its button shows it. */
  async function hold(entry: WebTabEntry, action: RecordAction, job: () => Promise<void>) {
    const { id } = entry;
    // Never "saved" for something that did not go out.
    if (running.current.has(id)) throw new Error("busy");
    running.current.add(id);
    setWorking((now) => new Map(now).set(id, { action, entry, unsent: unsent.has(id) }));
    try {
      await job();
    } finally {
      running.current.delete(id);
      setWorking((now) => {
        const next = new Map(now);
        next.delete(id);
        return next;
      });
      stayAt(id);
    }
  }
  // The button that opened a form or a question can be gone when that closes.
  const about = form?.entry.id ?? asked?.entry.id ?? rejecting?.id ?? "";
  const wasAbout = useRef("");
  useEffect(() => {
    if (!about && wasAbout.current) stayAt(wasAbout.current);
    wasAbout.current = about;
  }, [about]);
  const run = (entry: WebTabEntry, action: RecordAction, job: () => Promise<void>) =>
    void hold(entry, action, job).catch((cause) =>
      push(problem(cause, false, answers.includes(action)).text, "error"),
    );

  /** What is true about it now: through, or still in this browser. */
  function said(id: string, done: string) {
    if (waitsForLimit(id)) push(unsentCopy[lang].limitWaits, "success");
    else push(waitsHere(vault, id) ? words.edit("savedLater") : done, "success");
  }

  async function answer(entry: WebTabEntry, reason: string | null) {
    const { id, rev, direction, amount, status } = entry;
    const row = { id, rev, direction, amount, status };
    const keep = kept(entry, false);
    await onSave(
      (signal) =>
        saveShared(
          context(keep, signal),
          reason === null
            ? { kind: "accept", entry: row }
            : { kind: "dispute", entry: row, reason: reason.trim() },
        ),
      keep,
    );
    said(id, sharedTalliesCopy[lang].saved);
  }

  const wentAway = (entry: WebTabEntry, lost = false) =>
    setRemoved((now) => new Map(now).set(entry.id, { tab: tab!.id, entry, lost }));
  /** Takes work off the list of what was not saved. */
  async function forget(item: string | null | undefined) {
    const session = getWebSession();
    if (item && session) await removeOutboxItem(session, item);
  }

  async function remove(entry: WebTabEntry) {
    const keep = kept(entry, true);
    await named(`remove:${entry.id}:${entry.rev}`, (request) =>
      onSave((signal) => removeTallyDirect(context(keep, signal), entry, request), keep),
    );
    // While it waits, the row says that itself and can still take it back.
    wentAway(entry);
  }

  async function save({ minor, side, occurred, note }: SharedDraft, way: SharedEditWay) {
    const { entry } = form!;
    const currency = tab!.currency;
    if (way === "again") {
      const id = await named(`again:${entry.id}`, (request) =>
        onRecord(currency, { minor, side, occurred, note }, request),
      );
      await forget(lost.get(entry.id)?.item).catch(() => {});
      setForm(null);
      said(id, c.saved);
      reveal(id);
      return;
    }
    const replacement: WebTabReplacement = {
      amount: webSharedAmount(BigInt(minor)),
      direction: sharedDirectionFor(tab!.you, side === "gave" ? "debt" : "payment"),
      occurred_at_ms: occurred,
      note,
    };
    const live = period?.entries.find((row) => row.id === entry.id) ?? entry;
    const what = `${way}:${live.id}:${live.rev}:${JSON.stringify(replacement)}`;
    if (way === "ask") {
      await hold(live, "askCorrect", () =>
        named(what, (request) =>
          onSave(
            (signal) => requestCorrection(tab!, live.id, live.rev, replacement, request, signal),
            false,
          ),
        ),
      );
      setForm(null);
      push(words.edit("sent", { name }), "success");
      return;
    }
    const keep = kept(live, true);
    await hold(live, "edit", () =>
      named(what, (request) =>
        onSave(
          (signal) => replaceTallyDirect(context(keep, signal), live, replacement, request),
          keep,
        ),
      ),
    );
    setForm(null);
    said(live.id, c.saved);
    if (!waitsHere(vault, live.id)) setCorrected(live.id);
  }

  // ─── What a button does ───────────────────────────────────────────────────
  const now = balance === null || !tab ? null : { minor: balance, currency: tab.currency };
  function questionFor(entry: WebTabEntry, action: Asked["action"]): Question {
    const record = sharedRecord(tab!, entry, unsent.has(entry.id));
    if (action === "askDelete") return requestDeleteQuestion(record, { name }, now);
    if (action === "yesDelete") return yesDeleteQuestion(record, { name }, now);
    // One that was not taken is in no balance.
    const balance = action === "forget" ? null : now;
    const question = deleteQuestion(record, factsOf(entry.id), { name }, balance);
    // Nobody but me has seen one that never left this browser.
    return entry.rev === 0
      ? { ...question, body: question.body.filter(({ key }) => key !== "seesDelete") }
      : question;
  }

  function act(record: RecordEntry, { action, target }: RecordButton) {
    const same = (row: WebTabEntry) => row.id === record.id;
    const entry = rows.find(same) ?? lostRows.find(same);
    if (!entry || !tab || running.current.has(entry.id)) return;
    const { id, rev, proposal, direct_change: direct } = entry;
    const request = proposal?.request_id ?? entry.removal_request_id;
    const refuse = (text: string | null) => {
      if (text) push(text, "error");
      return !!text;
    };
    const start = (way: Form["way"]) =>
      setForm({ way, entry, unsent: unsent.has(id), at: Date.now() });
    const ask = (action: Asked["action"]) =>
      setAsked({ action, entry, question: questionFor(entry, action) });
    if (["edit", "askCorrect", "delete", "askDelete"].includes(action)) noteTallyChanged();
    if (entry.dispatch_pending && (action === "edit" || action === "delete")) {
      if (refuse(away(false))) return;
      void hold(entry, action, async () => {
        if (!(await arrival(vault, id))) throw new TallyProblem(words.edit("needsInternet"));
      }).then(
        () => requestAnimationFrame(() => press.current(record, { action })),
        (cause) => push(problem(cause).text, "error"),
      );
      return;
    }
    switch (action) {
      case "edit":
        return refuse(away(kept(entry, true))) ? undefined : start("edit");
      case "askCorrect":
      case "askAgain":
        // What was refused can have become my own to change since then.
        return refuse(
          away(sharedChange(record, factsOf(id)).edit === "direct" && kept(entry, true)),
        )
          ? undefined
          : start("edit");
      case "recordAgain":
      case "recordCorrection":
        return refuse(away(keeps)) ? undefined : start(action === "recordAgain" ? "again" : "correct");
      case "delete":
        if (lost.has(id)) return ask("forget");
        return refuse(away(kept(entry, true))) ? undefined : ask("delete");
      case "askDelete":
        return refuse(away(false)) ? undefined : ask("askDelete");
      case "yesDelete":
        return refuse(away(false, true)) ? undefined : ask("yesDelete");
      case "accept":
        return refuse(away(kept(entry, false), true))
          ? undefined
          : run(entry, action, () => answer(entry, null));
      case "reject":
        return refuse(away(kept(entry, false), true)) ? undefined : setRejecting(entry);
      case "keep":
      case "keepOld":
      case "useNew": {
        if (!request || refuse(away(false, true))) return;
        return run(entry, action, async () => {
          await onSave(
            (signal) =>
              action === "keep"
                ? decideRemoval(tab, id, rev, request, "decline", signal)
                : decideCorrection(
                    tab,
                    id,
                    rev,
                    request,
                    action === "useNew" ? "approve" : "decline",
                    signal,
                  ),
            false,
          );
          if (action === "useNew") setCorrected(id);
        });
      }
      case "undo":
      case "takeBack":
        if (direct)
          return run(entry, action, async () => {
            let there = true;
            await onSave(async (signal) => {
              there = (await withdrawDirectChange(context(true, signal), id, direct.request_id)).ok;
            }, true);
            if (!there) push(words.edit("sentAlready"), "error");
          });
        if (!request || refuse(away(false))) return;
        return run(entry, action, async () => {
          await onSave(
            (signal) =>
              withdrawProposal(tab, id, rev, request, proposal?.kind ?? "removal", signal),
            false,
          );
          push(words.edit("takenBack"), "success");
        });
      case "showNew":
      case "showOld":
        return target ? reveal(target) : undefined;
      case "close":
        return run(entry, action, () => forget(target));
      case "bringBack":
        return run(entry, action, async () => {
          await restoreWebPerson(ledger, person);
          onRestored();
        });
    }
  }
  const press = useRef(act);
  press.current = act;
  const onAction = useCallback(
    (record: RecordEntry, button: RecordButton) => press.current(record, button),
    [],
  );

  // ─── The rows ─────────────────────────────────────────────────────────────
  const t = sharedTalliesCopy[lang];
  const again = canActInWebBook(ledger, "entry.create") ? ("again" as const) : ("gone" as const);
  /** Every value stays the same between two pictures, so that a row stays as it is. */
  function rowOf(row: WebTabEntry): TallyRowProps {
    const work = working.get(row.id);
    const entry = work?.entry ?? row;
    const { account, rights } = places.shared(tab!);
    const standing = period!.entries.some((other) => other.id === row.id);
    const gone = !work && removed.has(row.id) && (!standing || deletedRow(row));
    const isOpen = open.has(row.id);
    return {
      entry: sharedRecord(tab!, entry, work ? work.unsent : unsent.has(row.id)),
      facts: factsOf(row.id),
      account,
      rights,
      settled: settledOn(period!.settlements, entry),
      words,
      ...(gone && { deleted: again }),
      ...(entry.kind === "void" && { view: cancellation, title: t.void }),
      ...(entry.kind === "opening" && {
        title: entry.status === "pending" ? t.proposal : t.opening,
      }),
      open: isOpen,
      onToggle,
      onAction,
      busy: work?.action ?? null,
      left: left.get(row.id),
      balance: isOpen ? balance : null,
      clock: true,
      message: limited.has(row.id) ? unsentCopy[lang].limitWaits : null,
    };
  }

  function lostRowOf(entry: WebTabEntry): TallyRowProps {
    const { account, rights } = places.shared(tab!);
    const reason = lost.get(entry.id)?.reason;
    return {
      entry: sharedRecord(tab!, entry, false),
      account,
      rights,
      words,
      ...(lost.has(entry.id)
        ? { view: notSentView(reason ?? null, rights, account) }
        : { deleted: again }),
      open: open.has(entry.id),
      onToggle,
      onAction,
      busy: working.get(entry.id)?.action ?? null,
      clock: true,
    };
  }

  // ─── The question and the form ────────────────────────────────────────────
  const live = form && period?.entries.find((entry) => entry.id === form.entry.id);
  const liveRecord = live && tab ? sharedRecord(tab, live, unsent.has(live.id)) : null;
  let dialogs: ReactNode = null;
  if (asked)
    dialogs = (
      <RecordQuestion
        question={asked.question}
        words={words}
        onConfirm={async () => {
          const { action, entry } = asked;
          const { id, rev } = entry;
          const request = entry.proposal?.request_id ?? entry.removal_request_id;
          try {
            await hold(entry, action === "forget" ? "delete" : action, async () => {
              if (action === "forget") {
                await forget(lost.get(id)?.item);
                return wentAway(entry, true);
              }
              if (action === "delete") return remove(entry);
              if (action === "askDelete")
                return named(`askDelete:${id}:${rev}`, (request) =>
                  onSave((signal) => requestRemoval(tab!, id, rev, request, signal), false),
                );
              await onSave(
                (signal) => decideRemoval(tab!, id, rev, request!, "approve", signal),
                false,
              );
              wentAway(entry);
            });
          } catch (cause) {
            throw new TallyProblem(
              problem(cause, action === "delete", action === "yesDelete").text,
            );
          }
          if (action === "askDelete") push(words.edit("sent", { name }), "success");
          else if (action === "delete" && waitsHere(vault, id))
            push(words.edit("savedLater"), "success");
        }}
        onClose={() => setAsked(null)}
      />
    );
  else if (rejecting && tab)
    dialogs = (
      <RejectDialog
        about={words.about(
          words.value(tallyValue(sharedRecord(tab, rejecting, unsent.has(rejecting.id)))),
          words.date(rejecting.occurred_at_ms),
        )}
        words={words}
        onReject={async (reason) => {
          try {
            await hold(rejecting, "reject", () => answer(rejecting, reason));
          } catch (cause) {
            throw new TallyProblem(problem(cause, false, true).text);
          }
        }}
        onClose={() => setRejecting(null)}
      />
    );
  else if (form?.way === "correct" && tab)
    dialogs = (
      <TallyCorrection
        entry={sharedRecord(tab, form.entry, form.unsent)}
        name={name}
        person={person.name}
        balance={balance}
        words={words}
        problem={(cause) => problem(cause, true).text}
        onSave={async (terms, note) => {
          const { entry } = form;
          const id = await named(`correct:${entry.id}`, (request) =>
            onRecord(tab.currency, { ...terms, note, occurred: form.at }, request),
          );
          setForm(null);
          said(id, c.saved);
          reveal(id);
        }}
        onUnsure={() => setForm(null)}
        onClose={() => setForm(null)}
      />
    );
  else if (form && tab) {
    const again = form.way === "again";
    const change = liveRecord ? sharedChange(liveRecord, factsOf(form.entry.id)) : null;
    const counted = again
      ? tab.recording_mode !== "review"
      : (live ?? form.entry).status !== "pending";
    const removal = change?.remove === "direct" ? "delete" : "askDelete";
    const inForce = working.get(form.entry.id);
    dialogs = (
      <SharedTallyEditor
        entry={sharedRecord(tab, form.entry, form.unsent)}
        // My own save shows in the account before this form has closed.
        live={inForce ? sharedRecord(tab, inForce.entry, inForce.unsent) : liveRecord}
        way={again ? "again" : (change?.edit ?? null)}
        name={name}
        person={person.name}
        balance={balance}
        counted={counted}
        removal={
          !again && live && change?.remove
            ? {
                label: words.edit(removal),
                question: questionFor(live, removal),
                confirm: async () => {
                  if (removal === "delete") await hold(live, removal, () => remove(live));
                  else {
                    await hold(live, removal, () =>
                      named(`askDelete:${live.id}:${live.rev}`, (request) =>
                        onSave(
                          (signal) => requestRemoval(tab, live.id, live.rev, request, signal),
                          false,
                        ),
                      ),
                    );
                    push(words.edit("sent", { name }), "success");
                  }
                  setForm(null);
                },
              }
            : null
        }
        words={words}
        problem={(cause) => problem(cause, change?.edit === "direct")}
        onSave={save}
        onUnsure={() => setForm(null)}
        onClose={() => setForm(null)}
      />
    );
  }

  // Another part of the account has other tallies.
  const shownTab = useRef(tab?.id);
  useEffect(() => {
    if (shownTab.current === tab?.id) return;
    if (shownTab.current) {
      setForm(null);
      setAsked(null);
      setRejecting(null);
    }
    shownTab.current = tab?.id;
  }, [tab?.id]);

  return {
    words,
    /** With the ones that just left, and without the other halves of a correction. */
    rows,
    rowOf,
    /** What the account did not take. */
    lost: lostRows,
    lostRowOf,
    dialogs,
    show,
    reveal,
    said,
    /** No button takes a press until the save before is known. */
    locked: hasPendingWebWrite(),
  };
}

const cancellation = deletedView(null);

function RejectDialog({
  about,
  words,
  onReject,
  onClose,
}: {
  about: string;
  words: ReturnType<typeof useTallyWords>;
  onReject: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const c = sharedTalliesCopy[words.lang];
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <FormDialog
      title={c.confirmReject}
      submit={words.edit("reject")}
      danger
      busy={busy}
      error={error}
      onSubmit={() => {
        setBusy(true);
        setError("");
        onReject(reason).then(onClose, (cause: Error) => {
          setError(cause.message);
          setBusy(false);
        });
      }}
      onClose={onClose}
    >
      <p className="workspace-dialog-description">{about}</p>
      <fieldset disabled={busy}>
        <label>
          {c.reason}
          <input
            value={reason}
            maxLength={300}
            autoComplete="off"
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
      </fieldset>
    </FormDialog>
  );
}
