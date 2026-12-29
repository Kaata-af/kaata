// Limited seats never bootstrap a replica. Only the user's own unconfirmed
// signed write is journaled, so reconnecting can retry the same event ID.
import { randomUUID } from "expo-crypto";
import { getBackendUrl } from "./api";
import { applyForCurrentSession, captureCurrentSession, type SessionSnapshot } from "./auth";
import { getAppMetaInTx, getDb, getInstallIdSync, getLimitedState, setAppMetaInTx } from "./db-tx";
import { signEvent, type SignableEvent } from "./event-sig";
import { tickLocal, type HLC } from "./hlc";
import { restrictedVisibility } from "./limited-access";
import { ensureDeviceKey, signWithDeviceKey } from "./mesh/device-key";
import { addAmounts, parseAmountInput } from "./money";
import { receiptForTally } from "./receipt-method";
import {
  fetchMembershipWitness,
  listVaults,
  type VaultListingMember,
  type VaultVisibility,
} from "./vault-api";

export type LimitedPerson = {
  relationship_id: string;
  name: string;
  default_entry_currency?: string | null;
  archived_at?: number | null;
  read_only: boolean;
  shared?: unknown;
  settled_through?: Record<string, number>;
};
export type LimitedEntry = {
  id: string;
  relationship_id: string;
  type: "debt" | "payment";
  amount_afn: string;
  currency: string;
  note: string | null;
  created_at: number;
  bill_balance?: boolean;
  is_deleted: boolean;
  settled_at?: number | null;
  disputed_at?: number | null;
};
type Ledger = {
  rial_version?: number;
  vault_id: string;
  name: string;
  role: string;
  visibility: VaultVisibility;
  permissions: string[];
  member_registered: boolean;
  device_registered: boolean;
  device_pubkey?: string | null;
  enabled_currencies: string[];
  default_entry_currency: string;
  archived_at_ms?: number | null;
  hlc_last: HLC;
  people: LimitedPerson[];
  entries: LimitedEntry[];
};
type Draft = { type: string; target: string; relationship?: string; payload: unknown };
export type LimitedBookView = {
  session: SessionSnapshot;
  ledger: Ledger;
  members: VaultListingMember[];
  pending: boolean;
  held?: HeldTally;
};
type HeldTally = {
  id: string;
  name: string;
  currency: string;
  amount: number;
  type: LimitedEntry["type"];
};
type PushResult = {
  accepted: { event_id: string }[];
  duplicates: string[];
  rejected: { reason: string }[];
};
export class LimitedWriteRejected extends Error {}

/** Never compute a balance for a partial history. Net each customer first,
 * then keep money owed to and by the shop separate in each currency. */
export function limitedBalances(entries: LimitedEntry[], visibility: VaultVisibility) {
  const totals = new Map<string, { collect: number; pay: number }>();
  if (visibility.own_entries_only || visibility.hide_totals) return totals;
  const people = new Map<string, Map<string, number>>();
  for (const row of entries) {
    if (row.is_deleted || row.disputed_at != null) continue;
    const byCurrency = people.get(row.relationship_id) ?? new Map<string, number>();
    const amount = Number(row.amount_afn);
    byCurrency.set(
      row.currency,
      addAmounts(byCurrency.get(row.currency) ?? 0, row.type === "debt" ? amount : -amount),
    );
    people.set(row.relationship_id, byCurrency);
  }
  for (const amounts of people.values()) {
    for (const [currency, balance] of amounts) {
      const total = totals.get(currency) ?? { collect: 0, pay: 0 };
      if (balance > 0) total.collect = addAmounts(total.collect, balance);
      else total.pay = addAmounts(total.pay, -balance);
      totals.set(currency, total);
    }
  }
  return totals;
}

async function request<T>(session: SessionSnapshot, path: string, body?: unknown, version = 0): Promise<T> {
  const base = await getBackendUrl();
  await applyForCurrentSession(session, async () => {});
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + session.jwt,
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Kaata-Currencies": "1",
        "X-Kaata-Rial-Toman": "1",
        "X-Kaata-Rial-Phone": "2",
        ...(version ? { "X-Kaata-Book-Version": String(version) } : {}),
        "X-Kaata-Entry-Currency-Edit": "1",
        "X-Kaata-Tab-Group": "1",
      },
      signal: controller.signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
      if (path === "/v1/sync/push" && response.status === 403) {
        const result = await response.json().catch(() => null);
        if (result?.error_code === "visibility_restricted")
          throw new LimitedWriteRejected("visibility_restricted");
      }
      throw new Error("limited_request_failed");
    }
    const raw = await response.text();
    await applyForCurrentSession(session, async () => {});
    return (raw ? JSON.parse(raw) : null) as T;
  } finally {
    clearTimeout(timeout);
  }
}

