// The edit page of a customer, complete on its first frame: one indexed row from the
// database that is open already, and what the list knew about them.
import { isValidCurrencyCode } from "./currency-scope";
import { parseEnabledCurrencies } from "./currency-settings";
import { getFirstRowSync } from "./db-tx";
import { customerNumberSql } from "./customer-numbers";
import { firstPerson } from "./first-frame";
import { storedGroupIds } from "./group-memberships";
import { homePicture } from "./home-memory";
import { customerScope } from "./home-scope";
import { normalize } from "./search";
import type { PersonWithBalance } from "./types";

export type CustomerFirst = {
  relationshipId: string;
  name: string;
  phone: string | null;
  number: string | null;
  note: string | null;
  defaultCurrency: string | null;
  /** null: this kaata never chose its currencies, and the list doesn't know them. */
  currencies: readonly string[] | null;
  kaataDefault: string | null;
  /** The names of the groups, "" without one. */
  groups: string;
  /** Ever linked with the other side: can be hidden, not removed. */
  shared: boolean;
  /** The balances and the rest of the row, if a list has shown them. */
  person: PersonWithBalance | null;
};
/** Another customer with the same name or number, who may be the same person. */
export type Twin = { id: string; name: string };

function settingCurrency(value: string | null): string | null {
  if (!value) return null;
  let code: unknown = value;
  try {
    code = JSON.parse(value);
  } catch {
    // Older settings are stored without quotes.
  }
  return typeof code === "string" && isValidCurrencyCode(code) ? code : null;
}

function readCustomerFirst(vaultId: string, personId: string): CustomerFirst | null {
  if (!customerScope(vaultId)) return null;
  const row = getFirstRowSync<{
    id: string;
    name: string;
    phone: string | null;
    number: string | null;
    note: string | null;
    currency: string | null;
    group_id: string | null;
    group_ids: string | null;
    groups: string | null;
    shared: number;
    book_currency: string | null;
    book_default: string | null;
    setting_default: string | null;
    setting_enabled: string | null;
  }>(
    `SELECT r.id, u.display_name AS name, u.phone_e164 AS phone, r.note, r.group_id, r.group_ids,
       ${customerNumberSql("r")} AS number,
       r.default_entry_currency AS currency,
       (SELECT json_group_object(g.id, g.name) FROM customer_groups g
         WHERE g.vault_id=r.vault_id AND g.archived_at IS NULL) AS groups,
       EXISTS(SELECT 1 FROM tab_links t WHERE t.vault_id=r.vault_id AND t.relationship_id=r.id)
         AS shared,
       v.currency AS book_currency, v.default_entry_currency AS book_default,
       (SELECT value FROM vault_settings WHERE vault_id=v.id AND key='default_entry_currency')
         AS setting_default,
       (SELECT value FROM vault_settings WHERE vault_id=v.id AND key='enabled_currencies')
         AS setting_enabled
      FROM relationships r
      JOIN users u ON u.id=r.user_b_id
      JOIN vaults v ON v.id=r.vault_id
      WHERE r.vault_id=? AND r.user_b_id=? AND r.archived_at IS NULL
      ORDER BY r.created_at DESC, r.id DESC LIMIT 1`,
    vaultId,
    personId,
  );
  if (!row) return null;
  const picture = homePicture.read();
  const kaataDefault =
    [row.setting_default, row.book_default, row.book_currency].map(settingCurrency).find(Boolean) ??
    null;
  const chosen = parseEnabledCurrencies(row.setting_enabled);
  const currencies = chosen
    ? [...new Set([...chosen, ...(kaataDefault ? [kaataDefault] : [])])]
    : (picture?.vaults.find((vault) => vault.id === vaultId)?.currencies ?? null);
  let groups = "";
  try {
    const names = JSON.parse(row.groups ?? "{}") as Record<string, string>;
    groups = storedGroupIds(row.group_ids, row.group_id)
      .flatMap((id) => (names[id] ? [names[id]] : []))
      .sort()
      .join(" · ");
  } catch {
    // The page reads the groups again, with its own error.
  }
  return {
    relationshipId: row.id,
    name: row.name,
    phone: row.phone,
    number: row.number,
    note: row.note,
    defaultCurrency: row.currency && isValidCurrencyCode(row.currency) ? row.currency : null,
    currencies,
    kaataDefault,
    groups,
    shared: row.shared === 1,
    person:
      firstPerson(personId) ?? picture?.people.find((person) => person.id === personId) ?? null,
  };
}

/** By the list if there is one: it knows "كريم" and "کریم" as the same name. */
export function findTwin(
  vaultId: string,
  personId: string,
  name: string,
  phone: string | null,
): Twin | null {
  if (!customerScope(vaultId)) return null;
  const people = homePicture.read()?.people;
  if (people) {
    const key = normalize(name);
    const twin = people.find(
      (person) =>
        person.id !== personId &&
        ((!!key && normalize(person.name) === key) || (!!phone && person.phone === phone)),
    );
    return twin ? { id: twin.id, name: twin.name } : null;
  }
  return getFirstRowSync<Twin>(
    `SELECT u.id, u.display_name AS name FROM relationships r JOIN users u ON u.id=r.user_b_id
      WHERE r.vault_id=? AND r.archived_at IS NULL AND u.id<>? AND u.is_local_self=0
        AND (lower(trim(u.display_name))=lower(trim(?)) OR u.phone_e164=?)
      ORDER BY r.created_at, r.id LIMIT 1`,
    vaultId,
    personId,
    name,
    phone,
  );
}

export function readCustomerForEdit(vaultId: string, personId: string) {
  const scope = customerScope(vaultId);
  if (!scope) return null;
  const row = readCustomerFirst(vaultId, personId);
  return (
    row && {
      ...row,
      scope,
      personId,
      amounts: row.person ? ("current" as const) : ("unknown" as const),
    }
  );
}
