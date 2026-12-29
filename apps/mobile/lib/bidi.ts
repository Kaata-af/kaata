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
  if (/^(?:[\u2066\u2067].*\u2069|([\u200e\u200f]).*\1)$/s.test(text)) return text;
  if (typeof value === "number" || /^[#0-9۰-۹٠-٩.,/+-]+$/.test(text)) return ltrIsolate(text);
  return `\u2068${text}\u2069`;
}

// Android 14 and older order a line in their own way (AndroidBidi.directions), with two
// faults: after each swap they pass over the next piece, and on every line but the first
// they look at the wrong letters. «− 1 پتنوس» was drawn as «پتنوس1 −». Neither can happen
// where nothing has to be swapped: text of the line's own direction stands in it without
// an isolate, between two marks, and only text of the other direction is isolated.

/** A whole line, or a part of one that runs like it. The first mark also tells Android
 * the direction of the line: it takes it from the first letter outside an isolate. */
export function directed(text: string, rtl: boolean): string {
  const mark = rtl ? "\u200f" : "\u200e";
  return mark + text + mark;
}

const firstLetter =
  /[A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u058f\u0900-\u1fff]|([\u05d0-\u05f4\u0620-\u065f\u066e-\u06ef\u06fa-\u08ff\ufb1d-\ufefc])/;

/** A name inside such a line. Its first letter says how it reads. */
export function nameInLine(name: string, rtl: boolean): string {
  const text = sentenceValue(name);
  if (text === name || !rtl) return text;
  return firstLetter.exec(name)?.[1] ? directed(name, true) : ltrIsolate(name);
}

/** A question can combine a name, a price, a calendar date and a note.
 * Android through 14 misorders nested isolates on the next visual line.
 * Keep the innermost values, replacing their surrounding groups (a date
 * with isolated digits, for example) with marks in the paragraph direction. */
export function questionLine(text: string, rtl: boolean): string {
  if (!rtl || !/[\u2066-\u2069]/.test(text)) return text;
  const flat = text.replace(
    /[\u2066-\u2068]([^\u2066-\u2069]*)\u2069|[\u2066-\u2069]/g,
    (match, value?: string) => {
      if (value == null) return "\u200f";
      // The amount and its unit must stay on the same line.
      const part = match.startsWith("\u2066") && /^[\d,.-]+ /.test(value)
        ? value.replace(/ /g, "\u00a0")
        : value;
      // A metal label can contain both "mg" and the local name.
      if (match.startsWith("\u2066") && /[\u0620-\u065f\u066e-\u06ef]/.test(part) && /[A-Za-z]/.test(part))
        return directed(part.replace(/[A-Za-z0-9]+(?:[.,:\u00a0 ]+[A-Za-z0-9]+)*/g, ltrIsolate), true);
      return nameInLine(part, true);
    },
  );
  return directed(flat, true);
}

function leadLine(parts: readonly (string | null | undefined)[], rtl: boolean): string {
  const line = parts
    .filter((part): part is string => !!part)
    .map(sentenceValue)
    .join(rtl ? "، " : ", ");
  return line && `${line}.`;
}

/** The identifying line may contain only isolates and punctuation. Give the
 * separators and final stop a direction. Browsers order this well. */
export function questionLead(parts: readonly (string | null | undefined)[], rtl: boolean): string {
  const line = leadLine(parts, rtl);
  return line && rtl ? `\u2067${line}\u2069` : line;
}

/** The same line for the phone, where Android 14 and older need questionLine. */
export function phoneQuestionLead(parts: readonly (string | null | undefined)[], rtl: boolean): string {
  return questionLine(leadLine(parts, rtl), rtl);
}
