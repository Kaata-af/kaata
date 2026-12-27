import { useState } from "react";
import { MetalMark } from "../../components/MetalMark";
import { useI18n } from "../../lib/i18n";
import {
  fineGrams,
  fineMetalWeight,
  isFineMetal,
  metalCopy,
  metalFinenessChoices,
  metalUnitLabel,
} from "../../lib/mobile-domain";
import "./MetalWeight.css";

export function MetalWeight({
  code,
  amount,
  disabled,
  onApply,
}: {
  code: string;
  amount: string;
  disabled: boolean;
  onApply: (value: string) => void;
}) {
  const { lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [grams, setGrams] = useState("");
  const [purity, setPurity] = useState("");
  if (!isFineMetal(code)) return null;
  const copy = metalCopy[lang];
  const current = fineGrams(amount);
  const result = fineMetalWeight(grams, purity);
  const close = () => {
    setOpen(false);
    setGrams("");
    setPurity("");
  };
  return (
    <div
      className="metal-weight"
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target instanceof HTMLInputElement)
          event.preventDefault();
        if (open && event.key === "Escape") {
          event.stopPropagation();
          event.preventDefault();
          close();
        }
      }}
    >
      <div className="metal-line">
        <span>
          <MetalMark code={code} size={20} /> {code === "AUM" ? copy.gold : copy.silver}
          {current && (
            <>
              {" "}
              · <bdi>{current} g</bdi>
            </>
          )}
        </span>
        <button
          type="button"
          aria-expanded={open}
          disabled={disabled}
          onClick={() => (open ? close() : setOpen(true))}
        >
          {open ? copy.cancel : copy.open}
        </button>
      </div>
      {open && (
        <fieldset disabled={disabled}>
          <legend>{copy.open}</legend>
          <span>{copy.hint}</span>
          <label>
            {copy.grams}
            <input
              inputMode="decimal"
              dir="ltr"
              autoComplete="off"
              placeholder="0.000"
              value={grams}
              onChange={(event) => setGrams(event.target.value)}
            />
          </label>
          <label>
            {copy.purity}
            <input
              inputMode="numeric"
              dir="ltr"
              autoComplete="off"
              placeholder="1–1000"
              value={purity}
              onChange={(event) => setPurity(event.target.value)}
            />
          </label>
          <div className="metal-choices">
            {metalFinenessChoices(code).map((value) => (
              <button
                type="button"
                key={value}
                aria-pressed={purity === value}
                onClick={() => setPurity(value)}
              >
                {value}
              </button>
            ))}
          </div>
          <div aria-live="polite">
            {result ? (
              <>
                <strong dir="ltr">
                  <bdi dir="ltr">
                    {result.amount} {metalUnitLabel(code, lang)}
                  </bdi>{" "}
                  · {result.grams} g
                </strong>
                {result.rounded && <div>{copy.rounded}</div>}
              </>
            ) : grams && purity ? (
              copy.invalid
            ) : null}
          </div>
          <button
            type="button"
            className="metal-apply"
            disabled={!result}
            onClick={() => {
              if (result && !disabled) {
                onApply(result.amount);
                close();
              }
            }}
          >
            {copy.apply}
          </button>
        </fieldset>
      )}
    </div>
  );
}
