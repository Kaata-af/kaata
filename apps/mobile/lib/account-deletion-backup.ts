// A delete request must not erase financial edits which never reached the cloud.
// Use the normal signed sync path; do not manufacture a replacement snapshot.
// `books` is what the server could not take before the deletion was confirmed.
export type DeletionCleanupBaseline = { events: string; tabs: string; books?: string };

// Only fingerprints are persisted; never duplicate financial notes in keychain.
// A missing table is possible after an interrupted, confirmed local reset.
async function deletionRows<T>(sql: string): Promise<T[] | null> {
  const { getDb } = await import("./db-tx");
  try {
    return await (await getDb()).getAllAsync<T>(sql);
  } catch (error) {
    if (error instanceof Error && /no such table:/i.test(error.message)) return null;
    throw error;
  }
}

async function fingerprint(values: unknown[] | null): Promise<string | null> {
  if (values === null) return null;
  if (!values.length) return "none";
  const Crypto = await import("expo-crypto");
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, JSON.stringify(values));
}

// Sales, stock, the cash book and hawalas never enter the event log. Each has
// its own queue, and a phone used for cash sales alone has only these.
type BookWork = {
  book: "sales" | "stock" | "cash" | "hawala";
  vault_id: string;
  account_id: string;
  id: string;
  work: string;
  /** No server takes this now, however often the phone tries. */
  refused: number;
};
/** Null when an interrupted reset has dropped one of the tables already. */
async function bookWork(): Promise<BookWork[] | null> {
  const { unansweredCash } = await import("./cash-book-store");
  const queues: Record<BookWork["book"], string> = {
    sales:
      "SELECT vault_id,account_id,id,pending AS work,problem IS NOT NULL AS refused FROM book_transactions WHERE pending IS NOT NULL ORDER BY vault_id,id",
    stock:
      "SELECT vault_id,account_id,kind||':'||id AS id,pending AS work,problem IS NOT NULL AS refused FROM book_inventory WHERE pending IS NOT NULL ORDER BY vault_id,kind,id",
    cash: `SELECT m.vault_id,m.account_id,m.kind||':'||m.id AS id,m.pending AS work,
      (m.problem IS NOT NULL OR ${unansweredCash}) AS refused
      FROM book_cashbook m WHERE m.pending IS NOT NULL ORDER BY m.vault_id,m.kind,m.id`,
    hawala:
      "SELECT vault_id,account_id,id,input AS work,status='refused' AS refused FROM hawala_outbox ORDER BY vault_id,id",
  };
  const work: BookWork[] = [];
  for (const [book, sql] of Object.entries(queues)) {
    const rows = await deletionRows<Omit<BookWork, "book">>(sql);
    if (!rows) return null;
    for (const row of rows) work.push({ ...row, book: book as BookWork["book"] });
  }
  return work;
}

export type PhoneOnlyWork = { count: number; names: string[] };

/** Before switching accounts, the old account is already signed out. The wipe
 * drops every kaata, including local-only ones and work the server refused.
 * Read only. A missing table here means we cannot promise the phone is clear. */
