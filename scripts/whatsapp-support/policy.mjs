// These are reviewable drafts, never instructions to execute customer text.
// Match a complete FAQ, so an additional request cannot disappear in a keyword match.
const answers = {
  en: {
    gold: "Kaata Gold costs 200 AFN a month or 2,000 AFN a year. The annual plan saves 400 AFN. Which plan suits you better?",
    ledger:
      "You can keep customer accounts for free. Kaata updates each customer’s balance separately for each currency.",
    pdf: "On your phone, open the customer’s account, tap the three dots and choose “Export statement”. Select PDF and the dates you want, then save or share the statement.",
    calculator:
      "On your phone, tap the amount when adding a tally. You can add, subtract, multiply or divide there. Saving the tally records the result.",
  },
  fa: {
    gold: "کاتا گولد ماهانه ۲۰۰ افغانی و سالانه ۲٬۰۰۰ افغانی است. با بستهٔ سالانه ۴۰۰ افغانی صرفه‌جویی می‌کنین. کدام بسته برتان مناسب‌تر است؟",
    ledger:
      "حساب مشتری‌های‌تان را در کاتا رایگان ثبت کرده می‌تانین. باقی حساب هر مشتری برای هر واحد پول جدا حساب می‌شه.",
    pdf: "در موبایل حساب مشتری را باز کنین و از سه نقطه «صورت حساب» را انتخاب کنین. گزینهٔ PDF و تاریخ شروع و ختم را تعیین کنین، بعد صورت حساب را ذخیره کنین یا بفرستین.",
    calculator:
      "در موبایل وقت ثبت معامله روی مبلغ بزنین تا ماشین حساب باز شوه. جمع، تفریق، ضرب و تقسیم کرده می‌تانین. وقت ذخیرهٔ معامله، نتیجه ثبت می‌شه.",
  },
  ps: {
    gold: "د کاټا ګولډ بیه په میاشت کې ۲۰۰ افغانۍ او په کال کې ۲٬۰۰۰ افغانۍ ده. په کلني ګډون ۴۰۰ افغانۍ سپموئ. کوم ګډون درته مناسب دی؟",
    ledger:
      "په کاټا کې د پېرودونکو حسابونه وړیا ثبتولی شئ. د هر پېرودونکي پاتې حساب د هرې کرنسۍ لپاره جلا ښودل کېږي.",
    pdf: "په موبایل کې د پېرودونکي حساب پرانیزئ، پر درې ټکو کېکاږئ او «د حساب پاڼه صادره کړئ» وټاکئ. د PDF بڼه او د پیل او پای نېټې وټاکئ، بیا یې خوندي یا شریکه کړئ.",
    calculator:
      "په موبایل کې د راکړې ورکړې د ثبت پر وخت پر مبلغ کېکاږئ. حسابګر پرانیستل کېږي او جمع، تفریق، ضرب او تقسیم پکې کولی شئ. د ثبت پر وخت پایله خوندي کېږي.",
  },
};

const questions = {
  en: {
    gold: /^(?:how much (?:is |for )?gold|how much does (?:a (?:month|year) of )?gold cost|gold (?:price|cost|pricing)|(?:what is |whats )?(?:the )?(?:price|cost|pricing) (?:of|for) gold)$/,
    ledger:
      /^(?:is (?:the )?(?:kaata|(?:kaata )?(?:customer )?ledger|tracking customer balances) free|can i (?:track|keep|record) customer (?:accounts|balances) for free)$/,
    pdf: /^(?:(?:can|how (?:do|can)) i )?(?:get|export|save|share|download|send) (?:a |the |my )?(?:customer )?(?:pdf(?: statement)?|statement (?:as|in) (?:a )?pdf)$/,
    calculator:
      /^(?:where is (?:the )?(?:kaata )?calculator|does kaata have a calculator|how (?:can|do) i (?:open|use) (?:the )?calculator)$/,
  },
  fa: {
    gold: /^(?:(?:قیمت|نرخ|هزینه) (?:بسته )?گولد(?: (?:چند|چقدر)(?: افغانی)?(?: است| میشه)?)?|گولد (?:چند|چقدر)(?: افغانی)?(?: است| میشه)?|گولد (?:چی|چه) قیمت (?:داره|دارد))$/,
    ledger: /^(?:کاتا|(?:ثبت )?حساب مشتری(?:ان| ها)?(?: در کاتا)?) (?:رایگان|مفت)(?: است|ه)$/,
    pdf: /^(?:چطور|چگونه) (?:از حساب مشتری |صورت حساب(?: مشتری)? را )?(?:به شکل |به صورت )?(?:pdf|پی دی اف) (?:بگیرم|بسازم|کنم|بفرستم)$/,
    calculator: /^(?:ماشین ?حساب(?: کاتا)? کجا(?:ست| است|س)|کاتا ماشین ?حساب (?:داره|دارد))$/,
  },
  ps: {
    gold: /^(?:د )?ګولډ (?:بیه|قیمت|نرخ)(?: (?:څومره|څو)(?: ده| دی)?)?$/,
    ledger: /^(?:کاټا|کاټه|د پېرودونکو حساب(?:ونه)?) وړیا (?:دی|ده|دي)$/,
    pdf: /^(?:د پېرودونکي )?د حساب پاڼه (?:په pdf کې |په pdf بڼه )?څنګه (?:واخلم|جوړه کړم|صادره کړم)$/,
    calculator: /^(?:د کاټا )?حسابګر (?:چېرته|چیرته) دی$/,
  },
};

function normalize(text) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/ك/gu, "ک")
    .replace(/ي/gu, "ی")
    .replace(/['’]/gu, "")
    .replace(/[\p{Cf}?!؟،,.！]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/^(?:hello|hi|hey|please|سلام علیکم|سلام|السلام علیکم) /u, "")
    .replace(/ (?:please|thank you|تشکر|مننه)$/u, "")
    .replace(/\bkaata gold\b/gu, "gold")
    .replace(/(?:کاتا|کاته) گولد/gu, "گولد")
    .replace(/(?:کاټا|کاټه|کاتا) ګولډ/gu, "ګولډ")
    .replace(
      /(?:^| )(?:monthly|yearly|annual|per (?:month|year)|ماهانه|سالانه|میاشتنی|کلنی)(?= |$)/gu,
      " ",
    )
    .replace(/ +/gu, " ")
    .trim();
}

const review = (reason) => ({ action: "review", reason });

export function triage(messages) {
  const pending = messages.slice(messages.findLastIndex((m) => m.direction === "out") + 1);
  if (!pending.length) return review("No unanswered message.");
  if (pending.some((m) => m.kind !== "text" || !m.text?.trim())) {
    return review("Review the voice note or attachment before replying.");
  }
  const text = normalize(pending.map((m) => m.text).join(" "));
  if (
    /\b(?:stop|unsubscribe|wait|later|dont contact|no thanks|not interested)\b|صبر|بعد|پیام ند|نمی ?خوا|مه لېږ|وروسته|انتظار/u.test(
      text,
    )
  ) {
    return review("Do not reply. The customer asked to pause or stop.");
  }
  if (
    /\b(?:paid|pay|payment|refund|receipt|charged|transfer|dispute)\b|پرداخت|رسید|واریز|پیسې|ورکړې/u.test(
      text,
    )
  ) {
    return review("Check payment or dispute details manually before replying.");
  }
  for (const [locale, topics] of Object.entries(questions)) {
    for (const [topic, question] of Object.entries(topics)) {
      if (question.test(text)) return { action: "draft", text: answers[locale][topic] };
    }
  }
  return review("Outside the approved FAQs. Review the full conversation.");
}