async function readLedger(session: SessionSnapshot, id: string): Promise<Ledger> {
  const pending = await applyForCurrentSession(
    session,
    async () => !!(await getAppMetaInTx(await getDb(), journalKey(session, id))),
  );
  const ledger = await request<Ledger>(
    session,
    "/v1/sync/ledger?vault_id=" + encodeURIComponent(id) + "&rial_pending=" + (pending ? 1 : 0),
  );
  const visibility = ledger.visibility;
  // An old server, role change or stale response must never populate this view.
  if (
    ledger.vault_id !== id ||
    ledger.archived_at_ms != null ||
    (ledger.role !== "clerk" && ledger.role !== "viewer") ||
    !restrictedVisibility(visibility) ||
    typeof visibility.own_entries_only !== "boolean" ||
    typeof visibility.hide_members !== "boolean" ||
    typeof visibility.hide_totals !== "boolean" ||
    typeof ledger.member_registered !== "boolean" ||
    typeof ledger.device_registered !== "boolean" ||
    !Array.isArray(ledger.permissions) ||
    !Array.isArray(ledger.people) ||
    !Array.isArray(ledger.entries)
  )
    throw new Error("limited_access_changed");
  return ledger;
}

async function signedEvents(session: SessionSnapshot, ledger: Ledger, drafts: Draft[]) {
  const device = getInstallIdSync();
  const key = await ensureDeviceKey({ interactive: true });
  if (ledger.device_pubkey && ledger.device_pubkey !== key.pubkey_b64)
    throw new Error("signing_key_changed");
  const events = [];
  let clock = ledger.hlc_last;
  for (const draft of drafts) {
    clock = tickLocal(clock, Date.now(), device);
    const event: SignableEvent = {
      event_id: randomUUID(),
      event_type: draft.type,
      target_id: draft.target,
      relationship_id: draft.relationship ?? null,
      vault_id: ledger.vault_id,
      device_id: device,
      actor_account_id: session.accountId,
      hlc: clock,
      payload_schema: 1,
      payload: draft.payload,
    };
    events.push({
      event_id: event.event_id,
      event_type: event.event_type,
      target_id: event.target_id,
      relationship_id: event.relationship_id,
      actor_account_id: session.accountId,
      hlc: { physical_ms: clock.pms, logical: clock.l, device_id: device },
      schema_version: 1,
      payload: draft.payload,
      event_sig_b64: await signEvent(event, signWithDeviceKey),
      signer_device_pubkey: key.pubkey_b64,
    });
  }
  return events;
}
type SignedEvents = Awaited<ReturnType<typeof signedEvents>>;

async function push(session: SessionSnapshot, id: string, events: SignedEvents, version = 0) {
  const result = await request<PushResult>(session, "/v1/sync/push", {
    vault_id: id,
    device_id: getInstallIdSync(),
    events,
  }, version);
  if (result.rejected.length) throw new LimitedWriteRejected(result.rejected[0].reason);
  const confirmed = new Set([...result.accepted.map((row) => row.event_id), ...result.duplicates]);
  if (events.some((row) => !confirmed.has(row.event_id))) throw new Error("pending_write");
}

