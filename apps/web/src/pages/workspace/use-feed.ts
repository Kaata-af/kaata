import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { getWebSession, isSameWebSession, type WebSession } from "../../lib/web-auth";
import {
  addToFeedCopy,
  feedRefused,
  forgetFeedCopy,
  keepFeedCopy,
  mergeFeed,
  readFeed,
  readFeedCopy,
  type FeedAbout,
  type FeedName,
  type FeedRow,
  type FeedRows,
} from "../../lib/web-feeds";
import { withUnsentRecords, type RecordFeed } from "../../lib/web-records";
import { inWebStore } from "../../lib/web-store";
import { useOutbox } from "./UnsentWork";

const NEVER = () => {};

const watchConnection = (changed: () => void) => {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
};
/** For a part of a form that the workspace does not tell about the connection. */
const connected = () => navigator.onLine;
export const useOnline = () => useSyncExternalStore(watchConnection, connected, connected);

type Known<Feed extends FeedName> = { rows: FeedRows<Feed>; about: FeedAbout<Feed> };

/**
 * One long list of a kaata: its sales, stock, cash book or hawalas. A browser
 * that works offline starts from its copy and shows its own unsent work.
 */
export function useFeed<Feed extends FeedName>(
  feed: Feed,
  {
    vaultID,
    session: owner,
    active,
    online,
    isOwner,
    refreshVersion,
    onRefused,
  }: {
    vaultID: string;
    session?: WebSession | null;
    /** Whether this person may read it and the page needs it. */
    active: boolean;
    online: boolean;
    isOwner: boolean;
    refreshVersion: number;
    /** The server says that this person may not read it. */
    onRefused?: (cause: unknown) => void;
  },
) {
  const { enabled: keeps, items } = useOutbox();
  // A renewed login is still the same person in the same browser. Starting over
  // for it would empty the list, and close a form that is open above it.
  const held = useRef(owner ?? getWebSession());
  if (owner && owner !== held.current && !isSameWebSession(held.current, owner))
    held.current = owner;
  const session = held.current;
  // The rows of one kaata and seat never stay for another one.
  const scope = `${vaultID} ${isOwner}`;
  const [known, setKnown] = useState<(Known<Feed> & { scope: string }) | null>(null);
  const [failed, setFailed] = useState<{ scope: string; cause: unknown } | null>(null);
  const [missing, setMissing] = useState(false);
  const now = useRef({ online, onRefused });
  now.current = { online, onRefused };
  const latest = useRef<Known<Feed> | null>(null);
  const request = useRef<() => void>(NEVER);
  const show = useCallback(
    (next: Known<Feed> | null) => {
      latest.current = next;
      setKnown(next && { ...next, scope });
      setMissing(false);
    },
    [scope],
  );

  useEffect(() => {
    latest.current = null;
    setKnown(null);
    setFailed(null);
    setMissing(false);
    if (!active || !session || !vaultID) return;
    const controller = new AbortController();
    const { signal } = controller;
    const place = { session, vaultID, signal, owner: isOwner };
    let after = 0;
    let copied = !keeps;
    let written = "";
    // A busy kaata sends live updates faster than a first download ends. Finish
    // the current read before picking up the next change.
    let running = false;
    let again = false;
    async function refresh() {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        if (!copied) {
          const copy = await readFeedCopy(session!, vaultID, feed);
          if (signal.aborted) return;
          copied = true;
          if (copy) {
            after = copy.after;
            show(copy);
          }
        }
        if (!now.current.online) {
          setMissing(!latest.current);
          return;
        }
        const from = after;
        const changes = await readFeed(feed, place, from, latest.current?.about);
        if (signal.aborted) return;
        after = changes.after;
        const before = latest.current;
        const rows = mergeFeed(
          feed,
          changes.whole || !before ? new Map() : before.rows,
          changes.rows,
        );
        const about = { ...before?.about, ...changes.about };
        const state = JSON.stringify([after, about]);
        // Most answers say that nothing changed.
        if (!before || rows !== before.rows || state !== written) show({ rows, about });
        setFailed(null);
        if (keeps && state !== written)
          void keepFeedCopy(session!, vaultID, feed, from, changes, rows).catch(NEVER);
        written = state;
      } catch (cause) {
        if (signal.aborted) return;
        if (feedRefused(cause)) {
          after = 0;
          written = "";
          show(null);
          if (keeps) void forgetFeedCopy(session!, vaultID, feed);
          now.current.onRefused?.(cause);
        }
        setFailed({ scope, cause });
      } finally {
        running = false;
        if (again && !signal.aborted) {
          again = false;
          void refresh();
        }
      }
    }
    request.current = () => void refresh();
    return () => {
      request.current = NEVER;
      controller.abort();
    };
  }, [feed, session, vaultID, active, isOwner, keeps, scope, show]);
  useEffect(() => {
    request.current();
  }, [feed, session, vaultID, active, isOwner, keeps, online, refreshVersion]);

  const reload = useCallback(() => request.current(), []);

  const add = useCallback(
    (rows: readonly FeedRow<Feed>[]) => {
      const old = latest.current;
      const merged = old && mergeFeed(feed, old.rows, rows);
      if (merged && merged !== old.rows) show({ ...old, rows: merged });
    },
    [feed, show],
  );
  const merge = useCallback(
    (changed: readonly FeedRow<Feed>[]) => {
      // Work that only waits in this browser has no revision of its own yet.
      const rows = changed.filter((row) => row.revision > 0);
      if (!rows.length) return;
      // A confirmed save replaces the row at once. The cursor stays, so nothing
      // is skipped that somebody else saved before it.
      add(rows);
      if (keeps && session)
        void inWebStore(session, ["copies", "rows"], "readwrite", (store) =>
          addToFeedCopy(store, vaultID, feed, rows),
        ).catch(NEVER);
    },
    [add, keeps, session, vaultID, feed],
  );

  // The outbox forgets saved work as soon as the ledger has it.
  const current = active && known?.scope === scope ? known : null;
  useEffect(() => {
    if (!current) return;
    const arrived = items.flatMap((item) => {
      if (item.vault !== vaultID) return [];
      if (feed === "hawalas") return item.record ? [item.record as FeedRow<Feed>] : [];
      return item.op.action === "records" && item.op.feed === feed
        ? ((item.records ?? []) as FeedRow<Feed>[])
        : [];
    });
    if (arrived.length) add(arrived);
  }, [items, current, vaultID, feed, add]);

  const rows = useMemo(
    () =>
      !current
        ? null
        : keeps && feed !== "hawalas"
          ? (withUnsentRecords(
              feed as RecordFeed,
              current.rows as FeedRows<RecordFeed>,
              items,
              vaultID,
            ) as FeedRows<Feed>)
          : current.rows,
    [current, keeps, feed, items, vaultID],
  );
  const cause = failed?.scope === scope ? failed.cause : undefined;
  return {
    /** With this browser's own unsent work. */
    rows,
    about: current?.about ?? null,
    /** Why the last read failed. */
    cause,
    /** The rows are not enough to work with. Without internet a copy is. */
    failed: cause !== undefined && !(keeps && current && !feedRefused(cause)),
    /** This browser works offline, so the rows stay useful after an error. */
    keeps,
    /** Offline, and this browser never had the list. */
    missing: keeps && missing,
    reload,
    merge,
  };
}
