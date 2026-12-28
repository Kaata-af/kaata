import { sentenceValue } from "./bidi";
import { customerNumberCopy, type CustomerNumberWord } from "./customer-number-words";
import { getLocale } from "./i18n";

export { customerNumberCopy };

export function numberText(key: CustomerNumberWord, number?: string): string {
  const text = customerNumberCopy[getLocale()][key];
  return number === undefined ? text : text.replace("{number}", sentenceValue(number));
}
