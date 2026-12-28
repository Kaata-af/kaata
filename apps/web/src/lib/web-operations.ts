import {
  canonicalGroupIds,
  hawalaPayloads,
  hawalaSettlement,
  isValidGroupName,
  KAATA_UUID_NAMESPACE,
  normalizeGroupName,
  receiptForTally,
  transferNote,
  uuidv5,
  type HawalaChange,
  type HawalaInput,
  type TransferDraft,
} from "./mobile-domain";
import { getWebSession } from "./web-auth";
import { nextWebCustomerNumber, normalizeWebCustomerNumber, requireWebCustomerNumbers } from "./web-customer-numbers";
import { balanceMap } from "./web-balances";
import { hawalaNoteKey, type HawalaNotes } from "./web-hawala-notes";
import type { WebCustomerGroup, WebEntry, WebEntryInput, WebLedger, WebPerson } from "./web-ledger";
import {
  canonicalWebJSON,
  normalizeWebPhone,
  parseWebEntryAmount,
  WebLedgerError,
  type WebHLC,
} from "./web-ledger-protocol";
import { billDraft, creditSale, recordPeople, type RecordsOperation } from "./web-records";
import { assertSharedFits, type SharedOperation } from "./web-shared-work";
import { closedThrough, isTransferAccount, reviewWebTransfer } from "./web-transfer";
import { canActInWebBook, limitedWebBook, type WebLedgerPermission } from "./web-visibility";
import { isTransferUndoEntry, transferUndoEntryId, transferUndoId } from "../../../mobile/lib/entry-correction-ids";
import { matchesEntryVersion } from "../../../mobile/lib/entry-correction-model";

// What a person did, in plain data. The same steps turn it into ledger events
// when it is shown, when it is sent, and when it is sent days later.

type PersonRef = { relationship_id: string; user_id: string };
type EntryRef = Pick<WebEntry, "id" | "relationship_id" | "current_event_id" | "receipt_method"> & {
  updated_at?: number;
  seen?: Pick<WebEntry, "type" | "amount_afn" | "currency" | "note" | "created_at">;
};
type NoteRef = PersonRef & {
  note: string | null;
  note_event_id?: string | null;
  note_hlc?: WebHLC | null;
};
/** Each customer's balance as the person saw it, in hundredths per currency. */
type SeenBalances = Record<string, Record<string, string>>;

export type WebOperation =
  | { action: "person-create"; name: string; phone_e164?: string | null; customer_number?: string | null }
  | { action: "person-discovered"; account: string; name: string; customer_number?: string | null }
  | { action: "person-number"; person: PersonRef; previous?: string; value: string | null }
  | { action: "auto-customer-numbers"; previous?: string; enabled: boolean }
  | {
      action: "person-edit";
      person: PersonRef & Pick<WebPerson, "name" | "phone_e164">;
      name: string;
      phone_e164?: string | null;
    }
  | { action: "people-archive"; people: PersonRef[]; seen: SeenBalances }
  | { action: "people-restore"; people: (PersonRef & { phone_e164?: string | null })[] }
  | { action: "person-settle"; person: PersonRef; currency: string }
  | { action: "person-note"; person: NoteRef; note: string | null }
  | { action: "person-groups"; person: PersonRef; previous: string[]; groups: string[] }
  | { action: "group-save"; original: WebCustomerGroup | null; name: string }
  | { action: "group-archive"; original: WebCustomerGroup }
  | { action: "entry-create"; person: PersonRef; input: WebEntryInput }
  | { action: "entry-edit"; entry: EntryRef; input: WebEntryInput }
  | { action: "entry-move"; moveId: string; entry: EntryRef; person: PersonRef; input: WebEntryInput }
  | { action: "entries-delete"; entries: EntryRef[] }
  | { action: "transfer"; draft: TransferDraft; from: PersonRef; to: PersonRef; undo?: string }
  | { action: "hawala"; input: HawalaInput; people: PersonRef[]; notes?: HawalaNotes }
  | RecordsOperation
  | SharedOperation;

