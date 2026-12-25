import { Fragment, useState, type FormEvent } from "react";
import { useToast } from "../../components/Toast";
import { useI18n } from "../../lib/i18n";
import { CURRENCIES, getCurrencyNameForLocale, isMetal } from "../../lib/mobile-domain";
import type { WebLedger } from "../../lib/web-ledger";
import { middleRate, rateBetween, type ExchangeRates } from "../../lib/web-rates";
import { workspaceCopy } from "./copy";
import { CurrencyBadge } from "./CurrencyRail";
import { CurrencyPicker } from "./CurrencySettings";
import { quoteUnit, type QuotePair } from "./exchange-quote";
import { readPriceMessage } from "./price-message";
import { ratesCopy, type RatesCopy } from "./rates-copy";
import {
  marketOffer,
  offerSides,
  ownPrice,
  ownPrices,
  ownToSave,
  priceText,
  typedPrices,
  type TypedPrices,
} from "./rates-model";
import { useSaveRates } from "./useExchangeRates";
import { WorkspaceToolDialog } from "./WorkspaceToolDialog";
import "./Rates.css";

// "1 USD", and "1 USD in IRT" where the price is not in the usual currency.
export function PriceUnit({ pair, usual, r }: { pair: QuotePair; usual: string; r: RatesCopy }) {
  const unit = <bdi dir="ltr">{quoteUnit(pair)}</bdi>;
  if (pair.other === usual) return <span>{unit}</span>;
  return (
    <span>
      {r.against.split(/(\{\w+\})/).map((part, index) => (
        <Fragment key={index}>
          {part === "{unit}" ? unit : part === "{other}" ? <bdi>{pair.other}</bdi> : part}
        </Fragment>
      ))}
    </span>
  );
}

// A kaata's own prices. Someone types them, or pastes what a market sent to a
// Telegram or WhatsApp group and looks it over before saving.
export function OwnPrices({
  ledger,
  rates,
  disabled,
  onClose,
}: {
  ledger: WebLedger;
  rates: ExchangeRates;
  disabled: boolean;
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const r = ratesCopy[lang];
  const toast = useToast();
  const { busy, error, save } = useSaveRates(ledger.vault_id);
  const { currency, own } = rates.settings;
  const currencies = ledger.enabled_currencies;
  const [message, setMessage] = useState({
    text: "",
    pairs: [] as string[],
    unread: [] as string[],
  });
  const [typed, setTyped] = useState<TypedPrices>({});
  const [invalid, setInvalid] = useState(false);
  const rows = ownPrices(rates, currencies, typed);
  const blank = { buy: "", sell: "" };

  function read(text: string) {
    const { prices, unread } = readPriceMessage(text, currency, (unit, other) => {
      const rate = rateBetween(rates, unit, other);
      return rate && middleRate(rate);
    });
    const next = typedPrices(prices, currencies);
    setTyped((old) => ({
      ...Object.fromEntries(Object.entries(old).filter(([pair]) => !message.pairs.includes(pair))),
      ...next,
    }));
    setMessage({ text, pairs: Object.keys(next), unread });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || disabled) return;
    const prices = ownToSave(rates, rows);
    setInvalid(!prices);
    if (prices && (await save({ ...rates.settings, own: prices }))) {
      toast.push(r.savedMine, "success");
      onClose();
    }
  }

  const found = message.pairs.length;
  const others = CURRENCIES.map(({ code }) => code).filter(
    (code) =>
      code !== currency &&
      !isMetal(code) &&
      !rows.some(({ unit, other }) => [unit, other].includes(code)),
  );
  return (
    <WorkspaceToolDialog
      className="own-prices"
      title={r.own}
      subject={ledger.name}
      closeLabel={c.close}
      busy={busy}
      onClose={onClose}
    >
      <form onSubmit={(event) => void submit(event)}>
        <fieldset disabled={busy || disabled}>
          <label>
            {r.paste}
            <textarea
              dir="auto"
              rows={2}
              maxLength={8000}
              placeholder={r.pastePlace}
              value={message.text}
              onChange={(event) => read(event.target.value)}
            />
          </label>
          {message.text.trim() && (
            <div className="own-prices-read" role="status">
              <p>
                {found === 0
                  ? r.readNone
                  : found === 1
                    ? r.readOne
                    : r.readMany.replace("{count}", String(found))}
              </p>
              {message.unread.length > 0 && (
                <details>
                  <summary>
                    {r.unread} (<bdi>{message.unread.length}</bdi>)
                  </summary>
                  <ul>
                    {message.unread.map((line) => (
                      <li key={line} dir="auto">
                        {line}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
          <div className="own-prices-list">
            <div className="own-prices-head" aria-hidden="true">
              <span>{r.pricesIn.replace("{currency}", currency)}</span>
              <span>{r.buy}</span>
              <span>{r.sell}</span>
            </div>
            <ul>
              {rows.map((row) => {
                const code = row.unit === currency ? row.other : row.unit;
                const market = marketOffer(rates, row.unit, row.other);
                return (
                  <li key={row.pair}>
                    <CurrencyBadge code={code} />
                    <span className="rate-name">
                      {getCurrencyNameForLocale(code, lang)}
                      <small>
                        <PriceUnit pair={row} usual={currency} r={r} />
                      </small>
                    </span>
                    {offerSides.map((side) => (
                      <label key={side}>
                        <span className="sr-only">
                          {r[side]} <bdi dir="ltr">{quoteUnit(row)}</bdi>
                        </span>
                        <input
                          dir="ltr"
                          inputMode="decimal"
                          autoComplete="off"
                          maxLength={20}
                          placeholder={market ? priceText(market[side]) : undefined}
                          value={row[side]}
                          aria-invalid={(invalid && ownPrice(row) === null) || undefined}
                          onChange={(event) => {
                            const { buy, sell } = row;
                            const value = event.target.value;
                            setTyped((old) => ({
                              ...old,
                              [row.pair]: { buy, sell, [side]: value },
                            }));
                          }}
                        />
                      </label>
                    ))}
                  </li>
                );
              })}
            </ul>
          </div>
          <small>{rates.market || rates.world ? r.follow : r.followNone}</small>
          <CurrencyPicker
            value=""
            placeholder={r.add}
            codes={others}
            disabled={busy || disabled}
            onChange={(code) =>
              setTyped((old) => ({ ...old, [ownPrices(rates, [code])[0].pair]: blank }))
            }
          />
        </fieldset>
        {(invalid || error) && (
          <p className="workspace-form-error" role="alert">
            {error ? r[error] : r.invalid}
          </p>
        )}
        <div className="workspace-dialog-footer">
          {Object.keys(own).length > 0 && (
            <button
              type="button"
              className="workspace-button footer-remove"
              disabled={busy || disabled}
              onClick={() => {
                setMessage({ text: "", pairs: [], unread: [] });
                setTyped(Object.fromEntries(rows.map(({ pair }) => [pair, blank])));
              }}
            >
              {r.clear}
            </button>
          )}
          <button type="button" className="workspace-button" disabled={busy} onClick={onClose}>
            {c.cancel}
          </button>
          <button
            type="submit"
            className="workspace-button primary"
            disabled={busy || disabled || !Object.keys(typed).length}
          >
            {busy ? c.saving : c.save}
          </button>
        </div>
      </form>
    </WorkspaceToolDialog>
  );
}
