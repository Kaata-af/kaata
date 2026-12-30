// apps/mobile/lib/diagnostics-report.ts
//
// Assembles a single plain-text "App health" report the user can copy and send
// us — replacing the old "screenshot the diagnostics screen" flow. Shared by the
// Account screen's App-health Copy button and the /diagnostics screen.
//
// It includes BOTH the JS-bundle version (app.json, via expo-constants) AND the
// NATIVE version (the actual installed APK, via expo-application). If those two
// diverge it means the build shipped a stale JS bundle or a stale native binary
// — the exact failure mode that recently made fixes "do nothing" — so surfacing
// both turns an invisible problem into a one-line giveaway in the report.
//
// Every section is best-effort: a failure in one (e.g. the native memory module
// on a platform that lacks it) degrades to a "—" line and never throws, so the
// Copy button always produces something useful.

import * as Application from "expo-application";
import Constants from "expo-constants";
import { Platform } from "react-native";

import { MESH_PARKED } from "../constants/env";
import { getBackendUrl } from "./api";
import { applyForUnchangedLocalSession, captureCurrentSession, isSignedIn } from "./auth";
import { balanceCheckReport } from "./balance-check-trace";
import { getAppMeta } from "./db";
import { getActiveVaultIdSyncMaybe, getDb } from "./db-tx";
import { getCalendarPref, getEffectiveCalendar } from "./calendar";
import { getLocale } from "./i18n";
import { getSyncIndicator } from "./sync/cursor";
import { getLastSyncError } from "./sync/last-error";
import { getLastPersonSaveError } from "./person-save-error";
import { WAITING_EVENT_SQL } from "./projection/waiting";
import { isTabVaultRevoked } from "./tabs/binding-access";

function mb(kb: number | null | undefined): string {
  if (kb == null) return "—";
  return (kb / 1024).toFixed(1) + "MB";
}

function fmtTime(ms: number): string {
  try {
    const d = new Date(ms);
    const p = (n: number) => n.toString().padStart(2, "0");
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  } catch {
    return String(ms);
  }
}

// The JS-bundle (app.json) version + build, as embedded by Metro.
//
// The build number MUST be read per-platform. Android's `versionCode` and iOS's
// `buildNumber` are independent counters over the same release — 1.0.7 shipped
// as versionCode 33 and buildNumber 13 — so reading `android.versionCode`
// unconditionally made every iOS install report a native/JS mismatch (native
// buildNumber 13 vs "JS" 33). That was worse than cosmetic: the stale-build
// warning fired constantly on iOS, which both alarmed users and guaranteed a
// REAL stale iOS bundle would be lost in the noise.
export function jsVersionLabel(): { version: string; build: string } {
  const cfg = Constants.expoConfig;
  const build =
    Platform.OS === "ios"
      ? (cfg?.ios?.buildNumber ?? null)
      : cfg?.android?.versionCode != null
        ? String(cfg.android.versionCode)
        : null;
  return {
    version: cfg?.version ?? "?",
    build: build != null ? String(build) : "?",
  };
}

// The NATIVE (installed APK) version + build. This is the truth about what's
// actually running on the device, independent of the JS bundle.
export function nativeVersionLabel(): { version: string; build: string } {
  return {
    version: Application.nativeApplicationVersion ?? "?",
    build: Application.nativeBuildVersion ?? "?",
  };
}

