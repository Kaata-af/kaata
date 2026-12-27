import { getCurrencyUnitForLocale } from "./currency-catalog";
import { toAsciiDigits } from "./digits";
import { MAX_ENTRY_AMOUNT, parseAmountInput, toMinorUnits } from "./money";

// These are separate ledger units. AUM and AGM always represent a number
// of fine milligrams, including on the wire and in the existing calculator.
export function isFineMetal(code: string) {
  return code === "AUM" || code === "AGM";
}

export type Metal = "gold" | "silver";

/** Which metal a unit weighs, in ounces or in milligrams. Null for money. */
export function metalOf(code: string | null | undefined): Metal | null {
  if (code === "AUM" || code === "XAU") return "gold";
  return code === "AGM" || code === "XAG" ? "silver" : null;
}

/** What stands after an amount: "mg gold", and for money its code. */
export function metalUnitLabel(code: string, lang: string) {
  return getCurrencyUnitForLocale(code, lang);
}

/** The unit alone, "mg", for a tight place where the stamp beside it says the metal. */
export function metalUnitWord(code: string, lang: string) {
  const unit = metalUnitLabel(code, lang);
  return metalOf(code) ? unit.replace("\u200f", "").split(" ")[0] : unit;
}

/** The sign of a metal is a goldsmith's stamp in a box of 24: gold is a filled
 * tile with cut corners, silver a light oval. Shape, letters and fill all tell
 * them apart, so gray paper and every eye can. Money has a round sign, and the
 * Gold plan its three bars. Below 16 points nobody can read the letters.
 * apps/backend/internal/metal has the same drawing, and a test compares them. */
export const metalMarks: Record<Metal, { tile: string; word: string }> = {
  gold: {
    tile: "M5 1H19L23 5V19L19 23H5L1 19V5Z",
    word: "M9.01 8.93L6.6 16.3L4.65 16.3L7.95 7.41L9.19 7.41L9.01 8.93ZM11.02 16.3L8.6 8.93L8.4 7.41L9.65 7.41L12.97 16.3L11.02 16.3ZM10.91 12.99L10.91 14.43L6.22 14.43L6.22 12.99L10.91 12.99ZM17.59 14.72L17.59 9.7L19.35 9.7L19.35 16.3L17.7 16.3L17.59 14.72ZM17.79 13.36L18.31 13.35Q18.31 14.23 18.04 14.93Q17.76 15.62 17.22 16.02Q16.67 16.42 15.84 16.42Q14.87 16.42 14.25 15.85Q13.64 15.27 13.64 13.96L13.64 9.7L15.4 9.7L15.4 13.97Q15.4 14.36 15.52 14.6Q15.64 14.84 15.86 14.94Q16.07 15.04 16.35 15.04Q16.9 15.04 17.21 14.82Q17.53 14.6 17.66 14.22Q17.79 13.83 17.79 13.36Z",
  },
  silver: {
    tile: "M10.5 2.5H13.5A9.5 9.5 0 0 1 13.5 21.5H10.5A9.5 9.5 0 0 1 10.5 2.5Z",
    word: "M8.96 8.23L6.54 15.6L4.59 15.6L7.9 6.71L9.13 6.71L8.96 8.23ZM10.97 15.6L8.54 8.23L8.35 6.71L9.6 6.71L12.92 15.6L10.97 15.6ZM10.86 12.29L10.86 13.73L6.16 13.73L6.16 12.29L10.86 12.29ZM17.81 9L19.41 9L19.41 15.38Q19.41 16.28 19.01 16.92Q18.61 17.55 17.89 17.87Q17.18 18.2 16.23 18.2Q15.82 18.2 15.36 18.09Q14.9 17.98 14.48 17.75Q14.06 17.52 13.78 17.16L14.55 16.12Q14.86 16.48 15.26 16.68Q15.67 16.88 16.15 16.88Q16.86 16.88 17.25 16.49Q17.64 16.11 17.64 15.39L17.64 10.52L17.81 9ZM13.37 12.38L13.37 12.25Q13.37 11.24 13.69 10.48Q14.02 9.72 14.62 9.3Q15.22 8.87 16.04 8.87Q16.7 8.87 17.15 9.12Q17.59 9.36 17.88 9.81Q18.17 10.26 18.33 10.87Q18.49 11.47 18.58 12.19L18.58 12.47Q18.47 13.39 18.17 14.13Q17.88 14.86 17.36 15.29Q16.84 15.72 16.03 15.72Q15.21 15.72 14.62 15.29Q14.02 14.85 13.69 14.09Q13.37 13.34 13.37 12.38ZM15.13 12.25L15.13 12.38Q15.13 12.92 15.27 13.37Q15.42 13.82 15.72 14.08Q16.01 14.34 16.48 14.34Q16.96 14.34 17.26 14.13Q17.57 13.93 17.72 13.57Q17.87 13.21 17.9 12.74L17.9 11.94Q17.89 11.55 17.8 11.25Q17.7 10.94 17.54 10.72Q17.37 10.5 17.11 10.38Q16.85 10.25 16.49 10.25Q16.03 10.25 15.73 10.52Q15.43 10.78 15.28 11.24Q15.13 11.69 15.13 12.25Z",
  },
};
export const metalMarkColors: Record<Metal, { fill: string; line: string; ink: string }> = {
  gold: { fill: "#F0BE45", line: "#A87716", ink: "#4A3200" },
  silver: { fill: "#F1F4F7", line: "#7D8793", ink: "#2F3742" },
};
export const METAL_MARK_LINE = 1.5;

