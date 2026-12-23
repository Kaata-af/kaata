import { calculationDecimal, evaluateCalculation, MAX_CALCULATION_LENGTH } from "./calculator";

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
