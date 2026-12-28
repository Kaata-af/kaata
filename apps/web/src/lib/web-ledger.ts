import {
  getWebSession,
  isSameWebSession,
  clearWebSession,
  webRequest,
  webRequestIfNew,
  WebApiError,
  WEB_SESSION_EVENT,
  type WebSession,
} from "./web-auth";
import {
  readWebBrowserValue,
  removeWebBrowserValue,
  writeWebBrowserValue,
} from "./web-browser-storage";
import { WEB_SYNC_HEADERS, observeBookVersion, bookVersion } from "./web-sync-headers";
import type { Lang } from "./language";
import {
  billLanguages,
  canManageBills,
  customerChangesCurrent,
  isCustomerLanguage,
  MAX_CUSTOMER_LANGUAGE_CHANGES,
  sameBillSettings,
  validBillMessage,
  webBillSettings,
  type CustomerBillLanguage,
  type WebBillSettingsUpdate,
} from "./web-bill-settings";
import {
  inventoryChange,
  saveInventory,
  type InventoryChange,
  type TallyStock,
} from "./web-inventory";
import type { InventorySeat } from "./web-inventory-access";
import type { WebVaultMember } from "./web-vault-settings";
import { parseVaultProfiles, type SentInvitation } from "../../../mobile/lib/vault-preferences-model";
import { flushHiddenSharedCustomers } from "./hidden-shared-customers";
import { hawalaNoteKey, type HawalaNotes } from "./web-hawala-notes";
import {
  canActInWebBook,
  limitedWebBook,
  privateWebLedger,
  type BookVisibility,
  type WebLedgerPermission,
} from "./web-visibility";
import {
  type BillLanguage,
  HAWALA_JOURNAL_VERSION,
  hawalaChangePayloads,
  hawalaHistoryRecord,
  hawalaNumbering,
  hawalaRecord,
  hawalaSettlement,
  sameHawalaInput,
  type HawalaChange,
  type HawalaHistoryRecord,
  type HawalaInput,
  type HawalaNumbering,
  type HawalaRecord,
  canonicalGroupIds,
  defaultBillTemplate,
  type ReceiptMethod,
} from "./mobile-domain";
import {
  assertObservedLifecycle,
  buildContext,
  buildOperation,
  entryRef,
  groupName,
  operationPermission,
  personRef,
  privateSettlementBoundary,
  privateSettlementEntries,
  seenBalances,
  staleHawala,
  writablePerson,
  type BuiltOperation,
  type EventDraft,
  type WebOperation,
} from "./web-operations";
import {
  checkWebTransfer,
  closedThrough,
  isTransferAccount,
  type WebTransferReview,
} from "./web-transfer";
import { balanceMap } from "./web-balances";
import { hasArrived, outboxEnabled, queueOperation } from "./web-outbox";
import { requireWebCustomerNumbers } from "./web-customer-numbers";
import {
  bytesToWebBase64,
  canonicalWebEvent,
  canonicalWebJSON,
  nextWebHLC,
  webBase64ToBytes,
  WebLedgerError,
  type SignableWebEvent,
  type WebHLC,
} from "./web-ledger-protocol";

export {
  normalizeWebPhone,
  parseWebEntryAmount,
  webAmountMinor,
  WebLedgerError,
} from "./web-ledger-protocol";
export {
  canArchiveWebPerson,
  discoveredWebPerson,
  emptyWebPeople,
  onlyUnusedInvitations,
} from "./web-operations";
export type WebRole = "owner" | "manager" | "editor" | "clerk" | "viewer";
export type WebVault = {
  rial_version?: number;
  sent_invitations?: SentInvitation[];
  members?: WebVaultMember[] | null;
  vault_id: string;
  can_access_transactions?: boolean;
  inventory_access?: InventorySeat;
  workspace_product?: "personal" | "hawala" | "inventory";
  visibility?: BookVisibility;
  name: string;
  role: WebRole;
  currency: string;
  legacy_currency: string;
  default_entry_currency: string;
  archived_at_ms?: number | null;
  members_count: number;
  vault_trust_anchor_pubkey?: string | null;
};
export type WebCustomerGroup = { id: string; name: string };
export type WebPerson = {
  relationship_id: string;
  user_id: string;
  bill_language?: CustomerBillLanguage;
  name: string;
  phone_e164: string | null;
  released_phone_e164?: string | null;
  // Optional while the web and backend deployments roll out independently.
  created_at?: number;
  last_entry_at?: number | null;
  is_settled?: boolean | null;
  default_entry_currency: string | null;
  note?: string | null;
  note_hlc?: WebHLC | null;
  note_event_id?: string | null;
  customer_number?: string;
  customer_number_hlc?: WebHLC;
  customer_number_event_id?: string;
  archived_at: number | null;
  read_only: boolean;
  read_only_reason: "shared_tab" | "archived" | null;
  settled_through?: Record<string, number>;
  group_ids?: string[];
  shared?: {
    tabs: WebSharedBinding[];
    balances: {
      currency: string;
      recorded: string;
      confirmed: string;
      pending: string;
      // Older servers only return a net amount. Two pending entries can cancel out.
      pending_count?: number;
      private?: string;
    }[];
    pending_for_you: number;
    private_writable?: boolean;
    unused_invitations_only?: boolean;
  } | null;
};
export type WebSharedBinding = {
  id: string;
  group_id?: string | null;
  role: "a" | "b";
  currency: string;
  history_order: string | null;
  linked_at_ms: number | null;
  closed_at_ms: number | null;
  recording_mode: "review" | "notify" | "notify_one_way";
  rev: number;
  unjoined_invitation: boolean;
};
export type WebEntry = {
  receipt_method?: ReceiptMethod | null;
  id: string;
  relationship_id: string;
  type: "debt" | "payment";
  amount_afn: string;
  currency: string;
  note: string | null;
  created_at: number;
  recorded_at_ms?: number;
  updated_at: number;
  current_event_id: string;
  is_deleted: boolean;
  read_only: boolean;
  settled_at: number | null;
  disputed_at?: number | null;
  transfer_id?: string | null;
  hawala_id?: string | null;
  bill_balance?: boolean;
  hawala_description?: {
    sender: string;
    recipient: string;
    sender_account: boolean;
    recipient_account: boolean;
    destination?: string;
    district?: string;
    // The number of this entry's own reference, also after its note was
    // replaced with other words.
    number?: string;
  };
  transfer_side?: "from" | "to" | null;
  balance_exchange?: "source" | "destination" | null;
};
export type WebLedger = {
  // Only a full ledger from a server that verifies number writes advertises this.
  customer_numbers_supported?: boolean;
  auto_customer_numbers?: boolean;
  auto_customer_numbers_hlc?: WebHLC;
  auto_customer_numbers_event_id?: string;
  max_customer_number?: number;
  rial_version?: number;
  has_rial?: boolean;
  vault_id: string;
  visibility?: BookVisibility;
  permissions?: string[];
  member_registered?: boolean;
  name: string;
  role: WebRole;
  currency: string;
  legacy_currency: string;
  default_entry_currency: string;
  enabled_currencies: string[];
  archived_at_ms: number | null;
  server_seq: number;
  hlc_last: WebHLC;
  device_registered: boolean;
  device_pubkey?: string | null;
  people: WebPerson[];
  entries: WebEntry[];
  incomplete_people: number;
  credit_balances_complete?: boolean;
  observed_lifecycle?: boolean;
  shared_private_entries?: WebEntry[];
  customer_groups?: WebCustomerGroup[];
  bill_links_enabled?: boolean;
  can_manage_bill_settings?: boolean;
  can_manage_customer_bill_languages?: boolean;
  bill_language?: BillLanguage;
  bill_messages?: Partial<Record<Lang, string>>;
  // An older server accepts nothing but its own Dari reference as the note of
  // a hawala, and cannot change it later.
  hawala_notes?: boolean;
  // Whose exchange rates this kaata shows, if any. An older server doesn't say,
  // and neither does one that shows somebody only a part of the kaata.
  exchange_rates?: { revision: number; source: string };
};
export type WebEntryInput = {
  receipt_method?: ReceiptMethod | null;
  type: "debt" | "payment";
  amount: string;
  currency: string;
  note: string | null;
  occurred_at_ms: number;
  inventory?: TallyStock;
};
export type WebPersonNoteHistoryPage = {
  entries: { event_id: string; note: string | null; at: number; actor: null }[];
  next_cursor: string | null;
  has_more: boolean;
};
export type SignedPushEvent = {
  event_id: string;
  event_type: string;
  schema_version: number;
  target_id: string;
  relationship_id: string | null;
  actor_account_id: string;
  hlc: { physical_ms: number; logical: number; device_id: string };
  payload: unknown;
  event_sig_b64: string;
  signer_device_pubkey: string;
};
type PushResult = {
  hawala?: HawalaRecord;
  accepted: { event_id: string; server_seq: number }[];
  duplicates: string[];
  rejected: { event_id: string; reason: string }[];
};
type Identity = { installID: string; publicKey: string; privateKey: CryptoKey };
type PendingWrite = {
  rial_version?: number;
  hawala?: HawalaInput;
  change?: HawalaChange;
  installID: string;
  accountID: string;
  vaultID: string;
  fingerprint: string;
  events: SignedPushEvent[];
  result: string;
  inventory?: InventoryChange;
  create?: {
    vault_id: string;
    name: string;
    currency: string;
    created_at_ms: number;
    vault_trust_anchor_pubkey: string;
  };
};
const IDENTITY_KEY = "kaata_web_signing_v1";
const PENDING_KEY = "kaata_web_pending_v1";
let identityPromise: Promise<Identity> | undefined;
let identityInstallID: string | undefined;
let inFlight: Promise<unknown> = Promise.resolve();

