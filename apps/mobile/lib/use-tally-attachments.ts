import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { captureCurrentSession, type SessionSnapshot } from "./auth";
import { getAccountIdSync, getSessionAccountIdSync, onAccountIdentityChanged } from "./db-tx";
import { getLocale } from "./i18n";
import {
  canAddMedia,
  mediaTargetKey,
  onMediaChanged,
  queryTallyMedia,
  queuedTallyMedia,
  type MediaItem,
  type MediaTarget,
} from "./tally-media";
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
};

export function targetFor(row: Row): MediaTarget {
  if ("entry_id" in row) return row;
  return { scope: row.tab ? "shared" : "private", entry_id: row.id };
}

// One metadata query per batch of tallies. Only the details screen ever
// downloads media. Ignore replies after navigation or a change of identity.
export function useMediaCatalog(vault: string | null, rows: readonly Row[]) {
  const focused = useIsFocused();
  const account = useSyncExternalStore(
    onAccountIdentityChanged,
    getSessionAccountIdSync,
    getSessionAccountIdSync,
  );
  const [result, setResult] = useState<{ key: string; data: Map<string, Access> }>();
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
  const key = JSON.stringify([vault, account, getAccountIdSync(), serialized]);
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
      const data = new Map<string, Access>();
      for (let i = 0; active && i < targets.length; i += 100) {
        const batch = targets.slice(i, i + 100);
        const catalog =
          session.jwt && session.accountId
            ? await queryTallyMedia(session, vault, batch).catch(() => null)
            : null;
        if (!active) return;
        for (const target of batch) {
          const k = mediaTargetKey(target);
          const remote = catalog?.attachments.filter((item) => mediaTargetKey(item) === k) ?? [];
          const local = queued.filter(
            (item) => mediaTargetKey(item) === k && !remote.some((r) => r.id === item.id),
          );
          data.set(k, {
            session,
            items: [...remote, ...local],
            writable: !!catalog && canAddMedia(catalog, target),
            supportsPdf: catalog?.supports_pdf === true,
            offline: !catalog,
          });
        }
        setResult({ key, data: new Map(data) });
        if (!catalog && session.jwt) {
          // A disconnected phone should still see the rest of its pending files.
          for (const target of targets.slice(i + 100)) {
            const k = mediaTargetKey(target);
            data.set(k, {
              session,
              items: queued.filter((row) => mediaTargetKey(row) === k),
              writable: false,
              supportsPdf: false,
              offline: true,
            });
          }
          setResult({ key, data });
          break;
        }
      }
    };
    void load().catch(() => {
      if (active) setResult({ key, data: new Map() });
    });
    return () => {
      active = false;
    };
  }, [key, vault, focused, serialized, revision]);
  return { catalog: result?.key === key ? result.data : undefined, reload };
}

export function useTallyAttachments(vault: string | null, rows: readonly Row[]) {
  const { catalog } = useMediaCatalog(vault, rows);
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
            (waiting ? " · " + mediaText("On this phone", "در این تلفن", "په دې موبایل کې") : ""),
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
