// apps/mobile/lib/vault-api.ts
//
// Backend calls for vault lifecycle (Phase 4). Centralized so app screens
// don't sprinkle fetch() across the codebase. Every function reads the JWT
// via getSessionJWT() and the base URL via getBackendUrl(). Failures return
// typed result unions where the caller might need to differentiate; the
// throw-everywhere helpers (patchVault, archiveVault, etc.) throw on
// non-2xx and the screen catches+surfaces a toast.

import { getBackendUrl } from "./api";
import {
  applyForCurrentSession,
  captureCurrentSession,
  getSessionJWT,
  SessionChangedError,
  type SessionSnapshot,
} from "./auth";
import { getAppMeta, setAppMeta } from "./db";
import { currencyRequestHeaders } from "./currency-sync";
import {
  getActiveVaultIdSyncMaybe,
  getAppMetaInTx,
  getDb,
  getInstallIdSync,
  setAppMetaInTx,
} from "./db-tx";
import type { VaultRole } from "./events";
import {
  parseVaultProfiles,
  validInviteId,
  withdrawalFailure,
  type SentInvitation,
  type WithdrawMemberInvitationResult,
} from "./vault-preferences-model";
export type { SentInvitation, WithdrawMemberInvitationResult } from "./vault-preferences-model";

const TIMEOUT_MS = 15_000;

// ---------------------------------------------------------------------------
// Common helpers
// ---------------------------------------------------------------------------

// Thrown by httpThrowing on a non-2xx response. Carries the HTTP status + the
// backend's stable error_code so callers branch on `err.code` / `err.status`
// instead of fragile prose-substring matching of the message. Extends Error so
// existing `instanceof Error` / `.message` handling keeps working.
export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function requireJwt(): Promise<string> {
  const jwt = await getSessionJWT();
  if (!jwt) throw new Error("not signed in");
  return jwt;
}

