import type { LocaleCode } from "./i18n";

export const extraCopy = {
  en: {
    bill: "Bill no.",
    prefix: "Bill № ",
    tooLong: "Shorten the note or bill number to save both.",
    cashIn: "Count as cash in",
    cashOut: "Count as cash out",
    transferOnly:
      "Party transfers move a balance between customers. Remove items and attachments to select a party.",
  },
  fa: {
    bill: "شماره بل",
    prefix: "بل № ",
    tooLong: "یادداشت یا شماره بل را کوتاه کنید تا هر دو ذخیره شوند.",
    cashIn: "ثبت در ورودی نقدی",
    cashOut: "ثبت در خروجی نقدی",
    transferOnly: "انتقال بین دو مشتری است. برای انتخاب مشتری، اجناس و پیوست‌ها را بردارید.",
  },
  ps: {
    bill: "د بل شمېره",
    prefix: "بل № ",
    tooLong: "د دواړو د خوندي کولو لپاره یادښت یا د بل شمېره لنډه کړئ.",
    cashIn: "د نغدو راتګ کې حسابول",
    cashOut: "د نغدو وتلو کې حسابول",
    transferOnly: "لېږد د دوو پېرېدونکو ترمنځ دی. د پېرېدونکي ټاکلو لپاره توکي او ضمیمې لرې کړئ.",
  },
} satisfies Record<LocaleCode, Record<string, string>>;

export const BILL_REFERENCE_LIMIT = 48;

// A readable reference travels with the signed note, including through older
// clients, customer search, statements and shared tallies. It is not a sale.
export function splitTallyNote(value: string | null | undefined) {
  const note = value ?? "";
  const start = note.lastIndexOf("\n") + 1;
  const last = note.slice(start);
  for (const { prefix } of Object.values(extraCopy)) {
    if (!last.startsWith(prefix)) continue;
    const bill = last.slice(prefix.length);
    if (bill && bill.length <= BILL_REFERENCE_LIMIT && bill === bill.trim())
      return { text: start ? note.slice(0, start - 1) : "", bill, prefix };
  }
  return { text: note, bill: "", prefix: null };
}

export function withBillReference(text: string, bill: string, prefix: string) {
  const reference = bill.trim();
  return [text.trim(), reference && prefix + reference].filter(Boolean).join("\n") || null;
}
