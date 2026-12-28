// What happens when a button of an opened tally is pressed, for every state. Which
// button stands where is decided in lib/record-view.ts, the words are in
// lib/edit-copy.ts, and each write is one call of the data layer.
//
// It also keeps what was just deleted: the row stays in its place, struck through
// and with Undo, until the page is opened the next time.
import { randomUUID } from "expo-crypto";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { RecordQuestion } from "./RecordQuestion";
import type { RowDeletion } from "./TallyBar";
import { useToast } from "./Toast";
import { getAccountIdSync } from "../lib/db-tx";
import { softDeleteEntry, unarchivePerson } from "../lib/db";
import {
  bringBack,
  deleteTallies,
  openDeletions,
  sayDeleted,
  undoable,
  type Deletion,
} from "../lib/deletions";
import { amountText, editText, recordText } from "../lib/edit-text";
import { undoTransfer } from "../lib/entry-corrections";
import { rememberTally } from "../lib/first-frame";
import { t } from "../lib/i18n";
import {
  canUndoDelete,
  deleteManyQuestion,
  deleteQuestion,
  moneyOf,
  NO_FACTS,
  refusalText,
  requestDeleteQuestion,
  sharedRefusal,
  undoTransferQuestion,
  yesDeleteQuestion,
  type BalanceNow,
  type EntryFacts,
  type RecordAccount,
  type RecordAction,
  type RecordButton,
  type RecordQuestion as Question,
  type RecordRights,
} from "../lib/record-view";
import { deleteSharedTally } from "../lib/shared-deletion";
import {
  acceptEntry,
  changeTallyRemoval,
  decideCorrection,
  disputeEntry,
  withdrawDirectChange,
  withdrawProposal,
} from "../lib/tabs/link";
import { dismissFailedCorrection } from "../lib/tabs/db";
import { dismissNotSentTallies } from "../lib/tabs/not-sent";
import type { TabLink } from "../lib/tabs/types";
import { tallyRefusal } from "../lib/tally-refusal";
import { noteTallyChanged } from "../lib/tally-hint";
import { transferAgain } from "../lib/transfer-fill";
import type { Entry, PersonWithBalance } from "../lib/types";

/** One tally with everything its buttons need, as it is on the screen. */
export type TallyPlace = {
  entry: Entry;
  facts: EntryFacts;
  account: RecordAccount;
  balance: BalanceNow;
  /** Its currency is switched off, so a deletion can't be undone. */
  currencyOff: boolean;
  /** It never reached the other side. */
  notSent?: boolean;
};

/** A tally that is on its way out, or gone. It keeps its place. */
export type GoneTally = {
  entry: Entry;
  facts: EntryFacts;
  /** null while the deletion runs: it looks as before. */
  row: RowDeletion | null;
  /** The keys of what stands above it, the nearest first. null: by its day. */
  above: readonly string[] | null;
  left?: number;
  notSent?: boolean;
};

export type TallyPage = {
  /** The kaata, account and customer. Another one forgets everything here. */
  scope: string;
  vaultId: string | null;
  personId: string;
  person: PersonWithBalance | null;
  owner: string | null;
  rights: RecordRights;
  isCurrent: () => boolean;
  find: (id: string) => TallyPlace | null;
  /** That button still stands under this tally. */
  offers: (entry: Entry, button: RecordButton) => boolean;
  /** The shared account a tally stands in, read again. null when the page is gone. */
  linkFor: (entry: Entry) => Promise<TabLink | null>;
  above: (id: string) => readonly string[];
  left: (id: string) => number | undefined;
  load: () => Promise<unknown>;
  /** Scroll to a tally and open it. */
  reveal: (id: string) => void;
  onSignIn: () => void;
};

type Mode = "edit" | "again" | "correction" | "request";
type Asked = { scope: string; question: Question; go: (question: Question) => void };
type Many = {
  /** The selection the question was asked for is still the one on the screen. */
  valid: () => boolean;
  start: () => void;
  end: (deleted: ReadonlySet<string>) => void;
};

const NONE: ReadonlyMap<string, GoneTally> = new Map();
const version = (entry: Entry) =>
  JSON.stringify([entry.updated_at, entry.current_event_id, entry.tab?.rev, entry.tab?.status]);
