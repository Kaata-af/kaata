import { useCallback, useEffect, useRef, useState } from "react";
import { WebApiError } from "../../lib/web-auth";
import {
  usualHawalaNumbering,
  type HawalaNumbering,
  type HawalaRecord,
} from "../../lib/mobile-domain";
import { readWebHawalas, type WebLedger } from "../../lib/web-ledger";
import { mergeJournalRows } from "./hawala-journal-model";

// The workspace keys both journal and daybook by the current book and seat.
// Keep the cursor and private rows in that mounted scope, never in browser storage.
export function useHawalaRows(
  ledger: WebLedger,
  online: boolean,
  refreshVersion: number,
  onDenied: () => void,
  onClear?: () => void,
) {
  const vault = ledger.vault_id;
  const [rows, setRows] = useState<HawalaRecord[] | null>(null);
  const [numbering, setNumbering] = useState(usualHawalaNumbering);
  const [managesNumbers, setManagesNumbers] = useState(false);
  const [error, setError] = useState<"failed" | "upgrade" | null>(null);
  const requestRefresh = useRef<() => void>(() => {});
  const after = useRef(0);

  // An answer that was on its way during a save still has the older rule.
  const acceptNumbering = useCallback((rule: HawalaNumbering) => {
    setNumbering((old) => (old.revision > rule.revision ? old : rule));
  }, []);

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const { signal } = controller;
    // A busy book can receive live updates faster than an initial paged
    // download. Finish the current read before picking up the next change.
    let running = false;
    let again = false;
    async function refresh() {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        const latest = await readWebHawalas(vault, after.current, signal);
        if (signal.aborted) return;
        const next = latest.rows;
        if (next.length) after.current = next[next.length - 1].revision;
        setRows((old) => (next.length ? mergeJournalRows(old ?? [], next) : (old ?? [])));
        if (latest.numbering) acceptNumbering(latest.numbering);
        setManagesNumbers(latest.managesNumbers);
        setError(null);
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof WebApiError && [401, 403, 404, 410, 422].includes(cause.status)) {
          after.current = 0;
          onClear?.();
          setRows(null);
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
      requestRefresh.current = () => {};
      controller.abort();
    };
  }, [online, vault, ledger.role, onDenied, onClear, acceptNumbering]);

  useEffect(() => {
    requestRefresh.current();
  }, [online, vault, ledger.role, onDenied, onClear, refreshVersion]);

  const reload = useCallback(() => {
    requestRefresh.current();
  }, []);
  const mergeLatest = useCallback((record: HawalaRecord) => {
    // A confirmed save or newer history response must replace the open
    // record immediately, without skipping any other user's revision.
    setRows((old) => old && mergeJournalRows(old, [record]));
  }, []);

  return { rows, error, reload, mergeLatest, numbering, managesNumbers, acceptNumbering };
}
