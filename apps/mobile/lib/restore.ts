import { cacheCreditPolicies } from "./credit-policy-cache";
import { beginCreditAlertRestore } from "./credit-alert-observation";
// Snapshot restore (download + tail-of-events + M5 membership chain).
//
// fetchSnapshot() + restoreFromSnapshot() — the device had a previous install
// on this account; the server has a snapshot of a vault. Download it + the
// events appended since the snapshot was generated, apply locally inside one
// transaction. The multi-vault recovery driver (lib/recovery.ts) calls these
// per vault; the in-app + onboarding restore screens go through that driver.
//
// The tail + membership events are DURABLY INGESTED via the shared ingest path
// (lib/projection/ingest-row.ts) — the same one server-pull uses — so the HLC
// frontier advances at ingest and event_log accumulates the canonical history,
// and then APPLIED by one sweep pass (quarantine-and-retry on any missing
// prerequisite). They are NOT applied directly: a tail entry whose person is
// itself in the tail used to throw inside applyEvent, roll the event_log row
// back, and let the cursor skip it forever — the restore data-loss bug this
// path now closes. The only DB write that is NOT an event is the snapshot's
// prior projection-state seed (restoreFromSnapshot writes the snapshot rows
// directly inside the transaction before the tail rides on top — see the long
// comment block in restoreFromSnapshot for why re-emitting every snapshot row
// as a synthetic event would be wrong).

import { getBackendUrl } from "./api";
import { currencyRequestHeaders } from "./currency-sync";
import { applyForCurrentSession, getSessionJWT, type SessionSnapshot } from "./auth";
import {
  ACTIVE_VAULT_META_KEY,
  getAppMetaInTx,
  getDb,
  setActiveVaultIdCache,
  setAppMetaInTx,
  type SQLiteTx,
} from "./db-tx";
import type { LedgerEvent } from "./events";
import { beginRialSeed, finishRialSeed, type RialSnapshot } from "./rial-restore";
import { compareHLC, deserializeHLC, serializeHLC, type HLC } from "./hlc";
import { serializeFieldHLCs, type FieldHLCMap } from "./projection/field-hlc";
import { restoredEntryDateHLCs } from "./entry-date";
import { assertLegacyCurrencyMatches } from "./currency-metadata";
import { isValidCurrencyCode } from "./currency-scope";
import {
  seedSnapshotCustomerGroups,
  restoredRelationshipFieldHLCs,
  restoredRelationshipGroupIds,
} from "./customer-group-restore";
import {
  ingestPulledEvents,
  mapPulledWireToEvent,
  type PulledWireEvent,
} from "./projection/ingest-row";
import { sweepVaultNow } from "./projection/sweep";
import { setLastPulledServerSeq } from "./sync/cursor";

const SNAPSHOT_TIMEOUT_MS = 30_000;
const PAYLOAD_SCHEMA = 1;

// ---------- public types ----------

// Shape returned by GET /v1/sync/snapshot. Mirrors the backend response.
// `events` is the tail of events appended after the snapshot was generated —
// the server returns them so the client lands on the up-to-date projection
// without a follow-up pull round-trip.
export type Snapshot = {
  rial?: RialSnapshot;
  credit_limits?: import("./credit-policy").CreditPolicy[];
  credit_alerts?: import("./credit-alert-policy").CreditAlertPolicy[];
  credit_limit_notifications?: import("./credit-limit-notification-policy").CreditLimitNotificationPolicy[];
  vault_id: string;
  // Per-vault server_seq of the LAST event included in the snapshot. The
  // client primes sync_state.last_pulled_server_seq to this value after
  // restore so the very next sync pull asks for events strictly greater
  // than this cursor.
  snapshot_server_seq: number;
  // Wall-clock ms when the snapshot was generated server-side. Display only.
  generated_at_ms: number;
  // Vault row + shop_profile row + every user / relationship / entry needed
  // to render the projection at the point-in-time of snapshot_server_seq.
  vault: SnapshotVault;
  shop_profile: SnapshotShopProfile | null;
  users: SnapshotUser[];
  relationships: SnapshotRelationship[];
  customer_groups?: Array<{
    id: string;
    vault_id: string;
    name: string;
    created_at: number;
    updated_at: number;
    archived_at: number | null;
    field_hlcs: FieldHLCMap;
  }>;
  entries: SnapshotEntry[];
  // HLC frontier as of snapshot_server_seq. Used to seed app_meta.hlc_last
  // so the first locally-authored event on this device cannot sort before
  // any event captured in the snapshot.
  hlc_last: { pms: number; l: number; did: string };
  // Tail of events appended after snapshot_server_seq, in (server_seq ASC)
  // order. Replayed via applyEvent on top of the snapshot rows.
  events: LedgerEvent[];
  // M5: the vault's FULL membership chain (genesis + member/device add/remove/
  // role events), regardless of cursor, in HLC order. The ledger projection
  // collapses these, but a RECOVERED device needs them in its event_log to
  // fold its own membership (proof bundle) and MESH. Ingested idempotently by
  // event_id. Absent on pre-M5 server builds → treated as [].
  membership_events?: LedgerEvent[];
  // The original signed enabled_currencies settings, independent of the
  // snapshot cursor. Other private/client settings do not ride this field.
  enabled_currency_events?: LedgerEvent[];
  // Original signed bill settings. Older snapshots contain only the link switch.
  // Customer overrides, resets and explicit OFF choices may predate the cursor.
  bill_link_events?: LedgerEvent[];
  // Signed per-contact defaults, including null resets. Read independently of
  // the snapshot cursor so a cached projection cannot lose newer preferences.
  person_currency_events?: LedgerEvent[];
  // Internal relationship notes, including signed clears before the cursor.
  person_note_events?: LedgerEvent[];
  customer_number_events?: LedgerEvent[];
  // Original signed staff notes and their removals, independent of cursor.
  tally_note_events?: LedgerEvent[];
  // Settle-up (2026-07-27): every entry_settled chapter marker, cursor-
  // independent like the membership chain — the settlements projection is
  // mobile-only, so without these a snapshot restore keeps the entries but
  // loses the ruled-off chapter structure. Absent on older servers → [].
  settlement_events?: LedgerEvent[];
};