export async function phoneOnlyWork(): Promise<PhoneOnlyWork> {
  const { getDb } = await import("./db-tx");
  const { isUserLedgerEventType } = await import("./events");
  const db = await getDb();
  const books = await bookWork();
  if (!books) throw new Error("phone_work_unknown");

  type Place = { vault_id: string | null };
  const places = new Set<string | null>();
  let count = 0;
  function add(row: Place) {
    places.add(row.vault_id);
    count++;
  }
  books.forEach(add);
  const events = await db.getAllAsync<Place & { target_id: string; event_type: string }>(
    `SELECT DISTINCT e.vault_id,e.target_id,e.event_type FROM event_log e
     LEFT JOIN vaults v ON v.id=e.vault_id
     WHERE e.server_acked_at IS NULL OR (v.id IS NOT NULL AND v.registered_with_server_at IS NULL)`,
  );
  const targets = new Set<string>();
  for (const event of events) {
    if (!isUserLedgerEventType(event.event_type)) continue;
    const key = JSON.stringify([event.vault_id, event.target_id]);
    if (targets.has(key)) continue;
    targets.add(key);
    add(event);
  }
  const tabs = await db.getAllAsync<Place>(
    `SELECT l.vault_id FROM (
       SELECT id,tab_id FROM tab_outbox UNION SELECT id,tab_id FROM tab_failed_ops
     ) t LEFT JOIN tab_links l ON l.tab_id=t.tab_id`,
  );
  tabs.forEach(add);
  const limits = await db.getAllAsync<Place>(
    `SELECT vault_id,relationship_id FROM customer_credit_limits WHERE sync_pending<>0
     UNION SELECT vault_id,relationship_id FROM credit_alert_policies WHERE sync_pending<>0
     UNION SELECT vault_id,relationship_id FROM customer_credit_limit_notifications WHERE sync_pending<>0`,
  );
  limits.forEach(add);
  const vaults = await db.getAllAsync<{ id: string; name: string }>(
    "SELECT id,name FROM vaults ORDER BY id",
  );
  const names = vaults.filter((v) => places.has(v.id)).map((v) => v.name);
  // An orphaned shared operation still counts, even without a name to show.
  while (names.length < places.size) names.push("");
  return { count, names };
}

const bookFingerprint = async () =>
  fingerprint((await bookWork())?.map((row) => [row.book, row.vault_id, row.id, row.work]) ?? null);

/** Send what these books still hold. What no server would take from this
 * account cannot hold the deletion: refused work, a cash mark that waits for
 * the other side's answer, a kaata or a book it lost, stock without Gold, and
 * drafts of an account that signed in here before. */
async function backUpBooks(): Promise<string> {
  const { getSessionAccountIdSync } = await import("./db-tx");
  const account = getSessionAccountIdSync();
  const waiting = async () => {
    const rows = ((await bookWork()) ?? []).filter(
      (row) => !row.refused && (!row.account_id || row.account_id === account),
    );
    const unreachable = await unreachableVaults([...new Set(rows.map((row) => row.vault_id))]);
    return rows.filter((row) => !unreachable.has(row.vault_id));
  };
  const before = await waiting();
  if (before.length) {
    const { syncTransactions } = await import("./transaction-sync");
    const { retryHawalas } = await import("./hawala-sync");
    retryHawalas();
    // A kaata that refuses this phone must not end the deletion. What counts is
    // whether something is still here that a server would take.
    let failure: unknown;
    for (const vault of new Set(before.map((row) => row.vault_id)))
      await syncTransactions(
        vault,
        before.some((row) => row.vault_id === vault && row.book === "cash"),
      ).catch((error) => {
        failure ??= error;
      });
    const left = await waiting();
    if (left.length) {
      const [{ captureCurrentSession }, { withBookStore }] = await Promise.all([
        import("./auth"),
        import("./transaction-store"),
      ]);
      const session = await captureCurrentSession();
      for (const vault of new Set(left.map((row) => row.vault_id))) {
        const access = await withBookStore(session, vault, "sync", async (_, caps) => caps).catch(
          () => null,
        );
        const sendable = left.some(
          (row) =>
            row.vault_id === vault &&
            (row.book === "stock"
              ? access?.canUseInventory || access?.canManageInventory
              : access?.canAccessTransactions),
        );
        if (sendable) throw failure ?? new Error("account_delete_backup_incomplete");
      }
    }
  }
  return (await bookFingerprint()) ?? "none";
}

async function refusedFingerprints(): Promise<{ events: string | null; tabs: string | null }> {
  const { isUserLedgerEventType } = await import("./events");
  const events = await deletionRows<{ event_id: string; event_type: string; payload_json: string }>(
    `SELECT event_id,event_type,payload_json FROM event_log
     WHERE server_acked_at IS NULL AND (rejected_at IS NOT NULL OR tombstone_reason IS NOT NULL)
     ORDER BY event_id`,
  );
  const tabs = await deletionRows<{ id: string; op: string; payload: string }>(
    "SELECT id,op,payload FROM tab_failed_ops ORDER BY id",
  );
  return {
    events: await fingerprint(
      events
        ?.filter((row) => isUserLedgerEventType(row.event_type))
        .map((row) => [row.event_id, row.event_type, row.payload_json]) ?? null,
    ),
    tabs: await fingerprint(tabs?.map((row) => [row.id, row.op, row.payload]) ?? null),
  };
}