export type EventDraft = {
  type: string;
  target: string;
  relationship?: string;
  payload: unknown;
  /** Only when something else already has this id. */
  eventID?: string;
};
export type BuiltOperation = {
  result: string;
  drafts: EventDraft[];
  hawala?: HawalaInput;
  change?: HawalaChange;
};
export type BuildContext = {
  /** The same name gives the same id every time, so a second build is the same work. */
  id: (name: string) => string;
  now: number;
  /** The person saved it before, and its date was checked at that moment. */
  saved: boolean;
};

export function buildContext(seed: string, now = Date.now(), saved = false): BuildContext {
  return { id: (name) => uuidv5(seed, name), now, saved };
}

export function personRef({ relationship_id, user_id }: WebPerson): PersonRef {
  return { relationship_id, user_id };
}

export function entryRef(entry: WebEntry): EntryRef {
  return {
    id: entry.id,
    relationship_id: entry.relationship_id,
    current_event_id: entry.current_event_id,
    receipt_method: entry.receipt_method ?? null,
  };
}

export function seenBalances(ledger: WebLedger, people: readonly PersonRef[]): SeenBalances {
  const balances = balanceMap(ledger.entries, ledger.people);
  return Object.fromEntries(
    people.map(({ relationship_id: id }) => [
      id,
      Object.fromEntries(
        [...(balances.get(id) ?? [])]
          .filter(([, minor]) => minor !== 0n)
          .map(([currency, minor]) => [currency, String(minor)]),
      ),
    ]),
  );
}

export function operationPermission(op: WebOperation): WebLedgerPermission {
  switch (op.action) {
    case "person-create":
    case "person-discovered":
      return "person.add";
    case "person-number":
    case "auto-customer-numbers":
      return "vault.settings";
    case "person-edit":
    case "people-archive":
    case "people-restore":
    case "person-note":
      return "person.edit";
    case "person-settle":
    case "entry-edit":
      return "entry.amend";
    case "person-groups":
    case "group-save":
    case "group-archive":
      return "group.manage";
    case "entry-create":
    case "transfer":
    case "hawala":
      return "entry.create";
    case "entries-delete":
    case "entry-move":
      return "entry.delete";
    case "records":
      if (op.billBalanceCorrection?.type === "entry_amended") return "entry.amend";
      if (op.billBalanceCorrection?.type === "entry_deleted") return "entry.delete";
      return op.changes.some(({ record }) => "deleted" in record && record.deleted)
        ? "entry.delete"
        : "entry.create";
    case "shared":
      if (op.change.kind === "append") return "entry.create";
      return op.change.kind === "void" || op.change.kind === "remove" ? "entry.delete" : "entry.amend";
  }
}

/** The customers an operation is about. */
export function operationPeople(op: WebOperation): string[] {
  switch (op.action) {
    case "people-archive":
    case "people-restore":
    case "hawala":
      return op.people.map((person) => person.relationship_id);
    case "entry-edit":
      return [op.entry.relationship_id];
    case "entry-move":
      return [op.entry.relationship_id, op.person.relationship_id];
    case "entries-delete":
      return [...new Set(op.entries.map((entry) => entry.relationship_id))];
    case "transfer":
      return [...new Set([op.from.relationship_id, op.to.relationship_id])];
    case "person-create":
    case "person-discovered":
    case "auto-customer-numbers":
    case "group-save":
    case "group-archive":
      return [];
    case "records":
      return recordPeople(op);
    default:
      return [op.person.relationship_id];
  }
}

// Archiving and settling carry the ledger's own count of events, and the server
// refuses them if anything else arrived in between.
export function needsLatestLedger(op: WebOperation): boolean {
  return ["people-archive", "people-restore", "person-settle", "entry-move", "entries-delete"].includes(op.action) ||
    (op.action === "transfer" && !!op.undo);
}

