import { formatBillDate } from "../../lib/customer-dates";
import { webProAmount } from "../../lib/web-pro";
import type { CustomerPerson, Product } from "./customers";
import { reportingDay } from "./dates";

// What the operator writes on WhatsApp, by reason and language. Each can be
// replaced with an own wording in Settings. {name}, {day}, {amount}, {invoice}
// and {plan} are filled in; a placeholder without a value takes its space or
// its dot along.
export type MessageLang = "en" | "fa" | "ps";
export const MESSAGE_LANGS: readonly { value: MessageLang; label: string }[] = [
  { value: "fa", label: "Dari" },
  { value: "ps", label: "Pashto" },
  { value: "en", label: "English" },
];

export const MESSAGE_KINDS = [
  { id: "hello", label: "Say hello" },
  { id: "follow_up", label: "Follow up" },
  { id: "checkout", label: "Payment not finished" },
  { id: "gold_ending", label: "Gold ends soon" },
  { id: "gold_ended", label: "Gold has ended" },
  { id: "gift_ending", label: "Free Gold ends soon" },
  { id: "invoice", label: "Unpaid invoice" },
  { id: "welcome", label: "Welcome to Gold" },
  { id: "gold_quiet", label: "Has Gold, stays away" },
  { id: "quiet_inventory", label: "Stopped using Inventory" },
  { id: "quiet_roznamcha", label: "Stopped using Roznamcha" },
  { id: "quiet_hawala", label: "Stopped using Hawala" },
  { id: "lead_inventory", label: "Offer Gold: Inventory" },
  { id: "lead_roznamcha", label: "Offer Gold: Roznamcha" },
  { id: "lead_hawala", label: "Offer Gold: Hawala" },
] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number]["id"];
export const messageKey = (kind: MessageKind, lang: MessageLang) => `message.${kind}.${lang}`;