/** Kaatas this phone can no longer write to: archived or gone here, or every
 * membership of this phone's accounts there is revoked (left, removed). Their
 * unsent edits can never reach the server, so they must not block deletion
 * forever (audit #27); the confirmation asks the user to export statements
 * first. Any doubt (an error, an unknown state) keeps a kaata reachable. */
export async function unreachableVaults(
  vaultIds: readonly (string | null)[],
): Promise<Set<string>> {
  const out = new Set<string>();
  try {
    const [{ getDb, getAccountIdSync }, { resolveAccountIdCandidates }] = await Promise.all([
      import("./db-tx"),
      import("./effective-account"),
    ]);
    const db = await getDb();
    const mine = await resolveAccountIdCandidates(getAccountIdSync());
    for (const vaultId of vaultIds) {
      if (!vaultId) continue;
      const vault = await db.getFirstAsync<{ archived_at: number | null }>(
        "SELECT archived_at FROM vaults WHERE id = ?",
        vaultId,
      );
      if (!vault || vault.archived_at != null) {
        out.add(vaultId);
        continue;
      }
      if (!mine.length) continue;
      const rows = await db.getAllAsync<{ revoked_at: number | null }>(
        `SELECT revoked_at FROM vault_members_mirror
          WHERE vault_id = ? AND account_id IN (SELECT value FROM json_each(?))`,
        vaultId,
        JSON.stringify(mine),
      );
      if (rows.length > 0 && rows.every((row) => row.revoked_at != null)) out.add(vaultId);
    }
  } catch {
    return new Set();
  }
  return out;
}

/** Capture only previously refused intent, covered by the explicit export warning. */
export async function captureDeletionCleanupBaseline(): Promise<DeletionCleanupBaseline> {
  const { applyEventMutex } = await import("./projection");
  const value = await applyEventMutex.runExclusive(refusedFingerprints);
  return { events: value.events ?? "none", tabs: value.tabs ?? "none" };
}

/** Caller holds applyEventMutex through this check AND dropping/closing the DB. */
export async function assertAccountDeletionCleanupSafe(
  baseline: DeletionCleanupBaseline | null,
): Promise<void> {
  for (const query of [
    `SELECT 1 AS pending FROM event_log WHERE server_acked_at IS NULL
     AND rejected_at IS NULL AND tombstone_reason IS NULL LIMIT 1`,
    "SELECT 1 AS pending FROM tab_outbox LIMIT 1",
    "SELECT 1 AS pending FROM customer_credit_limits WHERE sync_pending<>0 LIMIT 1",
    "SELECT 1 AS pending FROM credit_alert_policies WHERE sync_pending<>0 LIMIT 1",
    "SELECT 1 AS pending FROM customer_credit_limit_notifications WHERE sync_pending<>0 LIMIT 1",
  ]) {
    if (!(await deletionRows(query))?.length) continue;
    // Unsent edits only in kaatas this phone can no longer reach cannot be
    // backed up by anyone; they do not hold the deletion (audit #27).
    if (query.includes("FROM event_log")) {
      const vaults = await deletionRows<{ vault_id: string | null }>(
        `SELECT DISTINCT vault_id FROM event_log WHERE server_acked_at IS NULL
         AND rejected_at IS NULL AND tombstone_reason IS NULL`,
      );
      const ids = (vaults ?? []).map((row) => row.vault_id);
      const unreachable = await unreachableVaults(ids);
      if (ids.length > 0 && ids.every((id) => id != null && unreachable.has(id))) continue;
    }
    throw new Error("account_delete_late_edits");
  }
  const current = { ...(await refusedFingerprints()), books: await bookFingerprint() };
  if (
    (current.events !== null && current.events !== (baseline?.events ?? "none")) ||
    (current.tabs !== null && current.tabs !== (baseline?.tabs ?? "none")) ||
    (current.books !== null && current.books !== (baseline?.books ?? "none"))
  ) {
    throw new Error("account_delete_late_edits");
  }
}