export function buildOperation(
  fresh: WebLedger,
  op: WebOperation,
  ctx: BuildContext,
): BuiltOperation {
  switch (op.action) {
    case "person-create": {
      const person = validatePersonInput(fresh, op.name, op.phone_e164);
      return addPerson(ctx.id("person"), ctx.id("relationship"), person, numberForAdd(fresh, op, ctx));
    }
    case "person-discovered": {
      const known = discoveredWebPerson(fresh, op.account);
      // An archived customer keeps its history, and only a person may restore it.
      if (known?.archived_at != null)
        throw new WebLedgerError("Restore this customer first.", "contact_archived");
      if (known) return { result: known.relationship_id, drafts: [] };
      return addPerson(
        discoveredID("person", fresh, op.account),
        discoveredID("relationship", fresh, op.account),
        validatePersonInput(fresh, op.name, null),
        numberForAdd(fresh, op, ctx),
      );
    }
    case "person-number":
    case "auto-customer-numbers":
      return changeNumber(fresh, op);
    case "person-edit":
      return editPerson(fresh, op);
    case "people-archive": {
      const seen = canonicalWebJSON(seenBalances(fresh, op.people));
      if (seen !== canonicalWebJSON(op.seen))
        throw new WebLedgerError("The balance changed. Review it first.", "balance_changed");
      const drafts: EventDraft[] = [];
      for (const person of op.people)
        drafts.push(...lifecycleDrafts(fresh, person, true, drafts.length));
      return {
        result: op.people.length === 1 ? op.people[0].relationship_id : fresh.vault_id,
        drafts,
      };
    }
    case "people-restore":
      return restorePeople(fresh, op);
    case "person-settle":
      return settlePerson(fresh, op);
    case "person-note":
      return notePerson(fresh, op);
    case "person-groups":
      return groupPerson(fresh, op);
    case "group-save":
      return saveGroup(fresh, op, ctx);
    case "group-archive":
      if (fresh.customer_groups?.find(({ id }) => id === op.original.id)?.name !== op.original.name)
        groupChanged();
      return {
        result: op.original.id,
        drafts: [{ type: "group_archived", target: op.original.id, payload: {} }],
      };
    case "entry-create":
      return createEntry(fresh, op, ctx);
    case "entry-edit":
      return editEntry(fresh, op, ctx);
    case "entry-move":
      return moveEntry(fresh, op, ctx);
    case "entries-delete":
      return {
        result: op.entries.length === 1 ? op.entries[0].id : fresh.vault_id,
        drafts: op.entries.map((original) => {
          const entry = writableEntry(fresh, original);
          return {
            type: "entry_deleted",
            target: entry.id,
            relationship: entry.relationship_id,
            payload: {},
          };
        }),
      };
    case "transfer":
      return transfer(fresh, op, ctx);
    case "hawala":
      return recordHawala(fresh, op, ctx);
    case "records":
      return saveRecords(fresh, op, ctx);
    case "shared":
      // It has no part in the kaata's own events. The server keeps it apart.
      assertSharedFits(fresh, op);
      return { result: op.change.entry.id, drafts: [] };
  }
}

type Op<Action extends WebOperation["action"]> = Extract<WebOperation, { action: Action }>;

// Only a sale on credit has something for the ledger.
function saveRecords(fresh: WebLedger, op: Op<"records">, ctx: BuildContext): BuiltOperation {
  const result = op.changes[0].record.id;
  const sale = creditSale(op);
  if (!sale) return { result, drafts: [] };
  const customer = writablePerson(fresh, sale.bill!.relationship_id!);
  if (customer.user_id !== sale.bill!.customer_id)
    throw new WebLedgerError("This customer changed. Refresh and review the sale.", "stale_person");
  const recordedAt = Math.max(ctx.now, closedThrough(customer, sale.currency) + 1);
  return { result, drafts: [billDraft(sale, recordedAt, op.billBalanceCorrection)] };
}

