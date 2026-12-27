import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { ltrIsolate } from "../lib/direction";
import { badRate, quote, quotedRate, quoteUnit } from "../lib/exchange-quote";
import { getLocale } from "../lib/i18n";
import { ratesCopy } from "../lib/rates-copy";
import { space, typography } from "../lib/tokens";
import { FormField, LTR_INPUT } from "./FormField";
import { RateSuggestion } from "./RateSuggestion";

/** "How much AFN buys 1,000 PKR?" The answer converts goods priced in `code`
 * into the currency of the sale. */
export function RateField({
  currency,
  code,
  rate = "",
  defaulted = false,
  disabled,
  onChange,
}: {
  currency: string;
  code: string;
  rate?: string;
  /** Nobody entered it: it is the middle between buying and selling. */
  defaulted?: boolean;
  disabled?: boolean;
  onChange: (rate: string) => void;
}) {
  const r = ratesCopy[getLocale()];
  const [typed, setTyped] = useState("");
  const asked = quote(currency, code, rate);
  // The rate is kept for one unit, which drops a last point or zero. They stay
  // in the field for as long as it says the same number.
  const value = quotedRate(currency, code, typed, rate) === rate ? typed : asked.value;
  const invalid = badRate(rate);
  return (
    <View style={s.group}>
      <FormField
        testID={`rate-${code}`}
        label={r.question
          .replace("{from}", ltrIsolate(asked.other))
          .replace("{unit}", ltrIsolate(quoteUnit(asked)))}
        style={LTR_INPUT}
        keyboardType="decimal-pad"
        calculatorPrecision={12}
        editable={!disabled}
        value={value}
        maxLength={26}
        accessory={<Text style={s.unit}>{asked.other}</Text>}
        error={invalid ? r.badRate : null}
        hint={defaulted ? r.middle : undefined}
        onChangeText={(text) => {
          setTyped(text);
          onChange(quotedRate(currency, code, text, rate));
        }}
      />
      {!disabled && (
        <RateSuggestion
          from={code}
          to={currency}
          onPick={(offer, side) => onChange(quotedRate(currency, code, String(offer[side])))}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  group: { gap: space.sm },
  unit: { ...typography.bodySm, color: colors.textSubtle, paddingRight: space.md },
});