function currentSession(): WebSession {
  const session = getWebSession();
  if (!session) {
    // Local expiry occurs before HTTP. Notify the UI and erase this session's
    // signing material just as an authenticated 401 would.
    clearWebSession();
    throw new WebLedgerError("Your session has ended. Sign in again.", "session_expired");
  }
  return session;
}

function assertSession(session: WebSession): void {
  if (!isSameWebSession(getWebSession(), session))
    throw new WebLedgerError("Your account changed. Open the kaata again.", "session_expired");
}

function sessionJSON<T>(key: string): T | null {
  try {
    const value = readWebBrowserValue(key);
    return value ? (JSON.parse(value) as T) : null;
  } catch {
    throw new WebLedgerError(
      "Browser storage is unavailable. Enable it before saving.",
      "secure_storage",
    );
  }
}

function storePending(value: PendingWrite): void {
  try {
    value.rial_version ??= bookVersion(value.vaultID);
    writeWebBrowserValue(PENDING_KEY, JSON.stringify(value));
  } catch {
    throw new WebLedgerError(
      "Browser storage is unavailable. Enable it before saving.",
      "secure_storage",
    );
  }
}

// The last ledger of a few kaatas. As long as nothing changed, the server only
// says so instead of sending all of it again.
type KnownLedger = { session: WebSession; ledger: WebLedger; version: string };
const knownLedgers = new Map<string, KnownLedger>();
const MAX_KNOWN_LEDGERS = 4;

// The signing identity and pending signed batch follow the saved browser
// session across tabs and restarts. A fresh login gets a fresh install identity.
function clearOldIdentity(): void {
  const installID = getWebSession()?.install_id;
  const previousInstallID = identityInstallID;
  if (identityInstallID !== installID) {
    identityPromise = undefined;
    identityInstallID = installID;
    knownLedgers.clear();
  }
  try {
    for (const key of [IDENTITY_KEY, PENDING_KEY]) {
      const value = sessionJSON<{ installID: string }>(key);
      if (value && value.installID === previousInstallID && previousInstallID !== installID)
        removeWebBrowserValue(key);
    }
  } catch {
    /* A later write refuses unavailable or damaged storage. */
  }
}
if (typeof window !== "undefined") {
  window.addEventListener(WEB_SESSION_EVENT, clearOldIdentity);
  clearOldIdentity();
}

export function getWebWriteSupport(): boolean {
  return (
    typeof crypto !== "undefined" && !!crypto.subtle && typeof crypto.randomUUID === "function"
  );
}

async function getIdentity(session: WebSession, mustExist = false): Promise<Identity> {
  if (identityInstallID !== session.install_id) {
    identityPromise = undefined;
    identityInstallID = session.install_id;
  }
  if (!identityPromise) {
    identityPromise = (async () => {
      if (!getWebWriteSupport())
        throw new WebLedgerError(
          "Use an updated browser over HTTPS to save changes.",
          "secure_storage",
        );
      let stored = sessionJSON<{ installID: string; publicKey: string; privateKey: string }>(
        IDENTITY_KEY,
      );
      if (stored?.installID !== session.install_id) stored = null;
      if (mustExist && !stored)
        throw new WebLedgerError(
          "This browser's signing key is missing. Sign out and sign in again before saving.",
          "signing_key_missing",
        );
      try {
        if (!stored) {
          const pair = (await crypto.subtle.generateKey("Ed25519", true, [
            "sign",
            "verify",
          ])) as CryptoKeyPair;
          stored = {
            installID: session.install_id,
            publicKey: bytesToWebBase64(
              new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
            ),
            privateKey: bytesToWebBase64(
              new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey)),
            ),
          };
          assertSession(session);
          writeWebBrowserValue(IDENTITY_KEY, JSON.stringify(stored));
        }
        const privateKey = await crypto.subtle.importKey(
          "pkcs8",
          webBase64ToBytes(stored.privateKey),
          "Ed25519",
          false,
          ["sign"],
        );
        const publicKey = await crypto.subtle.importKey(
          "raw",
          webBase64ToBytes(stored.publicKey),
          "Ed25519",
          false,
          ["verify"],
        );
        const probe = new TextEncoder().encode("kaata-web-device");
        const signed = await crypto.subtle.sign("Ed25519", privateKey, probe);
        if (!(await crypto.subtle.verify("Ed25519", publicKey, signed, probe)))
          throw new Error("key mismatch");
        assertSession(session);
        return { installID: session.install_id, publicKey: stored.publicKey, privateKey };
      } catch {
        throw new WebLedgerError(
          "This browser could not prepare secure saving. Enable browser storage and use an updated Chrome, Edge, Firefox, or Safari.",
          "secure_storage",
        );
      }
    })().catch((error) => {
      identityPromise = undefined;
      throw error;
    });
  }
  return identityPromise;
}

export type WebVaultList = {
  vaults: WebVault[];
  last_web_vault_id?: string | null;
};

export async function listWebVaults(): Promise<WebVaultList> {
  const session = currentSession();
  const result = await webRequest<WebVaultList>("/v1/vaults", { headers: WEB_SYNC_HEADERS });
  assertSession(session);
  result.vaults.forEach(parseVaultProfiles);
  void flushHiddenSharedCustomers(null).catch(() => {});
  return result;
}

export async function saveLastWebVault(session: WebSession, vaultID: string, ifUnset: boolean) {
  assertSession(session);
  await webRequest("/v1/vaults/last-web", {
    method: "PUT",
    headers: WEB_SYNC_HEADERS,
    body: JSON.stringify({ vault_id: vaultID, if_unset: ifUnset }),
    keepalive: true,
    signal: AbortSignal.timeout?.(5_000),
  });
}

export function rememberWebLedger(session: WebSession, ledger: WebLedger, version: string) {
  knownLedgers.delete(ledger.vault_id);
  knownLedgers.set(ledger.vault_id, { session, ledger, version });
  if (knownLedgers.size > MAX_KNOWN_LEDGERS) knownLedgers.delete(knownLedgers.keys().next().value!);
}

export function webLedgerVersion(ledger: WebLedger): string | undefined {
  const known = knownLedgers.get(ledger.vault_id);
  return known?.ledger === ledger ? known.version : undefined;
}