export type SnapshotVault = {
  id: string;
  name: string;
  currency: string;
  legacy_currency?: string;
  default_entry_currency?: string;
  created_at: number;
  updated_at: number;
  is_default: 0 | 1;
  account_id: string | null;
  // M5: the ORIGINAL vault anchor (owner device pubkey, base64). A recovered
  // device PINS this to verify peers — it does NOT re-anchor as owner. Null on
  // legacy server-anchored vaults. (Reverts the M4 "adopt this device" hack.)
  vault_trust_anchor_pubkey?: string | null;
};

export type SnapshotShopProfile = {
  vault_id: string;
  owner_name: string | null;
  shop_name: string;
  created_at: number;
  updated_at: number;
};

export type SnapshotUser = {
  id: string;
  phone_e164: string | null;
  display_name: string;
  is_local_self: 0 | 1;
  google_sub: string | null;
  account_id: string | null;
  created_at: number;
  updated_at: number;
  archived_at: number | null;
};

export type SnapshotRelationship = {
  id: string;
  vault_id: string;
  user_a_id: string;
  user_b_id: string;
  context: "peer";
  created_at: number;
  updated_at: number;
  archived_at: number | null;
  group_id?: string | null;
  group_ids?: string[];
  group_field_hlcs?: FieldHLCMap;
};

export type SnapshotEntry = {
  bill_balance?: boolean;
  receipt_method?: import("./receipt-method").ReceiptMethod;
  receipt_method_hlc?: HLC;
  transfer_id?: string;
  hawala_id?: string;
  transfer_side?: "from" | "to";
  id: string;
  vault_id: string;
  relationship_id: string;
  type: "debt" | "payment";
  amount_afn: number;
  note: string | null;
  currency?: string;
  original_currency?: string;
  amount_hlc?: HLC;
  created_at: number;
  recorded_at_ms?: number;
  occurred_at_hlc?: HLC;
  updated_at: number;
  deleted_at: number | null;
  proposed_by_user_id: string | null;
  current_event_id: string | null;
  is_deleted: 0 | 1;
  is_settled: 0 | 1;
  accepted_at: number | null;
  disputed_at: number | null;
  disputed_reason: string | null;
  settled_at: number | null;
};

// ---------- errors ----------

export class RestoreSessionExpiredError extends Error {
  constructor() {
    super("restore_session_expired");
    this.name = "RestoreSessionExpiredError";
  }
}

export class RestoreTimeoutError extends Error {
  constructor() {
    super("restore_timeout");
    this.name = "RestoreTimeoutError";
  }
}

// ---------- network: snapshot fetch ----------

// A malformed success must never become a cache miss. Validate before the
// writer lock and before any membership, cursor or recovery state changes.
function checkedSnapshot(value: unknown, vault: string): Snapshot {
  const s = value as Snapshot;
  const natural = (n: number) => Number.isSafeInteger(n) && n >= 0;
  const id = (n: string) => typeof n === "string" && n.length > 0;
  const flag = (n: number) => n === 0 || n === 1;
  const rowIds = (list: { id: string }[]) => new Set(list.map((row) => row.id));
  const clock = (h: Snapshot["hlc_last"]) =>
    !!h && natural(h.pms) && natural(h.l) && typeof h.did === "string";
  const rows = <T,>(list: T[], valid: (row: T) => boolean) =>
    Array.isArray(list) && list.every((row) => !!row && valid(row));
  if (
    !s || s.vault_id !== vault || s.vault?.id !== vault ||
    !natural(s.snapshot_server_seq) || !natural(s.generated_at_ms) || !clock(s.hlc_last) ||
    typeof s.vault.name !== "string" || !id(s.vault.currency) || !flag(s.vault.is_default) ||
    !natural(s.vault.created_at) || !natural(s.vault.updated_at) ||
    (s.shop_profile != null && (s.shop_profile.vault_id !== vault ||
      typeof s.shop_profile.shop_name !== "string" || !natural(s.shop_profile.created_at) ||
      !natural(s.shop_profile.updated_at))) ||
    !rows(s.users, (u) => id(u.id) && typeof u.display_name === "string" && flag(u.is_local_self) &&
      natural(u.created_at) && natural(u.updated_at)) ||
    !rows(s.relationships, (r) => id(r.id) && r.vault_id === vault && id(r.user_b_id) && r.context === "peer" &&
      natural(r.created_at) && natural(r.updated_at)) ||
    !rows(s.entries, (e) => id(e.id) && e.vault_id === vault && id(e.relationship_id) &&
      (e.type === "debt" || e.type === "payment") && Number.isFinite(e.amount_afn) &&
      natural(e.created_at) && natural(e.updated_at) && flag(e.is_deleted) && flag(e.is_settled)) ||
    (s.customer_groups != null && !rows(s.customer_groups, (g) => id(g.id) && g.vault_id === vault))
  ) throw new Error("invalid_snapshot");
  const users = rowIds(s.users);
  const relationships = rowIds(s.relationships);
  if (users.size !== s.users.length || relationships.size !== s.relationships.length ||
      rowIds(s.entries).size !== s.entries.length ||
      s.relationships.some((r) => !users.has(r.user_b_id)) ||
      s.entries.some((e) => !relationships.has(e.relationship_id)))
    throw new Error("invalid_snapshot_projection");
  for (const policies of [s.credit_limits, s.credit_alerts, s.credit_limit_notifications]) {
    if (policies != null && !Array.isArray(policies)) throw new Error("invalid_snapshot_policies");
  }
  const envelope = (event: LedgerEvent) => id(event.event_id) && id(event.event_type) &&
    id(event.device_id) && clock(event.hlc) && event.payload !== undefined &&
    (event.vault_id == null || event.vault_id === vault);
  for (const list of [s.membership_events, s.settlement_events, s.enabled_currency_events,
    s.bill_link_events, s.person_currency_events, s.person_note_events, s.customer_number_events, s.tally_note_events]) {
    if (list != null && !rows(list, envelope)) throw new Error("invalid_snapshot_history");
  }
  let previous = s.snapshot_server_seq;
  if (!rows(s.events, (event) => {
    const seq = (event as unknown as PulledWireEvent).server_seq;
    if (!envelope(event) || seq == null || !natural(seq) || seq <= previous) return false;
    previous = seq;
    return true;
  })) throw new Error("invalid_snapshot_tail");
  return s;
}