/** One line below the name in a list: what the unit is worth in grams. */
export function metalHint(code: string, lang: "en" | "fa" | "ps"): string | null {
  const metal = metalOf(code);
  if (!metal) return null;
  const copy = metalCopy[lang];
  return isFineMetal(code) ? copy.milligrams[metal] : copy.ounces;
}

function decimal(scaled: bigint, places: number) {
  const digits = scaled.toString().padStart(places + 1, "0");
  const fraction = digits.slice(-places).replace(/0+$/, "");
  return digits.slice(0, -places) + (fraction ? "." + fraction : "");
}

/** Weigh the metal alone. A fineness of 750 means 750 parts per 1000.
 * Keep integer micrograms until the single, visible rounding to 0.01 mg. */
export function fineMetalWeight(grams: string, fineness: string) {
  const input = toAsciiDigits(grams.trim()).replace(/٫/g, ".");
  const parts = /^(\d{1,7})(?:\.(\d{0,3}))?$|^\.(\d{1,3})$/.exec(input);
  const purity = toAsciiDigits(fineness.trim());
  if (!parts || !/^\d{1,4}$/.test(purity)) return null;
  const perThousand = BigInt(purity);
  if (perThousand < 1n || perThousand > 1000n) return null;
  const mg = BigInt(parts[1] ?? "0") * 1000n + BigInt((parts[2] ?? parts[3] ?? "").padEnd(3, "0"));
  const micrograms = mg * perThousand;
  const minor = (micrograms + 5n) / 10n;
  if (!minor || minor > BigInt(toMinorUnits(MAX_ENTRY_AMOUNT))) return null;
  return { amount: decimal(minor, 2), grams: decimal(minor, 5), rounded: micrograms % 10n !== 0n };
}

/** Unsigned, editable ledger input in mg. Never interpret an expression as grams. */
export function fineGrams(amount: string) {
  const parsed = parseAmountInput(amount);
  return parsed === null ? null : decimal(BigInt(toMinorUnits(parsed)), 5);
}

export function metalFinenessChoices(code: string) {
  return code === "AUM" ? ["750", "875", "916", "999", "1000"] : ["800", "925", "999", "1000"];
}

export const metalCopy = {
  en: {
    gold: "Pure gold in milligrams",
    silver: "Pure silver in milligrams",
    milligrams: { gold: "Pure gold, 1,000 mg = 1 g", silver: "Pure silver, 1,000 mg = 1 g" },
    ounces: "1 troy ounce is about 31.1 g",
    open: "Calculate from grams",
    grams: "Metal weight in grams, excluding stones",
    purity: "Fineness per 1,000",
    hint: "Use only for a balance agreed in pure metal. Enter 1000 for pure metal.",
    invalid:
      "Use a positive weight with up to 3 decimal places and a fineness from 1 to 1000. Check the amount limit.",
    rounded: "Rounded to the nearest 0.01 mg.",
    apply: "Use this weight",
    cancel: "Cancel",
  },
  fa: {
    gold: "طلای خالص به میلی‌گرام",
    silver: "نقرهٔ خالص به میلی‌گرام",
    milligrams: {
      gold: "طلای خالص، ۱٬۰۰۰ میلی‌گرام = ۱ گرام",
      silver: "نقرهٔ خالص، ۱٬۰۰۰ میلی‌گرام = ۱ گرام",
    },
    ounces: "۱ اونس تروا حدود ۳۱٫۱ گرام است",
    open: "محاسبه از روی گرام",
    grams: "وزن فلز به گرام، بدون نگین",
    purity: "عیار از ۱۰۰۰",
    hint: "فقط وقتی استفاده کنید که حساب به وزن فلز خالص باشد. برای فلز خالص ۱۰۰۰ وارد کنید.",
    invalid: "وزن مثبت با حداکثر ۳ رقم اعشار و عیار از ۱ تا ۱۰۰۰ وارد کنید. حد مبلغ را بررسی کنید.",
    rounded: "به نزدیک‌ترین ۰٫۰۱ میلی‌گرام گِرد شده است.",
    apply: "استفاده از این وزن",
    cancel: "لغو",
  },
  ps: {
    gold: "خالص سره زر په ملي ګرام",
    silver: "خالص سپین زر په ملي ګرام",
    milligrams: {
      gold: "خالص سره زر، ۱٬۰۰۰ ملي ګرام = ۱ ګرام",
      silver: "خالص سپین زر، ۱٬۰۰۰ ملي ګرام = ۱ ګرام",
    },
    ounces: "۱ ټرای اونس نږدې ۳۱٫۱ ګرامه دی",
    open: "له ګرام څخه حساب کړئ",
    grams: "په ګرام د فلز وزن، له غمیو پرته",
    purity: "عیار له ۱۰۰۰ څخه",
    hint: "یوازې هغه وخت یې وکاروئ چې حساب د خالص فلز په وزن وي. د خالص فلز لپاره ۱۰۰۰ ولیکئ.",
    invalid: "مثبت وزن تر ۳ اعشاري رقمونو او عیار له ۱ تر ۱۰۰۰ پورې ولیکئ. د اندازې حد وګورئ.",
    rounded: "تر ټولو نږدې ۰٫۰۱ ملي ګرام ته ګرد شوی.",
    apply: "دا وزن وکاروئ",
    cancel: "لغوه",
  },
};
