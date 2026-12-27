import { formatBillDate } from "../../lib/customer-dates";
import type { Lang } from "../../lib/i18n";
import { localDateValue, localTimeValue } from "./model";

export * from "../../../../mobile/lib/rates-model";

const words = {
  en: { yesterday: "yesterday" },
  fa: { yesterday: "دیروز" },
  ps: { yesterday: "پرون" },
};

export function rateTime(at: number, lang: Lang, now = Date.now()): string {
  const day = localDateValue(at);
  if (day === localDateValue(now)) return localTimeValue(at);
  const before = new Date(now);
  before.setDate(before.getDate() - 1);
  if (day === localDateValue(before.getTime()))
    return `${words[lang].yesterday} ${localTimeValue(at)}`;
  const date = formatBillDate(at, lang, "gregorian");
  return day.slice(0, 4) === localDateValue(now).slice(0, 4) ? date.replace(/ \S+$/, "") : date;
}
