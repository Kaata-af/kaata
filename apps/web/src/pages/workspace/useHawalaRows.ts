import { useCallback, useMemo, useRef, useState } from "react";
import { WebApiError } from "../../lib/web-auth";
import {
  usualHawalaNumbering,
  type HawalaNumbering,
  type HawalaRecord,
} from "../../lib/mobile-domain";
import type { WebLedger } from "../../lib/web-ledger";
import { withUnsentHawalas, type JournalRow } from "./hawala-journal-model";
import { useOutbox } from "./UnsentWork";
import { useFeed } from "./use-feed";

// The workspace keys both journal and daybook by the current book and seat.
export function useHawalaRows(
  ledger: WebLedger,
  online: boolean,
  refreshVersion: number,
  onDenied: () => void,
  onClear?: () => void,
  /** Whether this person may read the journal. */
  active = true,
) {
  const vault = ledger.vault_id;
  const isOwner = ledger.role === "owner";
  const { items } = useOutbox();
  const feed = useFeed("hawalas", {
    vaultID: vault,
    active,
    online,
    isOwner,
    refreshVersion,
    onRefused: () => {
      onClear?.();
      if (!isOwner) onDenied();
    },
  });
  const { rows: known, about, cause, keeps, missing, reload, merge } = feed;
  const saved = useMemo(
    () => known && [...known.values()].sort((a, b) => b.revision - a.revision),
    [known],
  );

  // An answer that was on its way during a save still has the older rule.
  const [chosen, acceptNumbering] = useState<HawalaNumbering>();
  const answered = about?.numbering ?? usualHawalaNumbering;
  const numbering = chosen && chosen.revision > answered.revision ? chosen : answered;
  const mergeLatest = useCallback((record: HawalaRecord) => merge([record]), [merge]);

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
    error:
      cause === undefined
        ? null
        : cause instanceof WebApiError && cause.code === "hawala_upgrade_required"
          ? ("upgrade" as const)
          : ("failed" as const),
    /** This browser works offline, so the rows stay useful after an error. */
    keeps,
    /** Offline, and this browser never had the journal. */
    missing,
    reload,
    mergeLatest,
    numbering,
    managesNumbers: about?.managesNumbers ?? false,
    acceptNumbering,
  };
}
