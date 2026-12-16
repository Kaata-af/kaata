import { normalizeAmountInput } from "./money";

/** The comparison can exceed a single tally's limit. Never truncate or round
 * a partial, pasted or ambiguous amount into a false match. */
export function parseBalanceInput(text: string): bigint | null {
  const value = normalizeAmountInput(text);
  if (!/^(?:\d{1,24}(?:\.\d{1,2})?|\.\d{1,2})$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole || "0") * 100n + BigInt(fraction.padEnd(2, "0"));
}

/** Both balances use our book's perspective. Positive means they owe us. */
export function compareBalances(ours: bigint, reported: bigint): bigint {
  return ours >= reported ? ours - reported : reported - ours;
}

export function balanceCheckCopy(locale: string) {
  const tr = (en: string, fa: string, ps: string) =>
    locale === "fa" ? fa : locale === "ps" ? ps : en;
  return {
    title: tr("Check balances", "مقایسهٔ بیلانس‌ها", "بیلانسونه پرتله کړئ"),
    intro: tr(
      "Compare each balance with what the other person reports. Your totals include private entries. Nothing is saved or sent.",
      "هر بیلانس را با مبلغی که طرف مقابل می‌گوید مقایسه کنید. ثبت‌های خصوصی هم در بیلانس شما حساب می‌شوند. چیزی ذخیره یا ارسال نمی‌شود.",
      "هر بیلانس د مقابل لوري له ویل شوي مبلغ سره پرتله کړئ. ستاسو په بیلانس کې شخصي ثبتونه هم حسابېږي. هېڅ شی نه خوندي کېږي او نه لېږل کېږي.",
    ),
    ourBalance: tr("Our balance", "بیلانس ما", "زموږ بیلانس"),
    theirBalance: tr(
      "Their reported balance",
      "بیلانس به گفتهٔ طرف مقابل",
      "د مقابل لوري په وینا بیلانس",
    ),
    theyOwe: tr("They owe us", "آن‌ها به ما بدهکارند", "دوی زموږ پوروړي دي"),
    weOwe: tr("We owe them", "ما به آن‌ها بدهکاریم", "موږ د دوی پوروړي یو"),
    even: tr("Nothing owed", "حساب برابر است", "حساب برابر دی"),
    amount: tr("Amount", "مبلغ", "مبلغ"),
    chooseDirection: tr(
      "Choose who owes whom.",
      "مشخص کنید چه کسی بدهکار است.",
      "وټاکئ چې څوک د چا پوروړی دی.",
    ),
    matches: tr("Balances match", "بیلانس‌ها برابرند", "بیلانسونه برابر دي"),
    difference: tr("Difference", "تفاوت", "توپیر"),
    invalid: tr(
      "Enter zero or a positive amount with up to two decimal places.",
      "صفر یا یک مبلغ مثبت با حداکثر دو رقم اعشار وارد کنید.",
      "صفر یا مثبت مبلغ تر دوو اعشاري رقمونو پورې ولیکئ.",
    ),
    unavailable: tr(
      "This balance can’t be checked yet. Sync the book and review any pending changes.",
      "این بیلانس هنوز قابل مقایسه نیست. کاتا را همگام‌سازی و تغییرات در انتظار تأیید را بررسی کنید.",
      "دا بیلانس لا نه شي پرتله کېدای. کاټا همغږې کړئ او پاتې بدلونونه وګورئ.",
    ),
    close: tr("Close", "بستن", "تړل"),
  };
}