export async function getWebLedger(vaultID: string, signal?: AbortSignal): Promise<WebLedger> {
  const session = currentSession();
  const saved = knownLedgers.get(vaultID);
  const known = saved && isSameWebSession(saved.session, session) ? saved : undefined;
  const answer = await webRequestIfNew<WebLedger>(
    `/v1/sync/ledger?vault_id=${encodeURIComponent(vaultID)}`,
    { headers: WEB_SYNC_HEADERS, signal },
    known?.version,
  );
  assertSession(session);
  if (answer && answer.value.vault_id !== vaultID)
    throw new WebLedgerError("The selected kaata changed.", "permission_denied");
  // Personal preferences can change on another phone without changing the ledger ETag.
  if (!limitedWebBook(answer?.value ?? known!.ledger))
    void flushHiddenSharedCustomers(vaultID).catch(() => {});
  if (!answer) {
    observeBookVersion(vaultID, known!.ledger.rial_version ?? 0);
    return known!.ledger;
  }
  const ledger = privateWebLedger(answer.value);
  observeBookVersion(vaultID, ledger.rial_version ?? 0);
  if (answer.version) rememberWebLedger(session, ledger, answer.version);
  else knownLedgers.delete(vaultID);
  return ledger;
}

function validWebPersonNoteHistory(
  value: unknown,
  previousCursor?: string | null,
): value is WebPersonNoteHistoryPage {
  if (!value || typeof value !== "object") return false;
  const page = value as Record<string, unknown>;
  return (
    Array.isArray(page.entries) &&
    page.entries.length <= 50 &&
    page.entries.every(
      (row) =>
        row &&
        typeof row === "object" &&
        typeof row.event_id === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.event_id) &&
        (row.note === null ||
          (typeof row.note === "string" && Array.from(row.note).length <= 2000)) &&
        typeof row.at === "number" &&
        Number.isSafeInteger(row.at) &&
        row.at >= 0 &&
        row.at <= 8_640_000_000_000_000 &&
        Number.isFinite(new Date(row.at).getTime()) &&
        row.actor === null,
    ) &&
    typeof page.has_more === "boolean" &&
    (page.next_cursor === null ||
      (typeof page.next_cursor === "string" && page.next_cursor.length <= 1024)) &&
    (!page.has_more ||
      (page.entries.length > 0 &&
        typeof page.next_cursor === "string" &&
        page.next_cursor.length > 0 &&
        page.next_cursor !== previousCursor))
  );
}

export async function getWebPersonNoteHistory(
  ledger: WebLedger,
  person: WebPerson,
  cursor?: string | null,
): Promise<WebPersonNoteHistoryPage> {
  const session = currentSession();
  if (!ledger.people.some((row) => row.relationship_id === person.relationship_id))
    throw new WebLedgerError("This person is no longer available.", "person_missing");
  const query = new URLSearchParams({
    vault_id: ledger.vault_id,
    relationship_id: person.relationship_id,
  });
  if (cursor) query.set("cursor", cursor);
  const page = await webRequest<unknown>(`/v1/sync/person-notes?${query}`, {
    headers: WEB_SYNC_HEADERS,
  }).catch((error: unknown) => {
    if (error instanceof WebApiError && error.code === "invalid_response") return undefined;
    throw error;
  });
  assertSession(session);
  if (!validWebPersonNoteHistory(page, cursor))
    throw new WebLedgerError(
      "Note history is not available yet. Try again after refreshing.",
      "notes_history_unavailable",
    );
  return page;
}

async function signDrafts(
  session: WebSession,
  identity: Identity,
  vaultID: string,
  frontier: WebHLC,
  drafts: EventDraft[],
): Promise<SignedPushEvent[]> {
  const events: SignedPushEvent[] = [];
  let hlc = frontier;
  for (const draft of drafts) {
    hlc = nextWebHLC(hlc, session.install_id);
    const event: SignableWebEvent = {
      event_id: draft.eventID ?? crypto.randomUUID(),
      event_type: draft.type,
      vault_id: vaultID,
      target_id: draft.target,
      relationship_id: draft.relationship ?? null,
      hlc,
      device_id: session.install_id,
      actor_account_id: session.account_id,
      payload_schema: 1,
      payload: draft.payload,
    };
    const signature = await crypto.subtle.sign(
      "Ed25519",
      identity.privateKey,
      canonicalWebEvent(event) as Uint8Array<ArrayBuffer>,
    );
    events.push({
      event_id: event.event_id,
      event_type: event.event_type,
      schema_version: 1,
      target_id: event.target_id,
      relationship_id: event.relationship_id,
      actor_account_id: session.account_id,
      hlc: { physical_ms: hlc.pms, logical: hlc.l, device_id: hlc.did },
      payload: draft.payload,
      event_sig_b64: bytesToWebBase64(new Uint8Array(signature)),
      signer_device_pubkey: identity.publicKey,
    });
  }
  assertSession(session);
  return events;
}

const journalHeaders = { ...WEB_SYNC_HEADERS, "X-Kaata-Hawala": HAWALA_JOURNAL_VERSION };

async function pushEvents(
  session: WebSession,
  vaultID: string,
  events: SignedPushEvent[],
  hawala?: HawalaInput,
  change?: HawalaChange,
  offline?: boolean,
): Promise<HawalaRecord | undefined> {
  assertSession(session);
  // Derive the atomic route from the signed payload on both send and replay.
  // Never submit a transfer as two independently accepted tallies.
  const transfer = events.some(
    ({ payload }) => payload && typeof payload === "object" && "transfer_id" in payload,
  );
  const exchange = events.some(
    ({ payload }) => payload && typeof payload === "object" && "balance_exchange" in payload,
  );
  const move = events.some(({ payload }) => payload && typeof payload === "object" && "entry_move_id" in payload);
  const route = change
    ? "/v1/sync/hawala-change"
    : move ? "/v1/sync/entry-move" : hawala
      ? "/v1/sync/hawala"
      : exchange
        ? "/v1/sync/balance-exchange"
        : transfer
          ? "/v1/sync/transfer"
          : "/v1/sync/push";
  const result = await webRequest<PushResult>(route, {
    method: "POST",
    headers: hawala ? journalHeaders : WEB_SYNC_HEADERS,
    body: JSON.stringify({
      vault_id: vaultID,
      device_id: session.install_id,
      events,
      hawala,
      change,
      // Left out unless it is true, because it is only known for a new hawala.
      offline: offline || undefined,
    }),
  }).catch((error) => {
    if (move && error instanceof WebApiError && (error.status === 404 || error.status === 405) &&
      (error.code === "request_failed" || error.code === "not_found" || error.code === "method_not_allowed"))
      throw new WebLedgerRejection("This server cannot move a tally yet.", "entry_move_unsupported");
    throw error;
  });
  assertSession(session);
  // Ordinary pushes admit deletions independently. Keep event identity on
  // mixed replies, including a retry that returns duplicate acknowledgements.
  if (events.length > 1 && events.every((e) => e.event_type === "entry_deleted") && result.rejected.length) {
    const saved = new Set([...result.accepted.map((e) => e.event_id), ...result.duplicates]);
    const rejected = new Map(result.rejected.map((e) => [e.event_id, e.reason]));
    const outcomes = events.map(({ event_id, target_id }) => {
      const reason = rejected.get(event_id);
      if (saved.has(event_id) === !!reason)
        throw new WebLedgerError("Incomplete deletion response.", "pending_write");
      return { entryId: target_id, eventId: event_id, status: reason ? "refused" as const : "recorded" as const, reason };
    });
    throw new WebDeletionRejection(outcomes);
  }
  if (result.rejected.length) {
    const reason = result.rejected[0].reason;
    if (((transfer || hawala) && reason === "transfer_customer_pending") || (move && reason === "entry_move_pending"))
      throw Object.assign(
        new WebLedgerError("Wait for both customers to finish syncing.", "pending_write"),
        { cause: reason },
      );
    throw new WebLedgerRejection(
      reason === "credit_limit_exceeded"
        ? "This entry exceeds the credit limit set for this person."
        : reason === "insufficient_role"
          ? "Your access changed. Refresh this kaata before saving."
          : "Kaata refused this change. Refresh the ledger and try again.",
      reason,
    );
  }
  const accepted = new Set([
    ...result.accepted.map((event) => event.event_id),
    ...result.duplicates,
  ]);
  if (events.some((event) => !accepted.has(event.event_id)))
    throw new WebLedgerError(
      "Saving could not be confirmed. Try the same action again.",
      "pending_write",
    );
  if (hawala) {
    const confirmed = hawalaRecord(result.hawala);
    if (
      confirmed.revision <= (change?.expected_revision ?? 0) ||
      !!confirmed.cancelled !== (change?.action === "cancel") ||
      !sameHawalaInput(confirmed, hawala)
    )
      throw new WebLedgerError("Hawala confirmation missing.", "pending_write");
    return confirmed;
  }
}

