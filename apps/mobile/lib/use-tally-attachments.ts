import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { captureCurrentSession, type SessionSnapshot } from "./auth";
import { getAccountIdSync, getSessionAccountIdSync, onAccountIdentityChanged } from "./db-tx";
import { getLocale } from "./i18n";
import {
  canAddMedia,
  mediaTargetKey,
  MediaError,
  offlineTallyMedia,
  reconcileTallyCache,
  onMediaChanged,
  queryTallyMedia,
  queuedTallyMedia,
  type MediaItem,
  type MediaTarget,
} from "./tally-media";
import { rememberPhotoCounts } from "./tally-photos";
import type { Entry } from "./types";

export function mediaText(en: string, fa: string, ps: string) {
  return getLocale() === "fa" ? fa : getLocale() === "ps" ? ps : en;
}

export type AttachmentButton = {
  label: string;
  count: number;
  voice: boolean;
  press: () => void;
};
type Row = Pick<Entry, "id" | "tab"> | MediaTarget;
type Access = {
  items: MediaItem[];
  writable: boolean;
  supportsPdf: boolean;
  session: SessionSnapshot;
  offline: boolean;
  denied?: boolean;
};

export function targetFor(row: Row): MediaTarget {
  if ("entry_id" in row) return row;
  return { scope: row.tab ? "shared" : "private", entry_id: row.id };
}

type Catalog = ReadonlyMap<string, Access>;

// One metadata query per batch of tallies. Only the details screen ever
// downloads media. Ignore replies after navigation or a change of identity.
//
// `catalog` answers for exactly these rows. `local` is what this phone holds, there
// before the network has answered. `latest` is the last answer for this kaata and
// account, kept while a new one is read, so nothing on a list goes and comes back.
export function useMediaCatalog(vault: string | null, rows: readonly Row[], editor = false) {
  const focused = useIsFocused();
  const account = useSyncExternalStore(
    onAccountIdentityChanged,
    getSessionAccountIdSync,
    getSessionAccountIdSync,
  );
  const [result, setResult] = useState<{ key: string; scope: string; data: Catalog }>();
  const [queue, setQueue] = useState<{ key: string; data: Catalog }>();
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((n) => n + 1), []);
  const serialized = useMemo(
    () =>
      JSON.stringify([
        ...new Map(
          rows
            .filter(
              (row) =>
                "entry_id" in row || !row.tab || (row.tab.kind === "entry" && !row.tab.voided),
            )
            .map((row) => {
              const target = targetFor(row);
              return [mediaTargetKey(target), target] as const;
            }),
        ).values(),
      ]),
    [rows],
  );
  const scope = JSON.stringify([vault, account, getAccountIdSync()]);
  const key = scope + serialized;
  useEffect(() => {
    if (!vault || !focused) return;
    let changed: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = onMediaChanged((id) => {
      if (id !== vault || changed) return;
      changed = setTimeout(() => {
        changed = undefined;
        if (AppState.currentState === "active") reload();
      }, 600);
    });
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") reload();
    });
    return () => {
      if (changed) clearTimeout(changed);
      unsubscribe();
      listener.remove();
    };
  }, [focused, vault, reload]);
  useEffect(() => {
    if (!vault || !focused || serialized === "[]") return;
    let active = true;
    const targets = JSON.parse(serialized) as MediaTarget[];
    const load = async () => {
      const session = await captureCurrentSession();
      if (!active) return;
      const queued = await queuedTallyMedia(session, vault, targets);
      if (!active) return;
      const saved =
        editor && targets.length === 1
          ? await offlineTallyMedia(session, vault, targets[0]).catch(() => null)
          : null;
      if (!active) return;
      const mine = (k: string) => queued.filter((item) => mediaTargetKey(item) === k);
      const unanswered = (target: MediaTarget): [string, Access] => {
        const k = mediaTargetKey(target);
        const items = mine(k);
        for (const cached of saved?.items ?? [])
          if (!items.some((item) => item.id === cached.id)) items.push(cached);
        return [
          k,
          { session, items, writable: !!saved?.writable, supportsPdf: false, offline: true },
        ];
      };
      setQueue({ key, data: new Map(targets.map(unanswered)) });
      const withQueue = (k: string, remote: MediaItem[]) => [
        ...remote,
        ...mine(k).filter((item) => !remote.some((r) => r.id === item.id)),
      ];
      // Returning from a system picker triggers another query. Keep the server
      // permissions and mounted previews while refreshing this phone's outbox.
      if (editor && targets.length === 1) {
        const k = mediaTargetKey(targets[0]);
        setResult((previous) => {
          const last = previous?.key === key ? previous.data.get(k) : undefined;
          if (!last || last.offline || last.session.bindingVersion !== session.bindingVersion)
            return undefined;
          const items = withQueue(
            k,
            last.items.filter((item) => !item.local),
          );
          return { key, scope, data: new Map([[k, { ...last, session, items }]]) };
        });
      }
      const data = new Map<string, Access>();
      const answered = new Map<string, number>();
      for (let i = 0; active && i < targets.length; i += 100) {
        const batch = targets.slice(i, i + 100);
        let denied = false;
        const catalog =
          session.jwt && session.accountId
            ? await queryTallyMedia(session, vault, batch).catch((err) => {
                denied = err instanceof MediaError && [401, 403].includes(err.status);
                return null;
              })
            : null;
        if (!active) return;
        for (const target of batch) {
          const k = mediaTargetKey(target);
          if (!catalog && !denied) {
            data.set(...unanswered(target));
            continue;
          }
          const remote = catalog?.attachments.filter((item) => mediaTargetKey(item) === k) ?? [];
          let writable = !!catalog && canAddMedia(catalog, target);
          if (catalog && !writable && !remote.length && saved?.unsent && saved.writable) {
            // The creation may have synced during the request. Only a still-local
            // tally can queue files without a grant from the current catalog.
            const current = await offlineTallyMedia(session, vault, target).catch(() => null);
            if (!active) return;
            writable = !!current?.unsent && current.writable;
          }
          if (editor) void reconcileTallyCache(session, vault, target, remote);
          if (catalog && (target.scope === "private" || target.scope === "shared"))
            answered.set(target.entry_id, remote.length);
          data.set(k, {
            session,
            items: withQueue(k, remote),
            writable,
            supportsPdf: catalog?.supports_pdf === true,
            offline: !catalog,
            denied,
          });
        }
        if (!catalog && session.jwt) {
          // A disconnected phone should still see the rest of its pending files.
          for (const target of targets.slice(i + 100)) data.set(...unanswered(target));
          setResult({ key, scope, data });
          break;
        }
        setResult({ key, scope, data: new Map(data) });
      }
      if (session.accountId && answered.size)
        void rememberPhotoCounts(vault, session.accountId, answered);
    };
    void load().catch(() => {
      if (active) setResult({ key, scope, data: new Map() });
    });
    return () => {
      active = false;
    };
  }, [key, scope, vault, focused, serialized, revision, editor]);
  return {
    catalog: result?.key === key ? result.data : undefined,
    local: queue?.key === key ? queue.data : undefined,
    latest: result?.scope === scope ? result.data : undefined,
    reload,
  };
}

