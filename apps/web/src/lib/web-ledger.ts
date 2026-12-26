import {
  getWebSession,
  isSameWebSession,
  clearWebSession,
  webRequest,
  WebApiError,
  WEB_SESSION_EVENT,
  type WebSession,
} from "./web-auth";
import {
  readWebBrowserValue,
  removeWebBrowserValue,
  writeWebBrowserValue,
} from "./web-browser-storage";
import { WEB_SYNC_HEADERS } from "./web-sync-headers";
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
  hawalaPayloads,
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
  isValidGroupName,
  KAATA_UUID_NAMESPACE,
  normalizeGroupName,
  receiptForTally,
  type ReceiptMethod,
  transferNote,
  uuidv5,
} from "./mobile-domain";
import { checkWebTransfer, isTransferAccount, type WebTransferReview } from "./web-transfer";
import { balanceMap } from "./web-balances";
import {
  bytesToWebBase64,
  canonicalWebEvent,
  canonicalWebJSON,
  nextWebHLC,
  normalizeWebPhone,
  parseWebEntryAmount,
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
export type WebRole = "owner" | "manager" | "editor" | "clerk" | "viewer";
export type WebVault = {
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
  // Optional while the web and backend deployments roll out independently.
  created_at?: number;
  last_entry_at?: number | null;
  is_settled?: boolean | null;
  default_entry_currency: string | null;
  note?: string | null;
  note_hlc?: WebHLC | null;
  note_event_id?: string | null;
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
};
export type WebLedger = {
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
type EventDraft = { type: string; target: string; relationship?: string; payload: unknown };
type SignedPushEvent = {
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
    writeWebBrowserValue(PENDING_KEY, JSON.stringify(value));
  } catch {
    throw new WebLedgerError(
      "Browser storage is unavailable. Enable it before saving.",
      "secure_storage",
    );
  }
}

// The signing identity and pending signed batch follow the saved browser
// session across tabs and restarts. A fresh login gets a fresh install identity.
function clearOldIdentity(): void {
  const installID = getWebSession()?.install_id;
  const previousInstallID = identityInstallID;
  if (identityInstallID !== installID) {
    identityPromise = undefined;
    identityInstallID = installID;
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

type WebVaultList = {
  vaults: WebVault[];
  last_web_vault_id?: string | null;
};

export async function listWebVaults(): Promise<WebVaultList> {
  const session = currentSession();
  const result = await webRequest<WebVaultList>("/v1/vaults", { headers: WEB_SYNC_HEADERS });
  assertSession(session);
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

export async function getWebLedger(vaultID: string, signal?: AbortSignal): Promise<WebLedger> {
  const session = currentSession();
  const ledger = await webRequest<WebLedger>(
    `/v1/sync/ledger?vault_id=${encodeURIComponent(vaultID)}`,
    {
      headers: WEB_SYNC_HEADERS,
      signal,
    },
  );
  assertSession(session);
  if (ledger.vault_id !== vaultID)
    throw new WebLedgerError("The selected kaata changed.", "permission_denied");
  return privateWebLedger(ledger);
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
  drafts: (EventDraft & { eventID?: string })[],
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
  const route = change
    ? "/v1/sync/hawala-change"
    : hawala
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
    }),
  });
  assertSession(session);
  if (result.rejected.length) {
    const reason = result.rejected[0].reason;
    if ((transfer || hawala) && reason === "transfer_customer_pending")
      throw new WebLedgerError("Wait for both customers to finish syncing.", "pending_write");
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

async function admitDevice(
  session: WebSession,
  identity: Identity,
  ledger: WebLedger,
): Promise<WebLedger> {
  const needsMembership = limitedWebBook(ledger) && ledger.member_registered === false;
  if (ledger.device_registered) {
    if (ledger.device_pubkey && ledger.device_pubkey !== identity.publicKey)
      throw new WebLedgerError(
        "This browser's signing key changed. Sign out and sign in again.",
        "signing_key_missing",
      );
    if (!needsMembership) return ledger;
  }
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

function writablePerson(ledger: WebLedger, relationshipID: string): WebPerson {
  const person = ledger.people.find((item) => item.relationship_id === relationshipID);
  if (
    !person ||
    (person.read_only && !person.shared?.private_writable) ||
    person.archived_at != null
  )
    throw new WebLedgerError(
      "This account cannot receive a private tally right now.",
      "person_read_only",
    );
  return person;
}

export function signWebBillBalance(
  session: WebSession,
  vaultID: string,
  eventID: string,
  customerID: string,
  draft: EventDraft & { relationship: string },
) {
  const permission = draft.type === "entry_deleted" ? "entry.delete" : "entry.create";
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

function writableEntry(ledger: WebLedger, original: WebEntry): WebEntry {
  const entry = [...ledger.entries, ...(ledger.shared_private_entries ?? [])].find(
    (item) => item.id === original.id,
  );
  if (
    !entry ||
    entry.is_deleted ||
    entry.read_only ||
    entry.transfer_id ||
    entry.hawala_id ||
    entry.settled_at != null
  )
    throw new WebLedgerError("This entry can no longer be changed.", "entry_read_only");
  writablePerson(ledger, entry.relationship_id);
  if (
    entry.current_event_id !== original.current_event_id ||
    (entry.receipt_method ?? null) !== (original.receipt_method ?? null)
  )
    throw new WebLedgerError(
      "Someone changed this entry. Refresh and review it before saving.",
      "stale_entry",
    );
  return entry;
}

function validatePersonInput(
  ledger: WebLedger,
  name: string,
  phone: string | null | undefined,
  exceptID?: string,
) {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 120)
    throw new WebLedgerError("Enter a name of up to 120 characters.", "invalid_name");
  const normalized = normalizeWebPhone(phone);
  if (normalized && normalized === currentSession().user.phone)
    throw new WebLedgerError("Use the other person's phone number, not your own.", "self_phone");
  if (
    normalized &&
    ledger.people.some(
      (person) =>
        person.relationship_id !== exceptID &&
        person.archived_at == null &&
        person.phone_e164 === normalized,
    )
  ) {
    throw new WebLedgerError(
      "This phone number already belongs to someone in this kaata.",
      "duplicate_phone",
    );
  }
  return { name: trimmed, phone_e164: normalized };
}

function entryPayload(input: WebEntryInput, allowedCurrencies: string[]) {
  if (input.type !== "debt" && input.type !== "payment")
    throw new WebLedgerError("Choose gave or received.", "invalid_entry_type");
  if (!/^[A-Z]{3}$/.test(input.currency) || !allowedCurrencies.includes(input.currency))
    throw new WebLedgerError("Choose one of this kaata's currencies.", "invalid_currency");
  if (
    !Number.isSafeInteger(input.occurred_at_ms) ||
    input.occurred_at_ms <= 0 ||
    input.occurred_at_ms > Date.now() + 86_400_000
  )
    throw new WebLedgerError("Choose a valid entry date.", "invalid_date");
  const note = input.note?.trim() || null;
  if (note && note.length > 500)
    throw new WebLedgerError("Keep the note under 500 characters.", "invalid_note");
  return {
    type: input.type,
    amount_afn: parseWebEntryAmount(input.amount),
    currency: input.currency,
    note,
    occurred_at_ms: input.occurred_at_ms,
  };
}

async function replayPending(
  session: WebSession,
  pending: PendingWrite,
  retry = false,
  onHawala?: (record: HawalaRecord) => void,
): Promise<string> {
  assertSession(session);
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
  build: (fresh: WebLedger) => {
    drafts: EventDraft[];
    result: string;
    hawala?: HawalaInput;
    change?: HawalaChange;
  },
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

type WebPersonInput = { name: string; phone_e164?: string | null };

function personCreateOperation(input: WebPersonInput) {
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
  return write(ledger, personCreateOperation(input), "person.add", (fresh) => {
    const person = validatePersonInput(fresh, input.name, input.phone_e164);
    const userID = crypto.randomUUID();
    const relationshipID = crypto.randomUUID();
    return {
      result: relationshipID,
      drafts: [
        {
          type: "person_added",
          target: userID,
          relationship: relationshipID,
          payload: { user_id: userID, ...person, relationship_context: "peer" },
        },
      ],
    };
  });
}

// The same ids as the phone makes for somebody found on Kaata, so adding them
// on two devices, or again after a lost reply, leaves one customer.
function discoveredID(kind: "person" | "relationship", ledger: WebLedger, accountID: string) {
  return uuidv5(KAATA_UUID_NAMESPACE, `discovered-${kind}:${ledger.vault_id}:${accountID}`);
}

/** The customer that was added from this person's profile, also when archived. */
export function discoveredWebPerson(ledger: WebLedger, accountID: string): WebPerson | undefined {
  const id = discoveredID("person", ledger, accountID);
  return ledger.people.find((person) => person.user_id === id);
}

export function addDiscoveredWebPerson(
  ledger: WebLedger,
  accountID: string,
  name: string,
): Promise<string> {
  const operation = { action: "person-discovered", account: accountID, name };
  return write(ledger, operation, "person.add", (fresh) => {
    const known = discoveredWebPerson(fresh, accountID);
    // An archived customer keeps its history, and only a person may restore it.
    if (known?.archived_at != null)
      throw new WebLedgerError("Restore this customer first.", "contact_archived");
    if (known) return { result: known.relationship_id, drafts: [] };
    const person = validatePersonInput(fresh, name, null);
    const userID = discoveredID("person", fresh, accountID);
    const relationshipID = discoveredID("relationship", fresh, accountID);
    return {
      result: relationshipID,
      drafts: [
        {
          type: "person_added",
          target: userID,
          relationship: relationshipID,
          payload: { user_id: userID, ...person, relationship_context: "peer" },
        },
      ],
    };
  });
}

export async function updateWebPerson(
  ledger: WebLedger,
  original: WebPerson,
  input: { name: string; phone_e164?: string | null },
): Promise<void> {
  await write(
    ledger,
    { action: "person-edit", relationship: original.relationship_id, ...input },
    "person.edit",
    (fresh) => {
      const person = writablePerson(fresh, original.relationship_id);
      if (person.name !== original.name || person.phone_e164 !== original.phone_e164)
        throw new WebLedgerError(
          "Someone changed this person. Refresh before saving.",
          "stale_person",
        );
      const values = validatePersonInput(
        fresh,
        input.name,
        input.phone_e164,
        person.relationship_id,
      );
      const drafts: EventDraft[] = [];
      if (values.name !== person.name)
        drafts.push({
          type: "person_renamed",
          target: person.user_id,
          relationship: person.relationship_id,
          payload: { name: values.name },
        });
      if (values.phone_e164 !== person.phone_e164)
        drafts.push({
          type: "person_phone_changed",
          target: person.user_id,
          relationship: person.relationship_id,
          payload: { phone_e164: values.phone_e164 },
        });
      return { result: person.relationship_id, drafts };
    },
  );
}

export function canArchiveWebPerson(person: WebPerson): boolean {
  if (person.archived_at != null) return false;
  if (person.read_only_reason === "shared_tab" && !person.shared) return false;
  return !person.shared?.tabs.some((tab) => tab.closed_at_ms == null);
}

// The server retains old invitation IDs for the next share. Only the server
// can distinguish unused links from, for example, two offsetting tallies.
export function onlyUnusedInvitations(person: WebPerson): boolean {
  const shared = person.shared;
  return (
    person.read_only_reason === "shared_tab" &&
    shared?.unused_invitations_only === true &&
    shared.tabs.length > 0 &&
    shared.tabs.every(
      (tab) => tab.role === "a" && tab.closed_at_ms != null && tab.unjoined_invitation,
    )
  );
}

function assertObservedLifecycle(ledger: WebLedger) {
  if (ledger.observed_lifecycle !== true)
    throw new WebLedgerError(
      "Refresh when Kaata has finished updating.",
      "lifecycle_upgrade_required",
    );
}

// The server only takes this while nothing else has changed. In a batch, each
// change moves its count on by one.
function lifecycleDrafts(
  fresh: WebLedger,
  original: WebPerson,
  archived: boolean,
  earlier = 0,
): EventDraft[] {
  assertObservedLifecycle(fresh);
  const person = fresh.people.find((item) => item.relationship_id === original.relationship_id);
  if (!person || person.user_id !== original.user_id)
    throw new WebLedgerError("Refresh this person's account before changing it.", "person_changed");
  if ((person.archived_at != null) === archived) return [];
  if (archived && !canArchiveWebPerson(person))
    throw new WebLedgerError(
      "Close the shared account and resolve pending tallies first.",
      "person_shared_active",
    );
  return [
    {
      type: archived ? "person_archived" : "person_unarchived",
      target: person.user_id,
      relationship: person.relationship_id,
      payload: { expected_server_seq: fresh.server_seq + earlier },
    },
  ];
}

async function setWebPersonArchived(ledger: WebLedger, original: WebPerson, archived: boolean) {
  await write(
    ledger,
    {
      action: archived ? "person-archive" : "person-restore",
      relationship: original.relationship_id,
    },
    "person.edit",
    (fresh) => ({
      result: original.relationship_id,
      drafts: lifecycleDrafts(fresh, original, archived),
    }),
  );
}

export function archiveWebPerson(ledger: WebLedger, person: WebPerson): Promise<void> {
  return setWebPersonArchived(ledger, person, true);
}

export function restoreWebPerson(ledger: WebLedger, person: WebPerson): Promise<void> {
  return setWebPersonArchived(ledger, person, false);
}

// A selection is saved in a few signed requests. Each one goes through whole,
// or not at all.
const BATCH = 50;
async function inBatches<T>(rows: readonly T[], save: (batch: readonly T[]) => Promise<unknown>) {
  for (let at = 0; at < rows.length; at += BATCH) await save(rows.slice(at, at + BATCH));
}

export function archiveWebPeople(ledger: WebLedger, people: readonly WebPerson[]): Promise<void> {
  return inBatches(people, (batch) =>
    write(
      ledger,
      { action: "people-archive", relationships: batch.map((person) => person.relationship_id) },
      "person.edit",
      (fresh) => {
        const drafts: EventDraft[] = [];
        for (const person of batch)
          drafts.push(...lifecycleDrafts(fresh, person, true, drafts.length));
        return { result: fresh.vault_id, drafts };
      },
    ),
  );
}

function privateSettlementEntries(ledger: WebLedger, person: WebPerson) {
  if (person.shared?.private_writable && onlyUnusedInvitations(person))
    return ledger.shared_private_entries ?? [];
  if (person.read_only_reason === "shared_tab" || person.shared || person.read_only) return null;
  return ledger.entries;
}

function privateSettlementBoundary(ledger: WebLedger, person: WebPerson, currency: string): number {
  const entries = privateSettlementEntries(ledger, person);
  if (!entries)
    throw new WebLedgerError(
      "Settle this account from its shared history.",
      "shared_tally_required",
    );
  let balance = 0n;
  let newest = 0;
  const previous = person.settled_through?.[currency] ?? 0;
  for (const row of entries) {
    if (
      row.relationship_id !== person.relationship_id ||
      row.currency !== currency ||
      row.is_deleted
    )
      continue;
    const amount = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(row.amount_afn));
    if (!amount || row.disputed_at != null)
      throw new WebLedgerError(
        "Resolve outstanding tallies before settling.",
        "settlement_changed",
      );
    const minor = BigInt(amount[2]) * 100n + BigInt((amount[3] ?? "").padEnd(2, "0"));
    const negative = (amount[1] === "-") !== (row.type === "payment");
    balance += negative ? -minor : minor;
    const recorded = row.recorded_at_ms ?? row.created_at;
    if (!row.read_only && row.settled_at == null && recorded > previous)
      newest = Math.max(newest, recorded);
  }
  if (balance !== 0n)
    throw new WebLedgerError("Only a zero balance can be settled.", "settlement_not_zero");
  if (!newest) throw new WebLedgerError("There are no new tallies to settle.", "settlement_empty");
  return newest;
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
  original: WebPerson,
  currency: string,
): Promise<void> {
  await write(
    ledger,
    { action: "person-settle", relationship: original.relationship_id, currency },
    "entry.amend",
    (fresh) => {
      assertObservedLifecycle(fresh);
      const person = writablePerson(fresh, original.relationship_id);
      if (!/^[A-Z]{3}$/.test(currency) || person.user_id !== original.user_id)
        throw new WebLedgerError(
          "Refresh this person's account before settling.",
          "settlement_changed",
        );
      const boundary = privateSettlementBoundary(fresh, person, currency);
      return {
        result: person.relationship_id,
        drafts: [
          {
            type: "entry_settled",
            target: person.relationship_id,
            relationship: person.relationship_id,
            payload: { currency, settled_at_ms: boundary, expected_server_seq: fresh.server_seq },
          },
        ],
      };
    },
  );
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
  await write(
    ledger,
    { action: "person-note", relationship: original.relationship_id, note },
    "person.edit",
    (fresh) => {
      const person = fresh.people.find((row) => row.relationship_id === original.relationship_id);
      if (
        !person ||
        person.archived_at != null ||
        person.read_only_reason === "archived" ||
        (person.read_only && person.read_only_reason !== "shared_tab")
      )
        throw new WebLedgerError("This person can no longer be changed.", "person_read_only");
      if (
        (person.note ?? null) !== (original.note ?? null) ||
        (original.note_event_id !== undefined &&
          (person.note_event_id ?? null) !== original.note_event_id) ||
        (original.note_hlc !== undefined &&
          canonicalWebJSON(person.note_hlc ?? null) !== canonicalWebJSON(original.note_hlc))
      )
        throw new WebLedgerError(
          "Someone changed this note. Refresh and review it before saving.",
          "stale_person_note",
        );
      return {
        result: person.relationship_id,
        drafts:
          note === (person.note ?? null)
            ? []
            : [
                {
                  type: "person_note_set",
                  target: person.relationship_id,
                  relationship: person.relationship_id,
                  payload: { note },
                },
              ],
      };
    },
  );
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

export async function createWebEntry(
  ledger: WebLedger,
  person: WebPerson,
  input: WebEntryInput,
): Promise<string> {
  return write(
    ledger,
    { action: "entry-create", relationship: person.relationship_id, ...input },
    "entry.create",
    (fresh) => {
      const current = writablePerson(fresh, person.relationship_id);
      // Settlement chapters follow recording order. A backdated business day
      // must not place this newly authored tally inside immutable history.
      const recordedAt = Math.max(Date.now(), (current.settled_through?.[input.currency] ?? 0) + 1);
      const method = receiptForTally(
        input.type,
        input.currency,
        !!input.inventory?.stock.length,
        input.receipt_method,
      );
      const id = crypto.randomUUID();
      return {
        result: id,
        drafts: [
          {
            type: "entry_created",
            target: id,
            relationship: person.relationship_id,
            payload: {
              ...entryPayload(input, fresh.enabled_currencies),
              ...(method ? { receipt_method: method } : {}),
              entry_id: id,
              relationship_id: person.relationship_id,
              recorded_at_ms: recordedAt,
            },
          },
        ],
      };
    },
    input.inventory,
  );
}

export async function readWebHawalas(vaultID: string, after: number, signal: AbortSignal) {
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
  const session = currentSession();
  const response = await webRequest<{ records: unknown[] }>(
    `/v1/vaults/${encodeURIComponent(vaultID)}/hawalas/${encodeURIComponent(id)}/history`,
    { signal, headers: journalHeaders },
  );
  assertSession(session);
  if (!Array.isArray(response.records) || !response.records.length)
    throw new Error("Invalid hawala history");
  let after = 0;
  return response.records.map((raw) => {
    const row = hawalaHistoryRecord(raw);
    if (row.id !== id || row.revision <= after) throw new Error("Invalid hawala revision");
    after = row.revision;
    return row;
  });
}

export function createWebHawala(
  ledger: WebLedger,
  input: HawalaInput,
  onConfirmed?: (record: HawalaRecord) => void,
  notes?: HawalaNotes,
) {
  return saveHawala(ledger, input, undefined, onConfirmed, notes);
}

export function changeWebHawala(
  ledger: WebLedger,
  previous: HawalaRecord,
  input: HawalaInput,
  change: HawalaChange,
  onConfirmed?: (record: HawalaRecord) => void,
  notes?: HawalaNotes,
) {
  return saveHawala(ledger, input, { previous, change }, onConfirmed, notes);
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

function saveHawala(
  ledger: WebLedger,
  input: HawalaInput,
  correction?: { previous: HawalaRecord; change: HawalaChange },
  onConfirmed?: (record: HawalaRecord) => void,
  notes?: HawalaNotes,
) {
  const change = correction?.change;
  const operation = {
    ...(correction ? { action: "hawala-change", input, change } : { action: "hawala", input }),
    ...(notes ? { notes } : {}),
  };
  return write(
    ledger,
    operation,
    "entry.create",
    (fresh) => {
      const stale = () => new WebLedgerError("Review the hawala again.", "stale_hawala");
      if (
        limitedWebBook(fresh) ||
        (change?.action !== "cancel" && !fresh.enabled_currencies.includes(input.currency))
      )
        throw stale();
      if (correction) {
        const { previous, change } = correction;
        assertCanWrite(fresh, change.action === "edit" ? "entry.amend" : "entry.delete");
        if (
          previous.cancelled ||
          previous.id !== input.id ||
          previous.revision !== change.expected_revision ||
          !change.reason.trim() ||
          Array.from(change.reason).length > 240 ||
          (change.action === "cancel") !== sameHawalaInput(previous, input)
        )
          throw stale();
      }
      let recordedAt = Date.now();
      // A correction may remove an account or move a posting to a new currency.
      // Recheck both sides of the review before signing the net postings.
      const records =
        correction && change?.action !== "cancel" ? [correction.previous, input] : [input];
      const posted = records.some((r) =>
        [r.sender, r.recipient].some((p) => hawalaSettlement(p) === "ledger"),
      );
      const before = posted && balanceMap(ledger.entries, ledger.people);
      const current = posted && balanceMap(fresh.entries, fresh.people);
      for (const row of records) {
        const users = new Set<string>();
        for (const party of [row.sender, row.recipient]) {
          if (!party.relationship_id) continue;
          const account = writablePerson(fresh, party.relationship_id);
          const previous = ledger.people.find((p) => p.relationship_id === party.relationship_id);
          if (
            !isTransferAccount(account) ||
            users.has(account.user_id) ||
            (row === input && change?.action !== "cancel" && account.name !== party.name) ||
            previous?.user_id !== account.user_id ||
            previous.name !== account.name ||
            previous.phone_e164 !== account.phone_e164
          )
            throw stale();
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
            throw stale();
          recordedAt = Math.max(recordedAt, (account.settled_through?.[row.currency] ?? 0) + 1);
          for (const tab of account.shared?.tabs ?? [])
            recordedAt = Math.max(
              recordedAt,
              (tab.linked_at_ms ?? 0) + 1,
              (tab.closed_at_ms ?? 0) + 1,
            );
        }
      }
      const uuid = () => crypto.randomUUID();
      const postings = correction
        ? hawalaChangePayloads(correction.previous, input, correction.change, uuid, recordedAt)
        : hawalaPayloads(input, uuid, recordedAt);
      const drafts = postings.map((payload) => ({
        type: "entry_created",
        target: payload.entry_id,
        relationship: payload.relationship_id,
        payload: {
          ...payload,
          note: notes?.[hawalaNoteKey(payload.relationship_id, payload.currency)] ?? payload.note,
        },
      }));
      return { drafts, result: input.id, hawala: input, change };
    },
    undefined,
    onConfirmed,
  );
}

export async function createWebTransfer(
  ledger: WebLedger,
  review: WebTransferReview,
): Promise<string> {
  const { draft } = review;
  return write(ledger, { action: "transfer", ...draft }, "entry.create", (fresh) => {
    const current = checkWebTransfer(fresh, review);
    const transferID = crypto.randomUUID();
    const recordedAt = Math.max(Date.now(), current.from.boundary + 1, current.to.boundary + 1);
    const drafts = (["from", "to"] as const).map((side) => {
      const id = crypto.randomUUID();
      const { person, currency } = current[side];
      const values = entryPayload(
        {
          type: side === "from" ? "debt" : "payment",
          amount: String(side === "from" ? draft.fromAmount : draft.toAmount),
          currency,
          note: transferNote(transferID, side, draft.note, draft.locale, draft.exchangeSource),
          occurred_at_ms: draft.occurredAtMs,
        },
        fresh.enabled_currencies,
      );
      return {
        type: "entry_created",
        target: id,
        relationship: person.relationship_id,
        payload: {
          ...values,
          entry_id: id,
          relationship_id: person.relationship_id,
          recorded_at_ms: recordedAt,
          transfer_id: transferID,
          transfer_side: side,
          ...(draft.exchangeSource
            ? { balance_exchange: draft.exchangeSource === side ? "source" : "destination" }
            : {}),
        },
      };
    });
    return { result: transferID, drafts };
  });
}

export async function updateWebEntry(
  ledger: WebLedger,
  original: WebEntry,
  input: WebEntryInput,
): Promise<void> {
  await write(
    ledger,
    { action: "entry-edit", id: original.id, ...input },
    "entry.amend",
    (fresh) => {
      const entry = writableEntry(fresh, original);
      const person = writablePerson(fresh, entry.relationship_id);
      const recordedAt = entry.recorded_at_ms ?? entry.created_at;
      if (
        input.currency !== entry.currency &&
        recordedAt <= (person.settled_through?.[input.currency] ?? 0)
      )
        throw new WebLedgerError(
          "This currency's settled history cannot be changed.",
          "entry_read_only",
        );
      const values = entryPayload(input, [...fresh.enabled_currencies, entry.currency]);
      // Delta-only amendments preserve concurrent changes to untouched fields.
      const changes: Record<string, unknown> = {};
      if (values.amount_afn !== Number(entry.amount_afn) || values.currency !== entry.currency) {
        changes.amount_afn = values.amount_afn;
        changes.currency = values.currency;
      }
      if (values.type !== entry.type) changes.type = values.type;
      const method = receiptForTally(
        input.type,
        input.currency,
        !!input.inventory?.stock.length,
        input.receipt_method === undefined ? entry.receipt_method : input.receipt_method,
      );
      if (method !== (entry.receipt_method ?? null)) changes.receipt_method = method;
      if (values.note !== entry.note) changes.note = values.note;
      if (values.occurred_at_ms !== entry.created_at)
        changes.occurred_at_ms = values.occurred_at_ms;
      return {
        result: entry.id,
        drafts: Object.keys(changes).length
          ? [
              {
                type: "entry_amended",
                target: entry.id,
                relationship: entry.relationship_id,
                payload: { changes },
              },
            ]
          : [],
      };
    },
    input.inventory,
  );
}

function deletionDraft(fresh: WebLedger, original: WebEntry): EventDraft {
  const entry = writableEntry(fresh, original);
  return {
    type: "entry_deleted",
    target: entry.id,
    relationship: entry.relationship_id,
    payload: {},
  };
}

export async function deleteWebEntry(ledger: WebLedger, original: WebEntry): Promise<void> {
  await write(
    ledger,
    { action: "entry-delete", id: original.id, revision: original.current_event_id },
    "entry.delete",
    (fresh) => ({ result: original.id, drafts: [deletionDraft(fresh, original)] }),
  );
}

export function deleteWebEntries(ledger: WebLedger, entries: readonly WebEntry[]): Promise<void> {
  return inBatches(entries, (batch) =>
    write(
      ledger,
      {
        action: "entries-delete",
        entries: batch.map((entry) => ({ id: entry.id, revision: entry.current_event_id })),
      },
      "entry.delete",
      (fresh) => ({
        result: fresh.vault_id,
        drafts: batch.map((entry) => deletionDraft(fresh, entry)),
      }),
    ),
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

function groupChanged(): never {
  throw new WebLedgerError("Customer groups changed. Refresh and try again.", "group_changed");
}

export function saveWebCustomerGroup(
  ledger: WebLedger,
  original: WebCustomerGroup | null,
  input: string,
) {
  const name = normalizeGroupName(input);
  if (!isValidGroupName(name))
    throw new WebLedgerError("Enter a group name of up to 40 characters.", "invalid_group_name");
  return write(ledger, { action: "group-save", original, name }, "group.manage", (fresh) => {
    const groups = fresh.customer_groups;
    if (
      !groups ||
      (original && groups.find((group) => group.id === original.id)?.name !== original.name)
    )
      groupChanged();
    if (
      groups.some(
        (group) =>
          group.id !== original?.id && group.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
      )
    )
      throw new WebLedgerError("A group with this name already exists.", "duplicate_group_name");
    const result = original?.id ?? crypto.randomUUID();
    return {
      result,
      drafts:
        original?.name === name
          ? []
          : [
              {
                type: original ? "group_renamed" : "group_created",
                target: result,
                payload: { name },
              },
            ],
    };
  });
}

export async function archiveWebCustomerGroup(ledger: WebLedger, original: WebCustomerGroup) {
  await write(ledger, { action: "group-archive", original }, "group.manage", (fresh) => {
    if (fresh.customer_groups?.find((group) => group.id === original.id)?.name !== original.name)
      groupChanged();
    return {
      result: original.id,
      drafts: [{ type: "group_archived", target: original.id, payload: {} }],
    };
  });
}

export async function updateWebPersonGroups(
  ledger: WebLedger,
  original: WebPerson,
  ids: readonly string[],
) {
  const groupIDs = canonicalGroupIds(ids);
  const previous = canonicalWebJSON(canonicalGroupIds(original.group_ids ?? []));
  const relationship = original.relationship_id;
  await write(
    ledger,
    { action: "person-groups", relationship, previous, groupIDs },
    "group.manage",
    (fresh) => {
      const person = fresh.people.find((row) => row.relationship_id === relationship);
      const groups = fresh.customer_groups;
      if (
        !person ||
        person.archived_at != null ||
        !groups ||
        groupIDs.some((id) => !groups.some((group) => group.id === id)) ||
        canonicalWebJSON(canonicalGroupIds(person.group_ids ?? [])) !== previous
      )
        groupChanged();
      return {
        result: relationship,
        drafts:
          canonicalWebJSON(groupIDs) === previous
            ? []
            : [
                {
                  type: "person_group_set",
                  target: relationship,
                  relationship,
                  payload: { group_id: groupIDs[0] ?? null, group_ids: groupIDs },
                },
              ],
      };
    },
  );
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