export class WebLedgerRejection extends WebLedgerError {
  constructor(
    message: string,
    public reason: string,
  ) {
    super(message, reason);
  }
}

export class WebDeletionRejection extends WebLedgerRejection {
  constructor(public outcomes: {
    entryId: string; eventId: string; status: "pending" | "recorded" | "refused"; reason?: string;
  }[]) {
    super("Check deletion results.", outcomes.find((row) => row.reason)?.reason ?? "refused");
  }
}

function checkDeviceKey(identity: Identity, ledger: WebLedger) {
  if (
    ledger.device_registered &&
    ledger.device_pubkey &&
    ledger.device_pubkey !== identity.publicKey
  )
    throw new WebLedgerError(
      "This browser's signing key changed. Sign out and sign in again.",
      "signing_key_missing",
    );
}

async function admitDevice(
  session: WebSession,
  identity: Identity,
  ledger: WebLedger,
): Promise<WebLedger> {
  const needsMembership = limitedWebBook(ledger) && ledger.member_registered === false;
  checkDeviceKey(identity, ledger);
  if (ledger.device_registered && !needsMembership) return ledger;
  assertSession(session);
  await webRequest("/v1/devices/register-key", {
    method: "POST",
    body: JSON.stringify({ ed25519_pubkey: identity.publicKey }),
  });
  assertSession(session);
  const witness = await webRequest<{
    server_key_id: string;
    device_witness: { sig_b64: string; issued_at_ms: number };
    member_witness?: {
      role: WebRole;
      sig_b64: string;
      issued_at_ms: number;
      inviter_account_id: string;
    } | null;
  }>(`/v1/vaults/${encodeURIComponent(ledger.vault_id)}/witness`, { method: "POST" });
  assertSession(session);
  const drafts: EventDraft[] = [];
  if (needsMembership) {
    if (!witness.member_witness || witness.member_witness.role !== ledger.role)
      throw new WebLedgerError("Your membership could not be verified.", "permission_denied");
    const { role, ...member } = witness.member_witness;
    drafts.push({
      type: "vault_member_added",
      target: session.account_id,
      payload: {
        account_id: session.account_id,
        role,
        witness: { ...member, server_key_id: witness.server_key_id },
      },
    });
  }
  if (!ledger.device_registered) {
    drafts.push({
      type: "vault_device_added",
      target: session.install_id,
      payload: {
        account_id: session.account_id,
        device_id: session.install_id,
        device_pubkey: identity.publicKey,
        witness: { ...witness.device_witness, server_key_id: witness.server_key_id },
      },
    });
  }
  const events = await signDrafts(session, identity, ledger.vault_id, ledger.hlc_last, drafts);
  await pushEvents(session, ledger.vault_id, events);
  const fresh = await getWebLedger(ledger.vault_id);
  assertSession(session);
  if (!fresh.device_registered || (needsMembership && fresh.member_registered === false))
    throw new WebLedgerError(
      "This browser is not yet authorized to save. Try again.",
      "device_unverified",
    );
  return fresh;
}

function assertCanWrite(ledger: WebLedger, action: WebLedgerPermission): void {
  if (!canActInWebBook(ledger, action)) {
    throw new WebLedgerError(
      "You do not have permission to make this change.",
      "permission_denied",
    );
  }
}

export function signWebBillBalance(
  session: WebSession,
  vaultID: string,
  eventID: string,
  customerID: string,
  draft: EventDraft & { relationship: string },
) {
  const permission = draft.type === "entry_deleted" ? "entry.delete"
    : draft.type === "entry_amended" ? "entry.amend" : "entry.create";
  return serialized(async () => {
    assertSession(session);
    let ledger = await getWebLedger(vaultID);
    assertCanWrite(ledger, permission);
    const identity = await getIdentity(session, ledger.device_registered);
    ledger = await admitDevice(session, identity, ledger);
    assertCanWrite(ledger, permission);
    const customer = writablePerson(ledger, draft.relationship);
    if (customer.user_id !== customerID)
      throw new WebLedgerError(
        "This customer changed. Refresh and review the sale.",
        "stale_person",
      );
    const [event] = await signDrafts(session, identity, vaultID, ledger.hlc_last, [
      { ...draft, eventID },
    ]);
    return event;
  });
}

type PendingLine = { name?: string; amount?: string; currency?: string };

export class WebPendingUnitChange extends WebLedgerError {
  constructor(
    readonly book: string,
    readonly lines: PendingLine[],
    readonly stockOnly: boolean,
    readonly remove: () => Promise<void>,
  ) {
    super("Review this pending change in its original currency.", "book_changed");
  }
}

function pendingLines(ledger: WebLedger, pending: PendingWrite): PendingLine[] {
  if (pending.hawala) {
    const { sender, recipient, amount_minor, currency } = pending.hawala;
    return [{ name: sender.name + " · " + recipient.name, amount: String(amount_minor / 100), currency }];
  }
  return pending.events.map((event) => {
    const person = ledger.people.find((row) => row.relationship_id === event.relationship_id);
    // Only the signed values are in the original unit. The ledger may already be in Toman.
    const payload = event.payload as Record<string, unknown> | null;
    const values = (payload?.changes ?? payload?.move_before ?? payload) as Record<string, unknown> | null;
    const amount = values?.amount_afn;
    const currency = values?.currency;
    return {
      name: person?.name ?? (typeof payload?.name === "string" ? payload.name : undefined),
      amount: typeof amount === "number" || typeof amount === "string" ? String(amount) : undefined,
      currency: typeof currency === "string" ? currency : undefined,
    };
  });
}

async function replayPending(
  session: WebSession,
  pending: PendingWrite,
  retry = false,
  onHawala?: (record: HawalaRecord) => void,
): Promise<string> {
  assertSession(session);
  if (retry && !pending.create) {
    const latest = await getWebLedger(pending.vaultID);
    assertSession(session);
    if ((pending.rial_version ?? 0) !== (latest.rial_version ?? 0)) {
      const arrived = hasArrived(latest, pending);
      // A linked stock write has its own request. A visible tally only confirms the first part.
      if (arrived && !pending.inventory) {
        removePending(pending);
        return pending.result;
      }
      const stockOnly = !!pending.inventory && (arrived || !pending.events.length);
      throw new WebPendingUnitChange(latest.name, pendingLines(latest, pending), stockOnly, () =>
        serialized(async () => {
          assertSession(session);
          // The notice may have been open while another tab replaced this batch.
          if (readWebBrowserValue(PENDING_KEY) !== JSON.stringify(pending))
            throw new WebLedgerError("A different save needs confirmation.", "pending_write");
          removePending(pending);
        }),
      );
    }
    for (const event of pending.events) {
      const payload = event.payload as { customer_number?: string; key?: string } | null;
      if ((event.event_type === "person_added" && payload?.customer_number) ||
          (event.event_type === "vault_setting_set" &&
            (payload?.key === "auto_customer_numbers" || payload?.key?.startsWith("customer_number:"))))
        requireWebCustomerNumbers(latest);
    }
  }
  if (pending.installID !== session.install_id || pending.accountID !== session.account_id)
    throw new WebLedgerError("Your account changed. Sign in again.", "session_expired");
  if (
    retry &&
    pending.events.some((event) =>
      ["person_archived", "person_unarchived", "entry_settled"].includes(event.event_type),
    )
  ) {
    assertObservedLifecycle(await getWebLedger(pending.vaultID));
    assertSession(session);
  }
  let confirmedHawala: HawalaRecord | undefined;
  try {
    if (pending.create) {
      await webRequest("/v1/vaults", {
        method: "POST",
        headers: WEB_SYNC_HEADERS,
        body: JSON.stringify(pending.create),
      });
      assertSession(session);
    }
    if (pending.events.length || pending.hawala)
      confirmedHawala = await pushEvents(
        session,
        pending.vaultID,
        pending.events,
        pending.hawala,
        pending.change,
      );
  } catch (error) {
    // Explicit rejection is final for this batch. Network failures leave the
    // exact signed IDs available for safe retry instead of minting duplicates.
    if (
      error instanceof WebLedgerRejection ||
      (pending.hawala && error instanceof WebApiError && [409, 422].includes(error.status)) ||
      (error instanceof WebApiError && [400, 403, 404, 413, 426].includes(error.status))
    ) {
      removePending(pending);
    }
    throw error;
  }
  if (pending.inventory) {
    // The ledger write succeeded. Persist only its stock change for retries,
    // never create another tally after a lost response from inventory.
    const change = pending.inventory;
    try {
      assertSession(session);
      if (change.id !== pending.result || (change.kind !== "private" && change.kind !== "shared"))
        throw new Error("Invalid pending stock link");
      if (pending.events.length && readWebBrowserValue(PENDING_KEY) === JSON.stringify(pending)) {
        const confirmed = { ...pending, events: [] };
        storePending(confirmed);
        pending = confirmed;
      }
      await saveInventory(
        { session, vaultID: pending.vaultID, signal: new AbortController().signal },
        change,
      );
    } catch (cause) {
      const retryable = !(
        cause instanceof WebApiError &&
        ([400, 403, 409, 410, 413, 422].includes(cause.status) ||
          (cause.status === 404 && cause.code !== "tally_missing"))
      );
      if (!retryable) removePending(pending);
      throw new WebStockError(change, retryable);
    }
  }
  removePending(pending);
  if (confirmedHawala) onHawala?.(confirmedHawala);
  return pending.result;
}