/** How many photos a tally has, as the network has just said it. null: ask what the
 *  page has read from this phone (EntryFacts.photos). */
export function useTallyPhotos(vault: string | null, rows: readonly Row[]) {
  const { latest } = useMediaCatalog(vault, rows);
  return useCallback(
    (entry: Row): number | null => {
      const access = latest?.get(mediaTargetKey(targetFor(entry)));
      return access && !access.offline ? access.items.length : null;
    },
    [latest],
  );
}

export function useTallyAttachments(vault: string | null, rows: readonly Row[]) {
  const { latest: catalog } = useMediaCatalog(vault, rows);
  const router = useRouter();
  return useMemo(() => {
    const buttons = new Map<string, AttachmentButton>();
    if (vault && catalog)
      for (const [key, access] of catalog) {
        const { items, writable } = access;
        if (!writable && !items.length) continue;
        const [scope, id] = key.split(":");
        const waiting = items.some((row) => row.local);
        const title = items.length
          ? mediaText("Attachments", "پیوست‌ها", "ضمیمې") + " · " + items.length
          : mediaText("Add attachment", "افزودن پیوست", "ضمیمه زیاتول");
        buttons.set(key, {
          count: items.length,
          label:
            title +
            (waiting ? " · " + mediaText("On this phone", "در این تلفون", "په دې موبایل کې") : ""),
          voice: items.some((item) => item.kind === "voice"),
          press: () =>
            router.push({
              pathname: "/entry/[id]/attachments",
              params: { vaultId: vault, scope, id },
            }),
        });
      }
    return (entry: Row) => buttons.get(mediaTargetKey(targetFor(entry)));
  }, [catalog, router, vault]);
}
