import type { WebLedger, WebVault } from "./web-ledger";

export type BookVisibility = {
  own_entries_only: boolean;
  hide_totals: boolean;
  hide_members: boolean;
};

type Book = Pick<WebVault, "vault_id" | "role" | "visibility">;
export type WebCreatePermission = "entry.create" | "person.add";
export type WebLedgerPermission =
  | WebCreatePermission
  | "entry.amend"
  | "entry.delete"
  | "person.edit"
  | "group.manage"
  | "vault.settings"
  | "vault.delete"
  | "vault.restore";

export function hideWebTotals(book: Book | null | undefined): boolean {
  return !!(book?.visibility?.own_entries_only || book?.visibility?.hide_totals);
}

export function limitedWebBook(book: Book | null | undefined): boolean {
  return hideWebTotals(book) || !!book?.visibility?.hide_members;
}

// Listings and ledger reads arrive independently. Never pair an earlier
// projection with a different seat, including a change under the same preset.
export function webBookScope(book: Book | null | undefined): string {
  if (!book) return "";
  const v = book.visibility;
  return [
    book.vault_id,
    book.role,
    !!v?.own_entries_only,
    !!v?.hide_totals,
    !!v?.hide_members,
  ].join(":");
}

export function canCreateInWebBook(ledger: WebLedger, permission: WebCreatePermission): boolean {
  return canActInWebBook(ledger, permission);
}

export function canActInWebBook(ledger: WebLedger, permission: WebLedgerPermission): boolean {
  // Deleting a kaata is up to its owner, and so is bringing it back.
  if (permission === "vault.delete" || permission === "vault.restore")
    return (
      ledger.role === "owner" && (ledger.archived_at_ms == null) === (permission === "vault.delete")
    );
  if (ledger.archived_at_ms != null) return false;
  const create = permission === "entry.create" || permission === "person.add";
  if (limitedWebBook(ledger)) {
    return (
      create &&
      ledger.role === "clerk" &&
      Array.isArray(ledger.permissions) &&
      ledger.permissions.includes(permission)
    );
  }
  const rank =
    permission === "vault.settings"
      ? ["owner", "manager"]
      : create
        ? ["owner", "manager", "editor", "clerk"]
        : ["owner", "manager", "editor"];
  // Older servers omit effective permissions for a full seat.
  return (
    rank.includes(ledger.role) &&
    (ledger.permissions === undefined ||
      (Array.isArray(ledger.permissions) && ledger.permissions.includes(permission)))
  );
}

// The server filters authorship before issuing the ledger. Keep shared or
// archived contacts out of the private-only workspace even during rollout.
export function privateWebLedger(ledger: WebLedger): WebLedger {
  if (!limitedWebBook(ledger)) return ledger;
  const hideTotals = hideWebTotals(ledger);
  const people = ledger.people
    .filter(
      (person) =>
        !person.shared && person.read_only_reason !== "shared_tab" && person.archived_at == null,
    )
    .map((person) => ({
      ...person,
      bill_language: undefined,
      note: undefined,
      note_hlc: undefined,
      note_event_id: undefined,
      customer_number: undefined,
      customer_number_hlc: undefined,
      customer_number_event_id: undefined,
      group_ids: undefined,
      is_settled: hideTotals ? undefined : person.is_settled,
      settled_through: hideTotals ? undefined : person.settled_through,
    }));
  const visible = new Set(people.map((person) => person.relationship_id));
  return {
    ...ledger,
    people,
    entries: ledger.entries.filter(
      (entry) => !entry.is_deleted && visible.has(entry.relationship_id),
    ),
    customer_numbers_supported: undefined,
    auto_customer_numbers: undefined,
    auto_customer_numbers_hlc: undefined,
    auto_customer_numbers_event_id: undefined,
    max_customer_number: undefined,
    shared_private_entries: undefined,
    customer_groups: undefined,
    incomplete_people: 0,
    bill_links_enabled: false,
    can_manage_bill_settings: false,
    can_manage_customer_bill_languages: false,
    bill_language: undefined,
    bill_messages: undefined,
    credit_balances_complete: false,
  };
}