export class WebStockError extends Error {
  constructor(
    readonly change: InventoryChange,
    readonly retryable: boolean,
  ) {
    super("Tally saved, stock unconfirmed");
  }
}

// Shared tallies already have their own idempotent save protocol. Only queue
// this book's private stock link once the other protocol confirms the entry.
export function saveTallyStock(session: WebSession, vaultID: string, change: InventoryChange) {
  return serialized(async () => {
    assertSession(session);
    const pending = readPending(session);
    if (pending) {
      if (pending.vaultID !== vaultID || pending.inventory?.mutation_id !== change.mutation_id)
        throw new WebLedgerError("Finish the pending save first.", "pending_write");
      return replayPending(session, pending, true);
    }
    const item: PendingWrite = {
      installID: session.install_id,
      accountID: session.account_id,
      vaultID,
      result: change.id,
      fingerprint: change.mutation_id,
      inventory: change,
      events: [],
    };
    storePending(item);
    return replayPending(session, item);
  });
}

function removePending(pending: PendingWrite): void {
  // A late response from a signed-out account must not remove a new account's
  // batch. Shared storage can change while the request is in flight.
  if (readWebBrowserValue(PENDING_KEY) === JSON.stringify(pending))
    removeWebBrowserValue(PENDING_KEY);
}

function readPending(session: WebSession): PendingWrite | null {
  assertSession(session);
  const pending = sessionJSON<PendingWrite>(PENDING_KEY);
  if (
    pending &&
    (pending.installID !== session.install_id || pending.accountID !== session.account_id)
  ) {
    // An expired session may have left a batch before this page was opened.
    // It cannot authorize writes for the new credential or block its saves.
    assertSession(session);
    removePending(pending);
    return null;
  }
  return pending;
}

export function hasPendingWebWrite(): boolean {
  try {
    const session = getWebSession();
    return !!session && !!readPending(session);
  } catch {
    return false;
  }
}

async function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = async (): Promise<T> => {
    if (typeof navigator !== "undefined" && navigator.locks) {
      return await navigator.locks.request(
        `kaata-write:${currentSession().install_id}`,
        async () => await task(),
      );
    }
    return await task();
  };
  const result = inFlight.then(run, run);
  inFlight = result.catch(() => {});
  return result;
}

// Notes and edits also return the relationship ID. An inline customer retry
// must never submit one of those writes if another tab replaced the batch.
function pendingPersonCreation(pending: PendingWrite): string | null {
  const event = pending.events?.[0];
  if (
    !event ||
    pending.events.length !== 1 ||
    event.event_type !== "person_added" ||
    !event.event_sig_b64 ||
    event.actor_account_id !== pending.accountID ||
    event.hlc?.device_id !== pending.installID ||
    !event.relationship_id ||
    event.relationship_id !== pending.result
  )
    return null;
  return event.relationship_id;
}

export function retryPendingWebWrite(expectedPersonID?: string): Promise<string | null> {
  const session = currentSession();
  return serialized(async () => {
    assertSession(session);
    const pending = readPending(session);
    if (!pending) return null;
    if (expectedPersonID !== undefined && pendingPersonCreation(pending) !== expectedPersonID)
      throw new WebLedgerError("A different save needs confirmation.", "pending_write");
    await replayPending(session, pending, true);
    return pending.vaultID;
  });
}

function writeFingerprint(ledger: WebLedger, operation: unknown) {
  return canonicalWebJSON({ vault: ledger.vault_id, operation });
}

async function write(
  ledger: WebLedger,
  operation: unknown,
  action: WebLedgerPermission,
  build: (fresh: WebLedger) => BuiltOperation,
  stock?: TallyStock,
  onHawala?: (record: HawalaRecord) => void,
): Promise<string> {
  const session = currentSession();
  return serialized(async () => {
    assertSession(session);
    const fingerprint = writeFingerprint(ledger, operation);
    const pending = readPending(session);
    if (pending) {
      if (pending.fingerprint !== fingerprint)
        throw new WebLedgerError(
          "A previous save still needs confirmation. Retry that save before making another change.",
          "pending_write",
        );
      return replayPending(session, pending, true, onHawala);
    }
    let fresh = await getWebLedger(ledger.vault_id);
    if ((fresh.rial_version ?? 0) !== (ledger.rial_version ?? 0))
      throw new WebLedgerError("Reopen this book before saving.", "book_changed");
    assertSession(session);
    assertCanWrite(fresh, action);
    const identity = await getIdentity(session, fresh.device_registered);
    fresh = await admitDevice(session, identity, fresh);
    assertCanWrite(fresh, action);
    const { drafts, result, hawala, change } = build(fresh);
    if (!drafts.length && !stock && !hawala) return result;
    const events = drafts.length
      ? await signDrafts(session, identity, fresh.vault_id, fresh.hlc_last, drafts)
      : [];
    const item: PendingWrite = {
      installID: session.install_id,
      accountID: session.account_id,
      vaultID: fresh.vault_id,
      fingerprint,
      events,
      result,
      ...(hawala ? { hawala } : {}),
      ...(change ? { change } : {}),
      ...(stock ? { inventory: inventoryChange(stock, result, stock.base_revision) } : {}),
    };
    // Required before HTTP: storage failure must not risk an unrepeatable save.
    storePending(item);
    return replayPending(session, item, false, onHawala);
  });
}

function save(
  ledger: WebLedger,
  operation: WebOperation,
  review?: (fresh: WebLedger) => unknown,
  { onHawala, replaces }: { onHawala?: (record: HawalaRecord) => void; replaces?: string } = {},
): Promise<string> {
  const context = buildContext(crypto.randomUUID());
  // Plain data, without the fields that were never filled in.
  operation = JSON.parse(JSON.stringify(operation));
  const stock =
    operation.action === "entry-create" || operation.action === "entry-edit"
      ? operation.input.inventory
      : undefined;
  const now = () =>
    write(
      ledger,
      operation,
      operationPermission(operation),
      (fresh) => {
        review?.(fresh);
        return buildOperation(fresh, operation, context);
      },
      stock,
      onHawala,
    );
  if (replaces) return queueOperation(ledger, operation, replaces);
  // An unconfirmed save is on no list, and people would record it a second time.
  if (limitedWebBook(ledger) || !outboxEnabled() || hasPendingWebWrite()) return now();
  return queueOperation(ledger, operation).catch((error) => {
    // This browser cannot keep it, and nothing was kept. The server still can.
    if (error?.code === "secure_storage" && navigator.onLine) return now();
    throw error;
  });
}

// The outbox signs and sends through these. It holds the same lock as every
// other save, so two saves never get the same place in the ledger's clock.

/** Refuses now what this browser could not sign later. */
export async function prepareRialReview(ledger: WebLedger): Promise<void> {
  if (ledger.device_registered || ledger.role !== "owner") return;
  const session = currentSession();
  await serialized(async () => {
    const fresh = await getWebLedger(ledger.vault_id);
    await admitDevice(session, await getIdentity(session, fresh.device_registered), fresh);
  });
}

