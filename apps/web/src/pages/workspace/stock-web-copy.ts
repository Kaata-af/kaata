import { nameInLine } from "../../../../mobile/lib/bidi";
import type { Lang } from "../../lib/i18n";

// Words of the new Inventory that only the website needs. Everything that the phone says
// too comes from the phone's own list (stock-copy.ts).
const words = {
  // dari, english, pashto
  choose: ["انتخاب", "choose", "ټاکل"],
  accountOneCurrency: [
    "برای «به حساب مشتری» باید همهٔ بل به یک ارز باشد.",
    "For “On account”, the whole bill has to be in one currency.",
    "د «د پېرودونکي پر حساب» لپاره باید ټول بل په یوه اسعار وي.",
  ],
  amountOneCurrency: [
    "برای «فروش بدون جنس» باید همهٔ بل به یک ارز باشد.",
    "For “Sell without a product”, the whole bill has to be in one currency.",
    "د «بې توکي پلور» لپاره باید ټول بل په یوه اسعار وي.",
  ],
  // What was typed in the search and isn't among the products.
  sellTyped: ["فروش «{name}»", "Sell “{name}”", "د «{name}» پلور"],
  chooseSize: ["واحد {name} را انتخاب کنید.", "Choose the size of {name}.", "د {name} واحد وټاکئ."],
  metalElsewhere: [
    "اگر آن را به افغانی یا به حساب مشتری می‌فروشید، در روزنامچه یا در حساب مشتری بنویسید.",
    "To sell it for afghani or on account, write it in the Daybook or in the customer’s account.",
    "که یې په افغانیو یا د پېرودونکي پر حساب پلورئ، په ورځني دفتر یا د پېرودونکي په حساب کې یې ولیکئ.",
  ],
  savedBefore: [
    "این قبلاً ذخیره شده بود و بعد از آن تغییر کرده است.",
    "This was already saved, and changed since.",
    "دا له مخکې خوندي شوی و او وروسته بدل شوی دی.",
  ],
  tooMany: [
    "مقدار این جنس در بل خیلی زیاد می‌شود.",
    "That is too much of this product for one bill.",
    "د دې توکي اندازه په بل کې ډېره زیاتېږي.",
  ],
  costHere: [
    "این اجناس در جمله حساب نیست. قیمت خریدش را همین‌جا بنویسید.",
    "These are not in the total. Write here what they cost you.",
    "دا توکي په ټولګه کې نه دي. د پېرود بیه یې همدلته ولیکئ.",
  ],
  countHere: [
    "بیشتر از آنچه ثبت شده بود فروخته شده است. بنویسید چند تا دارید.",
    "More was sold than was written down. Write how many you have.",
    "له ثبت شوي ډېر پلورل شوي. ولیکئ چې څومره لرئ.",
  ],
  you: ["شما", "You", "تاسو"],
  member: ["عضو کاتا", "Kaata member", "د کاټې غړی"],
  notNow: ["حالا نه", "Not now", "اوس نه"],
} as const;

type Copy = Record<keyof typeof words, string>;
const language = (index: 0 | 1 | 2) =>
  Object.fromEntries(Object.entries(words).map(([key, said]) => [key, said[index]])) as Copy;

export const stockWebCopy: Record<Lang, Copy> = {
  fa: language(0),
  en: language(1),
  ps: language(2),
};

const named = (key: "chooseSize" | "sellTyped") => (lang: Lang, name: string) =>
  stockWebCopy[lang][key].replace("{name}", () => nameInLine(name, lang !== "en"));
/** Which size of a scanned product goes on the bill. */
export const chooseSizeText = named("chooseSize");
/** What was searched for goes on the bill, although it isn't among the products. */
export const sellTypedText = named("sellTyped");