const WORDS: Record<MessageKind, Record<MessageLang, string>> = {
  hello: {
    en: "Salaam {name}. This is the Kaata team. How is Kaata working for you? If something is missing or hard to use, write to me here.",
    fa: "سلام {name}. از تیم کاتا هستیم. کار با کاتا چطور است؟ اگر چیزی کم است یا استفاده‌اش مشکل است، همین‌جا بنویسید.",
    ps: "سلام {name}. موږ د کاټه ټیم یو. له کاټه سره مو کار څنګه دی؟ که څه کم وي یا یې کارول ستونزمن وي، همدلته راته ولیکئ.",
  },
  follow_up: {
    en: "Salaam {name}. This is the Kaata team.",
    fa: "سلام {name}. از تیم کاتا هستیم.",
    ps: "سلام {name}. موږ د کاټه ټیم یو.",
  },
  checkout: {
    en: "Salaam {name}. This is the Kaata team. You started to get Kaata Gold, but the payment did not go through. Did something go wrong? Write to me here and I will help. You can also pay with Atoma Pay, Etisalat M-Hawala or another way. Mobile credit works too, at 220 AFN a month.",
    fa: "سلام {name}. از تیم کاتا هستیم. می‌خواستید کاتا گولد را بگیرید، اما پرداخت تکمیل نشد. مشکلی پیش آمد؟ همین‌جا بنویسید تا کمک کنم. با اتوما پی، ام‌حوالهٔ اتصالات یا راه دیگر هم می‌توانید پرداخت کنید. با کریدیت موبایل هم می‌شود، ۲۲۰ افغانی برای یک ماه.",
    ps: "سلام {name}. موږ د کاټه ټیم یو. کاټه ګولډ مو اخیستل غوښتل، خو تادیه بشپړه نه شوه. کومه ستونزه وه؟ همدلته راته ولیکئ چې مرسته وکړم. په اتوما پې، د اتصالات ام‌حواله یا بله لاره هم پیسې ورکولی شئ. د موبایل کریډیټ له لارې هم کېږي، د یوې میاشتې لپاره ۲۲۰ افغانۍ.",
  },
  gold_ending: {
    en: "Salaam {name}. This is the Kaata team. Your Kaata Gold ends on {day}. Would you like to renew it? Reply here and I will tell you how to pay. If you don’t renew, all your customers and tallies stay, and they stay free.",
    fa: "سلام {name}. از تیم کاتا هستیم. کاتا گولد شما به تاریخ {day} تمام می‌شود. می‌خواهید تمدیدش کنید؟ همین‌جا جواب بدهید تا راه پرداخت را بگویم. اگر تمدید نکنید، همهٔ مشتریان و حساب‌های شما سر جایش می‌ماند و رایگان است.",
    ps: "سلام {name}. موږ د کاټه ټیم یو. ستاسو کاټه ګولډ په {day} پای ته رسېږي. غواړئ نوی یې کړئ؟ همدلته ځواب راکړئ چې د پیسو ورکولو لار درته ووایم. که یې نوی نه کړئ، ستاسو ټول پېرودونکي او حسابونه پر ځای پاتې کېږي او وړیا دي.",
  },
  gold_ended: {
    en: "Salaam {name}. This is the Kaata team. Your Kaata Gold ended on {day}. Everything you wrote is still there. Would you like to turn it on again? Reply here and I will tell you how to pay.",
    fa: "سلام {name}. از تیم کاتا هستیم. کاتا گولد شما به تاریخ {day} تمام شد. هرچه نوشته‌اید سر جایش است. می‌خواهید دوباره فعال شود؟ همین‌جا جواب بدهید تا راه پرداخت را بگویم.",
    ps: "سلام {name}. موږ د کاټه ټیم یو. ستاسو کاټه ګولډ په {day} پای ته ورسېد. هر څه چې مو لیکلي، پر ځای دي. غواړئ بېرته فعال شي؟ همدلته ځواب راکړئ چې د پیسو ورکولو لار درته ووایم.",
  },
  gift_ending: {
    en: "Salaam {name}. This is the Kaata team. Your free Kaata Gold ends on {day}. Was it useful? If you want to keep it, reply here and I will tell you how to pay.",
    fa: "سلام {name}. از تیم کاتا هستیم. کاتا گولد رایگان شما به تاریخ {day} تمام می‌شود. به دردتان خورد؟ اگر می‌خواهید نگهش دارید، همین‌جا جواب بدهید تا راه پرداخت را بگویم.",
    ps: "سلام {name}. موږ د کاټه ټیم یو. ستاسو وړیا کاټه ګولډ په {day} پای ته رسېږي. ګټور و؟ که غواړئ وې ساتئ، همدلته ځواب راکړئ چې د پیسو ورکولو لار درته ووایم.",
  },
  invoice: {
    en: "Salaam {name}. This is the Kaata team. The bill for your Kaata Gold ({amount}) is still open. If you already paid, please send me the receipt here. If not, I can tell you how to pay.",
    fa: "سلام {name}. از تیم کاتا هستیم. بل کاتا گولد شما ({amount}) هنوز پرداخت نشده است. اگر پرداخت کرده‌اید، لطفاً رسیدش را همین‌جا بفرستید. اگر نه، راه پرداخت را برایتان می‌گویم.",
    ps: "سلام {name}. موږ د کاټه ټیم یو. ستاسو د کاټه ګولډ بل ({amount}) لا نه دی ورکړل شوی. که مو پیسې ورکړې وي، مهرباني وکړئ رسید یې همدلته راولېږئ. که نه، د پیسو ورکولو لار درته وایم.",
  },
  welcome: {
    en: "Salaam {name}. This is the Kaata team. Thank you for getting Kaata Gold. What would you like to set up first: your stock, or photos with your entries? Write to me here whenever something is not clear.",
    fa: "سلام {name}. از تیم کاتا هستیم. تشکر که کاتا گولد را گرفتید. اول کدامش را راه بیندازیم: گدام یا عکس برای حساب‌ها؟ هر وقت چیزی روشن نبود، همین‌جا بنویسید.",
    ps: "سلام {name}. موږ د کاټه ټیم یو. مننه چې کاټه ګولډ مو واخیست. لومړی کوم یو پیل کړو: ګدام که له حسابونو سره عکسونه؟ هر وخت چې څه روښانه نه وو، همدلته راته ولیکئ.",
  },
  gold_quiet: {
    en: "Salaam {name}. This is the Kaata team. You have Kaata Gold, but it looks like you have not used it for a while. Is something not working or missing? Write to me here, I would like to help.",
    fa: "سلام {name}. از تیم کاتا هستیم. شما کاتا گولد دارید، اما مدتی است از آن استفاده نکرده‌اید. چیزی درست کار نمی‌کند یا کم است؟ همین‌جا بنویسید، می‌خواهم کمک کنم.",
    ps: "سلام {name}. موږ د کاټه ټیم یو. تاسو کاټه ګولډ لرئ، خو له څه مودې راهیسې مو نه دی کارولی. کوم شی سم کار نه کوي یا کم دی؟ همدلته راته ولیکئ، غواړم مرسته وکړم.",
  },
  quiet_inventory: {
    en: "Salaam {name}. This is the Kaata team. You were keeping your stock in Kaata, but not in the last days. Was something difficult or missing? Tell me here and I will help or fix it.",
    fa: "سلام {name}. از تیم کاتا هستیم. حساب گدام را در کاتا می‌گرفتید، اما این روزها نه. چیزی مشکل بود یا کم بود؟ همین‌جا بگویید تا کمک کنم یا جورش کنم.",
    ps: "سلام {name}. موږ د کاټه ټیم یو. د ګدام حساب مو په کاټه کې ساته، خو په دې ورځو کې نه. کوم شی ستونزمن و یا کم و؟ همدلته راته ووایئ چې مرسته وکړم یا یې سم کړم.",
  },
  quiet_roznamcha: {
    en: "Salaam {name}. This is the Kaata team. You were writing your roznamcha in Kaata, but not in the last days. Was something difficult or missing? Tell me here and I will help or fix it.",
    fa: "سلام {name}. از تیم کاتا هستیم. روزنامچهٔ خود را در کاتا می‌نوشتید، اما این روزها نه. چیزی مشکل بود یا کم بود؟ همین‌جا بگویید تا کمک کنم یا جورش کنم.",
    ps: "سلام {name}. موږ د کاټه ټیم یو. خپل ورځنی دفتر مو په کاټه کې لیکه، خو په دې ورځو کې نه. کوم شی ستونزمن و یا کم و؟ همدلته راته ووایئ چې مرسته وکړم یا یې سم کړم.",
  },
  quiet_hawala: {
    en: "Salaam {name}. This is the Kaata team. You were writing your hawalas in Kaata, but not in the last days. Was something difficult or missing? Tell me here and I will help or fix it.",
    fa: "سلام {name}. از تیم کاتا هستیم. حواله‌های خود را در کاتا می‌نوشتید، اما این روزها نه. چیزی مشکل بود یا کم بود؟ همین‌جا بگویید تا کمک کنم یا جورش کنم.",
    ps: "سلام {name}. موږ د کاټه ټیم یو. خپلې حوالې مو په کاټه کې لیکلې، خو په دې ورځو کې نه. کوم شی ستونزمن و یا کم و؟ همدلته راته ووایئ چې مرسته وکړم یا یې سم کړم.",
  },
  lead_inventory: {
    en: "Salaam {name}. This is the Kaata team. You use the stock in Kaata often. With Kaata Gold, every bill lowers your stock by itself and you see what is running out. Shall I show you how it works?",
    fa: "سلام {name}. از تیم کاتا هستیم. شما از گدام کاتا زیاد استفاده می‌کنید. با کاتا گولد، هر بل خودش از گدام کم می‌کند و می‌بینید چه چیزی رو به خلاصی است. می‌خواهید نشان بدهم چطور کار می‌کند؟",
    ps: "سلام {name}. موږ د کاټه ټیم یو. تاسو د کاټه ګدام ډېر کاروئ. له کاټه ګولډ سره هر بل په خپله له ګدامه کمول کوي او وینئ چې څه خلاصېږي. غواړئ دروښیم چې څنګه کار کوي؟",
  },
  lead_roznamcha: {
    en: "Salaam {name}. This is the Kaata team. You write your roznamcha in Kaata almost every day, thank you. With Kaata Gold, each bill also counts your stock, and you can add photos to your entries. Shall I show you how it works?",
    fa: "سلام {name}. از تیم کاتا هستیم. شما تقریباً هر روز روزنامچه را در کاتا می‌نویسید، تشکر. با کاتا گولد، هر بل حساب گدام را هم می‌گیرد و می‌توانید برای حساب‌ها عکس بگذارید. می‌خواهید نشان بدهم چطور کار می‌کند؟",
    ps: "سلام {name}. موږ د کاټه ټیم یو. تاسو نږدې هره ورځ خپل ورځنی دفتر په کاټه کې لیکئ، مننه. له کاټه ګولډ سره هر بل د ګدام حساب هم ساتي او له حسابونو سره عکس اېښودلی شئ. غواړئ دروښیم چې څنګه کار کوي؟",
  },
  lead_hawala: {
    en: "Salaam {name}. This is the Kaata team. You write your hawalas in Kaata almost every day, thank you. With Kaata Gold you can keep a photo or a voice note with every entry. Shall I show you how it works?",
    fa: "سلام {name}. از تیم کاتا هستیم. شما تقریباً هر روز حواله‌ها را در کاتا می‌نویسید، تشکر. با کاتا گولد می‌توانید برای هر حساب عکس یا صدا بگذارید. می‌خواهید نشان بدهم چطور کار می‌کند؟",
    ps: "سلام {name}. موږ د کاټه ټیم یو. تاسو نږدې هره ورځ حوالې په کاټه کې لیکئ، مننه. له کاټه ګولډ سره له هر حساب سره عکس یا غږ اېښودلی شئ. غواړئ دروښیم چې څنګه کار کوي؟",
  },
};

