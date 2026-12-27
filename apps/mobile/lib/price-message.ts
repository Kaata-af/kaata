import { CURRENCIES } from "./currency-catalog";
import { toAsciiDigits } from "./digits";
import { decimalText, shifted } from "./exchange-rates";
import { quotePair, type QuotePair } from "./exchange-quote";

// Markets send their prices as messages in Telegram and WhatsApp groups, and
// every group writes them in its own way. This reads the usual ones. What it
// finds only fills in a form that someone looks over before saving.
export type ReadPrice = QuotePair & { buy: string; sell: string };

// The same letters come from several keyboards.
const plain = (text: string) =>
  toAsciiDigits(text)
    .normalize("NFKC")
    .replace(/[\u064B-\u0655\u0670\u200B\u200D-\u200F\u202A-\u202E\u2060-\u2069\uFE0F\uFEFF]/g, "")
    .replace(/\u200C/g, " ")
    .replace(/[يىئ]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[ةۀ]/g, "ه")
    .replace(/[أإآ]/g, "ا")
    .replace(/[A-Z]/g, (letter) => letter.toLowerCase())
    .replace(/٫/g, ".")
    .replace(/٬/g, ",");

const names: Record<string, string> = {
  USD: "دالر|ډالر|دلار|دالر امریکایی|dollar|dollars|usd|$",
  EUR: "یورو|ایرو|euro|euros|eur|€",
  GBP: "پوند|پونډ|پاوند|پوند انگلیسی|pound|pounds|gbp|£",
  PKR: "کلدار|کالدار|کلداره|کلداری|کلدارې|کلدار پاکستانی|پاکستانی|پاکستانۍ|روپیه پاکستانی|kaldar|pkr",
  INR: "کلدار هندی|کلدارې هندی|هندی|هندی کلدارې|روپیه هندی|inr|₹",
  // These boards write IRR and mean toman.
  IRT: "تومان|تومن|تمن|toman|tomans|irt|irr",
  AED: "درهم|درهم اماراتی|dirham|aed",
  SAR: "ریال|ریال سعودی|سعودی|riyal|sar",
  TRY: "لیره|لیرا|لیره ترکی|lira|₺",
  CNY: "یوان|یوان چینایی|yuan|cny|rmb",
  RUB: "روبل|روبل روسی|ruble|rub",
  KWD: "دینار کویتی|کویتی|kwd",
  QAR: "ریال قطری|قطری|qar",
  OMR: "ریال عمانی|عمانی|omr",
  BHD: "دینار بحرینی|بحرینی|bhd",
  AUD: "دالر استرالیایی|استرالیایی|aud",
  CAD: "دالر کانادایی|کانادایی|cad",
  CHF: "فرانک|فرانک سویسی|chf",
  SEK: "کرون سویدنی|سویدنی|sek",
  DKK: "کرون دنمارکی|دنمارکی|dkk",
  NOK: "کرون ناروی|ناروی|nok",
  JPY: "ین|ین جاپانی|jpy",
  TJS: "سامانی|سامانی تاجکستانی|tjs",
  TMT: "منات|منات ترکمنستانی|tmt",
  AFN: "افغانی|افغانۍ|afghani|afghanis|afn|afs|؋",
};
// Beside a flag these words say nothing new.
const kinds = new Set(
  plain(
    "دالر|ډالر|دلار|dollar|dollars|$|ریال|riyal|rial|دینار|dinar|کرون|krona|krone|فرانک|franc|پوند|پونډ|pound|روپیه|روپۍ|rupee|rupees|لیره|lira|درهم|dirham|کلدار|کلدارې",
  ).split("|"),
);
const flags: Record<string, string> = Object.fromEntries(
  "US:USD EU:EUR GB:GBP PK:PKR IN:INR IR:IRT AE:AED SA:SAR TR:TRY CN:CNY RU:RUB KW:KWD QA:QAR OM:OMR BH:BHD AU:AUD CA:CAD CH:CHF SE:SEK DK:DKK NO:NOK JP:JPY UZ:UZS TJ:TJS TM:TMT AF:AFN KZ:KZT KG:KGS IQ:IQD JO:JOD MY:MYR SG:SGD"
    .split(" ")
    .map((entry) => entry.split(":")),
);
const counts = new Map([
  [plain("هزار"), 1000],
  [plain("زر"), 1000],
  ["thousand", 1000],
  [plain("ده هزار"), 10_000],
  [plain("لس زره"), 10_000],
  [plain("صد هزار"), 100_000],
  [plain("سل زره"), 100_000],
  [plain("لک"), 100_000],
  [plain("ملیون"), 1_000_000],
  [plain("میلیون"), 1_000_000],
  ["million", 1_000_000],
  [plain("صد"), 100],
  [plain("سل"), 100],
]);
const codes = new Set(CURRENCIES.map(({ code }) => code));
const words = new Map(
  CURRENCIES.flatMap(({ code, name, nameFa, namePs }) =>
    [name, nameFa, namePs].map((word) => [plain(word), code] as const),
  ),
);
for (const [code, list] of Object.entries(names))
  for (const word of list.split("|")) words.set(plain(word), code);

