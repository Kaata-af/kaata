import { Directory, File, Paths } from "expo-file-system";
import { getInstallIdSync, getSessionAccountIdSync, isLimitedVault, type SQLiteTx } from "./db-tx";
import { restrictedVisibility } from "./limited-access";
import type { MediaItem, MediaTarget } from "./tally-media";
import { MAX_TALLY_MEDIA_BYTES } from "./tally-media-format";
import { readCurrentTallyNoteRole } from "./tally-note-policy";
import { customRoleAllowsAction, readCachedCustomRole } from "./vault-custom-role-policy";
import { canPerformAction } from "./vault-roles";

// The server rechecks the author and current rights before any bytes leave.
// Limited books have no full local projection. Keep them online only.
export async function localTallyAccess(
  db: SQLiteTx,
  account: string,
  vault: string,
  target: MediaTarget,
) {
  if (isLimitedVault(vault) || getSessionAccountIdSync() !== account) return null;
  const role = await readCurrentTallyNoteRole(db, vault, account);
  if (!role) return null;
  const custom = role === "owner" ? null : await readCachedCustomRole(db, vault, account);
  if (custom === "unreadable" || restrictedVisibility(custom?.visibility)) return null;
  const may = (action: "entry.create" | "entry.amend") =>
    canPerformAction(role, action) && customRoleAllowsAction(custom, action);
  // Follow corrections within one shared tab to the first writer, as in
  // tally_writer.go. UNION stops cycles. A missing root grants no writes.
  const row = await db.getFirstAsync<{ own: number; writable: number; unsent: number }>(
    target.scope === "private"
      ? `SELECT EXISTS(SELECT 1 FROM event_log ev WHERE ev.vault_id=e.vault_id
           AND ev.target_id=e.id AND ev.event_type='entry_created' AND ev.actor_account_id=?
           AND ev.rejected_at IS NULL) AS own, 1 AS writable,
           EXISTS(SELECT 1 FROM event_log ev WHERE ev.vault_id=e.vault_id AND ev.target_id=e.id
             AND ev.event_type='entry_created' AND ev.origin='local'
             AND ev.server_acked_at IS NULL AND ev.rejected_at IS NULL) AS unsent
         FROM entries e WHERE e.vault_id=? AND e.id=? AND e.deleted_at IS NULL`
      : `WITH RECURSIVE target AS (
           SELECT ? AS account, e.tab_id, e.replaces_entry_id, e.created_by, e.author_account_id,
             e.local_pending, e.local_action_pending, l.role, l.closed_at, l.recording_mode FROM tab_entries e
           JOIN tab_links l ON l.tab_id=e.tab_id
           WHERE l.vault_id=? AND e.id=? AND e.kind='entry' AND e.voided_by_entry_id IS NULL
             AND e.removal_state IS NOT 'approved'
         ), chain AS (
           SELECT tab_id, replaces_entry_id, created_by, author_account_id FROM target
           UNION
           SELECT p.tab_id, p.replaces_entry_id, p.created_by, p.author_account_id
           FROM chain c JOIN tab_entries p ON p.tab_id=c.tab_id AND p.id=c.replaces_entry_id
         )
         SELECT w.author_account_id=e.account AS own, e.local_pending AS unsent,
           (e.closed_at IS NULL AND e.role=w.created_by AND e.local_action_pending=0
             AND (e.recording_mode<>'notify_one_way' OR e.role='a')) AS writable
         FROM target e LEFT JOIN chain w ON w.replaces_entry_id IS NULL`,
    account,
    vault,
    target.entry_id,
  );
  if (!row || isLimitedVault(vault) || getSessionAccountIdSync() !== account) return null;
  return {
    unsent: !!row.unsent,
    writable: !!row.writable && (may("entry.amend") || (!!row.own && may("entry.create"))),
  };
}

// Disposable, outside backups. The durable outbox is never pruned here.
// A flat, bounded directory is also the index. No free text or user filenames.
const root = () => new Directory(Paths.cache, "kaata-tally-files");
const safe = /^[a-z0-9-]{1,40}$/i;
const types = { jpg: "image/jpeg", m4a: "audio/mp4", webm: "audio/webm" } as const;
function prefix(account: string, vault: string, target: MediaTarget) {
  const parts = [getInstallIdSync(), account, vault, target.scope, target.entry_id];
  if (!parts.every((part) => safe.test(part)) || !["shared", "private"].includes(target.scope))
    throw Error("invalid_cache_key");
  return parts.join(".") + ".";
}

export function cachedTallyFiles(account: string, vault: string, target: MediaTarget) {
  const found: { file: File; item: MediaItem }[] = [];
  try {
    const start = prefix(account, vault, target);
    const folder = root();
    if (!folder.exists) return found;
    for (const file of folder.list()) {
      if (!(file instanceof File) || !file.name.startsWith(start)) continue;
      const match = /^([a-z0-9-]{1,40})\.(\d+)\.(jpg|m4a|webm)$/i.exec(
        file.name.slice(start.length),
      );
      if (!match || +match[2] !== file.size || file.size <= 0 || file.size > MAX_TALLY_MEDIA_BYTES)
        continue;
      const content_type = types[match[3] as keyof typeof types];
      found.push({
        file,
        item: {
          entry_id: target.entry_id,
          scope: target.scope,
          id: match[1],
          byte_size: file.size,
          kind: content_type === "image/jpeg" ? "image" : "voice",
          content_type,
          can_delete: false,
        },
      });
    }
  } catch {
    // Eviction during a read is a cache miss.
  }
  return found;
}

export function keepTallyFile(
  account: string,
  vault: string,
  item: Pick<MediaItem, "id" | "content_type" | "scope" | "entry_id">,
  bytes: Uint8Array,
) {
  const ext = Object.entries(types).find(([, type]) => type === item.content_type)?.[0];
  if (!ext || !safe.test(item.id) || !bytes.length || bytes.length > MAX_TALLY_MEDIA_BYTES) return;
  try {
    const folder = root();
    folder.create({ idempotent: true, intermediates: true });
    const file = new File(
      folder,
      prefix(account, vault, item) + item.id + "." + bytes.length + "." + ext,
    );
    file.writeSync(bytes);
    let total = 0;
    const files = folder
      .list()
      .filter((f): f is File => f instanceof File)
      .sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0));
    files.forEach((f, index) => {
      total += f.size;
      if (total > 64 * 1024 * 1024 || index >= 128) f.delete();
    });
  } catch {
    // The server already has this file. Cache pressure cannot fail an upload.
  }
}

export function clearTallyCache() {
  try {
    const folder = root();
    if (folder.exists) folder.delete();
  } catch {
    // All reads still require the same session, installation and book.
  }
}
