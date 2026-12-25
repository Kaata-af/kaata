import { useI18n } from "../../lib/i18n";
import { badRate, quote, quotedRate } from "./exchange-quote";
import { posCopy } from "./inventory-pos-copy";

// "How much AFN buys 1 USD?" The answer converts goods priced in `code` into
// the currency of the sale.
export function RateField({
  currency,
  code,
  rate,
  hint,
  autoFocus,
  disabled,
  onChange,
}: {
  currency: string;
  code: string;
  rate: string | undefined;
  hint: string;
  autoFocus?: boolean;
  disabled?: boolean;
  onChange: (rate: string) => void;
}) {
  const { lang } = useI18n();
  const p = posCopy[lang];
  const { unit, other, value } = quote(currency, code, rate);
  const invalid = badRate(rate);
  return (
    <label>
      <span>
        {p.quoteHint.split(/(\{\w+\})/).map((part, index) =>
          index % 2 ? (
            <bdi key={index} dir="ltr">
              {part === "{unit}" ? "1 " + unit : other}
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
          onChange={(event) => onChange(quotedRate(currency, code, event.currentTarget.value))}
        />
        <span dir="ltr">{other}</span>
      </span>
      <small>{invalid ? p.quoteInvalid : hint}</small>
    </label>
  );
}
