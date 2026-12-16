import { toAsciiDigits } from "./digits";
import { MAX_ENTRY_AMOUNT, parseAmountInput, toMinorUnits } from "./money";

// These are separate ledger units. AUM and AGM always represent a number
// of fine milligrams, including on the wire and in the existing calculator.
export function isFineMetal(code: string) {
  return code === "AUM" || code === "AGM";
}

export function metalUnitLabel(code: string) {
  return code === "AUM" ? "Au mg" : code === "AGM" ? "Ag mg" : code;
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
    gold: "Fine gold in milligrams",
    silver: "Fine silver in milligrams",
    open: "Calculate from grams",
    grams: "Metal weight in grams, excluding stones",
    purity: "Fineness per 1,000",
    hint: "Use only for a balance agreed in fine metal. Enter 1000 for pure metal.",
    invalid:
      "Use a positive weight with up to 3 decimal places and a fineness from 1 to 1000. Check the amount limit.",
    rounded: "Rounded to the nearest 0.01 mg.",
    apply: "Use this weight",
    cancel: "Cancel",
  },
  fa: {
    gold: "طلای خالص به میلی‌گرام",
    silver: "نقرهٔ خالص به میلی‌گرام",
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