export async function prepareWebSigning(session: WebSession, ledger: WebLedger): Promise<void> {
  checkDeviceKey(await getIdentity(session, ledger.device_registered), ledger);
}

export function signWebOperation(
  session: WebSession,
  ledger: WebLedger,
  permission: WebLedgerPermission,
  build: (fresh: WebLedger) => (EventDraft & { eventID: string })[],
): Promise<{ ledger: WebLedger; events: SignedPushEvent[] }> {
  return serialized(async () => {
    assertSession(session);
    assertCanWrite(ledger, permission);
    const identity = await getIdentity(session, ledger.device_registered);
    const fresh = await admitDevice(session, identity, ledger).catch((error) => {
      // The server refused this browser, and not what the person did.
      if (!(error instanceof WebLedgerRejection)) throw error;
      const unverified = new WebLedgerError("Not authorized to save yet.", "device_unverified");
      throw Object.assign(unverified, { cause: error.reason });
    });
    assertCanWrite(fresh, permission);
    const drafts = build(fresh);
    return {
      ledger: fresh,
      events: await signDrafts(session, identity, fresh.vault_id, fresh.hlc_last, drafts),
    };
  });
}

export async function pushWebOperation(
  session: WebSession,
  vaultID: string,
  events: SignedPushEvent[],
  hawala?: HawalaInput,
  offline?: boolean,
): Promise<HawalaRecord | undefined> {
  return pushEvents(session, vaultID, events, hawala, undefined, offline);
}

type WebPersonInput = { name: string; phone_e164?: string | null; customer_number?: string | null };

function personCreateOperation(input: WebPersonInput): WebOperation {
  return { action: "person-create", ...input };
}

export function pendingWebPersonID(ledger: WebLedger, input: WebPersonInput): string | null {
  try {
    const session = getWebSession();
    const pending = session && readPending(session);
    if (
      !pending ||
      pending.vaultID !== ledger.vault_id ||
      pending.fingerprint !== writeFingerprint(ledger, personCreateOperation(input))
    )
      return null;
    return pendingPersonCreation(pending);
  } catch {
    return null;
  }
}

export function createWebPerson(ledger: WebLedger, input: WebPersonInput): Promise<string> {
  return save(ledger, personCreateOperation(input));
}

export async function setWebCustomerNumber(ledger: WebLedger, original: WebPerson, input: string | null) {
  await save(ledger, {
    action: "person-number",
    person: personRef(original),
    previous: original.customer_number_event_id,
    value: input,
  });
}

export async function setWebAutoCustomerNumbers(ledger: WebLedger, enabled: boolean) {
  await save(ledger, {
    action: "auto-customer-numbers",
    previous: ledger.auto_customer_numbers_event_id,
    enabled,
  });
}

export function addDiscoveredWebPerson(
  ledger: WebLedger,
  accountID: string,
  name: string,
): Promise<string> {
  return save(ledger, { action: "person-discovered", account: accountID, name });
}

export async function updateWebPerson(
  ledger: WebLedger,
  original: WebPerson,
  input: { name: string; phone_e164?: string | null },
): Promise<void> {
  const { name, phone_e164 } = original;
  await save(ledger, {
    action: "person-edit",
    person: { ...personRef(original), name, phone_e164 },
    ...input,
  });
}

export function archiveWebPerson(ledger: WebLedger, person: WebPerson): Promise<void> {
  return archiveWebPeople(ledger, [person]);
}

export async function restoreWebPerson(ledger: WebLedger, person: WebPerson): Promise<{ phoneTaken: boolean }> {
  const result = await save(ledger, { action: "people-restore", people: [personRef(person)] });
  return { phoneTaken: result === "phone_taken" };
}

/** Everything as it was before they were removed, their numbers too. */
export function undoWebArchive(ledger: WebLedger, people: readonly WebPerson[]): Promise<void> {
  // The page this comes from may be older than the removal. To it there would
  // be nothing to undo.
  const removed = new Set(people.map((person) => person.relationship_id));
  const now = Date.now();
  const after = {
    ...ledger,
    people: ledger.people.map((row) =>
      removed.has(row.relationship_id) ? { ...row, archived_at: row.archived_at ?? now } : row,
    ),
  };
  return inBatches(people, (batch) =>
    save(after, {
      action: "people-restore",
      people: batch.map((person) => ({ ...personRef(person), phone_e164: person.phone_e164 })),
    }),
  );
}

// Bound each signed request. Ordinary sync can accept only part of a selection.
const BATCH = 50;
async function inBatches<T>(rows: readonly T[], save: (batch: readonly T[]) => Promise<unknown>) {
  for (let at = 0; at < rows.length; at += BATCH) await save(rows.slice(at, at + BATCH));
}

export function archiveWebPeople(ledger: WebLedger, people: readonly WebPerson[]): Promise<void> {
  return inBatches(people, (batch) => {
    const refs = batch.map(personRef);
    return save(ledger, {
      action: "people-archive",
      people: refs,
      seen: seenBalances(ledger, refs),
    });
  });
}

export function privateWebSettlementCurrencies(ledger: WebLedger, person: WebPerson): string[] {
  if (
    ledger.observed_lifecycle !== true ||
    person.archived_at != null ||
    !canActInWebBook(ledger, "entry.amend")
  )
    return [];
  const entries = privateSettlementEntries(ledger, person);
  if (!entries) return [];
  const currencies = new Set(
    entries
      .filter((row) => row.relationship_id === person.relationship_id && !row.is_deleted)
      .map((row) => row.currency),
  );
  return [...currencies]
    .filter((currency) => {
      try {
        privateSettlementBoundary(ledger, person, currency);
        return true;
      } catch {
        return false;
      }
    })
    .sort();
}

export async function settleWebPerson(
  ledger: WebLedger,
  person: WebPerson,
  currency: string,
): Promise<void> {
  await save(ledger, { action: "person-settle", person: personRef(person), currency });
}

/** Private staff instructions are independent of shared financial history. */
export async function updateWebPersonNote(
  ledger: WebLedger,
  original: WebPerson,
  input: string | null,
): Promise<void> {
  const note = input?.trim() || null;
  if (note !== null && Array.from(note).length > 2000)
    throw new WebLedgerError(
      "Keep the customer note within 2,000 characters.",
      "invalid_person_note",
    );
  await save(ledger, {
    action: "person-note",
    person: {
      ...personRef(original),
      note: original.note ?? null,
      note_event_id: original.note_event_id,
      note_hlc: original.note_hlc,
    },
    note,
  });
}

function currencyChoices(defaultCurrency: string, enabled: readonly string[]): string[] {
  if (
    !/^[A-Z]{3}$/.test(defaultCurrency) ||
    enabled.length < 1 ||
    enabled.length > 64 ||
    enabled.some((code) => !/^[A-Z]{3}$/.test(code)) ||
    new Set(enabled).size !== enabled.length ||
    !enabled.includes(defaultCurrency)
  )
    throw new WebLedgerError(
      "Choose up to 64 different currencies, including the default currency.",
      "invalid_currencies",
    );
  return [...enabled];
}

/** Changes future choices only; the book's immutable legacy denomination stays intact. */
export async function updateWebCurrencies(
  ledger: WebLedger,
  input: { default_entry_currency: string; enabled_currencies: string[] },
): Promise<void> {
  const enabled = currencyChoices(input.default_entry_currency, input.enabled_currencies);
  await write(ledger, { action: "currencies", ...input }, "vault.settings", (fresh) => {
    if (!["owner", "manager"].includes(fresh.role))
      throw new WebLedgerError(
        "Only an owner or admin can change currencies.",
        "permission_denied",
      );
    if (
      fresh.default_entry_currency !== ledger.default_entry_currency ||
      canonicalWebJSON(fresh.enabled_currencies) !== canonicalWebJSON(ledger.enabled_currencies)
    )
      throw new WebLedgerError(
        "Someone changed the currencies. Refresh before saving.",
        "stale_currencies",
      );
    const drafts: EventDraft[] = [];
    if (canonicalWebJSON(enabled) !== canonicalWebJSON(fresh.enabled_currencies))
      drafts.push({
        type: "vault_setting_set",
        target: fresh.vault_id,
        payload: { key: "enabled_currencies", value: JSON.stringify(enabled) },
      });
    if (input.default_entry_currency !== fresh.default_entry_currency)
      drafts.push({
        type: "vault_setting_set",
        target: fresh.vault_id,
        payload: { key: "default_entry_currency", value: input.default_entry_currency },
      });
    return { result: fresh.vault_id, drafts };
  });
}