async function enroll(session: SessionSnapshot, ledger: Ledger) {
  const device = getInstallIdSync();
  const key = await ensureDeviceKey({ interactive: true });
  if (!ledger.device_registered)
    await request(session, "/v1/devices/register-key", { ed25519_pubkey: key.pubkey_b64 });
  const proof = await fetchMembershipWitness(ledger.vault_id, session);
  const member = proof.member_witness;
  const drafts: Draft[] = [];
  if (ledger.member_registered === false && member) {
    const { role, ...witness } = member;
    if (role !== ledger.role) throw new Error("limited_access_changed");
    drafts.push({
      type: "vault_member_added",
      target: session.accountId!,
      payload: {
        account_id: session.accountId,
        role,
        witness: { ...witness, server_key_id: proof.server_key_id },
      },
    });
  }
  if (!ledger.device_registered)
    drafts.push({
      type: "vault_device_added",
      target: device,
      payload: {
        account_id: session.accountId,
        device_id: device,
        device_pubkey: key.pubkey_b64,
        witness: { ...proof.device_witness, server_key_id: proof.server_key_id },
      },
    });
  if (!drafts.length) return ledger;
  await push(session, ledger.vault_id, await signedEvents(session, ledger, drafts), ledger.rial_version);
  return readLedger(session, ledger.vault_id);
}

function journalKey(session: SessionSnapshot, id: string) {
  return "limited_pending:" + session.accountId + ":" + getInstallIdSync() + ":" + id;
}

export async function loadLimitedBook(id: string): Promise<LimitedBookView> {
  const session = await captureCurrentSession();
  if (!id || !session.jwt || !session.accountId) throw new Error("missing_session");
  const listing = (await listVaults(session)).find((item) => item.vault_id === id);
  if (
    !listing?.visibility ||
    !restrictedVisibility(listing.visibility) ||
    listing.archived_at_ms != null
  )
    throw new Error("limited_access_changed");
  let ledger = await readLedger(session, id);
  if (!ledger.device_registered || ledger.member_registered === false) {
    try {
      ledger = await enroll(session, ledger);
    } catch {
      // A concurrent enrollment can win. Re-read authorization before showing
      // any data, even if the key is temporarily unavailable for writing.
      ledger = await readLedger(session, id);
      if (!ledger.device_registered || ledger.member_registered === false) ledger.permissions = [];
    }
  }
  const visibility = ledger.visibility;
  if (
    listing.visibility.own_entries_only !== visibility.own_entries_only ||
    listing.visibility.hide_members !== visibility.hide_members ||
    listing.visibility.hide_totals !== visibility.hide_totals
  )
    throw new Error("limited_access_changed");
  const journal = await applyForCurrentSession(session, async () => {
    if (
      !getLimitedState().books.some(
        (item) => item.id === id && item.active && item.owner === session.accountId,
      )
    )
      throw new Error("limited_access_changed");
    const db = await getDb();
    const key = journalKey(session, id);
    const raw = await getAppMetaInTx(db, key);
    if (!raw) return { pending: false };
    const version = await getAppMetaInTx(db, key + ":version");
    const { held } = inspectJournal(ledger, raw, version);
    return { pending: true, held };
  });
  return {
    session,
    ledger,
    members: visibility.hide_members ? [] : (listing.members ?? []),
    ...journal,
  };
}

export type LimitedInput =
  | { kind: "person"; name: string }
  | {
      kind: "entry";
      relationship: string;
      type: LimitedEntry["type"];
      amount: string;
      currency: string;
      note: string;
    };

function createDraft(ledger: Ledger, input: LimitedInput): Draft {
  const target = randomUUID();
  if (input.kind === "person") {
    const name = input.name.trim();
    if (!ledger.permissions.includes("person.add") || !name || name.length > 120)
      throw new LimitedWriteRejected("invalid_person");
    return {
      type: "person_added",
      target,
      relationship: randomUUID(),
      payload: { user_id: target, name, phone_e164: null, relationship_context: "peer" },
    };
  }
  const person = ledger.people.find((item) => item.relationship_id === input.relationship);
  const amount = parseAmountInput(input.amount);
  if (
    !ledger.permissions.includes("entry.create") ||
    !person ||
    person.read_only ||
    person.shared ||
    person.archived_at != null ||
    !amount ||
    !ledger.enabled_currencies.includes(input.currency) ||
    input.note.length > 500
  )
    throw new LimitedWriteRejected("invalid_entry");
  const now = Date.now();
  const method = receiptForTally(input.type, input.currency, false, "cash");
  return {
    type: "entry_created",
    target,
    relationship: input.relationship,
    payload: {
      entry_id: target,
      relationship_id: input.relationship,
      type: input.type,
      amount_afn: amount,
      currency: input.currency,
      ...(method ? { receipt_method: method } : {}),
      note: input.note.trim() || null,
      occurred_at_ms: now,
      recorded_at_ms: Math.max(now, (person.settled_through?.[input.currency] ?? 0) + 1),
    },
  };
}

