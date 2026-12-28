import { calculationDecimal, evaluateCalculation, MAX_CALCULATION_LENGTH } from "./calculator";
import { groupedQuantity } from "./inventory-model";

/** In a field with more than two decimals a comma is a decimal point: «0,125». Not in
 *  «1,250», which is a thousand everywhere else in Kaata. That stays as it was pasted, and
 *  the number pad asks for it without the comma. */
export const decimalCommas = (text: string) =>
  text.replace(/[\d۰-۹٠-٩.,٫]+/g, (number) =>
    groupedQuantity(number) ? number : number.replace(/,/g, "."),
  );

/** What to write instead of a number that has its thousands set apart. */
export const withoutCommas = (text: string) =>
  (text.match(/[\d۰-۹٠-٩.,٫٬]+/g) ?? []).map(groupedQuantity).find(Boolean);

export function calculatorFieldValue(expression: string, precision: number, maxLength?: number) {
  if (!expression) return { value: "", rounded: false };
  if (expression.length > MAX_CALCULATION_LENGTH) return null;
  const literal = /^[+-]?(?:\d+(?:\.(\d*))?|\.(\d+))$/.exec(expression);
  if (literal) {
    if ((literal[1] ?? literal[2] ?? "").length > precision) return null;
    const value = expression.replace(/^\+|\.$/g, "");
    return maxLength !== undefined && value.length > maxLength ? null : { value, rounded: false };
  }
  const result = evaluateCalculation(expression);
  if (result.status !== "valid") return null;
  const decimal = calculationDecimal(result, precision);
  if (
    (precision === 0 && decimal.rounded) ||
    (maxLength !== undefined && decimal.value.length > maxLength)
  )
    return null;
  return decimal;
}