export async function updateWebBillSettings(
  ledger: WebLedger,
  input: WebBillSettingsUpdate,
): Promise<void> {
  const changes = input.customerChanges ?? [];
  if (
    !canManageBills(ledger) ||
    (changes.length && ledger.can_manage_customer_bill_languages !== true)
  )
    throw new WebLedgerError("Only owners and managers can change bills.", "permission_denied");
  if (
    typeof input.linksEnabled !== "boolean" ||
    changes.length > MAX_CUSTOMER_LANGUAGE_CHANGES ||
    new Set(changes.map(({ userID }) => userID)).size !== changes.length ||
    changes.some(({ language }) => language !== "default" && !isCustomerLanguage(language)) ||
    !["auto", "ask", ...billLanguages].includes(input.language) ||
    billLanguages.some((lang) => {
      const value = input.messages[lang];
      return value !== "" && !validBillMessage(value);
    })
  )
    throw new WebLedgerError("Check the bill language and message.", "invalid_bill_settings");

  const original = webBillSettings(ledger);
  if (!customerChangesCurrent(ledger, changes))
    throw new WebLedgerError("Bill settings changed. Refresh before saving.", "stale_bills");
  await write(ledger, { action: "bills", ...input }, "vault.settings", (fresh) => {
    if (!canManageBills(fresh))
      throw new WebLedgerError("Only owners and managers can change bills.", "permission_denied");
    if (
      !sameBillSettings(original, webBillSettings(fresh)) ||
      !customerChangesCurrent(fresh, changes)
    )
      throw new WebLedgerError("Bill settings changed. Refresh before saving.", "stale_bills");
    const drafts: EventDraft[] = [];
    const set = (key: string, value: string) =>
      drafts.push({ type: "vault_setting_set", target: fresh.vault_id, payload: { key, value } });
    if (original.linksEnabled !== input.linksEnabled)
      set("share_bill_links", String(input.linksEnabled));
    if (original.language !== input.language) set("bill_language", input.language);
    for (const { userID, previous, language } of changes) {
      if (previous !== language) set(`bill_language:${userID}`, language);
    }
    for (const lang of billLanguages) {
      if (original.messages[lang] === input.messages[lang]) continue;
      const message = input.messages[lang].trim();
      const value = message === defaultBillTemplate(lang) ? "" : message;
      if (original.messages[lang] !== value) set(`bill_message_${lang}`, value);
    }
    return { result: fresh.vault_id, drafts };
  });
}

export function createWebEntry(
  ledger: WebLedger,
  person: WebPerson,
  input: WebEntryInput,
): Promise<string> {
  return save(ledger, { action: "entry-create", person: personRef(person), input });
}

export async function readWebHawalas(vaultID: string, after: number, signal?: AbortSignal) {
  const session = currentSession();
  const rows: HawalaRecord[] = [];
  for (;;) {
    const page = await webRequest<{
      records: unknown[];
      has_more: boolean;
      numbering?: unknown;
      can_manage_numbering?: boolean;
    }>(`/v1/vaults/${encodeURIComponent(vaultID)}/hawalas?after=${after}`, {
      signal,
      headers: journalHeaders,
    });
    assertSession(session);
    if (
      !Array.isArray(page.records) ||
      typeof page.has_more !== "boolean" ||
      (page.has_more && page.records.length === 0)
    )
      throw new Error("Invalid hawala page");
    for (const raw of page.records) {
      const row = hawalaRecord(raw);
      if (row.revision <= after) throw new Error("Invalid hawala revision");
      rows.push(row);
      after = row.revision;
    }
    if (!page.has_more) {
      const numbering = hawalaNumbering(page.numbering);
      return { rows, numbering, managesNumbers: !!numbering && page.can_manage_numbering === true };
    }
  }
}

// The rule belongs to the whole kaata. One made from an older rule than the
// saved one is refused instead of undoing what somebody else just chose.
export async function saveWebHawalaNumbering(
  vaultID: string,
  rule: HawalaNumbering,
  signal: AbortSignal,
) {
  const session = currentSession();
  const saved = hawalaNumbering(
    await webRequest<unknown>(`/v1/vaults/${encodeURIComponent(vaultID)}/hawala-numbering`, {
      method: "PUT",
      signal,
      headers: journalHeaders,
      body: JSON.stringify(rule),
    }),
  );
  assertSession(session);
  if (!saved || saved.revision <= rule.revision)
    throw new WebLedgerError("Unconfirmed hawala numbers.", "invalid_response");
  return saved;
}

export async function readWebHawalaHistory(
  vaultID: string,
  id: string,
  signal: AbortSignal,
): Promise<HawalaHistoryRecord[]> {
  const rows = await findWebHawala(vaultID, id, signal);
  if (!rows.length) throw new Error("Invalid hawala history");
  return rows;
}

/** Every version of a hawala, or none if the journal does not have it. */
export async function findWebHawala(
  vaultID: string,
  id: string,
  signal?: AbortSignal,
): Promise<HawalaHistoryRecord[]> {
  const session = currentSession();
  const response = await webRequest<{ records: unknown[] }>(
    `/v1/vaults/${encodeURIComponent(vaultID)}/hawalas/${encodeURIComponent(id)}/history`,
    { signal, headers: journalHeaders },
  );
  assertSession(session);
  if (!Array.isArray(response.records)) throw new Error("Invalid hawala history");
  let after = 0;
  return response.records.map((raw) => {
    const row = hawalaHistoryRecord(raw);
    if (row.id !== id || row.revision <= after) throw new Error("Invalid hawala revision");
    after = row.revision;
    return row;
  });
}

/** With `replaces`, an unsent hawala with this item id makes room for the new one. */
export function createWebHawala(
  ledger: WebLedger,
  input: HawalaInput,
  onHawala?: (record: HawalaRecord) => void,
  notes?: HawalaNotes,
  replaces?: string,
) {
  const accounts = [input.sender.relationship_id, input.recipient.relationship_id];
  const people = ledger.people.filter((row) => accounts.includes(row.relationship_id));
  return save(
    ledger,
    { action: "hawala", input, people: people.map(personRef), ...(notes ? { notes } : {}) },
    (fresh) => {
      if (limitedWebBook(fresh)) throw staleHawala();
      reviewedHawalaTime(ledger, fresh, [input], input);
    },
    { onHawala, replaces },
  );
}

// Changes only the wording a customer reads. The signed entry, its amount and
// the copy on every phone stay as they are.
export async function saveWebHawalaNote(ledger: WebLedger, entry: WebEntry, note: string) {
  const session = currentSession();
  await webRequest(
    `/v1/vaults/${encodeURIComponent(ledger.vault_id)}/hawala-notes/${encodeURIComponent(entry.id)}`,
    {
      method: "PUT",
      headers: journalHeaders,
      body: JSON.stringify({ note, previous: entry.note ?? "" }),
    },
  );
  assertSession(session);
}

/**
 * Stops the save if an account is no longer what the person reviewed. Answers
 * with a time that is after everything these accounts have settled.
 */
function reviewedHawalaTime(
  reviewed: WebLedger,
  fresh: WebLedger,
  records: HawalaInput[],
  /** Its names have to be the ones in the accounts now. */
  named?: HawalaInput,
): number {
  let recordedAt = Date.now();
  const posted = records.some((r) =>
    [r.sender, r.recipient].some((p) => hawalaSettlement(p) === "ledger"),
  );
  const before = posted && balanceMap(reviewed.entries, reviewed.people);
  const current = posted && balanceMap(fresh.entries, fresh.people);
  for (const row of records) {
    const users = new Set<string>();
    for (const party of [row.sender, row.recipient]) {
      if (!party.relationship_id) continue;
      const account = writablePerson(fresh, party.relationship_id);
      const previous = reviewed.people.find((p) => p.relationship_id === party.relationship_id);
      if (
        !isTransferAccount(account) ||
        users.has(account.user_id) ||
        (row === named && account.name !== party.name) ||
        previous?.user_id !== account.user_id ||
        previous.name !== account.name ||
        previous.phone_e164 !== account.phone_e164
      )
        throw staleHawala();
      users.add(account.user_id);
      // A cash contact still has to match the reviewed identity. Their
      // credit balance and settlement clock have no bearing on cash.
      if (hawalaSettlement(party) === "cash") continue;
      if (
        before &&
        current &&
        (before.get(party.relationship_id)?.get(row.currency) ?? 0n) !==
          (current.get(party.relationship_id)?.get(row.currency) ?? 0n)
      )
        throw staleHawala();
      recordedAt = Math.max(recordedAt, closedThrough(account, row.currency) + 1);
    }
  }
  return recordedAt;
}