const known = [...words.keys(), ...kinds, ...counts.keys()]
  .sort((a, b) => b.length - a.length)
  .map((word) => word.replace(/[$.*+?()[\]{}|\\^]/g, "\\$&"))
  .join("|");
// The last part passes over every other word, so nothing is found inside one.
// Looking backwards would say this more plainly, but Safari on iOS 15 can't read
// such an expression, and Kaata then doesn't open at all.
const pieces = new RegExp(
  `(\\p{RI}\\p{RI})|(${known}|[a-z]{6}|[a-z]{3})(?!\\p{L})|(\\d+(?:[.,/]\\d+)*)|\\p{L}+`,
  "gu",
);
// Dates, times, phone numbers, percentages and how far a price moved.
const noise =
  /\d{1,4}([/.-])\d{1,2}\1\d{1,4}|\d{1,2}:\d{2}(?::\d{2})?|(?:\+|\b00|\b07)\d[\d -]{7,}\d|\d+(?:[.,]\d+)?\s*[%٪]|[+▲▼↑↓⬆⬇🔺🔻]\s*\d+(?:[.,]\d+)?/gu;

// About how much of each currency a dollar buys. It only tells whether a price
// is for one unit or for a thousand, when nothing better is known.
const rough: Record<string, number> = Object.fromEntries(
  "USD:1 AFN:67 EUR:.86 GBP:.75 PKR:277 INR:93 IRT:240000 IRR:2400000 AED:3.67 SAR:3.75 TRY:52 CNY:6.8 RUB:82 KWD:.31 QAR:3.64 OMR:.385 BHD:.376 AUD:1.5 CAD:1.4 CHF:.87 SEK:10.3 DKK:6.9 NOK:9.8 JPY:162 TJS:9.3 TMT:3.5 UZS:12050 KZT:459 KGS:87 IQD:1514"
    .split(" ")
    .map((entry) => entry.split(":"))
    .map(([code, rate]) => [code, Number(rate)]),
);

type Piece =
  | { money: string; flag: boolean; kind: boolean }
  | { number: number; text: string; power: boolean };
type Group = { unit: string; other?: string; numbers: string[]; count?: number; line: string };

const power = (value: number) => value >= 1 && Number.isInteger(Math.log10(value));
// What a price can be for.
const sizes = [1, 100, 1000, 10_000, 100_000, 1_000_000];

// "18.39/18.41" and "236/237" are two prices. "67/55" is one, where the slash
// is a Persian decimal point.
function numbersIn(text: string): string[] {
  if (/^\d{1,3}(?:\.\d{3}){2,}$/.test(text)) return [text.replaceAll(".", "")];
  const [a, b, ...rest] = text.split("/").map(decimalText);
  if (!a || rest.length || b === null) return [];
  if (b === undefined) return [a];
  const near = Number(a) / Number(b);
  return /\./.test(a + b) || (b.length > 2 && near > 0.9 && near < 1.1) ? [a, b] : [a + "." + b];
}

function piecesOf(line: string): Piece[] {
  const found: Piece[] = [];
  const text = plain(line).replace(noise, " ").replace(/\s+/g, " ");
  for (const match of text.matchAll(pieces)) {
    const [, flag, word, digits] = match;
    // A sign that touches a word belongs to it, as in "US$".
    if (word ? /\p{L}/u.test(text[match.index - 1] ?? "") : !flag && !digits) continue;
    const last = found.at(-1);
    const money = (code: string | undefined, kind = false) => {
      if (code) found.push({ money: code, flag: !!flag, kind });
    };
    if (flag)
      money(
        flags[
          [...flag].map((half) => String.fromCodePoint(half.codePointAt(0)! - 0x1f1a5)).join("")
        ],
      );
    else if (digits)
      for (const text of numbersIn(digits))
        found.push({ number: Number(text), text, power: power(Number(text)) });
    else if (counts.has(word)) {
      // "۲۸۴ هزار" is one number, and so is "ده هزار".
      const times = counts.get(word)!;
      if (last && "number" in last && !last.text.includes(".")) {
        found.pop();
        const text = String(last.number * times);
        found.push({ number: Number(text), text, power: power(Number(text)) });
      } else found.push({ number: times, text: String(times), power: true });
    } else if (last && "money" in last && last.flag && kinds.has(word)) last.kind = true;
    else if (words.has(word)) money(words.get(word), kinds.has(word));
    else if (/^[a-z]+$/.test(word)) {
      const upper = word.toUpperCase();
      // A code in small letters could be any English word.
      if (word.length === 3 ? codes.has(upper) && line.includes(upper) : codes.has(upper.slice(3)))
        for (const code of upper.match(/.{3}/g)!)
          if (codes.has(code)) money(code === "IRR" ? "IRT" : code);
    }
  }
  // The same currency by its flag, its name and its code.
  return found.filter((piece, index) => {
    const before = found[index - 1];
    return !(before && "money" in piece && "money" in before && before.money === piece.money);
  });
}

