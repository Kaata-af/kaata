import type { Lang } from "./language";
import { BILL_MESSAGE_MAX, type BillLanguage } from "./mobile-domain";
import type { WebLedger, WebPerson } from "./web-ledger";
import { limitedWebBook } from "./web-visibility";

export const billLanguages = ["en", "fa", "ps"] as const;
export type WebBillSettings = {
  linksEnabled: boolean;
  language: BillLanguage;
  messages: Record<Lang, string>;
};
export type CustomerBillLanguage = Exclude<BillLanguage, "auto">;
export type CustomerLanguageChange = {
  userID: string;
  relationshipID: string;
  previous: CustomerBillLanguage | "default";
  language: CustomerBillLanguage | "default";
};
export type WebBillSettingsUpdate = WebBillSettings & {
  customerChanges?: CustomerLanguageChange[];
};

// The sync endpoint accepts 500 events. Reserve five for book-wide settings.
export const MAX_CUSTOMER_LANGUAGE_CHANGES = 495;

export function isCustomerLanguage(value: unknown): value is CustomerBillLanguage {
  return value === "ask" || billLanguages.some((language) => language === value);
}

export function billLanguageCustomer(person: WebPerson) {
  return (
    person.archived_at == null &&
    typeof person.user_id === "string" &&
    /^[A-Za-z0-9_-]{1,64}$/.test(person.user_id)
  );
}

// Compare just the edited recipients. A change to someone else's language
// must neither block this draft nor cause us to overwrite their preference.
export function customerChangesCurrent(ledger: WebLedger, changes: CustomerLanguageChange[]) {
  if (!changes.length) return true;
  if (!canManageBills(ledger) || ledger.can_manage_customer_bill_languages !== true) return false;
  const people = new Map(ledger.people.map((person) => [person.relationship_id, person]));
  return changes.every(({ userID, relationshipID, previous }) => {
    const person = people.get(relationshipID);
    return (
      person !== undefined &&
      billLanguageCustomer(person) &&
      person.user_id === userID &&
      (person.bill_language ?? "default") === previous
    );
  });
}

// An empty string is reserved for an explicit reset on the wire.
export function validBillMessage(value: string): boolean {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    !/[\u0000\uD800-\uDFFF]/u.test(value) &&
    [...value].length <= BILL_MESSAGE_MAX
  );
}

export function canManageBills(ledger: WebLedger) {
  return (
    // Older backends do not serve saved templates. They cannot safely edit them.
    ledger.can_manage_bill_settings === true &&
    !limitedWebBook(ledger) &&
    ledger.archived_at_ms == null &&
    (ledger.role === "manager" || ledger.role === "owner")
  );
}

export function resolveBillLanguage(
  language: BillLanguage | undefined,
  appLang: Lang,
): Lang | null {
  if (language === "ask") return null;
  if (language === "en" || language === "fa" || language === "ps") return language;
  return appLang;
}

export function webBillSettings(ledger: WebLedger, person?: WebPerson): WebBillSettings {
  return {
    linksEnabled: ledger.bill_links_enabled === true,
    language: isCustomerLanguage(person?.bill_language)
      ? person.bill_language
      : (ledger.bill_language ?? "auto"),
    messages: {
      en: ledger.bill_messages?.en ?? "",
      fa: ledger.bill_messages?.fa ?? "",
      ps: ledger.bill_messages?.ps ?? "",
    },
  };
}

export function sameBillSettings(a: WebBillSettings, b: WebBillSettings) {
  return (
    a.linksEnabled === b.linksEnabled &&
    a.language === b.language &&
    billLanguages.every((lang) => a.messages[lang] === b.messages[lang])
  );
}