// A caller that will pull the full event stream can also treat a transient
// snapshot download failure as a cache miss. Never mask access refusals.
export async function fetchSnapshot(args: {
  defaultVaultId: string;
  session?: SessionSnapshot;
  fallbackToEvents?: boolean;
}): Promise<Snapshot | null> {
  const jwt = args.session ? args.session.jwt : await getSessionJWT();
  if (!jwt) throw new RestoreSessionExpiredError();

  const baseUrl = await getBackendUrl();
  const url = `${baseUrl}/v1/sync/snapshot?vault_id=${encodeURIComponent(args.defaultVaultId)}`;
  const currencyHeaders = await currencyRequestHeaders(await getDb(), args.defaultVaultId);

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The deadline includes reading the response body. Headers can arrive while
  // a broken connection leaves JSON unfinished; invite acceptance must still
  // reach its durable retry path. Race as well as abort so a native body reader
  // that delays its abort rejection cannot leave the caller waiting forever.
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new RestoreTimeoutError());
    }, SNAPSHOT_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      (async () => {
        const res = await fetch(url, {
          method: "GET",
          headers: {
            ...currencyHeaders,
            Authorization: `Bearer ${jwt}`,
            // Gzip both directions — Phase 3 transport contract.
            "Accept-Encoding": "gzip",
          },
          signal: controller.signal,
        });
        if (res.status === 404) return null;
        if (res.status === 401) throw new RestoreSessionExpiredError();
        if (args.fallbackToEvents && res.status >= 500 && res.status < 600) return null;
        if (!res.ok) throw new Error(`restore_fetch_failed:${res.status}`);
        return checkedSnapshot(await res.json(), args.defaultVaultId);
      })(),
      timeout,
    ]);
  } catch (err) {
    if (
      args.fallbackToEvents &&
      (err instanceof RestoreTimeoutError ||
        err instanceof TypeError ||
        (err instanceof Error && err.name === "AbortError"))
    )
      return null;
    if (err instanceof Error && err.name === "AbortError") {
      throw new RestoreTimeoutError();
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- restore: snapshot + tail-of-events ----------

// Seed the base in one transaction, then durably ingest and apply the tail.
//
// Why the snapshot rows go in as direct INSERTs (not as synthetic events):
//
// The snapshot already represents the projection state at server_seq =
// snapshot_server_seq. Re-emitting every snapshot row as a synthetic event
// would (a) double the work of every projection rebuild forever and (b) need
// fake HLCs that we'd have to invent — those would conflict with the real
// events that ALREADY exist in the snapshot's vault history on the backend
// (the snapshot was generated by replaying them; they're still in the events
// table). On the next sync pull this device would receive every real event
// and project them on top of fake-synthetic projections of the same rows —
// undefined behavior territory. The clean model: snapshot = seed projection
// state; subsequent events ride on top.
//
// What MUST be set up before the tail events apply:
//   - app_meta.hlc_last seeded to snapshot.hlc_last so the first received
//     event's tickReceive() doesn't try to merge against a null frontier
//     and produce a clock anomaly.
// The seed, durable tail and projection commit separately. Never publish the
// seed as a usable ledger while the latter two are still outstanding.
type RestoreOptions = {
  setActiveDefault?: boolean;
  waitForPull?: boolean;
  localSelfId?: string | null;
  session?: SessionSnapshot;
};
type RestoreResult = { ok: boolean; ingested_events: number; snapshot_server_seq: number };

async function clearCreditAlertRestoreLatches(db: SQLiteTx): Promise<void> {
  await db.runAsync("DELETE FROM app_meta WHERE key LIKE 'credit_alert_latch:v1:%'");
}

export async function restoreFromSnapshot(
  snapshot: Snapshot,
  // M5: multi-vault recovery restores N vaults in a loop. `setActiveDefault`
  // (default true for the single-vault callers) controls whether this restore
  // claims active_vault_id/default_vault_id — the multi-vault driver passes
  // false per vault and picks ONE active/default after the loop (the snapshot's
  // is_default is server-hard-coded to 1 for every vault, so a naive loop would
  // make the last-restored vault active + mark them all default).
  opts: RestoreOptions = {},
): Promise<RestoreResult> {
  // Fetch happens outside this function. Serialize the local seed, tail/cursor
  // ingestion and sweep with account changes so a late A snapshot cannot land
  // in B's freshly installed local state. There is no network/session helper
  // in this callback.
  if (opts.session) {
    const { session, ...localOpts } = opts;
    return applyForCurrentSession(session, () => restoreFromSnapshot(snapshot, localOpts));
  }
  const { applyEventMutex } = await import("./projection");
  const endObservationPause = beginCreditAlertRestore();
  try {
    // Serialize the complete seed, including the populated-book check. A sweep
    // starting a nested transaction on the shared handle can roll back ours.
    const alreadyPopulated = await applyEventMutex.runExclusive(() => seedSnapshot(snapshot, opts));
    const result = await restoreFromSnapshotInner(snapshot, opts, alreadyPopulated);
    if (!alreadyPopulated && snapshot.rial?.from) {
      const { emitLedgerApplied } = await import("./ledger-events");
      emitLedgerApplied(snapshot.vault.id, "remote", "rial_toman_switched");
      const { notifyTransactions } = await import("./transaction-sync");
      notifyTransactions(snapshot.vault.id, "refresh");
    }
    return result;
  } catch (error) {
    const change = snapshot.rial;
    if (change?.from && error instanceof Error && error.message === "rial_local_work_pending") {
      const v = snapshot.vault.id;
      // The seed has rolled back. Record the reason separately so the
      // original book stays readable and the warning survives a restart.
      await applyEventMutex.runExclusive(async () => {
        const db = await getDb();
        if (Number(await getAppMetaInTx(db, "rial_version:" + v) ?? 0) < change.version)
          await setAppMetaInTx(db, "rial_hold:" + v, change.version + ":" + change.from);
      });
      const { emitLedgerApplied } = await import("./ledger-events");
      emitLedgerApplied(v, "remote", "rial_hold");
    }
    throw error;
  } finally {
    try {
      await applyEventMutex.runExclusive(async () => clearCreditAlertRestoreLatches(await getDb()));
    } finally {
      endObservationPause();
    }
  }
}

async function seedSnapshot(snapshot: Snapshot, opts: RestoreOptions): Promise<boolean> {
  const db = await getDb();
  await assertLegacyCurrencyMatches(db, snapshot.vault.id, snapshot.vault.legacy_currency);
  const restoreKey = `vault_restore:${snapshot.vault.id}`;

  // Snapshot rows carry NO per-field HLCs (the backend projection tracks
  // hlcAmount/hlcNote/… but marks them json:"-", so they never reach the wire).
  // A snapshot-seeded row left with field_hlcs=NULL collapses to an empty map →
  // every field floor is FIELD_HLC_INIT (below every real HLC) → ANY
  // post-snapshot amend, even one OLDER than the value baked into the snapshot,
  // wins LWW and corrupts the restored figure. We seed a CONSERVATIVE floor at
  // the row's updated_at as a partial mitigation.
  //
  // CAVEAT (this is a mitigation, NOT exact — see backlog): updated_at is a
  // single per-row timestamp, not the per-field winner HLC. For a never-amended
  // entry it is the backdated occurred_at (below the true create HLC); for an
  // amended entry it is the latest-writing event's HLC across ANY field (above
  // an individual field whose own winner is older). So the floor can be slightly
  // low (a narrow stale-amend window survives) or slightly high (a legitimately-
  // newer out-of-order amend for one field is skipped). BOTH require a
  // cross-device, out-of-order amend whose HLC lands in that gap — impossible
  // for a solo single-device user (monotonic HLC, in-order tail), and strictly
  // better than the pre-fix NULL (where every stale amend corrupted). The exact
  // fix is to serialize the four per-field HLCs in the snapshot wire and seed
  // them verbatim — deferred (backend change). l/did are zeroed.
  const floorFieldHLCs = (fields: string[], updatedAtMs: number): string => {
    const floor: HLC = { pms: updatedAtMs, l: 0, did: "" };
    const map: FieldHLCMap = {};
    for (const f of fields) map[f] = floor;
    return serializeFieldHLCs(map);
  };

  // The self user is never event-sourced, so the server stores every relationship
  // with user_a_id="" and every entry with proposed_by_user_id="" — both FK
  // columns that point at users(id). We remap those empty refs to the local self
  // (user_a is the self by construction in this data model) so the inserts don't
  // violate the foreign key (which would silently drop the contact/entry). Prefer
  // the id the caller resolved; else look up an existing self row.
  let localSelfId: string | null = opts.localSelfId ?? null;
  if (!localSelfId) {
    const selfRow = await db.getFirstAsync<{ id: string }>(
      "SELECT id FROM users WHERE is_local_self = 1 LIMIT 1",
    );
    localSelfId = selfRow?.id ?? null;
  }
  // If we still have no self id AND there are relationships to remap, fail loudly
  // rather than inserting user_a_id=NULL (a cryptic FK/NOT NULL rollback of the
  // whole vault). Unreachable via recoverAllVaults (it mints the self first); this
  // guards a future direct caller that forgets to.
  if (!localSelfId && snapshot.relationships.length > 0) {
    throw new Error("restoreFromSnapshot: no local-self row to remap relationship user_a_id");
  }

  // M5: PIN THE ORIGINAL ANCHOR. The INSERT OR REPLACE below would otherwise
  // drop vault_trust_anchor_pubkey to NULL. A recovered device verifies peers
  // against the OWNER's anchor and binds as a NEW DEVICE of the member account
  // (server-witnessed vault_device_added) — it MUST NOT re-anchor as owner.
  // (This reverts the M4 "adopt THIS device as anchor on fresh restore" hack,
  // which diverged the anchor from the original chain — peers verify against a
  // different anchor → handshake fails — and misfired runGenesisBackfill into
  // emitting a second genesis.) Source the anchor from the snapshot (the
  // server's recorded owner key); else preserve an existing local anchor
  // (in-place restore over our own vault). Null only for a legacy
  // server-anchored vault — the mesh dispatch gate excludes it (fail-safe;
  // server sync still works), and witnessed device-bind handles membership.
  let anchorToWrite: string | null = snapshot.vault.vault_trust_anchor_pubkey ?? null;
  if (!anchorToWrite) {
    const existing = await db.getFirstAsync<{ vault_trust_anchor_pubkey: string | null }>(
      `SELECT vault_trust_anchor_pubkey FROM vaults WHERE id = ?`,
      snapshot.vault.id,
    );
    anchorToWrite = existing?.vault_trust_anchor_pubkey ?? null;
  }

  // B9 GUARD (recovery revert): recoverAllVaults re-runs restore on EVERY sign-in
  // and from Settings > Restore — including on a device that already holds this
  // vault's full, current projection. The snapshot is cron/threshold-built and can
  // be hours / thousands of events stale, so blindly INSERT-OR-REPLACE-ing the
  // snapshot rows REVERTS the live projection to that stale point and silently
  // drops every post-snapshot entry: those events already exist in event_log by
  // event_id, so the tail ingest below no-ops them (INSERT OR IGNORE) and never
  // re-applies them over the seed. So we only seed the projection when this device
  // has NO applied history for the vault (a genuine fresh recovery). When it is
  // already populated we leave the live projection untouched and let the tail pull
  // + sweep carry any genuinely-new events (the normal incremental path). This
  // also sidesteps the vaults INSERT OR REPLACE that ON DELETE CASCADE-wipes
  // vault_settings on an existing vault.
  const populatedRow = await db.getFirstAsync<{ n: number }>(
    `SELECT 1 AS n FROM event_log WHERE vault_id = ? AND applied_at IS NOT NULL LIMIT 1`,
    snapshot.vault.id,
  );
  let alreadyPopulated = populatedRow != null;

  await db.withTransactionAsync(async () => {
    // Only an advancing, committed switch supersedes a populated projection.
    // A repeat restore must not replace newer local work at the same version.
    const switching = await beginRialSeed(db, snapshot);
    if (switching) alreadyPopulated = false;
    else if (snapshot.rial) alreadyPopulated = true;
    // A restored projection establishes a quiet notification baseline. Durable
    // latches from this installation's earlier ledger cannot replay crossings.
    await clearCreditAlertRestoreLatches(db);
    const v = snapshot.vault;

    if (alreadyPopulated) {
      // Live projection is authoritative and current — do NOT overwrite it with a
      // possibly-stale snapshot. Only pin the trust anchor if this device somehow
      // lacks one (never regress an existing anchor, never touch vault_settings /
      // registered_with_server_at / the ledger rows).
      await db.runAsync(
        `UPDATE vaults SET vault_trust_anchor_pubkey = ?
           WHERE id = ? AND vault_trust_anchor_pubkey IS NULL`,
        anchorToWrite,
        v.id,
      );
    } else {
      await setAppMetaInTx(db, restoreKey, "downloading");
      // 1. Seed the vault row. INSERT OR REPLACE so a previous half-restore
      //    or an offline-minted local vault on the same id gets overwritten.
      await db.runAsync(
        `INSERT OR REPLACE INTO vaults
         (id, name, currency, legacy_currency, default_entry_currency, created_at, updated_at, archived_at,
          is_default, account_id, registered_with_server_at,
          vault_epoch, hlc_logical, hlc_wall_ms, vault_trust_anchor_pubkey)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 0, 0, 0, ?)
       ${switching ? `ON CONFLICT(id) DO UPDATE SET currency=excluded.currency,
         default_entry_currency=excluded.default_entry_currency,
         vault_trust_anchor_pubkey=excluded.vault_trust_anchor_pubkey,
         registered_with_server_at=excluded.registered_with_server_at` : ""}`,
        v.id,
        v.name,
        v.currency,
        v.legacy_currency ?? v.currency,
        v.default_entry_currency ?? v.currency,
        v.created_at,
        v.updated_at,
        v.is_default,
        v.account_id,
        // Restored snapshots are by definition server-known.
        snapshot.generated_at_ms,
        anchorToWrite,
      );

      // 2. Seed users (the CONTACTS). The snapshot NEVER carries an is_local_self=1
      //    row — the self user is not event-sourced and the backend projection sets
      //    is_local_self=false for every user — so the local self is minted
      //    separately by recovery (lib/recovery.ts ensureLocalSelfForRestore) and the
      //    empty user_a_id below is remapped to it.
      for (const u of snapshot.users) {
        await db.runAsync(
          `INSERT OR REPLACE INTO users (
           id, phone_e164, display_name, is_local_self,
           google_sub, account_id,
           created_at, updated_at, archived_at, field_hlcs
         ) VALUES (?, ?, ?, ?,  ?, ?,  ?, ?, ?, ?)
         ${switching ? `ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name,
           phone_e164=excluded.phone_e164, updated_at=excluded.updated_at, archived_at=excluded.archived_at,
           field_hlcs=excluded.field_hlcs` : ""}`,
          u.id,
          u.phone_e164,
          u.display_name,
          u.is_local_self,
          u.google_sub,
          u.account_id,
          u.created_at,
          u.updated_at,
          u.archived_at,
          floorFieldHLCs(["display_name", "phone_e164"], u.updated_at),
        );
      }

      // 3. Seed shop_profile (one row per vault per migration 007).
      if (snapshot.shop_profile) {
        const sp = snapshot.shop_profile;
        await db.runAsync(
          `INSERT OR REPLACE INTO shop_profile
           (vault_id, owner_name, shop_name, created_at, updated_at, field_hlcs)
         VALUES (?, ?, ?, ?, ?, ?)`,
          sp.vault_id,
          sp.owner_name,
          sp.shop_name,
          sp.created_at,
          sp.updated_at,
          // The floor its three sibling seeds all get, and that this one was
          // missed by. Without it the row lands with field_hlcs NULL, every
          // field floors to FIELD_HLC_INIT, and the NEXT shop_profile_updated
          // to arrive wins the per-field comparison even when it is older than
          // what we just restored — overwriting the shop name with a stale one.
          floorFieldHLCs(["shop_name", "owner_name"], sp.updated_at),
        );
      }

      // 4. Seed relationships. user_a is the self by construction; the server
      //    stores it empty (the self id never round-trips), so remap "" → the local
      //    self id to satisfy the NOT NULL REFERENCES users(id) FK. Without this the
      //    insert throws under foreign_keys=ON and the contact is dropped.
      // Exact group registers survive recovery, including archived groups and
      // their dormant assignments. Older snapshots omit these additive fields.
      await seedSnapshotCustomerGroups(db, snapshot.vault.id, snapshot.customer_groups);
      for (const r of snapshot.relationships) {
        await db.runAsync(
          `INSERT OR REPLACE INTO relationships (
           id, user_a_id, user_b_id, context, vault_id,
           created_at, updated_at, archived_at, field_hlcs, group_id, group_ids
         ) VALUES (?, ?, ?, ?, ?,  ?, ?, ?, ?, ?, ?)
         ${switching ? `ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at,
           archived_at=excluded.archived_at, group_id=excluded.group_id, group_ids=excluded.group_ids,
           field_hlcs=excluded.field_hlcs` : ""}`,
          r.id,
          r.user_a_id || localSelfId,
          r.user_b_id,
          r.context,
          r.vault_id,
          r.created_at,
          r.updated_at,
          r.archived_at,
          // archived_at is an HLC-guarded LWW register (migration 027).
          // Without this floor a stale concurrent archive/unarchive in the
          // post-snapshot tail would re-apply on the restored device while
          // the server's sorted fold (and every non-restored device's
          // sidecar) ignores it. Same conservative updated_at floor as the
          // users/entries seeds — the Go projection sets the relationship's
          // updated_at from the winning archive/unarchive event's hlc.pms.
          restoredRelationshipFieldHLCs(
            floorFieldHLCs(["archived_at"], r.updated_at),
            r.group_field_hlcs,
          ),
          r.group_id ?? null,
          restoredRelationshipGroupIds(r),
        );
      }

      // 5. Seed entries.
      for (const e of snapshot.entries) {
        await db.runAsync(
          `INSERT OR REPLACE INTO entries (
           id, vault_id, relationship_id, type, amount_afn, note, currency,
           created_at, updated_at, deleted_at, proposed_by_user_id,
           current_event_id, is_deleted, is_settled,
           accepted_at, disputed_at, disputed_reason, settled_at, field_hlcs
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,  ?, ?, ?,  ?, ?, ?, ?, ?)`,
          e.id,
          e.vault_id,
          e.relationship_id,
          e.type,
          e.amount_afn,
          e.note,
          e.currency ?? snapshot.vault.legacy_currency ?? snapshot.vault.currency,
          e.created_at,
          e.updated_at,
          e.deleted_at,
          // The server stores the proposer as "" (FK to users(id), nullable). Map
          // "" → NULL, matching the pull-path entry applier (projection/entries.ts),
          // so the FK holds; readers coalesce a null proposer to the local self.
          e.proposed_by_user_id || null,
          e.current_event_id,
          e.is_deleted,
          e.is_settled,
          e.accepted_at,
          e.disputed_at,
          e.disputed_reason,
          e.settled_at,
          restoredEntryDateHLCs(
            floorFieldHLCs(["amount_afn", "note", "type", "occurred_at_ms"], e.updated_at),
            e,
          ),
        );
        if (e.receipt_method && !e.transfer_id && !e.hawala_id) {
          await db.runAsync(
            "UPDATE entries SET receipt_method=? WHERE id=? AND vault_id=?",
            e.receipt_method,
            e.id,
            e.vault_id,
          );
        }
        if (e.transfer_id) {
          await db.runAsync(
            "UPDATE entries SET transfer_id=?,transfer_side=? WHERE id=? AND vault_id=?",
            e.transfer_id,
            e.transfer_side ?? null,
            e.id,
            e.vault_id,
          );
        }
        if (e.hawala_id) {
          await db.runAsync(
            "UPDATE entries SET hawala_id=? WHERE id=? AND vault_id=?",
            e.hawala_id,
            e.id,
            e.vault_id,
          );
        }
        if (e.original_currency) {
          if (!isValidCurrencyCode(e.original_currency))
            throw new Error("Invalid original entry currency");
          await db.runAsync(
            "UPDATE entries SET original_currency=? WHERE id=? AND vault_id=?",
            e.original_currency,
            e.id,
            e.vault_id,
          );
        }
      }
      if (switching) await finishRialSeed(db, snapshot);
    } // end else — snapshot projection seed (fresh recovery only; see B9 guard)

    // Policies are read live by the snapshot endpoint, independent of snapshot
    // age. Refresh existing-device restores too, preserving unpublished local
    // intent and newer cached saves. Older servers omit this additive field.
    if (snapshot.credit_limits != null)
      await cacheCreditPolicies(
        db,
        snapshot.vault.id,
        snapshot.credit_limits,
        snapshot.generated_at_ms,
      );
    if (snapshot.credit_alerts != null) {
      const { cacheCreditAlerts } = await import("./credit-alert-cache");
      await cacheCreditAlerts(
        db,
        snapshot.vault.id,
        snapshot.credit_alerts,
        snapshot.generated_at_ms,
      );
    }
    if (snapshot.credit_limit_notifications != null) {
      const { cacheCreditLimitNotifications } = await import("./credit-limit-notification-cache");
      await cacheCreditLimitNotifications(
        db,
        snapshot.vault.id,
        snapshot.credit_limit_notifications,
        snapshot.generated_at_ms,
      );
    }

    // 6. Re-arm this vault's locally-authored, not-yet-server-acked events.
    //    Local events are stamped applied_at at append time, and the snapshot
    //    seed above just overwrote their projection effects with server-side
    //    values (an offline edit's tally, an offline archive's archived_at).
    //    The sweep only retries applied_at IS NULL rows, so without this
    //    reset those effects would silently vanish from THIS device forever —
    //    while the rows still sit in the push outbox and reach the server,
    //    i.e. permanent local/server divergence. Resetting applied_at (and
    //    any stale quarantine_reason) makes the post-restore sweepVaultNow
    //    below replay them in HLC order on top of the snapshot base; the
    //    snapshot's field-HLC floors sit at updated_at, below these events'
    //    HLCs, so LWW re-accepts them. Server-acked rows are already
    //    represented in the snapshot; rejected rows are server-refused and
    //    must NOT resurrect over server truth — both stay untouched.
    if (!alreadyPopulated) await db.runAsync(
      `UPDATE event_log
          SET applied_at = NULL, quarantine_reason = NULL
        WHERE vault_id = ?
          AND origin = 'local'
          AND server_acked_at IS NULL
          AND rejected_at IS NULL`,
      v.id,
    );

    // The seed overwrote edits and deletions in the tail from any device.
    // Duplicate inserts cannot replay them. Keep membership proofs applied
    // because the seed leaves the membership and device registers intact.
    if (!alreadyPopulated && snapshot.rial && snapshot.events.length) {
      await db.runAsync(
        `UPDATE event_log SET applied_at=NULL,quarantine_reason=NULL
          WHERE vault_id=? AND rejected_at IS NULL AND tombstone_reason IS NULL
          AND event_type NOT GLOB 'vault_member*' AND event_type NOT GLOB 'vault_device*'
          AND event_id IN (SELECT value FROM json_each(?))`,
        v.id, JSON.stringify(snapshot.events.map(event => event.event_id)),
      );
    }

    // 7. Seed app_meta. hlc_last is per-device
    //    global, so the MAX across restored vaults is what we want — merge
    //    rather than clobber so a later (smaller-frontier) vault doesn't
    //    regress it.
    const prevHlcRaw = await getAppMetaInTx(db, "hlc_last");
    const prevHlc = prevHlcRaw ? deserializeHLC(prevHlcRaw) : null;
    const mergedHlc =
      prevHlc && compareHLC(prevHlc, snapshot.hlc_last) >= 0 ? prevHlc : snapshot.hlc_last;
    await setAppMetaInTx(db, "hlc_last", serializeHLC(mergedHlc));
  });

  if (!alreadyPopulated && snapshot.rial) {
    const { applyVaultCurrency } = await import("./currency");
    await applyVaultCurrency(snapshot.vault.id, true);
  }
  return alreadyPopulated;
}

// Ingestion and replay acquire their own locks. Do not nest them in the seed.
async function restoreFromSnapshotInner(
  snapshot: Snapshot,
  opts: RestoreOptions,
  alreadyPopulated: boolean,
): Promise<RestoreResult> {
  const db = await getDb();
  const setActiveDefault = opts.setActiveDefault ?? true;
  const restoreKey = `vault_restore:${snapshot.vault.id}`;
  // 8. DURABLY INGEST the membership chain + the post-snapshot event tail, then
  //    apply them via one sweep pass. This is the restore-side half of the
  //    fundamental data-loss fix: events go in as durable event_log rows
  //    (applied_at=NULL) via the SAME ingest path as server-pull, so a tail
  //    event that can't apply yet (its person/relationship is itself in the
  //    tail, or the membership chain hasn't healed) is QUARANTINED and retried
  //    by the sweep — NOT swallowed by a try/catch while the cursor below
  //    advances past it forever (the old applyEvent-direct loop's silent-loss
  //    bug, which is exactly how "the latest tallies didn't come back").
  //
  //    Membership first (genesis + member/device adds) so a RECOVERED device's
  //    proof bundle is complete and the role-gate can authenticate the tail's
  //    signed entries during the sweep; both are idempotent by event_id and HLC
  //    drives merge order, so the split is safe even if they overlap.
  //
  //    Wire shape note: snapshot.{events,membership_events} arrive in the
  //    backend PulledEvent JSON shape (account_id / schema_version / nullable
  //    target_id), NOT the LedgerEvent shape — mapPulledWireToEvent normalizes
  //    them exactly as the pull path does (the old loop passed them raw to
  //    applyEvent, silently dropping actor_account_id / payload_schema).
  const now = Date.now();
  const membershipEvents = (snapshot.membership_events ?? []).map((ev) =>
    mapPulledWireToEvent(ev as unknown as PulledWireEvent, snapshot.vault.id),
  );
  // Settlement chapter markers ride along cursor-independently (same
  // idempotent-by-event_id overlap rules as the membership chain).
  const settlementEvents = (snapshot.settlement_events ?? []).map((ev) =>
    mapPulledWireToEvent(ev as unknown as PulledWireEvent, snapshot.vault.id),
  );
  // Keep signed history unchanged on the server. The projected settings
  // already include every pre-switch event. Only apply newer settings.
  const afterSeed = (e: LedgerEvent) => !snapshot.rial ||
    ((e as unknown as PulledWireEvent).server_seq ?? 0) >
      (alreadyPopulated ? snapshot.rial.version : snapshot.snapshot_server_seq);
  const enabledCurrencyEvents = (snapshot.enabled_currency_events ?? []).filter(afterSeed)
    .map((ev) => mapPulledWireToEvent(ev as unknown as PulledWireEvent, snapshot.vault.id))
    .filter(
      (ev) => ev.event_type === "vault_setting_set" && ev.payload?.key === "enabled_currencies",
    );
  const billSettingKeys = new Set([
    "share_bill_links",
    "bill_language",
    "bill_message_en",
    "bill_message_fa",
    "bill_message_ps",
  ]);
  const billSettingEvents = (snapshot.bill_link_events ?? [])
    .map((ev) => mapPulledWireToEvent(ev as unknown as PulledWireEvent, snapshot.vault.id))
    .filter((ev) => {
      if (ev.event_type !== "vault_setting_set") return false;
      const key = ev.payload?.key;
      return (
        billSettingKeys.has(key) ||
        (typeof key === "string" &&
          /^bill_language:[A-Za-z0-9_-]{1,64}$/.test(key) &&
          ["en", "fa", "ps", "ask", "default"].includes(ev.payload.value))
      );
    });
  const personCurrencyEvents = (snapshot.person_currency_events ?? []).filter(afterSeed)
    .map((ev) => mapPulledWireToEvent(ev as unknown as PulledWireEvent, snapshot.vault.id))
    .filter((ev) => ev.event_type === "person_default_currency_set");
  const personNoteEvents = (snapshot.person_note_events ?? [])
    .map((ev) => mapPulledWireToEvent(ev as unknown as PulledWireEvent, snapshot.vault.id))
    .filter((ev) => ev.event_type === "person_note_set");
  const tallyNoteEvents = (snapshot.tally_note_events ?? [])
    .map((ev) => mapPulledWireToEvent(ev as unknown as PulledWireEvent, snapshot.vault.id))
    .filter((ev) => ev.event_type === "tally_note_added" || ev.event_type === "tally_note_removed");
  const tailEvents = snapshot.events.map((ev) =>
    mapPulledWireToEvent(ev as unknown as PulledWireEvent, snapshot.vault.id),
  );
  await ingestPulledEvents(membershipEvents, now);
  await ingestPulledEvents(enabledCurrencyEvents, now);
  await ingestPulledEvents(billSettingEvents, now);
  await ingestPulledEvents(personCurrencyEvents, now);
  await ingestPulledEvents(personNoteEvents, now);
  if (snapshot.customer_number_events?.length) {
    const numbers = snapshot.customer_number_events.map((ev) =>
      mapPulledWireToEvent(ev as unknown as PulledWireEvent, snapshot.vault.id));
    await ingestPulledEvents(numbers, now, "customer_numbers");
  }
  await ingestPulledEvents(tallyNoteEvents, now);
  await ingestPulledEvents(settlementEvents, now);
  const ingestedEvents = await ingestPulledEvents(tailEvents, now);

  // 9. Seed the pull cursor to snapshot_server_seq. Without this, the
  //    very next sync tick starts pulling from after_server_seq=0 and
  //    replays every event already represented in the snapshot — wasted
  //    bandwidth + projection applier work on every fresh restore.
  //    Note: the tail events the server already shipped have server_seq
  //    > snapshot_server_seq, so they're NOT covered by this cursor;
  //    they're already durable in the event log above. The next
  //    pull starts strictly after the highest tail event by reading
  //    the cursor we set here OR by walking forward to the last tail
  //    event's server_seq, whichever is higher.
  //    Only on a FRESH recovery. On an already-populated device the local cursor
  //    already reflects what this device has pulled; overwriting it with
  //    snapshot_server_seq would either regress a fully-synced device (needless
  //    re-pull) or — worse — skip the gap a partially-synced device still needs
  //    (setLastPulledServerSeq is not monotonic). Leave it; the normal pull
  //    continues from where the device actually is.
  if (!alreadyPopulated) {
    let cursor = snapshot.snapshot_server_seq;
    for (const ev of snapshot.events) {
      const seqRaw = (ev as unknown as { server_seq?: number }).server_seq;
      if (typeof seqRaw === "number" && seqRaw > cursor) {
        cursor = seqRaw;
      }
    }
    await setLastPulledServerSeq(snapshot.vault.id, cursor);
  }

  // Multi-book recovery retries in the following pull. A standalone restore
  // has no such second chance, so make one more local attempt here.
  let pending = true;
  for (let attempt = 0; pending && attempt < (opts.waitForPull ? 1 : 2); attempt++) {
    try {
      pending = (await sweepVaultNow(snapshot.vault.id)).pendingApply;
    } catch (err) {
      console.warn("[restore] post-restore sweep failed", snapshot.vault.id.slice(0, 8), err);
    }
  }
  if (!opts.waitForPull) {
    if (!alreadyPopulated) {
      if (pending) await setAppMetaInTx(db, restoreKey, "applying");
      else await db.runAsync("DELETE FROM app_meta WHERE key=?", restoreKey);
    }
    if (setActiveDefault && !pending) {
      const { applyEventMutex } = await import("./projection");
      await applyEventMutex.runExclusive(() =>
        db.withTransactionAsync(async () => {
          await setAppMetaInTx(db, ACTIVE_VAULT_META_KEY, snapshot.vault.id);
          await setAppMetaInTx(db, "default_vault_id", snapshot.vault.id);
        }),
      );
      setActiveVaultIdCache(snapshot.vault.id);
    }
  }

  return {
    ok: !pending,
    ingested_events: ingestedEvents,
    snapshot_server_seq: snapshot.snapshot_server_seq,
  };
}
