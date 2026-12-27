/** Phone numbers have no strong letter, so FSI alone can inherit RTL.
 * Display only: never save these controls into a phone/contact record. */
export function ltrIsolate(value: string): string {
  return `\u2066${value}\u2069`;
}

/** A localized calendar day (or timestamp) is one phrase. Android can join
 * day and year when the neighbouring name and amount are both Latin. */
export function dateInSentence(date: string, rtl: boolean): string {
  if (!date) return "";
  if (!rtl) return ltrIsolate(date);
  const parts = date
    .replace(/[\u2066-\u2069]/g, "")
    .replace(/[0-9۰-۹٠-٩]+(?::[0-9۰-۹٠-٩]+)*/g, ltrIsolate)
    .replace(/ /g, "\u00a0");
  return `\u2067${parts}\u2069`;
}

/** Keep the full unit with the number, including both words of a metal label.
 * The catalogue's initial RTL mark is for a unit shown on its own. */
export function amountInSentence(amount: string, unit: string): string {
  const label = unit.replace(/^\u200f/, "");
  const text = label ? `${amount} ${label}` : amount;
  return ltrIsolate(/[\u0600-\u06ff]/.test(label) ? text.replace(/ /g, "\u00a0") : text);
}

/** Leave already isolated dates and amounts alone. Numeric identifiers have
 * no strong letter to decide their direction. Names choose their own. */
export function sentenceValue(value: string | number): string {
  const text = String(value);
  if (/^[\u2066\u2067].*\u2069$/s.test(text)) return text;
  if (typeof value === "number" || /^[#0-9۰-۹٠-٩.,/+-]+$/.test(text)) return ltrIsolate(text);
  return `\u2068${text}\u2069`;
}

/** The identifying line may contain only isolates and punctuation. Give the
 * separators and final stop a direction even in an LTR Android activity. */
export function questionLead(parts: readonly (string | null | undefined)[], rtl: boolean): string {
  const line = parts
    .filter((part): part is string => !!part)
    .map(sentenceValue)
    .join(rtl ? "، " : ", ");
  if (!line) return "";
  return rtl ? `\u2067${line}.\u2069` : `${line}.`;
}
