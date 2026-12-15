import type { Lang } from "../../lib/language";
import type { WebPerson } from "../../lib/web-ledger";
import { normalizeWebPhone } from "../../lib/web-ledger-protocol";
import { money, type CurrencyBalance } from "./model";

const copy = {
  en: {
    greeting: "Salaam {name}.",
    theyOweHeader: "Your kaata at {shop}:",
    theyOweAmount: "🔴 You owe: −{amount} {currency}",
    theyOweCta: "Please settle when you can.",
    youOweHeader: "Our kaata:",
    youOweAmount: "🟢 I owe you: +{amount} {currency}",
    youOweCta: "I will settle soon.",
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
    theyOweCta: "لطفاً وقتی توانستید تصفیه کنید.",
    youOweHeader: "کاتای ما:",
    youOweAmount: "🟢 قرضدار تان هستم: +{amount} {currency}",
    youOweCta: "به‌زودی تصفیه می‌کنم.",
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
    theyOweCta: "مهرباني وکړئ چې وس مو وشو، حساب تصفیه کړئ.",
    youOweHeader: "زموږ کاټه:",
    youOweAmount: "🟢 ستاسو پر ما پور: +{amount} {currency}",
    youOweCta: "ژر به حساب تصفیه کړم.",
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

type WhatsAppReminder = {
  lang: Lang;
  person: Pick<WebPerson, "name" | "phone_e164">;
  shop: string;
  balances: readonly CurrencyBalance[];
  bill: WhatsAppReminderBill;
};

function format(template: string, values: Record<string, string>) {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
}

export function whatsAppReminderMessage({
  lang,
  person,
  shop,
  balances,
  bill,
}: WhatsAppReminder): string {
  const c = copy[lang];
  const lines = [format(c.greeting, { name: person.name }), ""];

  function balanceLine({ balance, currency }: CurrencyBalance) {
    if (balance === 0n) return format(c.currencySettled, { currency });
    return format(balance > 0n ? c.theyOweAmount : c.youOweAmount, {
      amount: money(balance),
      currency,
    });
  }

  if (balances.length < 2) {
    const balance = balances[0];
    if (!balance || balance.balance === 0n) {
      lines.push(c.settled, "", c.settledCta);
    } else {
      const theyOwe = balance.balance > 0n;
      lines.push(
        theyOwe ? format(c.theyOweHeader, { shop }) : c.youOweHeader,
        balanceLine(balance),
        "",
        theyOwe ? c.theyOweCta : c.youOweCta,
      );
    }
  } else {
    lines.push(format(c.theyOweHeader, { shop }), ...balances.map(balanceLine), "");
    if (balances.some(({ balance }) => balance > 0n)) lines.push(c.theyOweCta);
    if (balances.some(({ balance }) => balance < 0n)) lines.push(c.youOweCta);
    if (balances.every(({ balance }) => balance === 0n)) lines.push(c.settledCta);
  }

  lines.push("");
  if (bill.status === "ready") lines.push(c.fullLedger, bill.url);
  else {
    if (bill.status === "unavailable") lines.push(c.billUnavailable);
    lines.push(c.footer);
  }
  return lines.join("\n");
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