function groupsOf(message: string): Group[] {
  const groups: Group[] = [];
  let open: Group | undefined;
  for (const line of message.split(/[\r\n]+/)) {
    // Every price is in afghanis unless a line names another currency.
    const found = piecesOf(line).filter((piece) => !("money" in piece && piece.money === "AFN"));
    const mentions = found.filter((piece) => "money" in piece);
    if (!mentions.length) {
      // The price can stand on the lines below its currency.
      const numbers = found.flatMap((piece) => ("number" in piece ? [piece.text] : []));
      if (open && open.numbers.length < 2) open.numbers.push(...numbers);
      continue;
    }
    const start = groups.length;
    const early: Extract<Piece, { number: number }>[] = [];
    found.forEach((piece, index) => {
      const before = found[index - 1];
      if ("money" in piece) {
        const current = groups.length > start ? groups.at(-1) : undefined;
        if (current && before && "money" in before && !current.numbers.length && !current.other) {
          // "دالر به تومان": the second currency is what the price is in.
          current.other = piece.money;
          return;
        }
        const group: Group = { unit: piece.money, numbers: [], line: line.trim() };
        const counted = before && "number" in before && before.power ? before : undefined;
        if (counted && index < found.length - 1) {
          group.count = counted.number;
          if (current && current.numbers.length > 1) current.numbers.pop();
          else early.pop();
        }
        groups.push(group);
      } else if (groups.length === start) early.push(piece);
      else {
        const group = groups.at(-1)!;
        const next = found[index + 1];
        if (before && "money" in before && piece.power && next && "number" in next)
          group.count ??= piece.number;
        else group.numbers.push(piece.text);
      }
    });
    const [first] = groups.slice(start);
    if (!first.numbers.length) first.numbers.push(...early.map(({ text }) => text));
    open = groups.at(-1);
  }
  return groups;
}

export function readPriceMessage(
  message: string,
  currency: string,
  // What one unit costs in another currency, if it is known.
  reference: (unit: string, other: string) => number | null,
): { prices: ReadPrice[]; unread: string[] } {
  const prices: ReadPrice[] = [];
  const unread: string[] = [];
  const done = new Set<string>();
  function read({ unit, numbers: [first, second], count }: Group, other: string) {
    const pair = quotePair(unit, other);
    if (!first || unit === other || pair.unit !== unit) return null;
    const expected =
      reference(unit, other) ?? (rough[unit] && rough[other] ? rough[other] / rough[unit] : null);
    // Is it for 1, for 100 or for 1,000? Only one of them is near the rate.
    const near = (size: number) => {
      const ratio = Number(first) / size / expected!;
      return ratio > 0.5 && ratio < 2;
    };
    const size = !expected
      ? (count ?? pair.count)
      : count && near(count)
        ? count
        : sizes.find(near);
    if (!(Number(first) > 0) || !size) return null;
    const [buy, sell] = [first, second ?? first].sort((a, b) => Number(a) - Number(b));
    const places = Math.round(Math.log10(pair.count / size));
    const both = Number(sell) <= Number(buy) * 1.1;
    return {
      ...pair,
      buy: shifted(both ? buy : first, places),
      sell: shifted(both ? sell : first, places),
    };
  }
  for (const group of groupsOf(message)) {
    if (!group.numbers.length) continue;
    const others = group.other ? [group.other] : [currency, "AFN"];
    const price = others.map((other) => read(group, other)).find((found) => found);
    if (!price) {
      if (!unread.includes(group.line)) unread.push(group.line);
      continue;
    }
    // The first price of a currency counts, for example cash before cheques.
    const pair = price.unit + "/" + price.other;
    if (!done.has(pair)) prices.push(price);
    done.add(pair);
  }
  return { prices, unread };
}