function numberForAdd(fresh: WebLedger, op: Op<"person-create" | "person-discovered">, ctx: BuildContext) {
  // An older outbox item without this field was saved without a number.
  if (op.customer_number === undefined) return ctx.saved ? undefined : nextWebCustomerNumber(fresh);
  const number = normalizeWebCustomerNumber(op.customer_number ?? "");
  if (number) requireWebCustomerNumbers(fresh);
  return number;
}

function changeNumber(fresh: WebLedger, op: Op<"person-number" | "auto-customer-numbers">): BuiltOperation {
  requireWebCustomerNumbers(fresh);
  let key = "auto_customer_numbers";
  let previous = fresh.auto_customer_numbers_event_id;
  let current = String(!!fresh.auto_customer_numbers);
  let result = fresh.vault_id;
  let value: string;
  if (op.action === "person-number") {
    const person = fresh.people.find((p) => p.relationship_id === op.person.relationship_id);
    if (!person || person.user_id !== op.person.user_id || person.archived_at != null ||
        (person.read_only && person.read_only_reason !== "shared_tab"))
      throw new WebLedgerError("This customer cannot be changed.", "person_read_only");
    result = person.relationship_id;
    key = "customer_number:" + result;
    previous = person.customer_number_event_id;
    current = person.customer_number ?? "";
    value = normalizeWebCustomerNumber(op.value ?? "") ?? "";
    if (op.value?.trim() && !value)
      throw new WebLedgerError("Invalid customer number.", "invalid_customer_number");
  } else {
    value = String(op.enabled);
  }
  if (previous !== op.previous)
    throw new WebLedgerError("The customer number setting changed. Refresh and review.", "stale_person");
  return {
    result,
    drafts: current === value ? [] : [{ type: "vault_setting_set", target: fresh.vault_id, payload: { key, value } }],
  };
}

