// Incoming is always a payment to the shop. In the customer's terms they
// brought money (طلب), or took money (گرفت) when the shop gave it to them.
export const ENTRY_ACTION_PRESETS = [
  "default",
  "money",
  "formal",
  "flow",
  "customer",
  "collected",
  "account",
  "role",
] as const;
export type EntryActionPreset = (typeof ENTRY_ACTION_PRESETS)[number];
export type EntryActionLabels = { incoming: string; outgoing: string };

export const entryActionLabels: Record<
  "en" | "fa" | "ps",
  Record<Exclude<EntryActionPreset, "default">, EntryActionLabels>
> = {
  en: {
    money: { incoming: "I got money", outgoing: "I gave money" },
    formal: { incoming: "Received", outgoing: "Paid" },
    flow: { incoming: "Money in", outgoing: "Money out" },
    customer: { incoming: "They paid", outgoing: "They took" },
    collected: { incoming: "Collected", outgoing: "Left to pay" },
    account: { incoming: "Credit", outgoing: "Debit" },
    role: { incoming: "Creditor", outgoing: "Debtor" },
  },
  fa: {
    money: { incoming: "پول گرفتم", outgoing: "پول دادم" },
    formal: { incoming: "دریافت", outgoing: "پرداخت" },
    flow: { incoming: "ورود پول", outgoing: "خروج پول" },
    customer: { incoming: "طلب", outgoing: "گرفت" },
    collected: { incoming: "جمع شد", outgoing: "باقی شد" },
    account: { incoming: "بنام", outgoing: "گرفت" },
    role: { incoming: "طلبکار", outgoing: "بدهکار" },
  },
  ps: {
    money: { incoming: "پیسې مې واخیستې", outgoing: "پیسې مې ورکړې" },
    formal: { incoming: "ترلاسه کول", outgoing: "ورکول" },
    flow: { incoming: "راتلونکې پیسې", outgoing: "وتونکې پیسې" },
    customer: { incoming: "را یې کړې", outgoing: "وا یې خیستې" },
    collected: { incoming: "جمع شوې", outgoing: "پاتې شوې" },
    account: { incoming: "په نوم", outgoing: "واخیستې" },
    role: { incoming: "پور ورکوونکی", outgoing: "پوروړی" },
  },
};
