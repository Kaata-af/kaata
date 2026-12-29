import { useState } from "react";
import { useI18n } from "../../lib/i18n";
import { badRate, quote, quotedRate, quoteUnit } from "./exchange-quote";
import { numberText } from "./model";
import { RateSuggestion } from "./RateSuggestion";
import { ratesCopy } from "./rates-copy";

// "How much AFN buys 1,000 PKR?" The answer converts goods priced in `code`
// into the currency of the sale.
export function RateField({
  currency,
  code,
  rate,
  hint,
  defaulted = false,
  autoFocus,
  disabled,
  onChange,
  onTap = onChange,
}: {
  currency: string;
  code: string;
  rate: string | undefined;
  hint: string;
  defaulted?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  onChange: (rate: string) => void;
  /** One of today's prices was tapped, where that isn't the same as writing it. */
  onTap?: (rate: string) => void;
}) {
  const { lang } = useI18n();
  const r = ratesCopy[lang];
  const [typed, setTyped] = useState("");
  const asked = quote(currency, code, rate);
  // The rate is kept for one unit, which drops a last point or zero. They stay
  // in the field for as long as it says the same number.
  const value = quotedRate(currency, code, typed, rate) === (rate ?? "") ? typed : asked.value;
  const invalid = badRate(rate);
  const description = defaulted ? `${r.middle} · ${hint}` : hint;
  return (
    <div className="rate-field" data-rate={code}>
      <label>
        <span>
          {r.question.split(/(\{\w+\})/).map((part, index) =>
            index % 2 ? (
              <bdi key={index} dir="ltr">
                {part === "{unit}" ? quoteUnit(asked) : asked.other}
              </bdi>
            ) : (
              part
            ),
          )}
        </span>
        <span className="workspace-joined">
          <input
            autoFocus={autoFocus}
            dir="ltr"
            inputMode="decimal"
            maxLength={26}
            value={value}
            aria-invalid={invalid}
            disabled={disabled}
            onChange={(event) => {
              const text = numberText(event.currentTarget.value);
              setTyped(text);
              onChange(quotedRate(currency, code, text, rate));
            }}
          />
          <span dir="ltr">{asked.other}</span>
        </span>
        <small>{invalid ? r.badRate : description}</small>
      </label>
      {!disabled && (
        <RateSuggestion
          from={code}
          to={currency}
          onPick={(offer, side) => onTap(quotedRate(currency, code, String(offer[side])))}
        />
      )}
    </div>
  );
}
