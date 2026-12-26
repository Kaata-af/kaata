import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getWebSession, WebApiError } from "../../lib/web-auth";
import {
  usualHawalaNumbering,
  type HawalaNumbering,
  type HawalaRecord,
} from "../../lib/mobile-domain";
import {
  addToJournalCopy,
  forgetJournalCopy,
  keepJournalCopy,
  readJournalCopy,
} from "../../lib/web-hawala-copy";
import { readWebHawalas, type WebLedger } from "../../lib/web-ledger";
import { mergeJournalRows, withUnsentHawalas, type JournalRow } from "./hawala-journal-model";
import { useOutbox } from "./UnsentWork";

const NEVER = () => {};

// The workspace keys both journal and daybook by the current book and seat.
// The cursor and the rows belong to that mounted scope. A browser that works
// offline also keeps a copy of them, and starts from it.
export function useHawalaRows(
  ledger: WebLedger,
  online: boolean,
  refreshVersion: number,
  onDenied: () => void,
  onClear?: () => void,
) {
  const vault = ledger.vault_id;
  const { enabled: keeps, items } = useOutbox();
  const session = useRef(getWebSession()).current;
  const [saved, setSaved] = useState<HawalaRecord[] | null>(null);
  const [numbering, setNumbering] = useState(usualHawalaNumbering);
  const [managesNumbers, setManagesNumbers] = useState(false);
  const [error, setError] = useState<"failed" | "upgrade" | null>(null);
  const [missing, setMissing] = useState(false);
  const requestRefresh = useRef<() => void>(() => {});
  const after = useRef(0);
  const all = useRef<HawalaRecord[] | null>(null);
  const copied = useRef(false);
  const kept = useRef("");

  // An answer that was on its way during a save still has the older rule.
  const acceptNumbering = useCallback((rule: HawalaNumbering) => {
    setNumbering((old) => (old.revision > rule.revision ? old : rule));
  }, []);
  const show = useCallback((rows: HawalaRecord[] | null) => {
    all.current = rows;
    setSaved(rows);
    setMissing(false);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    // A busy book can receive live updates faster than an initial paged
    // download. Finish the current read before picking up the next change.
    let running = false;
    let again = false;
    async function startFromCopy() {
      const copy = await readJournalCopy(session!, vault);
      if (signal.aborted) return;
      copied.current = true;
      if (!copy || all.current) return;
      after.current = copy.after;
      show(mergeJournalRows([], copy.rows));
      if (copy.numbering) acceptNumbering(copy.numbering);
      setManagesNumbers(copy.managesNumbers);
    }
    async function refresh() {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        if (keeps && session && !copied.current) await startFromCopy();
        if (signal.aborted) return;
        if (!online) {
          setMissing(!all.current);
          return;
        }
        const latest = await readWebHawalas(vault, after.current, signal);
        if (signal.aborted) return;
        const next = latest.rows;
        if (next.length) after.current = next[next.length - 1].revision;
        if (next.length || !all.current) show(mergeJournalRows(all.current ?? [], next));
        if (latest.numbering) acceptNumbering(latest.numbering);
        setManagesNumbers(latest.managesNumbers);
        setError(null);
        const state = JSON.stringify([after.current, latest.numbering, latest.managesNumbers]);
        if (keeps && session && kept.current !== state) {
          kept.current = state;
          void keepJournalCopy(session, vault, {
            rows: all.current!,
            after: after.current,
            numbering: latest.numbering ?? undefined,
            managesNumbers: latest.managesNumbers,
          }).catch(NEVER);
        }
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof WebApiError && [401, 403, 404, 410, 422].includes(cause.status)) {
          after.current = 0;
          kept.current = "";
          onClear?.();
          show(null);
          if (keeps && session) void forgetJournalCopy(session, vault);
          if (ledger.role !== "owner") onDenied();
        }
        setError(
          cause instanceof WebApiError && cause.code === "hawala_upgrade_required"
            ? "upgrade"
            : "failed",
        );
      } finally {
        running = false;
        if (again && !signal.aborted) {
          again = false;
          void refresh();
        }
      }
    }
    requestRefresh.current = () => void refresh();
    return () => {
      requestRefresh.current = NEVER;
      controller.abort();
    };
  }, [online, keeps, session, vault, ledger.role, onDenied, onClear, acceptNumbering, show]);

  useEffect(() => {
    requestRefresh.current();
  }, [online, keeps, vault, ledger.role, onDenied, onClear, refreshVersion]);

  const reload = useCallback(() => {
    requestRefresh.current();
  }, []);
  const mergeLatest = useCallback(
    (record: HawalaRecord) => {
      // A confirmed save or newer history response must replace the open
      // record immediately, without skipping any other user's revision.
      if (all.current) show(mergeJournalRows(all.current, [record]));
      if (keeps && session) void addToJournalCopy(session, vault, record).catch(NEVER);
    },
    [keeps, session, vault, show],
  );

  // The outbox forgets a saved hawala as soon as the ledger has it.
  useEffect(() => {
    const rows = all.current;
    if (!rows) return;
    const known = new Map(rows.map((row) => [row.id, row.revision]));
    const missing = items.flatMap(({ record, vault: book }) =>
      record && book === vault && (known.get(record.id) ?? 0) < record.revision ? [record] : [],
    );
    if (missing.length) show(mergeJournalRows(rows, missing));
  }, [items, saved, vault, show]);

  // The sender reads its items again and again. A row that says the same stays
  // the same object, so its slip is not drawn anew each time.
  const before = useRef(new Map<string, { text: string; row: JournalRow }>());
  const rows = useMemo(() => {
    if (!saved) return null;
    const unsent = new Map<string, { text: string; row: JournalRow }>();
    const next = withUnsentHawalas(saved, items, vault).map((row) => {
      if (!row.unsent) return row;
      const text = JSON.stringify(row);
      const old = before.current.get(row.id);
      const entry = old?.text === text ? old : { text, row };
      unsent.set(row.id, entry);
      return entry.row;
    });
    before.current = unsent;
    return next;
  }, [saved, items, vault]);

  return {
    rows,
    error,
    /** This browser works offline, so the rows stay useful after an error. */
    keeps,
    /** Offline, and this browser never had the journal. */
    missing: keeps && missing,
    reload,
    mergeLatest,
    numbering,
    managesNumbers,
    acceptNumbering,
  };
}
