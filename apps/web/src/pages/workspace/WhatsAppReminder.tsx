import { money, type CurrencyBalance } from "./model";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import { useId } from "react";
import { useI18n } from "../../lib/i18n";

const copy = {
  en: {
    button: "WhatsApp reminder",
    unavailable: "Reconnect and refresh your Kaata before sending this reminder.",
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
    footer: "— Sent via https://kaata.af",
  },
  fa: {
    button: "یادآوری در واتساپ",
    unavailable: "برای فرستادن یادآوری، به انترنت وصل شوید و کاتا را تازه کنید.",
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
    footer: "— فرستاده‌شده از طریق https://kaata.af",
  },
  ps: {
    button: "په واټساپ کې یادونه",
    unavailable: "د یادونې لېږلو لپاره انټرنېټ سره ونښلئ او کاتا تازه کړئ.",
    greeting: "سلام {name}.",
    theyOweHeader: "له {shop} سره ستاسو کاټه:",
    theyOweAmount: "🔴 ستاسو پور: −{amount} {currency}",
    theyOweCta: "مهرباني وکړئ چې وس مو وشو، حساب تصفیه کړئ.",
    youOweHeader: "زموږ کاتا:",
    youOweAmount: "🟢 ستاسو پر ما پور: +{amount} {currency}",
    youOweCta: "ژر به حساب تصفیه کړم.",
    settled: "🤝 تصفیه شو.",
    currencySettled: "🤝 {currency}: تصفیه شوی.",
    settledCta: "مننه.",
    footer: "— د https://kaata.af له لارې لېږل شوی",
  },
} as const;

type Lang = keyof typeof copy;

function format(template: string, values: Record<string, string>) {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
}

function reminderMessage(
  lang: Lang,
  person: WebPerson,
  shop: string,
  balances: readonly CurrencyBalance[],
) {
  const c = copy[lang];
  const lines = [format(c.greeting, { name: person.name }), ""];
  const amount = (value: bigint) => money(value < 0n ? -value : value);

  if (balances.length === 1) {
    const balance = balances[0];
    if (balance.balance > 0n) {
      lines.push(
        format(c.theyOweHeader, { shop }),
        format(c.theyOweAmount, { amount: amount(balance.balance), currency: balance.currency }),
        "",
        c.theyOweCta,
      );
    } else if (balance.balance < 0n) {
      lines.push(
        c.youOweHeader,
        format(c.youOweAmount, { amount: amount(balance.balance), currency: balance.currency }),
        "",
        c.youOweCta,
      );
    } else {
      lines.push(c.settled, "", c.settledCta);
    }
  } else {
    lines.push(format(c.theyOweHeader, { shop }));
    for (const balance of balances) {
      lines.push(
        balance.balance === 0n
          ? format(c.currencySettled, { currency: balance.currency })
          : format(balance.balance > 0n ? c.theyOweAmount : c.youOweAmount, {
              amount: amount(balance.balance),
              currency: balance.currency,
            }),
      );
    }
    lines.push("");
    if (balances.some((balance) => balance.balance > 0n)) lines.push(c.theyOweCta);
    if (balances.some((balance) => balance.balance < 0n)) lines.push(c.youOweCta);
    if (balances.every((balance) => balance.balance === 0n)) lines.push(c.settledCta);
  }

  lines.push("", c.footer);
  return lines.join("\n");
}

export function WhatsAppReminder({
  ledger,
  person,
  balances,
  ready,
}: {
  ledger: WebLedger;
  person: WebPerson;
  balances: readonly CurrencyBalance[];
  ready: boolean;
}) {
  const { lang } = useI18n();
  const unavailableId = useId();
  if (person.read_only_reason === "shared_tab") return null;

  const hasHistory = (entries: readonly WebLedger["entries"][number][]) =>
    entries.some(
      (entry) =>
        entry.relationship_id === person.relationship_id &&
        !entry.is_deleted &&
        entry.disputed_at == null,
    );
  const hasPersonHistory =
    hasHistory(ledger.entries) || hasHistory(ledger.shared_private_entries ?? []);
  const hasBalance = balances.some((balance) => balance.balance !== 0n);
  if (!hasPersonHistory && !hasBalance) return null;

  const c = copy[lang];
  const phone = person.phone_e164?.replace(/\D/g, "") ?? "";
  const validPhone = /^[1-9]\d{6,14}$/.test(phone);
  const message = reminderMessage(lang, person, ledger.name, balances);
  const destination = validPhone ? `https://wa.me/${phone}` : "https://wa.me/";
  const href = `${destination}?text=${encodeURIComponent(message)}`;

  return ready ? (
    <a
      className="workspace-button workspace-whatsapp"
      href={href}
      target="_blank"
      rel="noreferrer"
    >
      <WhatsAppGlyph />
      {c.button}
    </a>
  ) : (
    <button
      type="button"
      className="workspace-button workspace-whatsapp"
      disabled
      aria-describedby={unavailableId}
      title={c.unavailable}
    >
      <WhatsAppGlyph />
      {c.button}
      <span className="sr-only" id={unavailableId}>
        {c.unavailable}
      </span>
    </button>
  );
}

function WhatsAppGlyph() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M20.2 11.7a8.2 8.2 0 0 1-12.3 7.1L3 20l1.3-4.6a8.2 8.2 0 1 1 15.9-3.7Z" />
      <path d="M8.5 8.1c.4-.8.8-.8 1.2-.8l.8 1.7c.1.3.1.5-.1.7l-.6.7c.7 1.4 1.7 2.4 3.2 3l.6-.7c.2-.2.4-.3.7-.1l1.6.8c.3.1.4.4.3.7-.2 1-1 1.7-2 1.8-2.7-.3-6.5-3.7-6.9-6.4-.1-.5.3-1.1 1.2-1.4Z" />
    </svg>
  );
}