// A successful server mirror sync does not imply this phone has a usable
// membership proof. Keep these separate, active-kaata-only, and content-free.
// Reuse the real chain fold rather than inferring trust from mirror row counts.
async function membershipDiagnostics(vaultId: string): Promise<string[]> {
  const session = await captureCurrentSession();
  if (getActiveVaultIdSyncMaybe() !== vaultId) throw new Error("diagnostic_scope_changed");
  const [proof, identity, deviceKey, chain] = await Promise.all([
    import("./trust/proof"),
    import("./effective-account"),
    import("./mesh/device-key"),
    import("./trust/chain"),
  ]);
  // getDeviceKeyStatus above already probes readiness; do not repair or rotate
  // a key here, or treat a mirrored/retired public key as the current signer.
  const currentKey = deviceKey.getDevicePubkey();
  const db = await getDb();
  const types = [...chain.MEMBERSHIP_EVENT_TYPES];
  const [state, myIds, pending, events] = await Promise.all([
    proof.getLocalMembershipState(vaultId),
    identity.resolveAccountIdCandidates(session.accountId),
    getAppMeta(`witness_emit_pending:${vaultId}`),
    db.getFirstAsync<{
      total: number;
      unapplied: number;
      quarantined: number;
      rejected: number;
      tombstoned: number;
    }>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN applied_at IS NULL THEN 1 ELSE 0 END) AS unapplied,
              SUM(CASE WHEN quarantine_reason IS NOT NULL THEN 1 ELSE 0 END) AS quarantined,
              SUM(CASE WHEN rejected_at IS NOT NULL THEN 1 ELSE 0 END) AS rejected,
              SUM(CASE WHEN tombstone_reason IS NOT NULL THEN 1 ELSE 0 END) AS tombstoned
         FROM event_log
        WHERE vault_id = ? AND event_type IN (${types.map(() => "?").join(", ")})`,
      vaultId,
      ...types,
    ),
  ]);
  // The session guard catches account A→B→A changes too. Do not publish a
  // partly collected proof for another kaata or a key rotated during the probe.
  return applyForUnchangedLocalSession(session, async () => {
    if (getActiveVaultIdSyncMaybe() !== vaultId || deviceKey.getDevicePubkey() !== currentKey) {
      throw new Error("diagnostic_scope_changed");
    }
    const mine = new Set(myIds);
    const currentMember = myIds.some((id) => {
      const member = state?.members.get(id);
      return !!member && !member.removed;
    });
    const device = currentKey ? state?.devices.get(currentKey) : null;
    const deviceMember = device ? state?.members.get(device.account_id) : null;
    const currentDevice =
      !!device &&
      !device.removed &&
      mine.has(device.account_id) &&
      !!deviceMember &&
      !deviceMember.removed;
    const activeMembers = state
      ? [...state.members.values()].filter((member) => !member.removed).length
      : 0;
    const yn = (value: boolean) => (value ? "yes" : "no");
    // The real proof loader reads the earliest bounded set. Later removals
    // may be outside it, so a capped fold must never report healthy membership.
    // The raw count is conservative (it includes tombstones); event/witness
    // diagnostics remain useful even when proof completeness is unknown.
    const incomplete = (events?.total ?? 0) > proof.PROOF_BUNDLE_CAP;
    const proofLine = incomplete
      ? `Membership proof: incomplete (event limit=${proof.PROOF_BUNDLE_CAP}); ` +
        "currentMember=unknown currentDevice=unknown"
      : `Membership proof: anchor=${yn(!!state)} genesis=${yn(!!state?.hasGenesis)} ` +
        `currentMember=${yn(currentMember)} currentDevice=${currentKey ? yn(currentDevice) : "not ready"} ` +
        `activeMembers=${activeMembers} conflicts=${state?.conflicts.length ?? 0}`;
    return [
      proofLine,
      `Pending membership witness: ${yn(pending === "1")}`,
      `Membership events: total=${events?.total ?? 0} unapplied=${events?.unapplied ?? 0} ` +
        `quarantined=${events?.quarantined ?? 0} rejected=${events?.rejected ?? 0} ` +
        `tombstoned=${events?.tombstoned ?? 0}`,
    ];
  });
}

export async function buildDiagnosticsReport(): Promise<string> {
  const lines: string[] = [];
  type SharedView = {
    tab_id: string;
    vault_id: string;
    role: string;
    rev: number;
    closed_at: number | null;
    last_synced_at: number | null;
    last_error: string | null;
  };
  let sharedViewsPromise: Promise<{ current: SharedView[]; revoked: number }> | null = null;
  const sharedViews = () =>
    (sharedViewsPromise ??= (async () => {
      const all = await (
        await getDb()
      ).getAllAsync<SharedView>(
        `SELECT tab_id,vault_id,role,rev,closed_at,last_synced_at,last_error FROM tab_links
       ORDER BY (last_error IS NOT NULL) DESC,tab_id,vault_id`,
      );
      const vaults = [...new Set(all.map((view) => view.vault_id))];
      const revoked = new Set(
        (
          await Promise.all(vaults.map(async (id) => ((await isTabVaultRevoked(id)) ? id : null)))
        ).filter((id): id is string => id != null),
      );
      const current = all.filter((view) => !revoked.has(view.vault_id));
      return { current, revoked: all.length - current.length };
    })());
  const push = (s: string) => lines.push(s);
  const section = (title: string) => {
    push("");
    push(title);
  };
  const fmtMaybe = (ms: number | null | undefined): string => (ms ? fmtTime(ms) : "never");

  push("Kaata — App health");

  // --- Versions: JS bundle vs native APK (divergence = stale build) ---
  const js = jsVersionLabel();
  const nat = nativeVersionLabel();
  push(`App (native): ${nat.version} (build ${nat.build})`);
  push(`App (JS bundle): ${js.version} (build ${js.build})`);
  const versionMismatch =
    (nat.version !== "?" && js.version !== "?" && nat.version !== js.version) ||
    (nat.build !== "?" && js.build !== "?" && nat.build !== js.build);
  if (versionMismatch) {
    push("⚠ native/JS version mismatch — likely a stale build (rebuild from clean)");
  }
  // What the server says is the latest available — if it's ahead of the native
  // build, the user is on an old APK (the "fixes did nothing" confound).
  try {
    const latest = await getAppMeta("latest_known_version");
    if (latest && latest !== nat.version) {
      push(`Latest available (server): ${latest} — this build may be outdated`);
    }
  } catch {
    /* omit */
  }

  // --- Platform + applied schema (a low schema name = stale build / failed migration) ---
  push(`Platform: ${Platform.OS} ${String(Platform.Version)}`);
  const comparison = balanceCheckReport();
  if (comparison) push(comparison);
  try {
    const db = await getDb();
    const top = await db.getFirstAsync<{ name: string }>(
      "SELECT name FROM schema_migrations ORDER BY name DESC LIMIT 1",
    );
    const cnt = await db.getFirstAsync<{ c: number }>(
      "SELECT COUNT(*) AS c FROM schema_migrations",
    );
    push(`Schema: ${top?.name ?? "—"} (${cnt?.c ?? 0} applied)`);
  } catch {
    push("Schema: —");
  }

  // --- Account / backup wiring ---
  // install_id is the join key to back-end telemetry + crash_reports; account_id
  // is the opaque cloud-account id (NOT email / Google sub). "Live session" is a
  // boolean derived from the JWT presence — the JWT itself is never included.
  section("Account / backup");
  let accountId: string | null = null;
  try {
    accountId = (await getAppMeta("account_id")) || null;
    push(`Account: ${accountId ?? "local-only"}`);
  } catch {
    push("Account: —");
  }
  try {
    push(`Live session: ${(await isSignedIn()) ? "yes" : "no"}`);
  } catch {
    push("Live session: —");
  }
  try {
    push(`Install: ${(await getAppMeta("install_id")) ?? "—"}`);
  } catch {
    push("Install: —");
  }
  try {
    push(`Backend: ${await getBackendUrl()}`);
  } catch {
    push("Backend: —");
  }
  try {
    const last = await getAppMeta("last_checkin_at");
    push(`Last check-in: ${fmtMaybe(last ? Number(last) : null)}`);
  } catch {
    push("Last check-in: —");
  }
  try {
    const inst = await getAppMeta("installed_at_unix_ms");
    if (inst) {
      const days = Math.floor((Date.now() - Number(inst)) / 86_400_000);
      push(`Installed: ${fmtTime(Number(inst))} (~${days}d ago)`);
    }
  } catch {
    /* omit */
  }
  try {
    const pref = (await getAppMeta("locale_pref")) ?? "system";
    push(`Locale: ${getLocale()} (pref ${pref})`);
  } catch {
    push(`Locale: ${getLocale()}`);
  }
  // Both the stored choice AND what it resolves to: with 'auto' the raw value
  // alone doesn't tell support which calendar the user is actually seeing, and
  // "my dates look wrong" is the report this line exists to answer.
  push(`Calendar: ${getEffectiveCalendar()} (pref ${getCalendarPref()})`);
  push(`Nearby sync: ${MESH_PARKED ? "parked" : "enabled"}`);
  // Device signing key health — status only, never key material. "not ready"
  // on a launched app, or a rotation count > 0, is the fingerprint of the
  // restored-phone "Couldn't save" failure (lib/mesh/device-key.ts).
  try {
    const { getDeviceKeyStatus } = await import("./mesh/device-key");
    const k = await getDeviceKeyStatus();
    const rotated =
      k.rotations > 0
        ? `rotated ${k.rotations}x, last ${fmtMaybe(k.lastRotatedAt)}, ${k.retiredCount} retired`
        : "never rotated";
    const pending = [k.reregisterPending ? "re-register" : "", k.rebindPending ? "re-bind" : ""]
      .filter(Boolean)
      .join("+");
    const state = k.ready
      ? "ready"
      : `NOT READY${k.lastFailure ? ` (${k.lastFailure})` : ""}${k.mirrored ? "" : ", no mirror"}`;
    const failures = k.readFailures > 0 ? `; ${k.readFailures} consecutive read failures` : "";
    push(`Device key: ${state}; ${rotated}${failures}${pending ? `; pending ${pending}` : ""}`);
  } catch {
    push("Device key: —");
  }

  // Shared accounts: counts only. "N not downloaded" or failing discovery is
  // the fingerprint of a restore that did not bring shared ledgers back (#8).
  try {
    const { current: views, revoked } = await sharedViews();
    const { tabDiscoveryStatus } = await import("./tabs/sync");
    const discovery = tabDiscoveryStatus();
    const { unbound, waiting, conflicts } = discovery.skips;
    const skipped =
      unbound + waiting + conflicts > 0
        ? `; skipped ${unbound} without a contact, ${waiting} waiting for their contact, ` +
          `${conflicts} refused locally`
        : "";
    push(
      `Shared accounts: ${views.filter((view) => view.closed_at == null).length} open, ${views.filter((view) => view.closed_at != null).length} closed; ` +
        `${views.filter((view) => view.last_synced_at == null).length} not downloaded, ${views.filter((view) => view.last_error != null).length} with errors; ` +
        `discovery ${discovery.failures > 0 ? `FAILING (${discovery.failures}x)` : "ok"}, ` +
        `last ${fmtMaybe(discovery.lastOkAt)}${skipped}`,
    );
    if (revoked) push(`Retained revoked shared views: ${revoked}`);
    if (views.length)
      push(
        "Shared views: " +
          views
            .slice(0, 10)
            .map((view) => {
              // Include short binding identifiers and API codes, never arbitrary error
              // payloads, invite tokens, contact names or financial information.
              const code =
                view.last_error == null
                  ? "ok"
                  : /^(?:\d{3} )?[a-z][a-z0-9_]{2,80}$/.test(view.last_error)
                    ? view.last_error
                    : "local_or_network_error";
              return `${view.tab_id.slice(0, 8)}@${view.vault_id.slice(0, 8)}:${view.role} rev=${view.rev} ${code}`;
            })
            .join("; "),
      );
  } catch {
    push("Shared accounts: —");
  }

  // --- Sync / vault state (the "is this device actually backing up" block) ---
  section("Sync");
  const vaultId = (() => {
    try {
      return getActiveVaultIdSyncMaybe();
    } catch {
      return null;
    }
  })();
  push(`Active kaata: ${vaultId ? vaultId.slice(0, 8) : "none"}`);
  // Per-vault server registration. A NULL registered_with_server_at on an owned
  // vault is the silent-403 root cause of reinstall data loss.
  try {
    const db = await getDb();
    const vaults = await db.getAllAsync<{ id: string; registered_with_server_at: number | null }>(
      "SELECT id, registered_with_server_at FROM vaults WHERE archived_at IS NULL",
    );
    if (vaults.length > 0) {
      push(
        "Vaults: " +
          vaults
            .map(
              (v) =>
                `${v.id.slice(0, 8)}${v.id === vaultId ? "*" : ""}=${v.registered_with_server_at ? "reg" : "UNREG"}`,
            )
            .join(" "),
      );
    }
  } catch {
    /* omit */
  }
  if (vaultId) {
    try {
      for (const line of await membershipDiagnostics(vaultId)) push(line);
    } catch {
      // An old schema, locked store, unavailable verifier, or identity switch
      // must not prevent copying the rest of App health. Never include errors.
      push("Membership proof: —");
    }
    try {
      const ind = await getSyncIndicator(vaultId);
      push(
        `Sync: push=${fmtMaybe(ind.lastPushAt?.getTime())} pull=${fmtMaybe(ind.lastPullAt?.getTime())} seq=${ind.lastPulledServerSeq}`,
      );
    } catch {
      push("Sync: —");
    }
    try {
      const db = await getDb();
      const unsent = await db.getFirstAsync<{ c: number }>(
        "SELECT COUNT(*) AS c FROM event_log WHERE vault_id = ? AND server_acked_at IS NULL AND rejected_at IS NULL",
        vaultId,
      );
      const rejected = await db.getFirstAsync<{ c: number }>(
        "SELECT COUNT(*) AS c FROM event_log WHERE vault_id = ? AND rejected_at IS NOT NULL",
        vaultId,
      );
      push(`Unsent events: ${unsent?.c ?? "—"}  ·  Rejected: ${rejected?.c ?? "—"}`);
      const hawalas = await db.getAllAsync<{ status: string; reason: string | null; c: number }>(
        "SELECT status, reason, COUNT(*) AS c FROM hawala_outbox WHERE vault_id = ? GROUP BY status, reason",
        vaultId,
      );
      for (const h of hawalas)
        push(`Hawalas not sent: ${h.c} ${h.status} ${h.reason ?? ""}`.trim());
    } catch {
      push("Unsent/rejected events: —");
    }
  }
  // Include interrupted restores even if no book is active. Only allowlisted
  // event types and counts leave the database, never targets or payloads.
  try {
    const db = await getDb();
    const waiting = await db.getAllAsync<{ event_type: string; n: number }>(
      `SELECT p.event_type, COUNT(*) AS n FROM event_log p
        WHERE ${WAITING_EVENT_SQL} GROUP BY p.event_type ORDER BY p.event_type`,
    );
    const total = waiting.reduce((sum, row) => sum + row.n, 0);
    const types = waiting.map((row) => `${row.event_type}=${row.n}`).join(" ");
    push(`Waiting to apply: ${total}${types ? " " + types : ""}`);
  } catch {
    push("Waiting to apply: —");
  }
  // Orphan events with no vault can never push — surface only when present.
  try {
    const db = await getDb();
    const orphan = await db.getFirstAsync<{ c: number }>(
      "SELECT COUNT(*) AS c FROM event_log WHERE vault_id IS NULL",
    );
    if ((orphan?.c ?? 0) > 0) {
      push(`⚠ Unassigned events: ${orphan?.c} (cannot back up)`);
    }
  } catch {
    /* omit */
  }
  try {
    const le = await getLastSyncError();
    if (le) {
      push(`Last sync error: ${le.name} @ ${fmtTime(le.at)}`);
      if (le.message && le.message !== le.name) push(`  ${le.message}`);
    } else {
      push("Last sync error: none");
    }
  } catch {
    /* omit */
  }
  if (accountId) {
    try {
      if (await getAppMeta(`restore_skipped_for_account_${accountId}`)) {
        push("Restore skipped by user: yes");
      }
    } catch {
      /* omit */
    }
  }

  section("Shared accounts");
  try {
    const db = await getDb();
    const shared = await db.getFirstAsync<{
      cached: number;
      queued: number;
      refused: number;
    }>(
      `SELECT (SELECT COUNT(*) FROM tab_entries) AS cached,
       (SELECT COUNT(*) FROM tab_outbox) AS queued,
       (SELECT COUNT(*) FROM tab_failed_ops) AS refused`,
    );
    const open = (await sharedViews()).current.filter((view) => view.closed_at == null).length;
    push(
      `open=${open} cached=${shared?.cached ?? 0} queued=${shared?.queued ?? 0} refused=${shared?.refused ?? 0}`,
    );
    const refused = await db.getAllAsync<{ op: string; reason: string; c: number }>(
      "SELECT op, reason, COUNT(*) AS c FROM tab_failed_ops GROUP BY op, reason ORDER BY op, reason",
    );
    for (const r of refused) push(`Refused: ${r.c} ${r.op} ${r.reason}`);
    push(
      `Remote alerts: ${(await getAppMeta("tab_push_active")) === "1" ? "registered" : "not active"}`,
    );
    push(`Alert setup: ${(await getAppMeta("tab_push_error")) || "no error recorded"}`);
  } catch {
    push("Shared accounts: —");
  }

  // --- Ledger size (counts only — never names / phones / amounts / notes) ---
  section("Ledger");
  const lastPersonSaveError = await getLastPersonSaveError();
  if (lastPersonSaveError) {
    push(
      `Last contact save error: ${lastPersonSaveError.code} (${lastPersonSaveError.stage}) @ ${fmtTime(lastPersonSaveError.at)}`,
    );
  }
  try {
    if (vaultId) {
      const db = await getDb();
      const people = await db.getFirstAsync<{ c: number }>(
        "SELECT COUNT(DISTINCT user_b_id) AS c FROM relationships WHERE vault_id = ? AND archived_at IS NULL",
        vaultId,
      );
      const entries = await db.getFirstAsync<{ c: number }>(
        "SELECT COUNT(*) AS c FROM entries WHERE vault_id = ? AND deleted_at IS NULL",
        vaultId,
      );
      const kaatas = await db.getFirstAsync<{ c: number }>(
        "SELECT COUNT(*) AS c FROM vaults WHERE archived_at IS NULL",
      );
      push(`people=${people?.c ?? "—"} entries=${entries?.c ?? "—"} kaatas=${kaatas?.c ?? "—"}`);
    } else {
      push("people=0 entries=0 (no active kaata)");
    }
  } catch {
    push("Ledger: —");
  }

  // --- Database health: integrity + the local backup safety net ---
  // Surfaced so a corrupt DB or a silently-failing backup is visible from the
  // App health screen rather than only at the moment it ruins someone's day.
  section("Database");
  try {
    const db = await getDb();
    const sync = await db.getFirstAsync<{ v: number }>("PRAGMA synchronous");
    const journal = await db.getFirstAsync<{ journal_mode: string }>("PRAGMA journal_mode");
    push(
      `journal=${journal?.journal_mode ?? "—"} synchronous=${sync ? Object.values(sync)[0] : "—"}`,
    );
    const { probeDatabaseIntegrity } = await import("./db-health");
    push(`Integrity: ${(await probeDatabaseIntegrity(db)) ?? "check failed"}`);
  } catch {
    push("Database: —");
  }
  try {
    const { listLocalBackups } = await import("./db-backup");
    const backups = listLocalBackups();
    if (backups.length === 0) {
      push("Local backups: none yet");
    } else {
      for (const b of backups) {
        // MILLISECONDS. The new expo-file-system File API reports epoch ms;
        // only the legacy getInfoAsync returned seconds. Multiplying by 1000
        // here dated every backup to the year ~50,000.
        const when = b.modifiedAt ? fmtTime(b.modifiedAt) : "—";
        const mb = b.size != null ? (b.size / (1024 * 1024)).toFixed(1) + "MB" : "—";
        push(`Backup ${b.name}: ${when} (${mb})`);
      }
    }
  } catch {
    push("Local backups: —");
  }

  // --- Memory right now + why it died (ANDROID ONLY; native module) ---
  //
  // Skipped entirely off Android. modules/kaata-gatt-server is
  // platforms: ["android"] — ApplicationExitInfo and Debug.MemoryInfo have no
  // iOS equivalent, and its JS wrappers early-return {} and [] there. Emitting
  // the section anyway put "Memory now: nativePss=— dalvikPss=— …" and "Recent
  // exits: none recorded" into every report a shopkeeper sends us from an
  // iPhone: pure noise in the one artifact support actually reads, and it looks
  // like a failure rather than an inapplicable probe.
  if (Platform.OS === "android") {
    section("Memory");
    try {
      const { getMemorySnapshot, getLastExitReasons } =
        await import("../modules/kaata-gatt-server");
      try {
        const now = getMemorySnapshot() as Record<string, unknown>;
        push(
          `Memory now: nativePss=${mb(now.nativePssKb as number)} dalvikPss=${mb(now.dalvikPssKb as number)} js=${mb(now.javaHeapUsedKb as number)} avail=${(now.systemAvailMemMb as number) ?? "—"}MB storageFree=${(now.storageFreeMb as number) ?? "—"}MB lowMem=${String(now.systemLowMemory ?? "—")}`,
        );
      } catch {
        push("Memory now: —");
      }
      try {
        const exits = getLastExitReasons();
        if (exits.length === 0) {
          push("Recent exits: none recorded");
        } else {
          push("Recent exits (newest first):");
          for (const e of exits.slice(0, 5)) {
            push(
              `  ${fmtTime(e.timestamp)} ${e.reasonName} rss=${mb(e.rssKb)} imp=${e.importance}`,
            );
          }
        }
      } catch {
        push("Recent exits: —");
      }
    } catch {
      push("Memory / exits: native module unavailable");
    }
  }

  // --- Memory slope (last 10 samples) ---
  try {
    const db = await getDb();
    const rows = await db.getAllAsync<{
      at: number;
      native_pss_kb: number | null;
      dalvik_pss_kb: number | null;
      js_heap_kb: number | null;
      avail_mb: number | null;
      storage_free_mb: number | null;
    }>(
      `SELECT at, native_pss_kb, dalvik_pss_kb, js_heap_kb, avail_mb, storage_free_mb
         FROM mem_samples ORDER BY id DESC LIMIT 10`,
    );
    if (rows.length > 0) {
      push("Memory slope (newest first): time nativePss dalvikPss js avail store");
      for (const s of rows) {
        push(
          `  ${fmtTime(s.at).slice(6)} ${mb(s.native_pss_kb)} ${mb(s.dalvik_pss_kb)} ${mb(s.js_heap_kb)} ${s.avail_mb ?? "—"}MB ${s.storage_free_mb ?? "—"}MB`,
        );
      }
    }
  } catch {
    /* no samples table / not android — fine, omit the slope */
  }

  push("");
  push(`Generated: ${fmtTime(Date.now())}`);
  return lines.join("\n");
}