function addPerson(
  userID: string,
  relationshipID: string,
  person: { name: string; phone_e164: string | null },
  number?: string | null,
): BuiltOperation {
  return {
    result: relationshipID,
    drafts: [
      {
        type: "person_added",
        target: userID,
        relationship: relationshipID,
        payload: { user_id: userID, ...person, relationship_context: "peer", ...(number ? { customer_number: number } : {}) },
      },
    ],
  };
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

export function writablePerson(ledger: WebLedger, relationshipID: string): WebPerson {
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

function writableEntry(ledger: WebLedger, original: EntryRef): WebEntry {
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
    (original.updated_at !== undefined && !matchesEntryVersion(entry, { ...original, updated_at: original.updated_at })) ||
    (original.seen && (entry.type !== original.seen.type || String(entry.amount_afn) !== String(original.seen.amount_afn) ||
      entry.currency !== original.seen.currency || entry.note !== original.seen.note || entry.created_at !== original.seen.created_at)) ||
    (entry.receipt_method ?? null) !== (original.receipt_method ?? null)
  )
    throw new WebLedgerError(
      "Someone changed this entry. Refresh and review it before saving.",
      "stale_entry",
    );
  return entry;
}

function moveEntry(fresh: WebLedger, op: Op<"entry-move">, ctx: BuildContext): BuiltOperation {
  const before = writableEntry(fresh, op.entry);
  const source = fresh.people.find((person) => person.relationship_id === before.relationship_id);
  const target = fresh.people.find((person) => person.relationship_id === op.person.relationship_id);
  if (!canActInWebBook(fresh, "entry.create")) throw new WebLedgerError("Cannot replace this tally.", "permission_denied");
  if (!source || !target || source.user_id === target.user_id || target.user_id !== op.person.user_id)
    throw new WebLedgerError("This customer changed.", "stale_entry");
  if (!isTransferAccount(source) || !isTransferAccount(target))
    throw new WebLedgerError("Choose a private account.", "entry_move_shared");
  if (before.disputed_at) throw new WebLedgerError("This tally changed.", "stale_entry");
  const replacement = createEntry(fresh, { action: "entry-create", person: op.person, input: op.input }, ctx);
  const created = replacement.drafts[0];
  return { result: replacement.result, drafts: [{
    type: "entry_deleted", target: before.id, relationship: before.relationship_id, eventID: op.moveId,
    payload: { entry_move_id: op.moveId, move_before: {
      type: before.type, amount_afn: before.amount_afn, currency: before.currency, note: before.note,
      receipt_method: before.receipt_method ?? null, occurred_at_ms: before.created_at,
      recorded_at_ms: before.recorded_at_ms ?? before.created_at,
    } },
  }, { ...created, payload: { ...(created.payload as object), entry_move_id: op.moveId,
    ...(op.input.note === before.note ? { note: before.note } : {}) } }] };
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
  if (normalized && normalized === getWebSession()?.user.phone)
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

function editPerson(fresh: WebLedger, op: Op<"person-edit">): BuiltOperation {
  const person = writablePerson(fresh, op.person.relationship_id);
  if (person.name !== op.person.name || person.phone_e164 !== op.person.phone_e164)
    throw new WebLedgerError("Someone changed this person. Refresh before saving.", "stale_person");
  const values = validatePersonInput(fresh, op.name, op.phone_e164, person.relationship_id);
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

export function assertObservedLifecycle(ledger: WebLedger) {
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
  original: PersonRef,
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

// Removing someone frees their number for a new person. Bringing them back restores it,
// unless somebody else has it by now.
function restorePeople(fresh: WebLedger, op: Op<"people-restore">): BuiltOperation {
  const drafts: EventDraft[] = [];
  const taken = new Set(
    fresh.people.filter((row) => row.archived_at == null).map((row) => row.phone_e164),
  );
  let phoneTaken = false;
  for (const person of op.people) {
    const back = lifecycleDrafts(fresh, person, false, drafts.length);
    drafts.push(...back);
    const removed = fresh.people.find((row) => row.relationship_id === person.relationship_id);
    const phone = removed?.released_phone_e164 ?? person.phone_e164;
    if (!back.length || !phone || removed?.phone_e164) continue;
    if (taken.has(phone)) {
      phoneTaken = true;
      continue;
    }
    taken.add(phone);
    drafts.push({
      type: "person_phone_changed",
      target: person.user_id,
      relationship: person.relationship_id,
      payload: { phone_e164: phone },
    });
  }
  return {
    result: op.people.length === 1
      ? phoneTaken ? "phone_taken" : op.people[0].relationship_id
      : fresh.vault_id,
    drafts,
  };
}

/** Nothing was ever recorded with them, so removing them loses nothing but a
 *  name and a number. */
export function emptyWebPeople(ledger: WebLedger): (person: WebPerson) => boolean {
  if (limitedWebBook(ledger)) return () => false;
  const used = new Set(
    [...ledger.entries, ...(ledger.shared_private_entries ?? [])]
      .filter((entry) => !entry.is_deleted)
      .map((entry) => entry.relationship_id),
  );
  return (person) =>
    !person.shared &&
    // A shared history that could not be read is still a history.
    person.read_only_reason !== "shared_tab" &&
    !person.note &&
    !person.customer_number &&
    !used.has(person.relationship_id);
}

export function privateSettlementEntries(ledger: WebLedger, person: WebPerson) {
  if (person.shared?.private_writable && onlyUnusedInvitations(person))
    return ledger.shared_private_entries ?? [];
  if (person.read_only_reason === "shared_tab" || person.shared || person.read_only) return null;
  return ledger.entries;
}

export function privateSettlementBoundary(
  ledger: WebLedger,
  person: WebPerson,
  currency: string,
): number {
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

function settlePerson(
  fresh: WebLedger,
  { person: original, currency }: Op<"person-settle">,
): BuiltOperation {
  assertObservedLifecycle(fresh);
  const person = writablePerson(fresh, original.relationship_id);
  if (!/^[A-Z]{3}$/.test(currency) || person.user_id !== original.user_id)
    throw new WebLedgerError(
      "Refresh this person's account before settling.",
      "settlement_changed",
    );
  return {
    result: person.relationship_id,
    drafts: [
      {
        type: "entry_settled",
        target: person.relationship_id,
        relationship: person.relationship_id,
        payload: {
          currency,
          settled_at_ms: privateSettlementBoundary(fresh, person, currency),
          expected_server_seq: fresh.server_seq,
        },
      },
    ],
  };
}

function notePerson(
  fresh: WebLedger,
  { person: original, note }: Op<"person-note">,
): BuiltOperation {
  const person = fresh.people.find((row) => row.relationship_id === original.relationship_id);
  if (
    !person ||
    person.archived_at != null ||
    person.read_only_reason === "archived" ||
    (person.read_only && person.read_only_reason !== "shared_tab")
  )
    throw new WebLedgerError("This person can no longer be changed.", "person_read_only");
  if (
    (person.note ?? null) !== original.note ||
    // The id names the note's event. A clock is needed only without one: an
    // unsent note gets its real clock when it is sent.
    (original.note_event_id !== undefined
      ? (person.note_event_id ?? null) !== original.note_event_id
      : original.note_hlc !== undefined &&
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
}

function groupChanged(): never {
  throw new WebLedgerError("Customer groups changed. Refresh and try again.", "group_changed");
}

function groupPerson(fresh: WebLedger, op: Op<"person-groups">): BuiltOperation {
  const relationship = op.person.relationship_id;
  const person = fresh.people.find((row) => row.relationship_id === relationship);
  const groups = fresh.customer_groups;
  const previous = canonicalWebJSON(op.previous);
  if (
    !person ||
    person.archived_at != null ||
    !groups ||
    op.groups.some((id) => !groups.some((group) => group.id === id)) ||
    canonicalWebJSON(canonicalGroupIds(person.group_ids ?? [])) !== previous
  )
    groupChanged();
  return {
    result: relationship,
    drafts:
      canonicalWebJSON(op.groups) === previous
        ? []
        : [
            {
              type: "person_group_set",
              target: relationship,
              relationship,
              payload: { group_id: op.groups[0] ?? null, group_ids: op.groups },
            },
          ],
  };
}

export function groupName(input: string): string {
  const name = normalizeGroupName(input);
  if (!isValidGroupName(name))
    throw new WebLedgerError("Enter a group name of up to 40 characters.", "invalid_group_name");
  return name;
}

function saveGroup(
  fresh: WebLedger,
  { original, name }: Op<"group-save">,
  ctx: BuildContext,
): BuiltOperation {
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
  const result = original?.id ?? ctx.id("group");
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
}

function entryPayload(
  input: Omit<WebEntryInput, "inventory" | "receipt_method">,
  allowedCurrencies: string[],
  { now, saved }: BuildContext,
) {
  if (input.type !== "debt" && input.type !== "payment")
    throw new WebLedgerError("Choose gave or received.", "invalid_entry_type");
  if (!/^[A-Z]{3}$/.test(input.currency) || !allowedCurrencies.includes(input.currency))
    throw new WebLedgerError("Choose one of this kaata's currencies.", "invalid_currency");
  const ahead = input.occurred_at_ms > now + 86_400_000;
  if (!Number.isSafeInteger(input.occurred_at_ms) || input.occurred_at_ms <= 0 || (ahead && !saved))
    throw new WebLedgerError("Choose a valid entry date.", "invalid_date");
  const note = input.note?.trim() || null;
  if (note && note.length > 500)
    throw new WebLedgerError("Keep the note under 500 characters.", "invalid_note");
  return {
    type: input.type,
    amount_afn: parseWebEntryAmount(input.amount),
    currency: input.currency,
    note,
    // This computer's clock was ahead then, and somebody corrected it since.
    occurred_at_ms: ahead ? now : input.occurred_at_ms,
  };
}

function createEntry(
  fresh: WebLedger,
  { person: { relationship_id: relationship }, input }: Op<"entry-create">,
  ctx: BuildContext,
): BuiltOperation {
  const current = writablePerson(fresh, relationship);
  // Settlement chapters follow recording order. A backdated business day
  // must not place this newly authored tally inside immutable history.
  const recordedAt = Math.max(ctx.now, closedThrough(current, input.currency) + 1);
  const method = receiptForTally(
    input.type,
    input.currency,
    !!input.inventory?.stock.length,
    input.receipt_method,
  );
  const id = ctx.id("entry");
  return {
    result: id,
    drafts: [
      {
        type: "entry_created",
        target: id,
        relationship,
        payload: {
          ...entryPayload(input, fresh.enabled_currencies, ctx),
          ...(method ? { receipt_method: method } : {}),
          entry_id: id,
          relationship_id: relationship,
          recorded_at_ms: recordedAt,
        },
      },
    ],
  };
}

function editEntry(
  fresh: WebLedger,
  { entry: original, input }: Op<"entry-edit">,
  ctx: BuildContext,
): BuiltOperation {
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
  const values = entryPayload(input, [...fresh.enabled_currencies, entry.currency], ctx);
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
  if (values.occurred_at_ms !== entry.created_at) changes.occurred_at_ms = values.occurred_at_ms;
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
}

function transfer(fresh: WebLedger, op: Op<"transfer">, ctx: BuildContext): BuiltOperation {
  const draft = op.undo ? webTransferUndoDraft(fresh, op.undo, op.draft.occurredAtMs) : op.draft;
  const current = reviewWebTransfer(fresh, draft);
  if (
    current.from.person.user_id !== op.from.user_id ||
    current.to.person.user_id !== op.to.user_id
  )
    throw new WebLedgerError("Review the account changes first.", "stale_transfer");
  const transferID = op.undo ? transferUndoId(op.undo)! : ctx.id("transfer");
  const recordedAt = Math.max(ctx.now, current.from.boundary + 1, current.to.boundary + 1);
  const drafts = (["from", "to"] as const).map((side) => {
    const id = op.undo ? transferUndoEntryId(transferID, side) : ctx.id(side);
    const { person, currency } = current[side];
    return {
      type: "entry_created",
      target: id,
      relationship: person.relationship_id,
      payload: {
        ...entryPayload(
          {
            type: side === "from" ? "debt" : "payment",
            amount: String(side === "from" ? draft.fromAmount : draft.toAmount),
            currency,
            note: transferNote(transferID, side, draft.note, draft.locale, draft.exchangeSource),
            occurred_at_ms: draft.occurredAtMs,
          },
          fresh.enabled_currencies,
          ctx,
        ),
        entry_id: id,
        relationship_id: person.relationship_id,
        recorded_at_ms: recordedAt,
        transfer_id: transferID,
        ...(op.undo ? { transfer_undo_of: op.undo } : {}),
        transfer_side: side,
        ...(draft.exchangeSource
          ? { balance_exchange: draft.exchangeSource === side ? "source" : "destination" }
          : {}),
      },
    };
  });
  return { result: transferID, drafts };
}

export function webTransferUndoDraft(ledger: WebLedger, original: string, at: number = Date.now()): TransferDraft {
  const undo = transferUndoId(original);
  if (!undo) throw new WebLedgerError("Transfer not found.", "missing");
  const rows = [...ledger.entries, ...(ledger.shared_private_entries ?? [])];
  const legs = rows.filter((row) => row.transfer_id === original && !row.is_deleted);
  if (legs.some((row) => isTransferUndoEntry(original, row.transfer_side, row.id)))
    throw new WebLedgerError("This transfer is itself a reversal.", "is_undo");
  if (rows.some((row) => row.transfer_id === undo && !row.is_deleted))
    throw new WebLedgerError("This transfer has already been undone.", "already_undone");
  const from = legs.find((row) => row.transfer_side === "from" && row.type === "debt");
  const to = legs.find((row) => row.transfer_side === "to" && row.type === "payment");
  if (legs.length !== 2 || !from || !to) throw new WebLedgerError("Transfer not confirmed.", "unverified");
  if (from.hawala_id || to.hawala_id) throw new WebLedgerError("Hawala uses its journal.", "hawala");
  // Both immutable legs have read_only on the server. Undo posts a new
  // pair and must recheck each account both at review and before signing.
  if (ledger.archived_at_ms != null) throw new WebLedgerError("Archived kaata.", "archived");
  if (limitedWebBook(ledger)) throw new WebLedgerError("Limited visibility.", "limited");
  if (!canActInWebBook(ledger, "entry.create")) throw new WebLedgerError("Cannot transfer.", "permission_denied");
  for (const leg of [from, to]) {
    const person = ledger.people.find((row) => row.relationship_id === leg.relationship_id);
    if (!person) throw new WebLedgerError("Missing account.", "missing");
    if (person.archived_at != null || person.read_only_reason === "archived")
      throw new WebLedgerError("Archived account.", "archived");
    if (leg.bill_balance) throw new WebLedgerError("Sale posting.", "bill_required");
    if (leg.disputed_at != null) throw new WebLedgerError("Disputed transfer.", "stale_transfer");
    if (leg.settled_at != null || (person.settled_through?.[leg.currency] ?? 0) >= (leg.recorded_at_ms ?? leg.created_at))
      throw new WebLedgerError("This account has been settled.", "settled");
    if (!isTransferAccount(person) || (leg.recorded_at_ms ?? leg.created_at) <= closedThrough(person, leg.currency))
      throw new WebLedgerError("This account is shared.", "transfer_requires_private_accounts");
  }
  const same = from.relationship_id === to.relationship_id;
  const exchangeSource = same ? to.balance_exchange === "source" ? "from" : from.balance_exchange === "source" ? "to" : null : undefined;
  if (exchangeSource === null) throw new WebLedgerError("Conversion source unavailable.", "unverified");
  if (!ledger.enabled_currencies.includes(from.currency) || !ledger.enabled_currencies.includes(to.currency))
    throw new WebLedgerError("This currency is disabled.", "currency_disabled");
  return {
    fromId: to.relationship_id, toId: from.relationship_id, fromCurrency: to.currency, toCurrency: from.currency,
    fromAmount: Number(to.amount_afn), toAmount: Number(from.amount_afn), occurredAtMs: at,
    locale: "en", note: "", ...(exchangeSource ? { exchangeSource } : {}),
  };
}

export const staleHawala = () => new WebLedgerError("Review the hawala again.", "stale_hawala");

function recordHawala(fresh: WebLedger, op: Op<"hawala">, ctx: BuildContext): BuiltOperation {
  if (!ctx.saved && !fresh.enabled_currencies.includes(op.input.currency)) throw staleHawala();
  // This computer's clock was ahead then, and somebody corrected it since.
  const ahead = ctx.saved && op.input.occurred_at_ms > ctx.now + 86_400_000;
  const input = ahead ? { ...op.input, occurred_at_ms: ctx.now } : op.input;
  let recordedAt = ctx.now;
  const users = new Set<string>();
  for (const party of [input.sender, input.recipient]) {
    if (!party.relationship_id) continue;
    const account = writablePerson(fresh, party.relationship_id);
    const chosen = op.people.find((row) => row.relationship_id === party.relationship_id);
    if (
      !isTransferAccount(account) ||
      account.user_id !== chosen?.user_id ||
      users.has(account.user_id)
    )
      throw staleHawala();
    users.add(account.user_id);
    if (hawalaSettlement(party) === "ledger")
      recordedAt = Math.max(recordedAt, closedThrough(account, input.currency) + 1);
  }
  let count = 0;
  const postings = hawalaPayloads(input, () => ctx.id(`posting:${count++}`), recordedAt);
  return {
    result: input.id,
    hawala: input,
    drafts: postings.map((payload) => ({
      type: "entry_created",
      target: payload.entry_id,
      relationship: payload.relationship_id,
      payload: {
        ...payload,
        note: op.notes?.[hawalaNoteKey(payload.relationship_id, payload.currency)] ?? payload.note,
      },
    })),
  };
}
