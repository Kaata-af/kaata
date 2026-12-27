// Lines that were just deleted from the cash book. They keep their place, struck
// through, until the next visit. Undo stays as long as the data allows it. What the
// server did not let go is an ordinary line again, with a sentence under it.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CashMovement } from "./cash-book-model";
import { read } from "./deletion-undo";
import type { EntryCorrectionReason } from "./entry-correction-model";
import type { TransactionUndo } from "./transactions";

export type DeletedLine = {
  row: CashMovement;
  currency: string;
  /** Empty while it is being deleted, or without a way back. */
  undo: TransactionUndo | null;
  /** Undone. The line stands there again, also before the book was read again. */
  back?: boolean;
  /** Not deleted after all: the server did not accept it. */
  refused?: EntryCorrectionReason;
};

/** A line as the page lists it. */
export type ListedLine = {
  row: CashMovement;
  deleted?: DeletedLine;
  refused?: EntryCorrectionReason;
};

export const lineKey = (row: Pick<CashMovement, "source" | "id">) => row.source + ":" + row.id;

// Outside the page, so somebody who left and came back in time still finds Undo. After
// its time a line stays here: the server can still refuse, and that is said on the next
// visit then.
const recent = new Map<string, DeletedLine & { book: string }>();
const stillOpen = ({ undo }: DeletedLine) => !!undo && Date.now() < undo.until;

/** `book`: this account and this kaata. `live`: the lines of one currency and day.
 *  `say`: once, when a deletion turns out to be refused. */
export function useDeletedLines(
  book: string,
  { rows: live, currency, date }: { rows: readonly CashMovement[]; currency: string; date: string },
  say: (reason: EntryCorrectionReason) => void,
) {
  const [lines, setLines] = useState<ReadonlyMap<string, DeletedLine>>(
    () => new Map([...recent].filter(([, line]) => line.book === book && stillOpen(line))),
  );
  const focused = useRef(false);
  const [visit, setVisit] = useState(0);
  const saying = useRef(say);
  saying.current = say;
  // What can't be undone any more leaves on the next visit, never while somebody
  // looks at it.
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      // The book may already have refreshed while this page was out of focus.
      setVisit((n) => n + 1);
      setLines((old) => {
        const next = new Map(
          [...old].filter(([, line]) => !line.back && !line.refused && stillOpen(line)),
        );
        return next.size === old.size ? old : next;
      });
      return () => {
        focused.current = false;
      };
    }, []),
  );
  // The line that came back stands in the book again.
  useEffect(() => {
    setLines((old) => {
      const known = new Set(live.map(lineKey));
      const next = new Map([...old].filter(([key, line]) => !line.back || !known.has(key)));
      return next.size === old.size ? old : next;
    });
  }, [live]);
  // A deleted line that is in the book: either the book was not read again yet, or the
  // deletion did not go through. The data knows which.
  const gone = useRef(new WeakSet<DeletedLine>());
  useEffect(() => {
    let current = true;
    const refuse = (key: string, line: DeletedLine, reason: EntryCorrectionReason) => {
      recent.delete(key);
      setLines((old) => new Map(old).set(key, { ...line, refused: reason }));
      saying.current(reason);
    };
    const here = new Set(live.map(lineKey));
    for (const [key, line] of recent) {
      if (line.book !== book || !line.undo || !here.has(key)) continue;
      void read(line.undo.token).then((answer) => {
        // Not on the screen now: then it is said on the next visit.
        if (!current || !focused.current || recent.get(key) !== line) return;
        if (answer.status === "refused") refuse(key, line, answer.reason);
      });
    }
    // Without a way back there is no token to ask with. Such a line had left the book.
    for (const [key, line] of lines) {
      if (!focused.current || line.undo || line.back || line.refused) continue;
      if (line.currency !== currency || line.row.date !== date) continue;
      if (!here.has(key)) gone.current.add(line);
      else if (gone.current.has(line)) refuse(key, line, "refused");
    }
    return () => {
      current = false;
    };
  }, [book, live, currency, date, lines, visit]);
  const mark = useCallback(
    (key: string, line: DeletedLine | null) => {
      if (line?.undo && !line.back) recent.set(key, { ...line, book });
      else recent.delete(key);
      setLines((old) => {
        const next = new Map(old);
        if (line) next.set(key, line);
        else next.delete(key);
        return next;
      });
    },
    [book],
  );
  return { lines, mark };
}

/** The day's lines with the deleted ones in their old places. */
export function withDeleted(
  rows: readonly CashMovement[],
  lines: ReadonlyMap<string, DeletedLine>,
  currency: string,
  date: string,
): ListedLine[] {
  const held = new Map(lines);
  const listed: ListedLine[] = [];
  for (const row of rows) {
    const line = held.get(lineKey(row));
    // The book is read again a moment later: until then it still has the old line.
    // Another version of it means that the deletion did not go through.
    if (line && !line.back && !line.refused && row.token === line.row.token) continue;
    held.delete(lineKey(row));
    listed.push(line?.refused ? { row, refused: line.refused } : { row });
  }
  let added = false;
  for (const line of held.values()) {
    if (line.refused || line.currency !== currency || line.row.date !== date) continue;
    listed.push(line.back ? { row: line.row } : { row: line.row, deleted: line });
    added = true;
  }
  if (added)
    listed.sort(
      ({ row: a }, { row: b }) =>
        (b.occurredAt ?? 0) - (a.occurredAt ?? 0) || a.id.localeCompare(b.id),
    );
  return listed;
}