export function messageTemplate(
  kind: MessageKind,
  lang: MessageLang,
  own: Record<string, string> = {},
) {
  return own[messageKey(kind, lang)]?.trim() || WORDS[kind][lang];
}

export type MessageFacts = {
  name?: string;
  // A moment. It is written as a day in the calendar of the language.
  day?: string;
  amount_minor?: number;
  invoice?: string;
  plan?: string;
};
const PLAN = {
  en: { web_pro_monthly: "1 month", web_pro_yearly: "1 year" },
  fa: { web_pro_monthly: "۱ ماه", web_pro_yearly: "۱ سال" },
  ps: { web_pro_monthly: "۱ میاشت", web_pro_yearly: "۱ کال" },
} as const;
const AFN = { en: "AFN", fa: "افغانی", ps: "افغانۍ" };

export function fillMessage(template: string, facts: MessageFacts, lang: MessageLang) {
  const at = facts.day ? Date.parse(facts.day) : NaN;
  const values: Record<string, string> = {
    name: facts.name?.trim() ?? "",
    day: Number.isNaN(at) ? "" : messageDay(at, lang),
    amount: facts.amount_minor ? webProAmount(facts.amount_minor, lang) + " " + AFN[lang] : "",
    invoice: facts.invoice ?? "",
    plan: PLAN[lang][facts.plan as keyof (typeof PLAN)["en"]] ?? "",
  };
  return template
    .replace(/( ?\(?)\{(name|day|amount|invoice|plan)\}(\)?)/g, (_, before, name, after) =>
      values[name] ? before + values[name] + after : "",
    )
    .trim();
}
// Noon of the day in Kabul, so another time zone cannot move the date.
function messageDay(at: number, lang: MessageLang) {
  const noon = Date.parse(reportingDay(at) + "T12:00:00");
  return formatBillDate(noon, lang, lang === "en" ? "gregorian" : "jalali");
}

// The language of a customer's app is known. Without it, most people here read Dari.
export function messageLang(locale: string, preferred: string = ""): MessageLang {
  const known = (value: string) => MESSAGE_LANGS.find((lang) => lang.value === value)?.value;
  return known(preferred) ?? known(locale.slice(0, 2).toLowerCase()) ?? "fa";
}
export const personName = (person: Pick<CustomerPerson, "name" | "shop"> | undefined) =>
  person?.name || person?.shop || "";
export const quietMessage = (product: Product | undefined): MessageKind =>
  product ? `quiet_${product}` : "gold_quiet";
export const leadMessage = (product: Product | undefined): MessageKind =>
  product ? `lead_${product}` : "hello";