async function httpThrowing(
  method: string,
  path: string,
  body?: unknown,
  session?: SessionSnapshot,
  beforeDispatch?: () => void,
): Promise<unknown> {
  if (session) await applyForCurrentSession(session, async () => {});
  const jwt = session?.jwt ?? (await requireJwt());
  const baseUrl = await getBackendUrl();
  if (beforeDispatch) {
    if (session) await applyForCurrentSession(session, async () => {});
    beforeDispatch();
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("vault request timed out"));
    }, TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      timeout,
      (async () => {
        const book = /^\/v1\/vaults\/([\da-f-]{36})(?:\/|\?|$)/i.exec(path)?.[1];
        const bookHeaders = book ? await currencyRequestHeaders(await getDb(), book) : {};
        const res = await fetch(`${baseUrl}${path}`, {
          method,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${jwt}`,
            ...bookHeaders,
            ...(path === "/v1/vaults" && { "X-Kaata-Inventory-Units": "1", "X-Kaata-Rial-Toman": "1", "X-Kaata-Rial-Phone": "2" }),
          },
          body: body == null ? undefined : JSON.stringify(body),
          signal: controller.signal,
        });
        return await readHttpResponse(res, method, path);
      })(),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function readHttpResponse(res: Response, method: string, path: string): Promise<unknown> {
  if (!res.ok) {
    let code = "";
    let serverMsg = "";
    try {
      const text = await res.text();
      if (text) {
        try {
          const parsed = JSON.parse(text) as { error?: string; error_code?: string };
          code = parsed.error_code ?? "";
          serverMsg = parsed.error ?? "";
        } catch {
          serverMsg = text.slice(0, 200); // non-JSON body (e.g. proxy/rate-limit)
        }
      }
    } catch {}
    const msg = `${method} ${path}: ${res.status}${serverMsg ? ` — ${serverMsg}` : ""}`;
    throw new ApiError(res.status, code, msg);
  }
  const ct = res.headers.get("Content-Type") ?? "";
  if (ct.includes("application/json")) {
    return await res.json();
  }
  return null;
}

// ---------------------------------------------------------------------------
// GET /v1/vaults — list the account's memberships (M5 multi-vault recovery)
// ---------------------------------------------------------------------------

export type InventoryAccess = "hidden" | "view" | "use" | "manage" | "legacy";

/** One active member on a VaultListing (name channel — see `members`). */
export type VaultListingMember = {
  account_id: string;
  role: string;
  is_gold?: boolean;
  can_access_transactions?: boolean;
  inventory_access?: InventoryAccess;
  /** Explicit account display name, provider name, then install self_name; may be "". */
  name?: string;
  /** Verified account email; only disclosed to active co-members of this vault. */
  email?: string;
  /** Absent on servers before 3.2.0. The own role's name goes to the owner only. */
  picture_url?: string;
  custom_role_name?: string;
};

/** One vault the signed-in account is a member of (GET /v1/vaults). */
export type VaultVisibility = {
  own_entries_only: boolean;
  hide_totals: boolean;
  hide_members: boolean;
};

export type VaultListing = {
  visibility?: VaultVisibility;
  can_access_transactions?: boolean;
  inventory_access?: InventoryAccess;
  limited_access_active?: boolean;
  vault_id: string;
  name: string;
  currency?: string;
  legacy_currency?: string;
  default_entry_currency?: string;
  role: string;
  members_count: number;
  /** This account already accepted an online invitation and can resume setup. */
  joined_by_invite?: boolean;
  admin_invite_event_id?: string;
  created_at_ms: number;
  archived_at_ms?: number;
  vault_epoch: number;
  /** base64 32-byte owner anchor pubkey; absent for server-anchored vaults. */
  vault_trust_anchor_pubkey?: string;
  /**
   * Active members with current display names and verified account emails.
   * lib/member-profiles.ts stores mutable identity in a viewer-scoped cache,
   * separate from signed membership history. Recovery only fills missing
   * legacy admission-name fallbacks. Absent on pre-names backends.
   */
  members?: VaultListingMember[];
  /** Open invitations of this kaata, for its owner and admins. Absent means the
   *  server doesn't tell (older, or not allowed), never "none". */
  sent_invitations?: SentInvitation[];
};

// Never silently drop a malformed row. This list decides whether a fresh
// device can finish setup, which books are archived and which are online-only.
function hasRecoveryFields(value: unknown): value is VaultListing {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<VaultListing>;
  const visibility = row.visibility;
  return (
    typeof row.vault_id === "string" &&
    row.vault_id.trim() !== "" &&
    (row.archived_at_ms == null ||
      (Number.isSafeInteger(row.archived_at_ms) && row.archived_at_ms > 0)) &&
    (visibility === undefined ||
      (typeof visibility?.own_entries_only === "boolean" &&
        typeof visibility.hide_totals === "boolean" &&
        typeof visibility.hide_members === "boolean"))
  );
}

/**
 * List every vault the signed-in account is a member of, with each vault's
 * role + trust anchor. The driver of multi-vault recovery (lib/recovery.ts)
 * loops this; archived vaults are included so the caller can decide.
 */
export async function listVaults(expectedSession?: SessionSnapshot): Promise<VaultListing[]> {
  const session = expectedSession ?? (await captureCurrentSession());
  if (!session.jwt) throw new ApiError(401, "session_expired", "Sign in to list vaults");
  const { beginLimitedCheck, updateLimitedListings } = await import("./limited-access");
  const { beginTransactionCheck, applyTransactionListings } = await import("./transaction-access");
  const { beginInventoryCheck, applyInventoryListings } = await import("./inventory-access");
  const transactionCheck = beginTransactionCheck();
  const inventoryCheck = beginInventoryCheck();
  const request = beginLimitedCheck();
  const body = await httpThrowing("GET", "/v1/vaults", undefined, session);
  const vaults = (body as { vaults?: unknown } | null)?.vaults;
  if (!Array.isArray(vaults) || !vaults.every(hasRecoveryFields)) {
    await applyForCurrentSession(session, async () => {
      applyTransactionListings(session, transactionCheck, []);
      applyInventoryListings(session, inventoryCheck, []);
    });
    throw new Error("Invalid vault listing");
  }
  vaults.forEach(parseVaultProfiles);
  if (!vaults.length || vaults.some((item) => item.visibility || item.limited_access_active != null))
    await updateLimitedListings(vaults, session, request);
  await applyForCurrentSession(session, async () => {
    applyTransactionListings(session, transactionCheck, vaults);
    applyInventoryListings(session, inventoryCheck, vaults);
  });
  const { keepBookGrants } = await import("./transaction-store");
  await keepBookGrants(
    session,
    vaults
      .filter((row) => row.archived_at_ms == null && row.can_access_transactions === true)
      .map((row) => row.vault_id),
    vaults.map((row) => row.vault_id),
  ).catch(() => {});
  return vaults;
}

export async function saveInventoryAccess(
  vault: string,
  account: string,
  mode: Exclude<InventoryAccess, "legacy">,
  session: SessionSnapshot,
) {
  const response = (await httpThrowing(
    "PUT",
    `/v1/vaults/${encodeURIComponent(vault)}/members/${encodeURIComponent(account)}/inventory-access`,
    { inventory_access: mode },
    session,
    () => {
      if (getActiveVaultIdSyncMaybe() !== vault) throw new SessionChangedError();
    },
  )) as { account_id?: unknown; inventory_access?: unknown } | null;
  if (response?.account_id !== account || response.inventory_access !== mode)
    throw new Error("Invalid inventory access response");
  await applyForCurrentSession(session, async () => {});
}

export async function saveTransactionPermission(
  vault: string, account: string, allowed: boolean, session: SessionSnapshot,
) {
  const response = await httpThrowing(
    "PUT",
    `/v1/vaults/${encodeURIComponent(vault)}/members/${encodeURIComponent(account)}/transaction-permission`,
    { can_access_transactions: allowed },
    session,
    () => {
      if (getActiveVaultIdSyncMaybe() !== vault) throw new SessionChangedError();
    },
  ) as { account_id?: unknown; can_access_transactions?: unknown } | null;
  if (response?.account_id !== account || response.can_access_transactions !== allowed)
    throw new Error("Invalid transaction permission response");
  await applyForCurrentSession(session, async () => {});
}

// ---------------------------------------------------------------------------
// POST /v1/vaults — register a locally-created vault with the server so it
// gets a vault_members owner row. Without that row the vault is invisible to
// GET /v1/vaults (no restore on reinstall) and every sync push 403s — i.e. the
// vault silently never backs up. IDEMPOTENT: 409 (vault already registered) is
// treated as success, so the reconcile loop can safely call this every sweep
// until registered_with_server_at is stamped.
// ---------------------------------------------------------------------------

export async function createVaultOnServer(
  args: {
    vault_id: string;
    name: string;
    currency: string;
    created_at_ms: number;
    vault_trust_anchor_pubkey?: string | null;
  },
  expectedSession?: SessionSnapshot,
): Promise<void> {
  try {
    await httpThrowing(
      "POST",
      "/v1/vaults",
      {
        vault_id: args.vault_id,
        name: args.name,
        currency: args.currency,
        created_at_ms: args.created_at_ms,
        ...(args.vault_trust_anchor_pubkey
          ? { vault_trust_anchor_pubkey: args.vault_trust_anchor_pubkey }
          : {}),
      },
      expectedSession,
    );
  } catch (err) {
    // 409 = a vault row with this id already exists server-side (registered on
    // a prior attempt, or by the sign-in pending_vault_registration). That's
    // the success state for our purposes — stop retrying.
    if (err instanceof ApiError && err.status === 409) return;
    throw err;
  }
}

// ---------------------------------------------------------------------------
// PATCH / archive / leave / transfer
// ---------------------------------------------------------------------------

export async function patchVault(
  vaultId: string,
  body: { name?: string; currency?: string },
): Promise<void> {
  await httpThrowing("PATCH", `/v1/vaults/${encodeURIComponent(vaultId)}`, body);
}

// A 200 alone proves nothing: other owners may have to agree first, and the
// sign-in page of a hotel's network answers every request.
export async function archiveVault(vaultId: string): Promise<void> {
  const answer = await httpThrowing("POST", `/v1/vaults/${encodeURIComponent(vaultId)}/archive`);
  if ((answer as { status?: string } | null)?.status !== "archived")
    throw new Error("vault not archived");
}

export async function unarchiveVault(vaultId: string): Promise<void> {
  const answer = await httpThrowing("POST", `/v1/vaults/${encodeURIComponent(vaultId)}/unarchive`);
  if (!(answer as { vault_id?: string } | null)?.vault_id) throw new Error("vault not unarchived");
}

export async function leaveVault(vaultId: string, session?: SessionSnapshot): Promise<void> {
  await httpThrowing("POST", `/v1/vaults/${encodeURIComponent(vaultId)}/leave`, undefined, session, session ? () => {} : undefined);
}

export async function transferOwnership(
  vaultId: string,
  toAccountId: string,
  demoteSelfTo: "editor" | "leave",
  expectedSession?: SessionSnapshot,
  beforeDispatch?: () => void,
): Promise<void> {
  await httpThrowing(
    "POST",
    `/v1/vaults/${encodeURIComponent(vaultId)}/transfer-ownership`,
    { to_account_id: toAccountId, demote_self_to: demoteSelfTo },
    expectedSession,
    beforeDispatch,
  );
}

export async function setMemberRole(
  vaultId: string,
  accountId: string,
  role: VaultRole,
): Promise<void> {
  await httpThrowing(
    "POST",
    `/v1/vaults/${encodeURIComponent(vaultId)}/members/${encodeURIComponent(accountId)}/role`,
    { role },
  );
}

export async function withdrawMemberInvitation(
  vaultId: string,
  inviteId: string,
  expectedSession?: SessionSnapshot,
): Promise<WithdrawMemberInvitationResult> {
  if (!validInviteId(inviteId)) return { ok: false, reason: "already_ended" };
  try {
    const session = expectedSession ?? (await captureCurrentSession());
    if (!session.jwt) return { ok: false, reason: "session_changed" };
    await httpThrowing(
      "DELETE",
      `/v1/vaults/${encodeURIComponent(vaultId)}/invites/${inviteId}`,
      undefined,
      session,
    );
    await applyForCurrentSession(session, async () => {});
    return { ok: true };
  } catch (err) {
    if (err instanceof ApiError) return withdrawalFailure(err.status, err.code);
    return { ok: false, reason: err instanceof SessionChangedError ? "session_changed" : "unavailable" };
  }
}

export function sharedCustomerRequest(
  session: SessionSnapshot,
  method: "GET" | "PUT",
  path: string,
  body?: unknown,
) {
  if (!path.startsWith("/v1/vaults/")) throw new Error("invalid_path");
  return httpThrowing(method, path, body, session);
}

export async function revokeMember(vaultId: string, accountId: string): Promise<void> {
  await httpThrowing(
    "POST",
    `/v1/vaults/${encodeURIComponent(vaultId)}/members/${encodeURIComponent(accountId)}/revoke`,
  );
}

// ---------------------------------------------------------------------------
// Invites — create / accept / pending
// ---------------------------------------------------------------------------

export type CreateInviteResult = {
  invite_url: string;
  invite_email: string;
  expires_at: number; // unix ms
};

/** Owner-authorized handover. The recipient must prove the named email before
 * the server can exchange ownership for the sender's Editor access. */
export async function createOwnershipTransferInvite(
  vaultId: string,
  email: string,
  expectedSession?: SessionSnapshot,
): Promise<CreateInviteResult> {
  const session = expectedSession ?? (await captureCurrentSession());
  if (!session.jwt || !session.accountId) throw new Error("not signed in");
  await applyForCurrentSession(session, async () => {});
  const [Crypto, keys, proof, backfill, signatures, transfers, push] = await Promise.all([
    import("expo-crypto"),
    import("./mesh/device-key"),
    import("./trust/proof"),
    import("./trust/backfill"),
    import("./event-sig"),
    import("./trust/ownership-transfer"),
    import("./sync/push"),
  ]);
  const recipient = transfers.normalizeOwnershipTransferEmail(email);
  if (!/^[^\s@]+@[^\s@]+$/.test(recipient) || recipient.length > 254)
    throw new ApiError(400, "invalid_email", "A recipient sign-in email is required");
  const signer = await keys.getDeviceSigner();
  await applyForCurrentSession(session, async () => {});
  // Older registered vaults can still have a NULL server anchor. The normal
  // idempotent registration fills that pin without replacing an existing one.
  const local = await applyForCurrentSession(session, async () =>
    (await getDb()).getFirstAsync<{
      id: string;
      name: string;
      currency: string;
      created_at: number;
      vault_trust_anchor_pubkey: string | null;
    }>(
      "SELECT id,name,currency,created_at,vault_trust_anchor_pubkey FROM vaults WHERE id = ?",
      vaultId,
    ),
  );
  if (local?.vault_trust_anchor_pubkey) {
    await createVaultOnServer(
      {
        vault_id: local.id,
        name: local.name,
        currency: local.currency,
        created_at_ms: local.created_at,
        vault_trust_anchor_pubkey: local.vault_trust_anchor_pubkey,
      },
      session,
    );
  }
  await applyForCurrentSession(session, async () => {});
  await backfill.ensureChainBackfill(vaultId);
  // A valid owner grant must survive recovery without trusting a phone's
  // mutable membership mirror. Publish its existing signed chain first.
  const publishedOwner = async () => {
    const state = await proof.getLocalMembershipState(vaultId, true);
    const device = state?.devices.get(signer.pubkey_b64);
    const member = device ? state?.members.get(device.account_id) : null;
    if (
      !device ||
      device.removed ||
      device.device_id !== getInstallIdSync() ||
      !member ||
      member.removed ||
      member.role !== "owner"
    )
      return null;
    return { member, device };
  };
  for (let attempt = 0; attempt < 5; attempt++) {
    if (await publishedOwner()) break;
    const outcome = await push.pushEvents(vaultId);
    await applyForCurrentSession(session, async () => {});
    if (outcome.rejected || (!outcome.pushed && !outcome.duplicates)) break;
  }
  const source = await publishedOwner();
  if (!source)
    throw new ApiError(409, "ownership_transfer_unavailable", "Owner proof is waiting for sync");
  const issued = Date.now();
  const grant: import("./trust/ownership-transfer").OwnershipTransferGrant = {
    domain: transfers.OWNERSHIP_GRANT_DOMAIN,
    transfer_id: Crypto.randomUUID(),
    vault_id: vaultId,
    from_account_id: session.accountId,
    ...(source.device.account_id !== session.accountId
      ? { from_chain_account_id: source.device.account_id }
      : {}),
    recipient_email_normalized: recipient,
    demote_self_to: "editor",
    issued_at_ms: issued,
    expires_at_ms: issued + 7 * 24 * 60 * 60 * 1000,
  };
  const signature = await signer.sign(
    transfers.ownershipTransferGrantBytes(grant, signatures.canonicalize),
  );
  let binary = "";
  for (const byte of signature) binary += String.fromCharCode(byte);
  const raw = (await httpThrowing(
    "POST",
    `/v1/vaults/${encodeURIComponent(vaultId)}/ownership-invites`,
    { authorization: { grant, signer_device_pubkey: signer.pubkey_b64, sig_b64: btoa(binary) } },
    session,
  )) as { invite_url: string; invite_email: string; expires_at: string };
  await applyForCurrentSession(session, async () => {});
  if (!raw?.invite_url || !Number.isFinite(Date.parse(raw.expires_at)))
    throw new Error("invalid ownership invitation response");
  return { ...raw, expires_at: Date.parse(raw.expires_at) };
}

export async function fetchOwnershipTransferInvite(
  vaultId: string,
  expectedSession?: SessionSnapshot,
): Promise<{ recipient_email: string; expires_at: number } | null> {
  const session = expectedSession ?? (await captureCurrentSession());
  const raw = (await httpThrowing(
    "GET",
    `/v1/vaults/${encodeURIComponent(vaultId)}/ownership-invites`,
    undefined,
    session,
  )) as { pending: { invite_email: string; expires_at: string } | null };
  await applyForCurrentSession(session, async () => {});
  if (!raw?.pending) return null;
  return {
    recipient_email: raw.pending.invite_email,
    expires_at: Date.parse(raw.pending.expires_at),
  };
}

export async function cancelOwnershipTransferInvite(
  vaultId: string,
  expectedSession?: SessionSnapshot,
): Promise<void> {
  const session = expectedSession ?? (await captureCurrentSession());
  await httpThrowing(
    "DELETE",
    `/v1/vaults/${encodeURIComponent(vaultId)}/ownership-invites`,
    undefined,
    session,
  );
  await applyForCurrentSession(session, async () => {});
}

export async function createVaultInvite(
  vaultId: string,
  body: { email: string; role: VaultRole; customRoleId?: string },
  expectedSession?: SessionSnapshot,
): Promise<CreateInviteResult> {
  if (body.role === "manager" || body.role === "owner")
    throw new ApiError(400, "invalid_role", "Choose a person to send an Admin invitation");
  const session = expectedSession ?? (await captureCurrentSession());
  const guard = () => {
    if (getActiveVaultIdSyncMaybe() !== vaultId) throw new SessionChangedError();
  };
  await applyForCurrentSession(session, async () => guard());
  // Publish any local-only limits before granting a clerk cloud admission.
  const { uploadPendingCreditPolicies } = await import("./credit-limits");
  await uploadPendingCreditPolicies(vaultId, session);
  await applyForCurrentSession(session, async () => guard());
  const raw = (await httpThrowing(
    "POST",
    `/v1/vaults/${encodeURIComponent(vaultId)}${body.customRoleId ? `/custom-roles/${encodeURIComponent(body.customRoleId)}` : ""}/invites`,
    { email: body.email, role: body.role },
    session,
    guard,
  )) as { invite_url: string; invite_email: string; expires_at: string };
  await applyForCurrentSession(session, async () => guard());
  return {
    invite_url: raw.invite_url,
    invite_email: raw.invite_email,
    // Server returns ISO8601; collapse to unix ms for local storage.
    expires_at: Date.parse(raw.expires_at),
  };
}

export type PendingInvite = {
  // MIG #6: After the Phase 4.1 token-hashing migration the server no
  // longer holds (or returns) the plaintext token — only its SHA-256.
  // The plaintext lives ONLY on the inviter's response and on the
  // invitee's device after they receive the share URL. The local
  // pending_invitations table stores the plaintext (keyed by it). When
  // we mirror /v1/vaults/invites/pending into the local cache below,
  // any DB row already keyed by the plaintext is kept; rows for invites
  // we've never seen the plaintext of cannot exist locally — that's
  // correct because acceptance requires the plaintext anyway.
  vault_id: string;
  vault_name: string;
  inviter_email: string | null;
  inviter_name: string | null;
  role: VaultRole;
  invited_at: number;
  expires_at: number;
};

// PendingInviteWire matches the server's pendingInviteRow shape: NO
// invite_token field — it was deliberately dropped post-hash-migration
// (handler.go's pendingInviteRow comment). Marking it required here
// would silently coerce JS undefined into the cache, breaking acceptance.
type PendingInviteWire = {
  vault_id: string;
  vault_name: string;
  inviter_email: string;
  inviter_name: string;
  role: VaultRole;
  invited_at: string;
  expires_at: string;
};

export async function fetchPendingInvitations(): Promise<PendingInvite[]> {
  const raw = (await httpThrowing("GET", `/v1/vaults/invites/pending`)) as {
    pending?: PendingInviteWire[];
  };
  const list = raw.pending ?? [];
  const now = Date.now();
  const out: PendingInvite[] = list.map((p) => ({
    vault_id: p.vault_id,
    vault_name: p.vault_name,
    inviter_email: p.inviter_email || null,
    inviter_name: p.inviter_name || null,
    role: p.role,
    invited_at: Date.parse(p.invited_at),
    expires_at: Date.parse(p.expires_at),
  }));

  // Mirror into the local pending_invitations cache so the
  // ProfileSettingsSheet / invite-list badge can render offline. We refresh by
  // (vault_id) match against rows whose plaintext token we already
  // hold from the inviter's share link — server-side has only the
  // hash post-migration so we cannot key on token here.
  try {
    const db = await getDb();
    // B8/M23: serialize this mirror write under applyEventMutex like every
    // other write-transaction on the shared connection — an un-mutexed BEGIN
    // here (opening the Members screen while the scheduler ingests a page) can
    // tear the in-flight transaction into autocommit. Body only touches
    // pending_invitations (no applyEvent), so it can't re-enter and deadlock.
    const { applyEventMutex } = require("./projection") as typeof import("./projection");
    await applyEventMutex.runExclusive(async () => {
      await db.withTransactionAsync(async () => {
        for (const p of out) {
          await db.runAsync(
            `UPDATE pending_invitations
              SET vault_name       = ?,
                  invited_by_email = ?,
                  invited_by_name  = ?,
                  role             = ?,
                  invite_email     = ?,
                  invited_at       = ?,
                  expires_at       = ?,
                  fetched_at       = ?
            WHERE vault_id    = ?
              AND accepted_at IS NULL`,
            p.vault_name,
            p.inviter_email,
            p.inviter_name,
            p.role,
            p.inviter_email ?? "",
            p.invited_at,
            p.expires_at,
            now,
            p.vault_id,
          );
        }
      });
    });
  } catch {
    // pending_invitations table may not exist yet on a partial migration —
    // the screen still gets correct server data, just no local cache.
  }
  return out;
}

export async function lookupPendingInvite(token: string): Promise<PendingInvite | null> {
  // Local lookup only — server-side cannot disclose the plaintext token
  // post-hash-migration. The token must already be in the local
  // pending_invitations table (received via the share URL handler).
  try {
    const db = await getDb();
    const row = await db.getFirstAsync<{
      vault_id: string;
      vault_name: string;
      invited_by_email: string | null;
      invited_by_name: string | null;
      role: VaultRole;
      invited_at: number;
      expires_at: number;
    }>(
      `SELECT vault_id, vault_name, invited_by_email, invited_by_name,
              role, invited_at, expires_at
         FROM pending_invitations
        WHERE token = ?
          AND accepted_at IS NULL
        LIMIT 1`,
      token,
    );
    if (!row) return null;
    return {
      vault_id: row.vault_id,
      vault_name: row.vault_name,
      inviter_email: row.invited_by_email,
      inviter_name: row.invited_by_name,
      role: row.role,
      invited_at: row.invited_at,
      expires_at: row.expires_at,
    };
  } catch {
    return null;
  }
}

// Public invite metadata from GET /v1/vaults/invites/{token}/info — the
// same endpoint the kaata.af landing page uses. This is how a LINK invitee
// gets confirm-card details: they never have a local pending_invitations row
// (the server holds only the token hash post-migration, and the /pending
// endpoint excludes link invites), so lookupPendingInvite always misses.
export type InviteInfo = {
  kind?: "ownership_transfer" | "member_readmission";
  vault_name: string;
  role: VaultRole;
  /** Redacted server-side (e.g. "a***@gmail.com"); null when absent. */
  inviter_email_redacted: string | null;
  inviter_name: string | null;
  expires_at: number; // unix ms
};

/**
 * Fetch invite details by plaintext token. Returns null on 404 — the server
 * collapses not-found / expired / revoked / already-used into one code by
 * design. Network failures and non-404 errors throw so the caller can offer
 * a retry.
 */
export async function fetchInviteInfo(
  token: string,
  expectedSession?: SessionSnapshot,
): Promise<InviteInfo | null> {
  if (/^v_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(token)) {
    const { fetchVaultMemberRequestInfo } = await import("./vault-member-requests");
    return fetchVaultMemberRequestInfo(token, expectedSession);
  }
  try {
    const raw = (await httpThrowing(
      "GET",
      `/v1/vaults/invites/${encodeURIComponent(token)}/info`,
      undefined,
      expectedSession,
    )) as {
      kind?: "ownership_transfer";
      vault_name: string;
      role: VaultRole;
      inviter_email_redacted?: string;
      inviter_name?: string;
      expires_at: string;
    };
    return {
      ...(raw.kind === "ownership_transfer" ? { kind: raw.kind } : {}),
      vault_name: raw.vault_name,
      role: raw.role,
      inviter_email_redacted: raw.inviter_email_redacted || null,
      inviter_name: raw.inviter_name || null,
      // Server returns ISO8601; collapse to unix ms like the local cache.
      expires_at: Date.parse(raw.expires_at),
    };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

export type AcceptInviteResult = {
  visibility?: VaultVisibility;
  currency?: string;
  legacy_currency?: string;
  default_entry_currency?: string;
  vault_id: string;
  vault_name: string;
  role: VaultRole;
  ownership_transferred?: boolean;
  ownership_event_id?: string;
  admin_invite_event_id?: string;
  member_readmission?: boolean;
  readmission_pending?: boolean;
  readmission_member_event_id?: string;
  readmission_device_event_id?: string;
  readmission_device_id?: string;
  readmission_device_pubkey?: string;
  /** Bound locally to the authenticated private selector, never to server display data. */
  readmission_invite_id?: string;
};

/** A returning Editor may already have a published device admission. That is
 * not evidence that the newly accepted ownership handover reached this phone. */
export async function isOwnershipTransferApplied(
  result: AcceptInviteResult,
  session: SessionSnapshot,
): Promise<boolean> {
  if (!result.ownership_transferred && !result.admin_invite_event_id) return true;
  const eventId = result.ownership_transferred ? result.ownership_event_id : result.admin_invite_event_id;
  if (!eventId) return false;
  return applyForCurrentSession(session, async () => {
    const { applyEventMutex } = await import("./projection");
    return applyEventMutex.runExclusive(async () => {
      const db = await getDb();
      const row = await db.getFirstAsync<{ payload_json: string }>(
        `SELECT payload_json FROM event_log WHERE vault_id = ? AND event_id = ?
         AND event_type = 'vault_member_added' AND applied_at IS NOT NULL
         AND quarantine_reason IS NULL AND tombstone_reason IS NULL LIMIT 1`,
        result.vault_id,
        eventId,
      );
      if (!row) return false;
      let payload: Record<string, any>;
      try { payload = JSON.parse(row.payload_json); } catch { return false; }
      const kind = result.ownership_transferred ? "ownership_transfer" : "admin_invite";
      const expectedRole = result.ownership_transferred ? "owner" : "manager";
      const receipt = payload[kind]?.receipt;
      if (payload.account_id !== session.accountId || payload.role !== expectedRole ||
          receipt?.to_account_id !== session.accountId || receipt?.event_id !== eventId)
        return false;
      const { getLocalMembershipState } = await import("./trust/proof");
      const state = await getLocalMembershipState(result.vault_id);
      if (!state?.hasGenesis || state.conflicts.some((c) => c.event_id === eventId)) return false;
      const member = state.members.get(session.accountId!);
      return !!member && !member.removed;
    });
  });
}

export async function acceptVaultInvite(
  token: string,
  expectedSession?: SessionSnapshot,
  inviteKind?: InviteInfo["kind"],
): Promise<AcceptInviteResult> {
  const session = expectedSession ?? (await captureCurrentSession());
  let kind = inviteKind;
  let readmissionDevice: PendingInviteAccept["device"];
  let confirmedReadmission = false;
  let guardReadmissionDevice: (() => void) | undefined;
  await applyForCurrentSession(session, async () => {
    const item = (await loadInviteAcceptJournal(session.accountId!)).find(
      (entry) => entry.token === token,
    );
    kind ??= item?.kind;
    readmissionDevice = item?.device;
    confirmedReadmission =
      item?.kind === "member_readmission" && item.result?.member_readmission === true;
  });
  if (kind === "member_readmission") {
    if (!/^v_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(token))
      throw new Error("A return invitation must be account-bound");
    const keys = await import("./mesh/device-key");
    const key = await applyForCurrentSession(session, () => keys.ensureDeviceKey());
    const device = { id: getInstallIdSync(), pubkey: key.pubkey_b64 };
    const alreadyRegistered = !!readmissionDevice;
    if (
      readmissionDevice &&
      (readmissionDevice.id !== device.id || readmissionDevice.pubkey !== device.pubkey)
    )
      throw new ApiError(
        409,
        "readmission_device_changed",
        "Return approval belongs to another device key",
      );
    readmissionDevice = device;
    guardReadmissionDevice = () => {
      if (keys.getDevicePubkey() !== device.pubkey || getInstallIdSync() !== device.id)
        throw new SessionChangedError();
    };
    // Register the key with the SAME session that owns the confirmation card.
    if (!alreadyRegistered) {
      await httpThrowing(
        "POST",
        "/v1/devices/register-key",
        { ed25519_pubkey: device.pubkey },
        session,
        guardReadmissionDevice,
      );
    }
    await applyForCurrentSession(session, async () => {
      if (keys.getDevicePubkey() !== device.pubkey || getInstallIdSync() !== device.id)
        throw new SessionChangedError();
    });
  }
  // Write intent BEFORE the consuming POST. Its same-account replay is
  // idempotent even if the response body is lost after the server commits.
  await applyForCurrentSession(session, async () => {
    const db = await getDb();
    const { applyEventMutex } = await import("./projection");
    await applyEventMutex.runExclusive(() =>
      db.withTransactionAsync(async () => {
        const pending = await loadInviteAcceptJournal(session.accountId!);
        const existing = pending.find((item) => item.token === token);
        kind ??= existing?.kind;
        if (!existing)
          pending.push({
            token,
            result: null,
            ...(kind ? { kind } : {}),
            ...(readmissionDevice ? { device: readmissionDevice } : {}),
          });
        await setAppMetaInTx(
          db,
          inviteAcceptJournalKey(session.accountId!),
          JSON.stringify(pending),
        );
        if (kind === "ownership_transfer") await setAppMetaInTx(db, "pending_invite_token", token);
      }),
    );
  });
  const raw = (await httpThrowing(
    confirmedReadmission ? "GET" : "POST",
    confirmedReadmission
      ? `/v1/vaults/invites/requests/${encodeURIComponent(token.slice(2))}/readmission`
      : kind === "ownership_transfer"
        ? `/v1/vaults/ownership-invites/accept`
        : `/v1/vaults/invites/accept`,
    confirmedReadmission
      ? undefined
      : {
          token,
          install_id: getInstallIdSync(),
          admin_invite_version: 1,
          ...(kind === "member_readmission" ? { member_readmission: true } : {}),
        },
    session,
    guardReadmissionDevice,
  )) as AcceptInviteResult;
  await applyForCurrentSession(session, async () => guardReadmissionDevice?.());
  if (
    !raw ||
    typeof raw.vault_id !== "string" ||
    !raw.vault_id ||
    typeof raw.vault_name !== "string" ||
    typeof raw.role !== "string"
  ) {
    throw new Error("invalid invite acceptance response");
  }
  if (raw.admin_invite_event_id !== undefined &&
      (typeof raw.admin_invite_event_id !== "string" ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(raw.admin_invite_event_id)))
    throw new Error("invalid Admin admission response");
  if (
    kind === "ownership_transfer" &&
    (raw.ownership_transferred !== true || !raw.ownership_event_id)
  )
    throw new Error("unconfirmed ownership transfer response");
  if (kind === "member_readmission") {
    if (
      raw.member_readmission !== true ||
      !(
        raw.readmission_pending === true
          ? ["manager", "editor", "clerk", "viewer"]
          : ["owner", "manager", "editor", "clerk", "viewer"]
      ).includes(raw.role) ||
      (raw.readmission_pending !== undefined && typeof raw.readmission_pending !== "boolean") ||
      raw.readmission_device_id !== readmissionDevice?.id ||
      raw.readmission_device_pubkey !== readmissionDevice?.pubkey ||
      (!raw.readmission_pending &&
        (typeof raw.readmission_member_event_id !== "string" ||
          !raw.readmission_member_event_id ||
          typeof raw.readmission_device_event_id !== "string" ||
          !raw.readmission_device_event_id ||
          raw.readmission_member_event_id === raw.readmission_device_event_id))
    )
      throw new Error("unconfirmed member return response");
    raw.readmission_pending = raw.readmission_pending === true;
    raw.readmission_invite_id = token.slice(2);
  } else if (raw.member_readmission) throw new Error("unexpected member return response");
  const limited = raw.visibility && (raw.visibility.own_entries_only || raw.visibility.hide_totals || raw.visibility.hide_members);
  if (limited) {
    await (await import("./limited-access")).markLimitedVault(
      raw.vault_id, session, raw.vault_name, raw.currency, raw.visibility,
    );
  }
  // Acceptance consumes a link. Persist BOTH unfinished obligations before any
  // listing/snapshot/navigation work can fail or the app can be backgrounded.
  // A single transaction prevents a half-recorded join; the original session
  // guards the response so a delayed accept cannot write into another account.
  await applyForCurrentSession(session, async () => {
    const db = await getDb();
    const { applyEventMutex } = await import("./projection");
    await applyEventMutex.runExclusive(() =>
      db.withTransactionAsync(async () => {
        const pending = new Set(
          parsePendingSet(await getAppMetaInTx(db, VAULT_MATERIALIZE_PENDING_KEY)),
        );
        if (!raw.member_readmission && !limited) {
          pending.add(raw.vault_id);
          await setAppMetaInTx(db, VAULT_MATERIALIZE_PENDING_KEY, [...pending].join(","));
          await setAppMetaInTx(db, `witness_emit_pending:${raw.vault_id}`, "1");
        } else {
          // Supersede any stranded obligation from the old, removed join.
          // Only this return journal may now resume this phone's admission.
          pending.delete(raw.vault_id);
          await setAppMetaInTx(db, VAULT_MATERIALIZE_PENDING_KEY, [...pending].join(","));
          await setAppMetaInTx(db, `witness_emit_pending:${raw.vault_id}`, "");
        }
        const journal = await loadInviteAcceptJournal(session.accountId!);
        const item = journal.find((entry) => entry.token === token);
        if (item) item.result = raw;
        await setAppMetaInTx(
          db,
          inviteAcceptJournalKey(session.accountId!),
          JSON.stringify(journal),
        );
        await db.runAsync(
          `UPDATE pending_invitations SET accepted_at = ? WHERE token = ?`,
          Date.now(),
          token,
        );
      }),
    );
  });
  return raw;
}

type PendingInviteAccept = {
  token: string;
  kind?: InviteInfo["kind"];
  device?: { id: string; pubkey: string };
  result: AcceptInviteResult | null;
};
function inviteAcceptJournalKey(accountId: string): string {
  return `invite_accept_pending:${accountId}`;
}
async function loadInviteAcceptJournal(accountId: string): Promise<PendingInviteAccept[]> {
  const raw = await getAppMeta(inviteAcceptJournalKey(accountId));
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value)
      ? value.filter((item) => item && typeof item.token === "string")
      : [];
  } catch {
    return [];
  }
}

/** Resume a previously confirmed join, including a consumed link's remount. */
export async function resumePendingVaultInvite(
  token: string,
  session: SessionSnapshot,
): Promise<AcceptInviteResult | null> {
  const item = await applyForCurrentSession(session, async () =>
    (await loadInviteAcceptJournal(session.accountId!)).find((entry) => entry.token === token),
  );
  if (!item) return null;
  if (item.kind === "member_readmission") return acceptVaultInvite(token, session, item.kind);
  return item.result ?? acceptVaultInvite(token, session, item.kind);
}

export async function clearPendingVaultInvite(
  token: string,
  session: SessionSnapshot,
): Promise<void> {
  await applyForCurrentSession(session, async () => {
    const pending = await loadInviteAcceptJournal(session.accountId!);
    await setAppMeta(
      inviteAcceptJournalKey(session.accountId!),
      JSON.stringify(pending.filter((item) => item.token !== token)),
    );
  });
}

export async function declineVaultInviteLocally(
  token: string,
  expectedSession?: SessionSnapshot,
): Promise<void> {
  if (/^v_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(token)) {
    const { declineVaultMemberRequest } = await import("./vault-member-requests");
    await declineVaultMemberRequest(token.slice(2), expectedSession);
  }
  const work = async () => {
    try {
      const db = await getDb();
      await db.runAsync(
        `UPDATE pending_invitations SET declined_at = ? WHERE token = ?`,
        Date.now(),
        token,
      );
    } catch {}
  };
  if (expectedSession) await applyForCurrentSession(expectedSession, work);
  else await work();
}

// ---------------------------------------------------------------------------
// Accept-then-materialize heal flag
// ---------------------------------------------------------------------------
//
// POST /v1/vaults/invites/accept consumes the invite server-side, but the
// local `vaults` row is only seeded afterwards by recoverJoinedVault. If that
// seed fails (network blip in the window right after the accept), nothing
// else ever creates the row — recoverAllVaults runs only from restore/sign-in
// and reconcileVaultRegistrations only POSTs vaults this device OWNS — so the
// joined kaata stays invisible until a sign-out/in. Mirrors the
// witness_emit_pending pattern (lib/trust/backfill.ts): the accept screen
// stamps the vault_id under this key BEFORE materializing and clears it only
// on success; retryPendingVaultMaterialize sweeps it (safe to re-run —
// seeding is INSERT OR IGNORE and pulls are cursor-idempotent).
// The value is a comma-separated SET of vault_ids, not a single slot: a user
// can accept a second invite before the first heals, and a single slot would
// silently drop the first (leaving that kaata invisible until sign-out/in).
export const VAULT_MATERIALIZE_PENDING_KEY = "vault_materialize_pending";

function parsePendingSet(raw: string | null | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// Add a vault to the pending-materialize set (dedup-preserving). Call BEFORE
// recoverJoinedVault so a crash/kill in the seed window leaves the flag set.
export async function markVaultMaterializePending(vaultId: string): Promise<void> {
  const set = new Set(parsePendingSet(await getAppMeta(VAULT_MATERIALIZE_PENDING_KEY)));
  set.add(vaultId);
  await setAppMeta(VAULT_MATERIALIZE_PENDING_KEY, [...set].join(","));
}

// Remove one vault from the set (call on confirmed materialize success).
export async function clearVaultMaterializePending(vaultId: string): Promise<void> {
  const set = new Set(parsePendingSet(await getAppMeta(VAULT_MATERIALIZE_PENDING_KEY)));
  if (!set.delete(vaultId)) return;
  await setAppMeta(VAULT_MATERIALIZE_PENDING_KEY, [...set].join(","));
}

export async function retryPendingVaultMaterialize(): Promise<void> {
  // recoverJoinedVault lists GET /v1/vaults, which needs the account JWT; a
  // signed-out user keeps the set for after their next sign-in.
  const session = await captureCurrentSession();
  if (!session.jwt || !session.accountId) return;
  const journal = await applyForCurrentSession(session, () =>
    loadInviteAcceptJournal(session.accountId!),
  );
  for (const item of journal) {
    if (item.kind === "member_readmission") {
      try {
        const result = await acceptVaultInvite(item.token, session, item.kind);
        if (!result.readmission_pending) {
          const { recoverMemberReadmission } = await import("./member-readmission-guest");
          if ((await recoverMemberReadmission(result, session)).ready)
            await clearPendingVaultInvite(item.token, session);
        }
      } catch (err) {
        if (err instanceof SessionChangedError) throw err;
        if (
          err instanceof ApiError &&
          (err.status === 403 || err.status === 404 || err.status === 410)
        )
          await clearPendingVaultInvite(item.token, session);
      }
      continue;
    }
    if (item.result) {
      const pending = await applyForCurrentSession(
        session,
        async () =>
          (await getAppMeta(`witness_emit_pending:${item.result!.vault_id}`)) === "1" ||
          parsePendingSet(await getAppMeta(VAULT_MATERIALIZE_PENDING_KEY)).includes(
            item.result!.vault_id,
          ),
      );
      if (!pending) await clearPendingVaultInvite(item.token, session);
      continue;
    }
    try {
      await acceptVaultInvite(item.token, session, item.kind);
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.status === 403 || err.status === 404 || err.status === 410)
      ) {
        await clearPendingVaultInvite(item.token, session);
      }
    }
  }
  const pending = parsePendingSet(await getAppMeta(VAULT_MATERIALIZE_PENDING_KEY));
  if (pending.length === 0) return;
  // Dynamic import: lib/recovery statically imports this module.
  const { recoverJoinedVault } = await import("./recovery");
  for (const vaultId of pending) {
    await applyForCurrentSession(session, async () => {});
    let healed = false;
    try {
      healed = await recoverJoinedVault(vaultId, session);
    } catch (err) {
      // Transient (offline / 5xx) — keep it for the next sweep. A vault that
      // is genuinely gone (invitee removed, vault archived) returns false and
      // stays in the set; the retry is a cheap idempotent GET, never harmful.
      if (__DEV__) console.warn("[vault-api] materialize retry threw", err);
    }
    if (healed) await applyForCurrentSession(session, () => clearVaultMaterializePending(vaultId));
  }
}

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

// Audit log shape. The screens consume `id` as a string (since it's
// rendered into list keys + expand-toggle Sets) and `occurred_at` as a
// human timestamp. We stringify the server's numeric id and surface the
// ms value under both names for forward-compat.
export type AuditEntry = {
  id: string;
  vault_id: string;
  actor_id: string | null;
  kind: string;
  target_id: string | null;
  payload: Record<string, unknown> | null;
  occurred_at: number;
  occurred_at_ms: number;
};

type AuditEntryWire = {
  id: number;
  vault_id: string;
  actor_id: string | null;
  kind: string;
  target_id: string | null;
  payload: unknown;
  occurred_at_ms: number;
};

export type AuditPage = {
  entries: AuditEntry[];
  // String cursor matches the screen's null / non-null discriminator.
  // null means "no more pages"; non-null is opaque from the screen's POV.
  next_cursor: string | null;
  has_more: boolean;
};

export async function fetchAuditLog(
  vaultId: string,
  opts: { cursor: string | null; limit: number },
): Promise<AuditPage> {
  const params = new URLSearchParams();
  if (opts.cursor) params.set("since_id", opts.cursor);
  params.set("limit", String(opts.limit));
  const raw = (await httpThrowing(
    "GET",
    `/v1/vaults/${encodeURIComponent(vaultId)}/audit-log?${params.toString()}`,
  )) as { entries?: AuditEntryWire[]; next_since_id?: number; has_more?: boolean };
  const entries = (raw.entries ?? []).map((e) => ({
    id: String(e.id),
    vault_id: e.vault_id,
    actor_id: e.actor_id,
    kind: e.kind,
    target_id: e.target_id,
    payload:
      e.payload && typeof e.payload === "object" ? (e.payload as Record<string, unknown>) : null,
    occurred_at: e.occurred_at_ms,
    occurred_at_ms: e.occurred_at_ms,
  }));
  const hasMore = Boolean(raw.has_more);
  return {
    entries,
    next_cursor: hasMore && raw.next_since_id ? String(raw.next_since_id) : null,
    has_more: hasMore,
  };
}

// ---------------------------------------------------------------------------
// Phase 5 mesh
// ---------------------------------------------------------------------------

// Registers this device's Ed25519 public key with the backend. Idempotent
// server-side (UPSERT by install_id). pubkey is the raw 32-byte key as
// standard base64 (44 chars including padding) — NOT a PEM envelope.
//
// Most call sites should prefer lib/mesh/device-key.ts:registerDeviceKey()
// which swallows errors for the fire-and-forget sign-in path.
export async function registerDeviceKey(pubkey_b64: string): Promise<void> {
  await httpThrowing("POST", `/v1/devices/register-key`, {
    ed25519_pubkey: pubkey_b64,
  });
}

// M4: issueVaultCredential (POST /v1/vaults/:id/credential) and
// registerVaultPairToken (POST /v1/vaults/:id/pair-tokens) were the legacy
// server VMC-minting + pair-token subsystem. They are deleted with the VMC
// retirement — QR joins are now chain-native (the owner emits the joiner's
// admission over the mesh; no server credential round-trip).

// ---------------------------------------------------------------------------
// M2 membership chain — server witness (docs/m2-membership-chain.md §8.1)
// ---------------------------------------------------------------------------

// Attestation signatures for the calling account + install:
//   device_witness — "account A controls device D" — always present.
//   member_witness — "owner-account O invited account A at role R" — only
//     when a brokered invite exists (the server checked its invite tables;
//     this is what proves owner intent on the online admission path).
// sig_b64 values are Ed25519 over the canonical JSON of the §2 tuples,
// verifiable against the pinned server signing pubkey(s) named by
// server_key_id.
export type MembershipWitnessResponse = {
  server_key_id: string;
  device_witness: { sig_b64: string; issued_at_ms: number };
  member_witness: {
    sig_b64: string;
    issued_at_ms: number;
    inviter_account_id: string;
    role: VaultRole;
  } | null;
};

export async function fetchMembershipWitness(
  vaultId: string,
  session?: SessionSnapshot,
): Promise<MembershipWitnessResponse> {
  return (await httpThrowing(
    "POST",
    `/v1/vaults/${encodeURIComponent(vaultId)}/witness`,
    undefined,
    session,
  )) as MembershipWitnessResponse;
}

// _devUnused keeps tree-shaking honest: getInstallIdSync is referenced
// elsewhere in this file but TS may flag the import as unused in some
// configurations. Touch it here as a no-op.
void getInstallIdSync;
void getDb;
