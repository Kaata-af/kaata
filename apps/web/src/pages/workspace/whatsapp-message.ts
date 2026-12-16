import type { Lang } from "../../lib/language";
import { defaultBillTemplate, metalUnitLabel, renderBillTemplate } from "../../lib/mobile-domain";
import type { MultiCurrencyBill } from "../../lib/shared-ledger";
import type { WebPerson } from "../../lib/web-ledger";
import { normalizeWebPhone } from "../../lib/web-ledger-protocol";
import { money, type CurrencyBalance } from "./model";

const copy = {
  en: {
    greeting: "Salaam {name}.",
    theyOweHeader: "Your kaata at {shop}:",
    theyOweAmount: "🔴 You owe: −{amount} {currency}",
    youOweHeader: "Our kaata:",
    youOweAmount: "🟢 I owe you: +{amount} {currency}",
    settled: "🤝 Settled.",
    currencySettled: "🤝 {currency}: settled.",
    settledCta: "Thank you.",
    fullLedger: "See the full ledger here:",
    billUnavailable: "The full bill could not be attached. These are the balances only.",
    footer: "— Sent via https://kaata.af",
  },
  fa: {
    greeting: "سلام {name}.",
    theyOweHeader: "کاتای شما با {shop}:",
    theyOweAmount: "🔴 قرض شما: −{amount} {currency}",
    youOweHeader: "کاتای ما:",
    youOweAmount: "🟢 قرضدار تان هستم: +{amount} {currency}",
    settled: "🤝 حساب ما تصفیه شد.",
    currencySettled: "🤝 {currency}: تصفیه شده.",
    settledCta: "تشکر.",
    fullLedger: "کاتای مکمل را اینجا ببینید:",
    billUnavailable: "کاتای مکمل ضمیمه نشد. این‌ها فقط بیلانس‌ها هستند.",
    footer: "— فرستاده‌شده از طریق https://kaata.af",
  },
  ps: {
    greeting: "سلام {name}.",
    theyOweHeader: "له {shop} سره ستاسو کاټه:",
    theyOweAmount: "🔴 ستاسو پور: −{amount} {currency}",
    youOweHeader: "زموږ کاټه:",
    youOweAmount: "🟢 ستاسو پر ما پور: +{amount} {currency}",
    settled: "🤝 تصفیه شو.",
    currencySettled: "🤝 {currency}: تصفیه شوی.",
    settledCta: "مننه.",
    fullLedger: "بشپړ حساب کتاب دلته وګورئ:",
    billUnavailable: "بشپړ حساب کتاب ورسره ونه نښلول شو. دا یوازې بیلانسونه دي.",
    footer: "— د https://kaata.af له لارې لېږل شوی",
  },
} as const;

export type WhatsAppReminderBill =
  | { status: "disabled" | "unavailable" }
  | { status: "ready"; url: string };

type ReminderDetails = {
  lang: Lang;
  person: Pick<WebPerson, "name" | "phone_e164">;
  shop: string;
  balances: readonly CurrencyBalance[];
  template?: string;
};

type WhatsAppReminder = ReminderDetails & {
  body?: string;
  bill: WhatsAppReminderBill;
};

function format(template: string, values: Record<string, string>) {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
}

export function whatsAppReminderBody({
  lang,
  person,
  shop,
  balances,
  template,
}: ReminderDetails): string {
  const c = copy[lang];
  const lines: string[] = [];

  function balanceLine({ balance, currency: code }: CurrencyBalance) {
    const currency = metalUnitLabel(code);
    if (balance === 0n) return format(c.currencySettled, { currency });
    return format(balance > 0n ? c.theyOweAmount : c.youOweAmount, {
      amount: money(balance),
      currency,
    });
  }

  if (balances.length < 2) {
    const balance = balances[0];
    if (!balance || balance.balance === 0n) {
      lines.push(c.settled);
    } else {
      const theyOwe = balance.balance > 0n;
      lines.push(
        theyOwe ? format(c.theyOweHeader, { shop }) : c.youOweHeader,
        balanceLine(balance),
      );
    }
  } else {
    lines.push(format(c.theyOweHeader, { shop }), ...balances.map(balanceLine));
  }
  if (!template?.trim() && balances.every(({ balance }) => balance === 0n))
    return [format(c.greeting, { name: person.name }), "", ...lines, "", c.settledCta].join("\n");
  return renderBillTemplate(template?.trim() || defaultBillTemplate(lang), {
    name: person.name,
    kaata: shop,
    balances: lines.join("\n"),
  });
}

// Keep generated links outside the editable text. Only the balance message
// goes through the editor, and no custom text is ever part of the public bill.
export function whatsAppReminderFooter(lang: Lang, bill: WhatsAppReminderBill): string {
  const c = copy[lang];
  if (bill.status === "ready") return [c.fullLedger, bill.url].join("\n");
  return bill.status === "unavailable" ? [c.billUnavailable, c.footer].join("\n") : c.footer;
}

export function whatsAppReminderMessage(draft: WhatsAppReminder): string {
  const body = draft.body ?? whatsAppReminderBody(draft);
  return [body, whatsAppReminderFooter(draft.lang, draft.bill)].join("\n\n");
}

export function whatsAppReminderURL(draft: WhatsAppReminder): string {
  let phone: string | undefined;
  try {
    phone = normalizeWebPhone(draft.person.phone_e164)?.slice(1);
  } catch {
    // A saved number without an international country code must go through the chooser.
  }
  const query = new URLSearchParams();
  if (phone) query.set("phone", phone);
  query.set("text", whatsAppReminderMessage(draft));
  // wa.me's redirect can turn valid four-byte emoji into U+FFFD.
  // Use its destination directly for both addressed and unaddressed drafts.
  return "https://api.whatsapp.com/send/?" + query.toString().replace(/\+/g, "%20");
}

// Preserve the plain-link share when no template is configured. A custom
// message uses the exact statement reviewed, even after the ledger refreshes.
export function whatsAppBillURL(
  bill: MultiCurrencyBill,
  lang: Lang,
  url: string,
  template?: string,
) {
  if (!template?.trim()) return `https://wa.me/?text=${encodeURIComponent(url)}`;
  return whatsAppReminderURL({
    lang,
    person: { name: bill.person, phone_e164: null },
    shop: bill.shop,
    balances: bill.currencies.map(({ currency, balance }) => ({
      currency,
      // buildWebBill verifies the minor-unit round trip for every balance.
      balance: BigInt(Math.round(balance * 100)),
    })),
    bill: { status: "ready", url },
    template,
  });
}
