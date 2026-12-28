import { hawalaSettlement, type HawalaInput } from "./mobile-domain";
import { minorUnits } from "./web-balances";
import type { WebEntry, WebLedger, WebPerson } from "./web-ledger";
import { nextWebHLC, type WebHLC } from "./web-ledger-protocol";
import { highestCustomerNumber, webCustomerNumbersAvailable } from "./web-customer-numbers";

/** One event that the downloaded ledger does not have yet. */
export type LedgerChange = {
  event_id: string;
  type: string;
  target: string;
  relationship?: string | null;
  payload: unknown;
  hlc: WebHLC;
  customer_number_verified?: boolean;
  /** What the journal says about an entry of a hawala. */
  hawala?: HawalaInput;
};

type Payload = Record<string, unknown>;

/**
 * Lays events over a downloaded ledger, with the rules of the server
 * (`internal/sync/project.go` and `web_ledger.go`). An event the ledger already
 * has changes nothing. The given ledger stays as it is.
 *
 * `web-outbox.server.test.ts` compares the result with the real server.
 */
export function applyLedgerChanges(
  ledger: WebLedger,
  changes: readonly LedgerChange[],
  source: "sync" | "outbox" = "sync",
): WebLedger {
  if (!changes.length) return ledger;
  const next: WebLedger = {
    ...ledger,
    people: [...ledger.people],
    entries: [...ledger.entries],
    shared_private_entries: [...(ledger.shared_private_entries ?? [])],
    customer_groups: [...(ledger.customer_groups ?? [])],
  };
  const touched = new Set<string>();
  for (const change of changes) apply(next, change, touched);
  if (webCustomerNumbersAvailable(next)) projectNumbers(ledger, next, changes, source === "outbox");
  for (const id of touched) refreshActivity(next, id);
  next.people.sort((a, b) => compare(a.relationship_id, b.relationship_id));
  next.entries.sort(newestFirst);
  next.shared_private_entries!.sort(newestFirst);
  next.customer_groups!.sort((a, b) => compare(a.name, b.name) || compare(a.id, b.id));
  return next;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const newestFirst = (a: WebEntry, b: WebEntry) =>
  b.created_at - a.created_at || compare(a.id, b.id);

// Fold after adds, so a correction or clear can arrive before its relationship.
// A pending draft has no device clock yet. Its stable event ID links later edits.
function projectNumbers(before: WebLedger, next: WebLedger, changes: readonly LedgerChange[], local: boolean) {
  let changed = false;
  for (const change of changes) {
    if (change.customer_number_verified !== true && (!local || change.customer_number_verified === false)) continue;
    const { event_id: id, relationship, target, type } = change;
    const payload = change.payload as Payload | null;
    if (!payload) continue;
    function newer(clock?: WebHLC, previous?: string) {
      const h = change.hlc;
      if (previous === id) return;
      if (!clock) return h;
      if (local && !h.did) return nextWebHLC(clock, "", h.pms);
      const order = h.pms - clock.pms || h.l - clock.l || compare(h.did, clock.did) || compare(id, previous ?? "");
      if (order > 0) return h;
    }
    let rel, value;
    if (type === "person_added") {
      if (payload.user_id !== target || !relationship || !payload.customer_number) continue;
      // An acknowledged add without a verified number must stay blank.
      if (local && before.people.some((p) => p.relationship_id === relationship)) continue;
      rel = relationship;
      value = payload.customer_number;
    } else if (type === "vault_setting_set" && target === next.vault_id && !relationship) {
      value = payload.value;
      if (payload.key === "auto_customer_numbers") {
        if (value !== "true" && value !== "false") continue;
        const clock = newer(next.auto_customer_numbers_hlc, next.auto_customer_numbers_event_id);
        if (!clock) continue;
        next.auto_customer_numbers = value === "true";
        next.auto_customer_numbers_hlc = clock;
        next.auto_customer_numbers_event_id = id;
        continue;
      }
      if (typeof payload.key !== "string" || !payload.key.startsWith("customer_number:")) continue;
      rel = payload.key.slice("customer_number:".length);
    } else continue;
    if (typeof value !== "string" || (value && !/^[1-9]\d{0,5}$/.test(value))) continue;
    const index = next.people.findIndex((p) => p.relationship_id === rel);
    const person = next.people[index];
    if (!person || (type === "person_added" && person.user_id !== target)) continue;
    const clock = newer(person.customer_number_hlc, person.customer_number_event_id);
    if (!clock) continue;
    next.people[index] = {
      ...person, customer_number: value || undefined, customer_number_hlc: clock, customer_number_event_id: id,
    };
    changed = true;
  }
  if (changed) {
    const highest = before.max_customer_number ?? 0;
    const hidden = highest > highestCustomerNumber(before.people) ? highest : 0;
    next.max_customer_number = Math.max(hidden, highestCustomerNumber(next.people));
  }
}

function apply(next: WebLedger, change: LedgerChange, touched: Set<string>) {
  const payload = (change.payload ?? {}) as Payload;
  const at = change.hlc.pms;
  const index = next.people.findIndex((row) => row.relationship_id === change.relationship);
  const person = next.people[index] as WebPerson | undefined;
  const update = (values: Partial<WebPerson>) => {
    next.people[index] = { ...next.people[index], ...values };
  };

  switch (change.type) {
    case "person_added":
      if (person || !change.relationship) return;
      next.people.push({
        relationship_id: change.relationship,
        user_id: change.target,
        name: String(payload.name),
        phone_e164: (payload.phone_e164 as string | null) ?? null,
        created_at: at,
        last_entry_at: null,
        is_settled: false,
        default_entry_currency: null,
        note_hlc: null,
        note_event_id: null,
        archived_at: null,
        read_only: false,
        read_only_reason: null,
        settled_through: {},
        group_ids: [],
        shared: null,
      });
      return;
    case "person_renamed":
      if (person) update({ name: String(payload.name) });
      return;
    case "person_phone_changed":
      if (person) update({ phone_e164: (payload.phone_e164 as string | null) ?? null });
      return;
    case "person_note_set":
      if (!person) return;
      update({
        note: (payload.note as string | null) ?? undefined,
        note_hlc: change.hlc,
        note_event_id: change.event_id,
      });
      return;
    case "person_group_set":
      if (person) update({ group_ids: [...(payload.group_ids as string[])] });
      return;
    case "group_created":
      if (!next.customer_groups!.some((group) => group.id === change.target))
        next.customer_groups!.push({ id: change.target, name: String(payload.name) });
      return;
    case "group_renamed":
      next.customer_groups = next.customer_groups!.map((group) =>
        group.id === change.target ? { ...group, name: String(payload.name) } : group,
      );
      return;
    case "group_archived":
      next.customer_groups = next.customer_groups!.filter((group) => group.id !== change.target);
      next.people = next.people.map((row) =>
        row.group_ids?.includes(change.target)
          ? { ...row, group_ids: row.group_ids.filter((id) => id !== change.target) }
          : row,
      );
      return;
    case "person_archived":
      if (!person || person.archived_at != null) return;
      update({
        archived_at: at,
        read_only: true,
        read_only_reason: person.read_only_reason ?? "archived",
        shared: person.shared && { ...person.shared, private_writable: false },
        released_phone_e164: person.phone_e164 ?? undefined,
        // The number is free again once nobody active uses it.
        phone_e164: next.people.some(
          (row) =>
            row.user_id === person.user_id &&
            row.relationship_id !== person.relationship_id &&
            row.archived_at == null,
        )
          ? person.phone_e164
          : null,
      });
      lockEntries(next, person.relationship_id);
      return;
    case "person_unarchived":
      if (!person || person.archived_at == null) return;
      update({
        archived_at: null,
        released_phone_e164: undefined,
        ...(person.read_only_reason === "archived"
          ? { read_only: false, read_only_reason: null }
          : {}),
      });
      lockEntries(next, person.relationship_id);
      return;
    case "entry_created":
      createEntry(next, change, person, touched);
      return;
    case "entry_amended":
    case "entry_deleted":
      changeEntry(next, change, touched);
      return;
    case "entry_settled": {
      if (!person) return;
      const currency = String(payload.currency);
      const through = Number(payload.settled_at_ms);
      if ((person.settled_through?.[currency] ?? 0) >= through) return;
      update({ settled_through: { ...person.settled_through, [currency]: through } });
      for (const rows of [next.entries, next.shared_private_entries!]) {
        rows.forEach((row, position) => {
          if (
            row.relationship_id === person.relationship_id &&
            row.currency === currency &&
            recordedAt(row) <= through
          )
            rows[position] = { ...row, read_only: true, settled_at: row.settled_at ?? through };
        });
      }
      touched.add(person.relationship_id);
    }
  }
}

const recordedAt = (entry: WebEntry) => entry.recorded_at_ms ?? entry.created_at;

function lockEntries(next: WebLedger, relationshipID: string) {
  const person = next.people.find((row) => row.relationship_id === relationshipID)!;
  next.entries = next.entries.map((row) =>
    row.relationship_id === relationshipID
      ? {
          ...row,
          read_only:
            person.archived_at != null ||
            !!row.transfer_id ||
            !!row.hawala_id ||
            !!row.bill_balance ||
            row.settled_at != null ||
            row.disputed_at != null,
        }
      : row,
  );
}

/** A shared account's own balance row has to move with its private tallies. */
function moveShared(next: WebLedger, relationshipID: string, currency: string, minor: bigint) {
  const index = next.people.findIndex((row) => row.relationship_id === relationshipID);
  const shared = next.people[index]?.shared;
  if (!shared || !minor) return;
  const balances = shared.balances.some((row) => row.currency === currency)
    ? shared.balances
    : [
        ...shared.balances,
        { currency, recorded: "0.00", confirmed: "0.00", pending: "0.00", pending_count: 0 },
      ].sort((a, b) => compare(a.currency, b.currency));
  next.people[index] = {
    ...next.people[index],
    shared: {
      ...shared,
      balances: balances.map((row) =>
        row.currency === currency
          ? {
              ...row,
              recorded: major(minorUnits(row.recorded) + minor),
              private: major(minorUnits(row.private ?? "0") + minor),
            }
          : row,
      ),
    },
  };
}

function major(minor: bigint): string {
  const digits = String(minor < 0n ? -minor : minor).padStart(3, "0");
  return `${minor < 0n ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

function describe(row: HawalaInput): WebEntry["hawala_description"] {
  const { sender, recipient, destination, district, number } = row;
  return {
    sender: sender.name,
    recipient: recipient.name,
    sender_account: hawalaSettlement(sender) === "ledger",
    recipient_account: hawalaSettlement(recipient) === "ledger",
    ...(destination ? { destination } : {}),
    ...(district ? { district } : {}),
    number,
  };
}

const signed = (entry: WebEntry) =>
  entry.is_deleted || entry.disputed_at != null
    ? 0n
    : minorUnits(entry.amount_afn) * (entry.type === "debt" ? 1n : -1n);

function createEntry(
  next: WebLedger,
  change: LedgerChange,
  person: WebPerson | undefined,
  touched: Set<string>,
) {
  const payload = change.payload as Payload;
  const id = String(payload.entry_id);
  const known = (row: WebEntry) => row.id === id;
  if (!person || next.entries.some(known) || next.shared_private_entries!.some(known)) return;
  const text = (key: string) => payload[key] as string | undefined;
  const locked = !!(payload.transfer_id || payload.hawala_id || payload.bill_balance);
  const row: WebEntry = {
    id,
    relationship_id: person.relationship_id,
    type: payload.type as WebEntry["type"],
    amount_afn: String(payload.amount_afn),
    currency: String(payload.currency),
    note: (payload.note as string | null) ?? null,
    created_at: Number(payload.occurred_at_ms),
    recorded_at_ms: Number(payload.recorded_at_ms ?? payload.occurred_at_ms),
    updated_at: change.hlc.pms,
    current_event_id: change.event_id,
    is_deleted: false,
    read_only: locked,
    settled_at: null,
    disputed_at: null,
    ...(payload.receipt_method
      ? { receipt_method: payload.receipt_method as WebEntry["receipt_method"] }
      : {}),
    ...(text("transfer_id")
      ? { transfer_id: text("transfer_id"), transfer_side: text("transfer_side") as "from" | "to" }
      : {}),
    ...(text("hawala_id") ? { hawala_id: text("hawala_id") } : {}),
    ...(change.hawala ? { hawala_description: describe(change.hawala) } : {}),
    ...(payload.bill_balance && !payload.hawala_id ? { bill_balance: true } : {}),
  };
  if (person.read_only_reason === "shared_tab") {
    next.shared_private_entries!.push(row);
    moveShared(next, person.relationship_id, row.currency, signed(row));
  } else next.entries.push(row);
  touched.add(person.relationship_id);
}

function changeEntry(next: WebLedger, change: LedgerChange, touched: Set<string>) {
  const rows = [next.entries, next.shared_private_entries!].find((list) =>
    list.some((row) => row.id === change.target),
  );
  const index = rows?.findIndex((row) => row.id === change.target) ?? -1;
  if (!rows || rows[index].is_deleted || rows[index].current_event_id === change.event_id) return;
  const before = rows[index];
  const row: WebEntry = {
    ...before,
    updated_at: change.hlc.pms,
    current_event_id: change.event_id,
  };
  if (change.type === "entry_deleted") row.is_deleted = true;
  else {
    const { changes } = change.payload as { changes: Payload };
    if (changes.amount_afn !== undefined) row.amount_afn = String(changes.amount_afn);
    if (changes.currency) row.currency = String(changes.currency);
    if (changes.type) row.type = changes.type as WebEntry["type"];
    if ("note" in changes) row.note = (changes.note as string | null) ?? null;
    if (changes.occurred_at_ms) row.created_at = Number(changes.occurred_at_ms);
    if ("receipt_method" in changes) {
      delete row.receipt_method;
      if (changes.receipt_method)
        row.receipt_method = changes.receipt_method as WebEntry["receipt_method"];
    }
  }
  rows[index] = row;
  if (rows === next.shared_private_entries) {
    moveShared(next, row.relationship_id, before.currency, -signed(before));
    moveShared(next, row.relationship_id, row.currency, signed(row));
  }
  touched.add(row.relationship_id);
}

/** The latest business day, and whether every currency is closed. */
function refreshActivity(next: WebLedger, relationshipID: string) {
  const index = next.people.findIndex((row) => row.relationship_id === relationshipID);
  const person = next.people[index];
  if (!person) return;
  const shared = person.read_only_reason === "shared_tab";
  const rows = (shared ? next.shared_private_entries! : next.entries).filter(
    (row) => row.relationship_id === relationshipID && !row.is_deleted,
  );
  const latest = rows.reduce((at, row) => Math.max(at, row.created_at), 0) || null;
  if (shared && !person.shared?.unused_invitations_only) {
    // The shared rows are not here, so only a newer day can be known.
    next.people[index] = {
      ...person,
      last_entry_at: Math.max(person.last_entry_at ?? 0, latest ?? 0) || null,
      is_settled: false,
    };
    return;
  }
  const currencies = new Map<string, { balance: bigint; recorded: number }>();
  for (const row of rows) {
    const current = currencies.get(row.currency) ?? { balance: 0n, recorded: 0 };
    current.balance += minorUnits(row.amount_afn) * (row.type === "debt" ? 1n : -1n);
    current.recorded = Math.max(current.recorded, recordedAt(row));
    currencies.set(row.currency, current);
  }
  next.people[index] = {
    ...person,
    last_entry_at: latest,
    is_settled:
      currencies.size > 0 &&
      [...currencies].every(
        ([currency, { balance, recorded }]) =>
          balance === 0n && (person.settled_through?.[currency] ?? 0) >= recorded,
      ),
  };
}