// A limited seat receives a complete filtered ledger instead of a snapshot.
// Match IDs only. A missing target in a filtered view cannot prove rejection.
function inspectJournal(
  ledger: Ledger,
  raw: string,
  version: string | null,
): { confirmed?: boolean; held?: HeldTally; invalid?: boolean } {
  if ((version ?? "0") === String(ledger.rial_version ?? 0)) return {};
  try {
    const events: SignedEvents = JSON.parse(raw);
    const e = events[0];
    if (events.length !== 1 || !e?.target_id || !e.event_id || !e.relationship_id)
      return { invalid: true };
    if (e.event_type === "person_added")
      return { confirmed: ledger.people.some((p) => p.relationship_id === e.relationship_id) };
    if (e.event_type !== "entry_created") return { invalid: true };
    if (ledger.entries.some((t) => t.id === e.target_id)) return { confirmed: true };
    const p = e.payload as { currency: string; amount_afn: number; type: LimitedEntry["type"] };
    if (ledger.enabled_currencies.includes(p.currency)) return {};
    if (
      !["IRR", "IRT"].includes(p.currency) ||
      !Number.isFinite(p.amount_afn) ||
      p.amount_afn <= 0 ||
      !["debt", "payment"].includes(p.type)
    )
      return { invalid: true };
    const person = ledger.people.find((r) => r.relationship_id === e.relationship_id);
    return {
      held: {
        id: e.event_id,
        name: person?.name ?? "",
        currency: p.currency,
        amount: p.amount_afn,
        type: p.type,
      },
    };
  } catch {
    // Keep the book readable and the journal intact when a row is damaged.
    return { invalid: true };
  }
}

export async function omitLimitedChange(view: LimitedBookView) {
  const { session, ledger, held } = view;
  await applyForCurrentSession(session, async () => {
    const db = await getDb();
    const key = journalKey(session, ledger.vault_id);
    const raw = await getAppMetaInTx(db, key);
    if (
      !held ||
      !raw ||
      !getLimitedState().books.some(
        (b) => b.active && b.owner === session.accountId && b.id === ledger.vault_id,
      )
    )
      throw new Error("pending_changed");
    const current = inspectJournal(ledger, raw, await getAppMetaInTx(db, key + ":version")).held;
    if (!current || current.id !== held.id) throw new Error("pending_changed");
    await db.runAsync("DELETE FROM app_meta WHERE key IN (?,?)", key, key + ":version");
  });
}

/** Passing no input retries a journaled action. Never create a new ID while
 * an earlier request might already have been accepted. */
export async function saveLimitedChange(view: LimitedBookView, input?: LimitedInput) {
  const { session, ledger } = view;
  const id = ledger.vault_id;
  const key = journalKey(session, id);
  const signed = input ? await signedEvents(session, ledger, [createDraft(ledger, input)]) : null;
  let confirmed = false;
  const events: SignedEvents = await applyForCurrentSession(session, async () => {
    const db = await getDb();
    const pending = await getAppMetaInTx(db, key);
    if (!signed && pending) {
      const state = inspectJournal(ledger, pending, await getAppMetaInTx(db, key + ":version"));
      if (state.held || state.invalid) throw new Error("rial_local_work_pending");
      confirmed = !!state.confirmed;
      return JSON.parse(pending);
    }
    if (!signed || pending) throw new Error("pending_changed");
    await setAppMetaInTx(db, key + ":version", String(ledger.rial_version ?? 0));
    await setAppMetaInTx(db, key, JSON.stringify(signed));
    return signed;
  });
  try {
    if (!confirmed) await push(session, id, events, ledger.rial_version);
  } catch (error) {
    if (!(error instanceof LimitedWriteRejected)) throw error;
    await clear();
    throw error;
  }
  await clear();
  return events[0]?.relationship_id ?? null;

  async function clear() {
    await applyForCurrentSession(session, async () => {
      const db = await getDb();
      if ((await getAppMetaInTx(db, key)) === JSON.stringify(events))
        await db.runAsync("DELETE FROM app_meta WHERE key IN (?,?)", key, key + ":version");
    });
  }
}
