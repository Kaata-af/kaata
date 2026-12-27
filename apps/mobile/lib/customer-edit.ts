import { applyForUnchangedLocalSession, captureCurrentSession, SessionChangedError } from "./auth";
import { upsertPersonInPhoneBook } from "./contacts-sync";
import { appendPersonEdit, findPhoneConflictInVault, RoleGateRejectionError } from "./event-log";
import { belongsToOpenKaata, type CustomerScope } from "./home-scope";
import { normalizePhone } from "./phone";

type Fields = {
  name: string;
  phone: string | null;
  note: string | null;
  defaultCurrency: string | null;
};
type Dirty<T> = { seen: T; value: T };
export type CustomerEdit = {
  scope: CustomerScope;
  session?: Awaited<ReturnType<typeof captureCurrentSession>>;
  shouldContinue?: () => boolean;
  relationshipId: string;
  name?: Dirty<string>;
  phone?: Dirty<string | null> & { countryCode?: string };
  note?: Dirty<string | null>;
  defaultCurrency?: Dirty<string | null>;
};
export type CustomerConflict = {
  field: keyof Fields;
  seen: string | null;
  current: string | null;
  proposed: string | null;
};
export type CustomerEditResult =
  | { ok: true }
  | { ok: false; reason: "conflict"; conflicts: CustomerConflict[] }
  | {
      ok: false;
      reason:
        | "scope_changed"
        | "not_allowed"
        | "unavailable"
        | "phone_is_self"
        | "phone_invalid"
        | "invalid_name";
    }
  | {
      ok: false;
      reason: "phone_conflict";
      existing: NonNullable<Awaited<ReturnType<typeof findPhoneConflictInVault>>>;
    };
class Refusal extends Error {
  constructor(readonly result: CustomerEditResult) {
    super("edit_refused");
  }
}

/** Compare only the fields the user touched, before the first signed event is written. */
export async function updateCustomerFields(
  id: string,
  edit: CustomerEdit,
): Promise<CustomerEditResult> {
  const { scope, relationshipId } = edit;
  const current = () => belongsToOpenKaata(scope) && edit.shouldContinue?.() !== false;
  if (!current()) return { ok: false, reason: "scope_changed" };
  if (!scope.canEditPerson) return { ok: false, reason: "not_allowed" };
  const changes: Partial<Fields> = {};
  const seen: Partial<Fields> = {};
  for (const field of ["name", "phone", "note", "defaultCurrency"] as const) {
    const pair = edit[field];
    if (!pair || pair.seen === pair.value) continue;
    Object.assign(seen, { [field]: pair.seen });
    Object.assign(changes, { [field]: pair.value });
  }
  if (changes.name !== undefined) {
    changes.name = changes.name.trim();
    if (!changes.name) return { ok: false, reason: "invalid_name" };
    if (changes.name === seen.name) delete changes.name;
  }
  if (changes.phone !== undefined) {
    const phone = changes.phone ? normalizePhone(changes.phone, edit.phone?.countryCode) : null;
    if (changes.phone && !phone) return { ok: false, reason: "phone_invalid" };
    if (phone === seen.phone) delete changes.phone;
    else changes.phone = phone;
  }
  const dirty = Object.keys(changes) as (keyof Fields)[];
  if (!dirty.length) return { ok: true };
  const { vaultId, accountId } = scope;
  let mirror: (() => void) | undefined;
  try {
    const session = edit.session ?? await captureCurrentSession();
    if (!current()) return { ok: false, reason: "scope_changed" };
    await applyForUnchangedLocalSession(session, () =>
      appendPersonEdit({
        userId: id,
        relationshipId,
        vaultId,
        expectedAccountId: accountId,
        shouldContinue: current,
        name: changes.name,
        phoneE164: changes.phone,
        note: changes.note,
        defaultCurrency: changes.defaultCurrency,
        preflight: async (tx) => {
          const row = await tx.getFirstAsync<Fields>(
            `SELECT u.display_name AS name,u.phone_e164 AS phone,r.note,r.default_entry_currency AS defaultCurrency
           FROM relationships r JOIN users u ON r.user_b_id=u.id
           WHERE r.vault_id=? AND r.id=? AND r.user_b_id=? AND r.archived_at IS NULL AND u.is_local_self=0`,
            vaultId,
            relationshipId,
            id,
          );
          if (!row || !current()) throw new Refusal({ ok: false, reason: "scope_changed" });
          const conflicts = dirty
            .filter((field) => row[field] !== seen[field])
            .map((field) => ({
              field,
              seen: seen[field] ?? null,
              current: row[field],
              proposed: changes[field] ?? null,
            }));
          if (conflicts.length) throw new Refusal({ ok: false, reason: "conflict", conflicts });
          if (changes.phone) {
            if (
              await tx.getFirstAsync(
                "SELECT 1 FROM users WHERE is_local_self=1 AND phone_e164=?",
                changes.phone,
              )
            )
              throw new Refusal({ ok: false, reason: "phone_is_self" });
            const existing = await findPhoneConflictInVault(changes.phone, vaultId, id, tx);
            if (existing) throw new Refusal({ ok: false, reason: "phone_conflict", existing });
          }
          const phone = changes.phone === undefined ? row.phone : changes.phone;
          if (phone && (changes.name !== undefined || changes.phone !== undefined))
            mirror = () =>
              void upsertPersonInPhoneBook(changes.name ?? row.name, null, phone, {
                previousPhoneE164: row.phone,
                expectedExistingName: row.name,
              }).catch(() => {});
        },
      }),
    );
    if (current()) mirror?.();
    return { ok: true };
  } catch (error) {
    if (error instanceof Refusal) return error.result;
    if (error instanceof RoleGateRejectionError) return { ok: false, reason: "not_allowed" };
    return {
      ok: false,
      reason: error instanceof SessionChangedError || !current() ? "scope_changed" : "unavailable",
    };
  }
}