/** Returns the fingerprint of the sales, stock, cash and hawala work that stays
 * here because the server will not take it. */
export async function prepareAccountDeletionBackup(): Promise<string> {
  const [{ getDb }, { syncOnce }, { reconcileVaultRegistrations }] = await Promise.all([
    import("./db-tx"),
    import("./sync"),
    import("./sync/reconcile"),
  ]);
  await reconcileVaultRegistrations();
  const db = await getDb();
  const vaults = await db.getAllAsync<{ id: string }>(
    `SELECT DISTINCT vault_id AS id FROM event_log
     WHERE server_acked_at IS NULL AND rejected_at IS NULL AND tombstone_reason IS NULL`,
  );
  const unreachable = await unreachableVaults(vaults.map((vault) => vault.id));
  for (const vault of vaults) {
    // Edits in a kaata left, removed from or archived can never be pushed;
    // waiting on them made deletion fail forever (audit #27).
    if (unreachable.has(vault.id)) continue;
    await drainDeletionBackup({
      remaining: async () => {
        const row = await db.getFirstAsync<{ n: number }>(
          `SELECT COUNT(*) AS n FROM event_log WHERE vault_id=?
           AND server_acked_at IS NULL AND rejected_at IS NULL AND tombstone_reason IS NULL`,
          vault.id,
        );
        return row?.n ?? 0;
      },
      sync: async () => {
        const result = await syncOnce({ vaultId: vault.id });
        if (result.rejected > 0) throw new Error("account_delete_backup_incomplete");
      },
    });
  }
  // Shared-account intent has its own server/outbox; vault sync cannot save it.
  const { syncAllTabs } = await import("./tabs/sync");
  const attemptedTabs = new Set(
    (await db.getAllAsync<{ id: string }>("SELECT id FROM tab_outbox")).map((row) => row.id),
  );
  await syncAllTabs();
  const refusedTabs = await db.getAllAsync<{ id: string }>("SELECT id FROM tab_failed_ops");
  if (refusedTabs.some((row) => attemptedTabs.has(row.id))) {
    throw new Error("account_delete_backup_incomplete");
  }
  const pending = await db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM tab_outbox");
  if ((pending?.n ?? 0) > 0) throw new Error("account_delete_backup_incomplete");
  const policies = await db.getFirstAsync<{ n: number }>(
    "SELECT COUNT(*) AS n FROM customer_credit_limits WHERE sync_pending<>0",
  );
  if ((policies?.n ?? 0) > 0) throw new Error("account_delete_backup_incomplete");
  const alerts = await deletionRows<{ n: number }>(
    "SELECT COUNT(*) AS n FROM credit_alert_policies WHERE sync_pending<>0",
  );
  if ((alerts?.[0]?.n ?? 0) > 0) throw new Error("account_delete_backup_incomplete");
  const limitNotifications = await deletionRows<{ n: number }>(
    "SELECT COUNT(*) AS n FROM customer_credit_limit_notifications WHERE sync_pending<>0",
  );
  if ((limitNotifications?.[0]?.n ?? 0) > 0) throw new Error("account_delete_backup_incomplete");
  return backUpBooks();
}

export async function drainDeletionBackup(deps: {
  remaining: () => Promise<number>;
  sync: () => Promise<unknown>;
}): Promise<void> {
  let remaining = await deps.remaining();
  const deadline = Date.now() + 120_000;
  for (let batch = 0; remaining > 0 && batch < 100; batch++) {
    if (Date.now() > deadline) throw new Error("account_delete_backup_incomplete");
    await deps.sync();
    const next = await deps.remaining();
    // Offline no-op, backoff, refused edits and incomplete registration must
    // never look like a successful backup just because syncOnce resolved.
    if (next >= remaining) throw new Error("account_delete_backup_incomplete");
    remaining = next;
  }
  if (remaining > 0) throw new Error("account_delete_backup_incomplete");
}