export function changeWebHawala(
  ledger: WebLedger,
  previous: HawalaRecord,
  input: HawalaInput,
  change: HawalaChange,
  onConfirmed?: (record: HawalaRecord) => void,
  notes?: HawalaNotes,
) {
  const cancel = change.action === "cancel";
  return write(
    ledger,
    { action: "hawala-change", input, change, ...(notes ? { notes } : {}) },
    "entry.create",
    (fresh) => {
      if (limitedWebBook(fresh) || (!cancel && !fresh.enabled_currencies.includes(input.currency)))
        throw staleHawala();
      assertCanWrite(fresh, cancel ? "entry.delete" : "entry.amend");
      if (
        previous.cancelled ||
        previous.id !== input.id ||
        previous.revision !== change.expected_revision ||
        !change.reason.trim() ||
        Array.from(change.reason).length > 240 ||
        cancel !== sameHawalaInput(previous, input)
      )
        throw staleHawala();
      // A correction may remove an account or move a posting to a new currency.
      // Recheck both sides of the review before signing the net postings.
      const recordedAt = reviewedHawalaTime(
        ledger,
        fresh,
        cancel ? [input] : [previous, input],
        cancel ? undefined : input,
      );
      const uuid = () => crypto.randomUUID();
      const drafts = hawalaChangePayloads(previous, input, change, uuid, recordedAt).map(
        (payload) => ({
          type: "entry_created",
          target: payload.entry_id,
          relationship: payload.relationship_id,
          payload: {
            ...payload,
            note: notes?.[hawalaNoteKey(payload.relationship_id, payload.currency)] ?? payload.note,
          },
        }),
      );
      return { drafts, result: input.id, hawala: input, change };
    },
    undefined,
    onConfirmed,
  );
}

export function createWebTransfer(ledger: WebLedger, review: WebTransferReview): Promise<string> {
  return save(
    ledger,
    {
      action: "transfer",
      draft: review.draft,
      from: personRef(review.from.person),
      to: personRef(review.to.person),
    },
    (fresh) => checkWebTransfer(fresh, review),
  );
}

export async function updateWebEntry(
  ledger: WebLedger,
  original: WebEntry,
  input: WebEntryInput,
): Promise<void> {
  await save(ledger, { action: "entry-edit", entry: entryRef(original), input });
}

export async function deleteWebEntry(ledger: WebLedger, original: WebEntry): Promise<void> {
  await deleteWebEntries(ledger, [original]);
}

export function deleteWebEntries(ledger: WebLedger, entries: readonly WebEntry[]): Promise<void> {
  return inBatches(entries, (batch) =>
    save(ledger, { action: "entries-delete", entries: batch.map(entryRef) }),
  );
}

export async function renameWebVault(ledger: WebLedger, input: string, expectedName: string) {
  const name = input.trim();
  if (!name || Array.from(name).length > 120)
    throw new WebLedgerError("Enter a valid kaata name.", "invalid_vault");
  await write(ledger, { action: "vault-rename", name, expectedName }, "vault.settings", (fresh) => {
    if (!["owner", "manager"].includes(fresh.role))
      throw new WebLedgerError("Only an owner or manager can rename a kaata.", "permission_denied");
    if (fresh.name === name) return { result: fresh.vault_id, drafts: [] };
    if (fresh.name !== expectedName)
      throw new WebLedgerError(
        "The kaata name changed. Reload it before saving.",
        "vault_name_changed",
      );
    return {
      result: fresh.vault_id,
      drafts: [
        {
          type: "vault_setting_set",
          target: fresh.vault_id,
          payload: { key: "name", value: name },
        },
      ],
    };
  });
}

// Deleting is a signed setting, as on the phone, so every phone learns of it.
// The server counts the 30 days by its own clock. The time in the value is for
// the phones, and an empty value brings the kaata back.
function setWebVaultDeleted(ledger: WebLedger, deleted: boolean) {
  return write(
    ledger,
    { action: deleted ? "vault-delete" : "vault-restore" },
    deleted ? "vault.delete" : "vault.restore",
    (fresh) => ({
      result: fresh.vault_id,
      drafts: [
        {
          type: "vault_setting_set",
          target: fresh.vault_id,
          payload: { key: "archived_at", value: deleted ? String(Date.now()) : "" },
        },
      ],
    }),
  );
}

export async function deleteWebVault(ledger: WebLedger): Promise<void> {
  await setWebVaultDeleted(ledger, true);
}

export async function restoreWebVault(ledger: WebLedger): Promise<void> {
  await setWebVaultDeleted(ledger, false);
}

export function saveWebCustomerGroup(
  ledger: WebLedger,
  original: WebCustomerGroup | null,
  input: string,
): Promise<string> {
  return save(ledger, { action: "group-save", original, name: groupName(input) });
}

export async function archiveWebCustomerGroup(ledger: WebLedger, original: WebCustomerGroup) {
  await save(ledger, { action: "group-archive", original });
}

export async function updateWebPersonGroups(
  ledger: WebLedger,
  original: WebPerson,
  ids: readonly string[],
) {
  await save(ledger, {
    action: "person-groups",
    person: personRef(original),
    previous: canonicalGroupIds(original.group_ids ?? []),
    groups: canonicalGroupIds(ids),
  });
}

export function createWebVault(input: {
  name: string;
  currency: string;
  enabled_currencies?: string[];
}): Promise<string> {
  const session = currentSession();
  return serialized(async () => {
    assertSession(session);
    const name = input.name.trim();
    if (!name || name.length > 120 || !/^[A-Z]{3}$/.test(input.currency))
      throw new WebLedgerError("Enter a kaata name and currency.", "invalid_vault");
    const enabled = currencyChoices(input.currency, input.enabled_currencies ?? [input.currency]);
    const fingerprint = canonicalWebJSON({
      action: "vault-create",
      name,
      currency: input.currency,
      ...(input.enabled_currencies ? { enabled_currencies: enabled } : {}),
    });
    const pending = readPending(session);
    if (pending) {
      if (pending.fingerprint !== fingerprint)
        throw new WebLedgerError(
          "Confirm the previous save before creating a kaata.",
          "pending_write",
        );
      return replayPending(session, pending);
    }
    const identity = await getIdentity(session);
    await webRequest("/v1/devices/register-key", {
      method: "POST",
      body: JSON.stringify({ ed25519_pubkey: identity.publicKey }),
    });
    assertSession(session);
    const vaultID = crypto.randomUUID();
    const events = await signDrafts(
      session,
      identity,
      vaultID,
      { pms: 0, l: 0, did: session.install_id },
      [
        {
          type: "vault_member_added",
          target: session.account_id,
          payload: { account_id: session.account_id, role: "owner" },
        },
        {
          type: "vault_device_added",
          target: session.install_id,
          payload: {
            account_id: session.account_id,
            device_id: session.install_id,
            device_pubkey: identity.publicKey,
          },
        },
        {
          type: "shop_profile_updated",
          target: vaultID,
          payload: { changes: { shop_name: name, owner_name: session.user.name || null } },
        },
        {
          type: "vault_setting_set",
          target: vaultID,
          payload: { key: "default_entry_currency", value: input.currency },
        },
        {
          type: "vault_setting_set",
          target: vaultID,
          payload: { key: "enabled_currencies", value: JSON.stringify(enabled) },
        },
      ],
    );
    const item: PendingWrite = {
      installID: session.install_id,
      accountID: session.account_id,
      vaultID,
      fingerprint,
      events,
      result: vaultID,
      create: {
        vault_id: vaultID,
        name,
        currency: input.currency,
        created_at_ms: Date.now(),
        vault_trust_anchor_pubkey: identity.publicKey,
      },
    };
    storePending(item);
    return replayPending(session, item);
  });
}
