import type { Lang } from "./language";
import { BILL_MESSAGE_MAX, type BillLanguage } from "./mobile-domain";
import type { WebLedger } from "./web-ledger";
import { limitedWebBook } from "./web-visibility";

export const billLanguages = ["en", "fa", "ps"] as const;
export type WebBillSettings = {
  linksEnabled: boolean;
  language: BillLanguage;
  messages: Record<Lang, string>;
};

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

export function webBillSettings(ledger: WebLedger): WebBillSettings {
  return {
    linksEnabled: ledger.bill_links_enabled === true,
    language: ledger.bill_language ?? "auto",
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