const seen = ({ updated_at, current_event_id, field_hlcs }: Entry) => ({
  updated_at,
  current_event_id,
  field_hlcs,
});
/** Undo can't cover these. The person is asked once more, with the true words. */
const NO_UNDO: readonly string[] = [
  "stock",
  "cash",
  "attachment",
  "attachment_unverified",
  "currency_disabled",
  "unverified",
];

export function useTallyActions(page: TallyPage): {
  run: (entry: Entry, button: RecordButton) => void;
  deleteMany: (places: readonly TallyPlace[], left: number, many: Many) => void;
  /** Which button of which tally is at work. */
  busy: ReadonlyMap<string, RecordAction>;
  /** What a credit limit says about the last try. It belongs to one version. */
  noticeFor: (entry: Entry) => string | null;
  gone: ReadonlyMap<string, GoneTally>;
  /** Call it when the page is seen again: what can't be undone any more leaves. */
  leave: () => void;
  asking: boolean;
  /** What was asked about is not on the screen any more. */
  stopAsking: () => void;
  dialogs: ReactNode;
} {
  const router = useRouter();
  const toast = useToast();
  const latest = useRef({ page, toast });
  latest.current = { page, toast };
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // The same id when the same request is sent once more after a lost answer.
  const requestIds = useRef(new Map<string, string>());
  const working = useRef(new Map<string, RecordAction>());
  const [busy, setBusy] = useState<ReadonlyMap<string, RecordAction>>(new Map());
  const [asked, setAsked] = useState<Asked | null>(null);
  const [notices, setNotices] = useState<ReadonlyMap<string, { of: string; text: string }>>(
    new Map(),
  );
  const [kept, setKept] = useState<{ scope: string; rows: ReadonlyMap<string, GoneTally> }>(() => ({
    scope: page.scope,
    rows: stillOpen(page),
  }));
  const gone = kept.scope === page.scope ? kept.rows : NONE;
  const goneNow = useRef(gone);
  goneNow.current = gone;
  // Another customer on the same page, or another kaata: start with what is open there.
  useLayoutEffect(() => {
    setKept((before) =>
      before.scope === page.scope
        ? before
        : { scope: page.scope, rows: stillOpen(latest.current.page) },
    );
    setAsked((before) => (before && before.scope !== page.scope ? null : before));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.scope]);

  const changeGone = useCallback(
    (scope: string, change: (rows: Map<string, GoneTally>) => void) =>
      setKept((before) => {
        if (before.scope !== scope) return before;
        const rows = new Map(before.rows);
        change(rows);
        return { scope, rows };
      }),
    [],
  );
  const say = useCallback((id: string, entry: Entry | null, text: string | null) => {
    setNotices((before) => {
      if (!text && !before.has(id)) return before;
      const next = new Map(before);
      if (text && entry) next.set(id, { of: version(entry), text });
      else next.delete(id);
      return next;
    });
  }, []);

  const actions = useMemo(() => {
    const now = () => latest.current.page;
    const context = (at: TallyPlace) => ({
      name: at.account.name,
      owner: now().owner,
      rights: now().rights,
      noAnswer: at.entry.tab?.recording_mode === "notify",
    });
    const refuse = (text: string) => latest.current.toast.push(text, "error");

    /** One write at a time for each tally, and its button shows it until the list
     *  has the new state. */
    async function work(at: TallyPlace, action: RecordAction, write: () => Promise<unknown>) {
      const { id } = at.entry;
      if (working.current.has(id)) return;
      const { scope } = now();
      working.current.set(id, action);
      setBusy(new Map(working.current));
      say(id, null, null);
      try {
        try {
          await write();
        } catch (error) {
          console.warn("[tally]", action, error);
          const { notice, text } = tallyRefusal(error, action, context(at));
          if (alive.current && now().scope === scope) {
            if (notice) say(id, at.entry, text);
            else refuse(text);
          }
        }
        if (alive.current && now().scope === scope) await now().load();
      } finally {
        working.current.delete(id);
        if (alive.current) setBusy(new Map(working.current));
      }
    }

    /** Runs a write on the shared account the tally stands in. Nothing happens for a
     *  page that was left in the meantime. */
    async function onShared<T>(
      at: TallyPlace,
      write: (link: TabLink, rev: number) => Promise<T>,
    ): Promise<T | null> {
      const link = await now().linkFor(at.entry);
      // While the question was open, a tally of mine can have reached the account.
      const rev = at.entry.tab?.rev || now().find(at.entry.id)?.entry.tab?.rev || 0;
      return link ? write(link, rev) : null;
    }

    function open(at: Pick<TallyPlace, "entry" | "facts">, mode: Mode) {
      const { person } = now();
      if (!person) return;
      rememberTally(at.entry, at.facts, person);
      router.push({ pathname: "/entry/[id]/edit", params: { id: at.entry.id, mode } });
    }
    function openTransfer(at: Pick<TallyPlace, "entry" | "facts">, again: "recordAgain" | "newTransfer") {
      const { person } = now();
      if (person && at.facts.peer)
        router.push({
          pathname: "/transfer",
          params: transferAgain(at.entry, at.facts.peer, person.id, again),
        });
    }
    const again = (at: Pick<TallyPlace, "entry" | "facts">) =>
      at.entry.transfer_id && at.facts.peer ? openTransfer(at, "recordAgain") : open(at, "again");

    function ask(question: Question, go: (question: Question) => void) {
      setAsked({ scope: now().scope, question, go });
    }

    /** Its place is kept before it is deleted, so it never leaves the list for a
     *  moment, whoever tells the list about it first. */
    function keepPlace(places: readonly TallyPlace[]) {
      const { scope, above, left } = now();
      changeGone(scope, (rows) => {
        for (const { entry, facts, notSent } of places) {
          rows.delete(entry.id);
          rows.set(entry.id, {
            entry,
            facts,
            notSent,
            row: null,
            above: above(entry.id),
            left: left(entry.id),
          });
        }
      });
      return {
        gone: (ids: readonly string[], row: RowDeletion) =>
          changeGone(scope, (rows) => {
            for (const id of ids) {
              const kept = rows.get(id);
              if (kept) rows.set(id, { ...kept, row });
            }
          }),
        stays: (ids: readonly string[]) =>
          changeGone(scope, (rows) => {
            for (const id of ids) rows.delete(id);
          }),
      };
    }

    /** true: it has to be asked once more, because there is no way back after all. */
    async function remove(at: TallyPlace, undo: boolean): Promise<boolean | void> {
      const { entry } = at;
      const { scope, vaultId, person } = now();
      if (!vaultId || !person) return;
      const place = keepPlace([at]);
      const ids = [entry.id];
      try {
        if (at.notSent) {
          const result = await dismissNotSentTallies(
            { vaultId, relationshipId: entry.relationship_id },
            entry.id,
          );
          // Somebody else took it off this list a moment ago. That is what was wanted.
          if (!result.ok && result.reason !== "missing") {
            place.stays(ids);
            throw new Error(result.reason);
          }
          return place.gone(ids, { deletion: null, again: true });
        }
        if (entry.tab) {
          const state = await onShared(at, (link, rev) => deleteSharedTally(link, entry, rev));
          if (state === "done") return place.gone(ids, { deletion: null, again: true });
          // "waiting": the row says it itself and can take it back.
          return place.stays(ids);
        }
        if (undo) {
          const result = await deleteTallies([entry], person.id);
          if (result.ok && !result.pending)
            return place.gone(ids, { deletion: result.deletion });
          place.stays(ids);
          if (result.ok) return say(entry.id, entry, t("credit.pendingChange"));
          if (result.reason === "credit_limit")
            return say(entry.id, entry, t("credit.refusedChange"));
          if (now().scope !== scope) return;
          if (NO_UNDO.includes(result.reason)) return true;
          return refuse(
            recordText(refusalText(result.reason, { ...context(at), doing: "delete" })),
          );
        }
        const result = await softDeleteEntry(
          entry.id,
          { vaultId, accountId: getAccountIdSync() },
          seen(entry),
        );
        if (result.ok && !result.credit_pending) return place.gone(ids, { deletion: null });
        place.stays(ids);
        if (result.ok) return say(entry.id, entry, t("credit.pendingChange"));
        refuse(recordText(refusalText("changed", { ...context(at), doing: "delete" })));
      } catch (error) {
        place.stays(ids);
        throw error;
      }
    }

    /** The tally, the account or my role can change while a question is open. Then the
     *  answer is about something that is not there any more. */
    function askAbout(at: TallyPlace, action: RecordAction, question: Question, go: Asked["go"]) {
      ask(question, (answer) => {
        const page = now();
        if (page.offers(at.entry, { action })) return go(answer);
        const reason = page.find(at.entry.id) ? "changed" : "missing";
        refuse(recordText(refusalText(reason, { ...context(at), doing: "delete" })));
      });
    }

    function askDelete(at: TallyPlace, mayUndo = true) {
      // Never counted, and dismissing it is for good.
      const facts = at.notSent || !mayUndo ? { ...at.facts, photos: at.facts.photos || null } : at.facts;
      askAbout(
        at,
        "delete",
        deleteQuestion(at.entry, facts, at.account, at.notSent ? null : at.balance, {
          currencyOff: at.currencyOff,
        }),
        ({ undo }) => {
          let once = false;
          void work(at, "delete", async () => {
            once = (await remove(at, undo)) === true;
          }).then(() => {
            if (once && alive.current && now().isCurrent()) askDelete(at, false);
          });
        },
      );
    }

    async function restore(id: string, { entry, facts, row }: GoneTally) {
      if (!row?.deletion || working.current.has(id)) return;
      const { scope } = now();
      working.current.set(id, "undo");
      setBusy(new Map(working.current));
      try {
        const { deletion } = row;
        if (!(await bringBack(deletion, () => open({ entry, facts }, "again")))) return;
        if (!alive.current || now().scope !== scope) return;
        await now().load();
        // The live ones are on the screen now, in the same place.
        changeGone(scope, (rows) => {
          for (const [key, kept] of rows)
            if (kept.row?.deletion?.token.groupId === deletion.token.groupId) rows.delete(key);
        });
      } finally {
        working.current.delete(id);
        if (alive.current) setBusy(new Map(working.current));
      }
    }

    function run(row: Entry, button: RecordButton) {
      const page = now();
      if (!page.isCurrent() || working.current.has(row.id)) return;
      const { action, target } = button;
      const lost = goneNow.current.get(row.id);
      const at = page.find(row.id);
      if (!at) {
        if (!lost?.row) return;
        if (action === "undo") void restore(row.id, lost);
        else if (action === "recordAgain") again(lost);
        return;
      }
      const { entry, facts, account } = at;
      const tab = entry.tab;
      const request = tab?.proposal?.request_id ?? tab?.removal_request_id ?? null;
      switch (action) {
        case "edit":
          void noteTallyChanged();
          return open(at, "edit");
        case "askCorrect":
          void noteTallyChanged();
          return open(at, "request");
        case "askAgain": {
          const shared = account.shared === "before" ? null : account.shared;
          return open(at, shared?.change(entry, facts).edit === "direct" ? "edit" : "request");
        }
        case "goOn":
          return open(at, "again");
        case "recordAgain":
          return again(at);
        case "recordCorrection":
          return open(at, "correction");
        case "newTransfer":
          return openTransfer(at, "newTransfer");
        case "delete":
          void noteTallyChanged();
          return askDelete(at);
        case "askDelete":
          void noteTallyChanged();
          return askAbout(at, action, requestDeleteQuestion(entry, account, at.balance), () => {
            void work(at, action, () =>
              onShared(at, async (link, rev) => {
                await changeTallyRemoval(link, entry.id, "request", requestIdFor(entry), rev);
                latest.current.toast.push(editText("sent", { name: account.name }), "success");
              }),
            );
          });
        case "yesDelete":
          if (!request) return;
          return askAbout(at, action, yesDeleteQuestion(entry, account, at.balance), () => {
            void work(at, action, async () => {
              const place = keepPlace([at]);
              try {
                const done = await onShared(at, async (link, rev) => {
                  await changeTallyRemoval(link, entry.id, "approve", request, rev || undefined);
                  return true;
                });
                if (done) place.gone([entry.id], { deletion: null, again: true });
                else place.stays([entry.id]);
              } catch (error) {
                place.stays([entry.id]);
                throw error;
              }
            });
          });
        case "keep":
          if (!request) return;
          return void work(at, action, () =>
            onShared(at, (link, rev) =>
              changeTallyRemoval(link, entry.id, "decline", request, rev || undefined),
            ),
          );
        case "useNew":
        case "keepOld":
          if (!request) return;
          return void work(at, action, () =>
            onShared(at, (link, rev) =>
              decideCorrection(
                link,
                entry.id,
                rev,
                request,
                action === "useNew" ? "approve" : "decline",
              ),
            ),
          );
        case "accept":
          return void work(at, action, () => onShared(at, (link) => acceptEntry(link, entry.id)));
        case "reject":
          return void work(at, action, () =>
            onShared(at, (link) => disputeEntry(link, entry.id, "")),
          );
        case "undo":
        case "takeBack":
          return void work(at, action, () =>
            onShared(at, async (link, rev) => {
              const direct = tab?.direct_change;
              if (direct) {
                const { ok } = await withdrawDirectChange(link, entry.id, direct.request_id);
                // It left this phone a moment ago, so it stands.
                if (!ok) refuse(editText("sentAlready"));
                return;
              }
              if (!request) return;
              const kind = tab?.proposal?.kind ?? "removal";
              await withdrawProposal(link, entry.id, rev, request, kind);
              latest.current.toast.push(editText("takenBack"), "success");
            }),
          );
        case "undoTransfer": {
          const name = now().person?.name ?? account.name;
          return askAbout(at, action, undoTransferQuestion(entry, facts, name), () => {
            void work(at, action, () => backTransfer(at));
          });
        }
        case "openBill":
          return router.push({ pathname: "/bill-book", params: target ? { id: target } : {} });
        case "openHawala":
          return router.push({
            pathname: "/hawala",
            params: target
              ? { id: target, vault: page.vaultId ?? "", account: getAccountIdSync() ?? "" }
              : {},
          });
        case "openPerson":
          if (target) router.push({ pathname: "/person/[id]", params: { id: target } });
          return;
        case "showNew":
        case "showOld":
          if (target) page.reveal(target);
          return;
        case "bringBack": {
          const { vaultId, person } = page;
          const id = target ?? person?.id;
          if (!vaultId || !id) return;
          return void work(at, action, () => unarchivePerson(id, vaultId));
        }
        case "signIn":
          return page.onSignIn();
        case "close":
          if (!target) return;
          return void work(at, action, () =>
            onShared(at, (link) => dismissFailedCorrection(link, target)),
          );
      }
    }

    async function backTransfer(at: TallyPlace) {
      const { entry, facts } = at;
      if (!entry.transfer_id) return;
      const result = await undoTransfer(entry.transfer_id);
      if (!result.ok) {
        const [here, there] = [at.account.name, facts.peer?.name];
        const out = entry.transfer_side === "from";
        const doing = { ...context(at), doing: "undoTransfer" as const };
        const shared = result.reason === "shared" || result.reason === "archived";
        return refuse(
          recordText(
            refusalText(result.reason, {
              ...doing,
              // The one who gives the money back is the one who is over the limit.
              name: ((shared || (result.reason === "credit_limit" && out)) && there) || here,
              from: out ? here : there,
              to: out ? there : here,
            }),
          ),
        );
      }
      if (result.credit_pending) return say(entry.id, entry, t("credit.pendingChange"));
      if (result.pending) return;
      sayDeleted({ text: editText("transferUndone"), again: facts.peer ? () => again(at) : null });
    }

    function requestIdFor(entry: Entry): string {
      const key = `${entry.id}:${entry.tab?.rev ?? 0}`;
      const id = requestIds.current.get(key) ?? randomUUID();
      requestIds.current.set(key, id);
      return id;
    }

    /** One question, and one Undo where all of them can come back. */
    function deleteMany(places: readonly TallyPlace[], left: number, many: Many) {
      if (!places.length) return;
      const undo = places.every((at) =>
        canUndoDelete(at.entry, at.facts, { currencyOff: at.currencyOff }),
      );
      const [first] = places;
      const balance = places.every((at) => at.balance?.currency === first.balance?.currency)
        ? first.balance
        : null;
      ask(
        deleteManyQuestion(places.map((at) => at.entry), left, first.account, balance, undo),
        () => {
          if (many.valid()) void removeMany(places, undo, many);
        },
      );
    }

    async function removeMany(places: readonly TallyPlace[], undo: boolean, many: Many) {
      const { scope, person, vaultId } = now();
      if (!person || !vaultId) return;
      const place = keepPlace(places);
      const deleted = new Set<string>();
      let deletion: Deletion | null = null;
      // On the credit limit, and on the internet.
      let waiting = 0;
      let later = 0;
      many.start();
      try {
        const all = places.map((at) => at.entry.id);
        if (undo) {
          const result = await deleteTallies(
            places.map((at) => at.entry),
            person.id,
          );
          if (result.ok && !result.pending) {
            ({ deletion } = result);
            for (const id of all) deleted.add(id);
          } else if (result.ok) waiting = all.length;
        } else
          for (const at of places) {
            if (!alive.current || now().scope !== scope) break;
            const { entry } = at;
            try {
              if (entry.tab) {
                const state = await onShared(at, (link, rev) =>
                  deleteSharedTally(link, entry, rev),
                );
                if (state === "done") deleted.add(entry.id);
                else if (state === "waiting") later++;
              } else {
                const result = await softDeleteEntry(
                  entry.id,
                  { vaultId, accountId: getAccountIdSync() },
                  seen(entry),
                );
                if (result.ok && !result.credit_pending) deleted.add(entry.id);
                else if (result.ok) waiting++;
              }
            } catch (error) {
              console.warn("[tally] delete many", error);
              const refusal = tallyRefusal(error, "delete", context(at));
              if (refusal.waiting) waiting++;
              else if (refusal.stop) break;
            }
          }
        const ids = [...deleted];
        const shared = new Set(places.filter((at) => at.entry.tab).map((at) => at.entry.id));
        place.gone(
          ids.filter((id) => !shared.has(id)),
          { deletion },
        );
        place.gone(
          ids.filter((id) => shared.has(id)),
          { deletion: null, again: true },
        );
        place.stays(all.filter((id) => !deleted.has(id)));
        // Another kaata or customer is on the screen now. It hears nothing about this one.
        if (now().scope !== scope) return;
        if (!alive.current) return;
        await now().load();
        if (!alive.current || now().scope !== scope) return;
        const failed = places.length - deleted.size - later;
        if (deleted.size) {
          const one = places.find((at) => deleted.has(at.entry.id))!.entry;
          const money = moneyOf(one);
          sayDeleted({
            text:
              deleted.size === 1
                ? editText("deleted", { amount: amountText(money.minor, money.currency) })
                : editText("deletedMany", { count: deleted.size }),
            undo: deletion && undoable(deletion),
          });
        }
        if (later) latest.current.toast.push(editText("deleteLater", { count: later }), "info");
        if (failed && failed === waiting)
          latest.current.toast.push(t("credit.pendingChange"), "info");
        else if (failed) refuse(t("selection.partialFailure", { count: failed }));
      } finally {
        if (alive.current) many.end(deleted);
      }
    }

    return { run, deleteMany };
    // Everything that changes is read from `latest`, so the rows keep one function.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router, changeGone, say]);

  const leave = useCallback(() => {
    setKept((before) => {
      const rows = new Map(
        [...before.rows].filter(
          ([, { row }]) => !row || (row.deletion && Date.now() < row.deletion.until),
        ),
      );
      return rows.size === before.rows.size ? before : { ...before, rows };
    });
  }, []);
  const noticeFor = useCallback(
    (entry: Entry) => {
      const notice = notices.get(entry.id);
      return notice && notice.of === version(entry) ? notice.text : null;
    },
    [notices],
  );
  const stopAsking = useCallback(() => setAsked(null), []);
  const question = asked?.scope === page.scope ? asked.question : null;
  return {
    ...actions,
    busy,
    noticeFor,
    gone,
    leave,
    asking: !!question,
    stopAsking,
    dialogs: (
      <RecordQuestion
        question={question}
        onKeep={() => setAsked(null)}
        onConfirm={(answer) => {
          setAsked(null);
          if (latest.current.page.isCurrent()) asked?.go(answer);
        }}
      />
    ),
  };
}

/** Deleted here a moment ago, then the page was left and opened again. */
function stillOpen({ vaultId, personId }: TallyPage): ReadonlyMap<string, GoneTally> {
  if (!vaultId) return NONE;
  return new Map(
    openDeletions(vaultId, personId).flatMap((deletion) =>
      deletion.entries.map((entry) => [
        entry.id,
        { entry, facts: NO_FACTS, row: { deletion }, above: null },
      ]),
    ),
  );
}
