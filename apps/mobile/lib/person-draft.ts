import { randomUUID } from "expo-crypto";
import { splitSearchQuery } from "./contacts-merge";
import { splitName, type DeviceContact } from "./contacts-sync";
import { numberFromSearch } from "./customer-reference";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  getSessionAccountIdSync,
  onAccountIdentityChanged,
} from "./db-tx";
import { toAsciiDigits } from "./digits";

type PersonDraft = Pick<DeviceContact, "firstName" | "lastName" | "phone" | "countryCode"> & {
  /** Searched for 25 and there is no customer 25 yet. */
  customerNumber?: string;
};

// Only a short-lived random key goes into the router. Never persist a contact,
// a typed name or a phone number in a deep link, navigation state or storage.
let pending: {
  id: string;
  vault: string;
  account: string | null;
  session: string | null;
  fields: PersonDraft;
  expires: number;
  timer: ReturnType<typeof setTimeout>;
  unsubscribe: () => void;
} | null = null;

const lifetime = 60_000;

export function preparePersonDraft(value: DeviceContact | string): string | undefined {
  if (pending) clearPersonDraft(pending.id);
  const vault = getActiveVaultIdSyncMaybe();
  if (!vault) return;
  let fields: PersonDraft;
  if (typeof value === "string") {
    const text = value.trim();
    // New customer without a query opens the same focused form as a prefill.
    if (!text || splitSearchQuery(text).first) fields = { ...splitName(text), phone: null };
    else if (numberFromSearch(toAsciiDigits(text)))
      fields = { ...splitName(""), phone: null, customerNumber: toAsciiDigits(text) };
    else if (/\d/.test(toAsciiDigits(text))) fields = { ...splitName(""), phone: text };
    else return;
  } else {
    const { firstName, lastName, phone, countryCode } = value;
    fields = { firstName, lastName, phone, countryCode };
  }
  const id = randomUUID();
  const clear = () => clearPersonDraft(id);
  pending = {
    id,
    vault,
    account: getAccountIdSync(),
    session: getSessionAccountIdSync(),
    fields,
    expires: Date.now() + lifetime,
    timer: setTimeout(clear, lifetime),
    unsubscribe: onAccountIdentityChanged(clear),
  };
  return id;
}

// A lazy React initializer may run more than once. The mounted form clears
// the matching key in its effect, without invalidating a newer handoff.
export function getPersonDraft(id: string): PersonDraft | null {
  return pending?.id === id &&
    pending.expires > Date.now() &&
    pending.vault === getActiveVaultIdSyncMaybe() &&
    pending.account === getAccountIdSync() &&
    pending.session === getSessionAccountIdSync()
    ? pending.fields
    : null;
}

export function clearPersonDraft(id: string) {
  if (pending?.id !== id) return;
  clearTimeout(pending.timer);
  pending.unsubscribe();
  pending = null;
}
