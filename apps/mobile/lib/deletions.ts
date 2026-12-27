// What a person sees after deleting: the struck row with Undo, or a message with
// Undo where the thing is not on the screen any more. The data layer owns the
// deletion and its end time (lib/deletion-undo.ts); this file only holds the
// token, outside the pages, so Undo still works after the page was left.
import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { queuePendingToast, showToast } from "../components/Toast";
import { read, subscribe, undo, type DeletionUndoToken } from "./deletion-undo";
import { editText } from "./edit-text";
import { deleteEntriesWithUndo, type EntryCorrectionReason } from "./entry-corrections";
import type { Entry } from "./types";

export type Deletion = {
  token: DeletionUndoToken;
  /** The data's own end time, in epoch ms. Never a number of the screen. */
  until: number;
  /** Whose tallies they were, to find them again after coming back. */
  personId: string | null;
  /** As they were, for the struck rows and for Record again. */
  entries: readonly Entry[];
};

const recent = new Map<string, Deletion>();

export function rememberDeletion(deletion: Deletion): void {
  for (const [id, old] of recent) if (Date.now() >= old.until) recent.delete(id);
  recent.set(deletion.token.groupId, deletion);
}

/** Deletions of this kaata that can still be undone. For a customer who was left
 *  and opened again in time, whose rows are not in the list any more. */
export function openDeletions(vaultId: string, personId?: string): readonly Deletion[] {
  return [...recent.values()].filter(
    (deletion) =>
      deletion.token.vaultId === vaultId &&
      (personId === undefined || deletion.personId === personId) &&
      Date.now() < deletion.until,
  );
}

export type DeleteResult =
  /** `pending`: a credit limit has to be asked first. The old amount still counts,
   *  so nothing is struck through and nothing says "deleted". */
  { ok: true; pending: boolean; deletion: Deletion } | { ok: false; reason: EntryCorrectionReason };

/** Deletes private tallies together, so that one Undo brings all of them back.
 *  Only where canUndoDelete says yes. */
export async function deleteTallies(
  entries: readonly Entry[],
  personId: string,
): Promise<DeleteResult> {
  // What was seen is what is deleted. Changed on another phone since: "changed".
  const seen = Object.fromEntries(
    entries.map(({ id, updated_at, current_event_id, field_hlcs }) => [
      id,
      { updated_at, current_event_id, field_hlcs },
    ]),
  );
  const results = await deleteEntriesWithUndo(Object.keys(seen), seen);
  const refused = results.find((result) => !result.ok);
  if (refused && !refused.ok) return { ok: false, reason: refused.reason };
  const first = results[0];
  if (!first?.ok) return { ok: false, reason: "invalid" };
  const { groupId, vaultId, accountId, installId } = first.token;
  const deletion: Deletion = {
    token: { groupId, vaultId, accountId, installId },
    until: first.undoUntil,
    personId,
    entries,
  };
  const pending = results.some((result) => result.ok && result.pending);
  if (!pending) rememberDeletion(deletion);
  return { ok: true, pending, deletion };
}

async function restore(deletion: Pick<Deletion, "token">): Promise<boolean> {
  const result = await undo(deletion.token);
  if (!result.ok && result.reason !== "already_undone") return false;
  recent.delete(deletion.token.groupId);
  return true;
}

function sayRestoreFailed(again?: () => void): void {
  queuePendingToast(
    editText("restoreFailed"),
    "error",
    again && { label: editText("recordAgain"), run: again },
  );
}

/** Undo on the struck row. The row itself shows that it worked, so that is only
 *  read out. `again` opens the form filled in, if it did not work. */
export async function bringBack(
  deletion: Pick<Deletion, "token">,
  again?: () => void,
): Promise<boolean> {
  const back = await restore(deletion);
  if (back) AccessibilityInfo.announceForAccessibility(editText("restored"));
  else sayRestoreFailed(again);
  return back;
}

export type DeletionStep = "open" | "final" | "undone" | "refused";

/** Whether Undo still works, for the struck row. Right on the first frame. */
export function useDeletion(
  deletion: Pick<Deletion, "token" | "until"> | null,
): DeletionStep | null {
  const id = deletion?.token.groupId ?? null;
  const [known, setKnown] = useState<{ id: string; step: DeletionStep } | null>(null);
  useEffect(() => {
    if (!deletion || !id) return;
    let live = true;
    const check = () => {
      void read(deletion.token).then(({ status }) => {
        if (live) setKnown({ id, step: status });
      });
    };
    const stop = subscribe(check);
    const timer = setTimeout(
      () => {
        // The button goes at once. Whether it was refused is read after that.
        setKnown({ id, step: "final" });
        check();
      },
      Math.max(0, deletion.until - Date.now()),
    );
    check();
    return () => {
      live = false;
      stop();
      clearTimeout(timer);
    };
    // One deletion is one group: the object around it may be a new one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (!deletion) return null;
  if (known?.id === id && (known.step !== "open" || Date.now() < deletion.until)) return known.step;
  return Date.now() < deletion.until ? "open" : "final";
}

/** Something that can be undone from a message: a deletion, a customer who left
 *  the list, a stock change. */
export type Undoable = {
  /** Where the data sets an end. Otherwise the message decides how long it stays. */
  until?: number;
  run: () => Promise<boolean>;
  /** A later customer edit can prevent only part of the requested undo. */
  refusal?: () => string | undefined;
  /** Tells when it is over earlier than that. */
  watch?: (over: () => void) => () => void;
};

export function undoable({ token, until }: Pick<Deletion, "token" | "until">): Undoable {
  return {
    until,
    run: () => restore({ token }),
    watch: (over) => {
      const check = () => {
        void read(token).then(({ status }) => {
          if (status !== "open") over();
        });
      };
      return subscribe(check);
    },
  };
}

/**
 * The message for something that is not on the screen any more. It lives outside
 * the pages and carries Undo as long as the data allows it. Without Undo it can
 * offer Record again. Both functions must work after the page was left.
 */
export function sayDeleted({
  text,
  undo: way,
  again,
  restored = editText("restored"),
}: {
  /** For example editText("billDeleted", { number }). */
  text: string;
  undo?: Undoable | null;
  again?: (() => void) | null;
  /** What it says after Undo. */
  restored?: string;
}): void {
  if (!way) {
    queuePendingToast(
      text,
      "success",
      again ? { label: editText("recordAgain"), run: again } : undefined,
    );
    return;
  }
  let stop: (() => void) | undefined;
  let used = false;
  const end = () => {
    stop?.();
    stop = undefined;
  };
  const retract = showToast(text, "success", {
    label: editText("undo"),
    until: way.until,
    close: editText("close"),
    run: () => {
      if (used) return;
      used = true;
      end();
      void way
        .run()
        .catch(() => false)
        .then((back) => {
          if (back) queuePendingToast(restored, "success");
          else {
            const reason = way.refusal?.();
            if (reason) queuePendingToast(reason, "error");
            else sayRestoreFailed(again ?? undefined);
          }
        });
    },
  });
  stop = way.watch?.(() => {
    // At its own end time the message leaves by itself, and stays for somebody
    // with a screen reader. Before that, it says something that is not true.
    if (used || (way.until !== undefined && Date.now() >= way.until)) return end();
    end();
    retract();
  });
}
