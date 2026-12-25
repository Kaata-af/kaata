import { ArrowUpDown, ChevronDown, ExternalLink } from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import { getCurrencyNameForLocale } from "../../lib/mobile-domain";
import type { WebLedger } from "../../lib/web-ledger";
import { decimalText, type ExchangeRates } from "../../lib/web-rates";
import { workspaceCopy } from "./copy";
import { CurrencyBadge } from "./CurrencyRail";
import { localDateValue, localTimeValue, money } from "./model";
import { OwnPrices, PriceUnit } from "./OwnPrices";
import { originName, ratesCopy, sourceName } from "./rates-copy";
import {
  boardTime,
  converted,
  offerFor,
  offerSides,
  priceText,
  rateCodes,
  rateRows,
  rateTime,
  type OfferSide,
  type RateRow,
} from "./rates-model";
import { ReportLoading } from "./ReportControls";
import { useRates } from "./useExchangeRates";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { Empty, Icon, Notice } from "./WorkspaceUI";
import "./Rates.css";

// What the market pays and asks for the money this kaata uses. The page exists
// only for a kaata that switched the rates on, and it changes no account.
export function Rates({ ledger, online }: { ledger: WebLedger; online: boolean }) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const r = ratesCopy[lang];
  const { rates, failed, reload } = useRates();
  const [editing, setEditing] = useState(false);
  const setMine = rates?.can_manage && (
    <button
      type="button"
      className="workspace-button primary"
      aria-haspopup="dialog"
      disabled={!online}
      onClick={() => setEditing(true)}
    >
      <Icon name="edit" />
      {r.setMine}
    </button>
  );
  return (
    <>
      <WorkspaceHeader id="rates-heading" title={r.title} hint={r.hint} action={setMine} />
      <section className="workspace-report" aria-labelledby="rates-heading">
        {rates ? (
          <Board rates={rates} currencies={ledger.enabled_currencies} />
        ) : failed ? (
          <Notice error>
            {r.loadError}{" "}
            <button type="button" className="workspace-button" disabled={!online} onClick={reload}>
              {c.retry}
            </button>
          </Notice>
        ) : (
          online && <ReportLoading label={c.loading} />
        )}
      </section>
      {editing && rates && (
        <OwnPrices
          ledger={ledger}
          rates={rates}
          disabled={!online || !rates.can_manage}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  );
}

function Board({ rates, currencies }: { rates: ExchangeRates; currencies: readonly string[] }) {
  const { lang } = useI18n();
  const r = ratesCopy[lang];
  const { source, currency } = rates.settings;
  const [all, setAll] = useState(false);
  const { main, more } = useMemo(() => rateRows(rates, currencies), [rates, currencies]);
  const known = [...main, ...more].some(({ offer }) => offer);
  if (!known)
    return (
      <Empty
        icon="transactions"
        title={r.empty}
        body={source === "own" ? r.emptyOwn : r.emptyBoard}
      />
    );
  const rows = all || !main.length ? [...main, ...more] : main;
  // The world has one middle rate, so there is no buying and selling.
  const single = rows.every(({ offer }) => !offer || offer.buy === offer.sell);
  const written = boardTime(rates);
  const feed = rates.market ?? rates.world;
  return (
    <>
      {feed?.failed && <Notice>{r.silent.replace("{source}", () => sourceName(r, source))}</Notice>}
      <div className="rates">
        <div className="rates-board">
          <table>
            <thead>
              <tr>
                <th scope="col">{r.pricesIn.replace("{currency}", currency)}</th>
                {single ? (
                  <th scope="col">{r.rate}</th>
                ) : (
                  offerSides.map((side) => (
                    <th scope="col" key={side}>
                      {r[side]}
                    </th>
                  ))
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <PriceRow
                  key={row.code + row.against}
                  row={row}
                  rates={rates}
                  single={single}
                  written={written}
                />
              ))}
            </tbody>
          </table>
          {main.length > 0 && more.length > 0 && (
            <button
              type="button"
              className="rates-more"
              aria-expanded={all}
              onClick={() => setAll(!all)}
            >
              {all ? r.fewer : r.more}
              <ChevronDown aria-hidden="true" />
            </button>
          )}
          {feed && (
            <footer>
              <span>
                {sourceName(r, source)}
                {written > 0 && (
                  <>
                    {" · "}
                    <bdi>{rateTime(written, lang)}</bdi>
                  </>
                )}
                {feed.checked_at > 0 && (
                  <>
                    {" · "}
                    {r.checked.replace("{time}", localTimeValue(feed.checked_at))}
                  </>
                )}
              </span>
              {rates.market && <Source href="https://sarafi.af">sarafi.af</Source>}
              {rows.some(({ offer }) => offer?.origin === "world") && (
                <Source href="https://www.exchangerate-api.com">Rates By Exchange Rate API</Source>
              )}
            </footer>
          )}
        </div>
        <Converter rates={rates} currencies={currencies} />
      </div>
    </>
  );
}

function Source({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" dir="ltr">
      {children}
      <ExternalLink aria-hidden="true" />
    </a>
  );
}

function PriceRow({
  row: { code, offer, market, change },
  rates,
  single,
  written,
}: {
  row: RateRow;
  rates: ExchangeRates;
  single: boolean;
  written: number;
}) {
  const { lang } = useI18n();
  const r = ratesCopy[lang];
  const { source, currency } = rates.settings;
  const usual = source === "own" || source === "world" ? source : "market";
  const mine = offer?.origin === "own";
  const from = offer && offer.origin !== usual && originName(r, offer, source);
  // One's own price always says when it was set. The market's only when it is
  // from another day than the rest of the board.
  const dated =
    !!offer?.at && (mine || localDateValue(offer.at) !== localDateValue(written || Date.now()));
  return (
    <tr>
      <th scope="row">
        <div>
          <CurrencyBadge code={code} />
          <span className="rate-name">
            {getCurrencyNameForLocale(code, lang)}
            <small className="dotted">
              {offer && <PriceUnit pair={offer} usual={currency} r={r} />}
              {change !== 0 && (
                <span>
                  <span className="sr-only">
                    {r[change > 0 ? "up" : "down"].replace("{amount}", priceText(Math.abs(change)))}
                  </span>
                  <bdi dir="ltr" aria-hidden="true">
                    {change > 0 ? "▲" : "▼"} {priceText(Math.abs(change))}
                  </bdi>
                </span>
              )}
              {from && <span>{from}</span>}
              {dated && (
                <span>
                  <bdi>{rateTime(offer.at, lang)}</bdi>
                </span>
              )}
            </small>
          </span>
        </div>
      </th>
      {!offer ? (
        <td colSpan={single ? 1 : 2}>
          <small>{r.none}</small>
        </td>
      ) : (
        (single ? offerSides.slice(0, 1) : offerSides).map((side) => (
          <td key={side}>
            <bdi dir="ltr">{priceText(offer[side], true)}</bdi>
            {market && (
              <small>
                <span>{r.market}</span> <bdi dir="ltr">{priceText(market[side], true)}</bdi>
              </small>
            )}
          </td>
        ))
      )}
    </tr>
  );
}

function Converter({ rates, currencies }: { rates: ExchangeRates; currencies: readonly string[] }) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const r = ratesCopy[lang];
  const id = useId();
  const codes = rateCodes(rates, currencies);
  const [amount, setAmount] = useState("100");
  const [pair, setPair] = useState([codes[0], rates.settings.currency]);
  // A choice can disappear, for example with the price that somebody removed.
  const [from, to] = pair.map((code, index) => (codes.includes(code) ? code : codes[index]));
  const offer = offerFor(rates, from, to);
  const typed = decimalText(amount);
  const minor = Math.round(Number(typed) * 100);
  const options = codes.map((code) => ({ value: code, label: code }));
  const sides: readonly OfferSide[] = offer?.buy === offer?.sell ? ["buy"] : offerSides;
  const result = (side: OfferSide) => {
    const value = offer && minor > 0 ? converted(minor, from, offer, side) : 0;
    return value > 0 && Number.isSafeInteger(value) ? money(BigInt(value)) : "—";
  };
  return (
    <form
      className="workspace-form rates-converter"
      aria-labelledby={id}
      onSubmit={(event) => event.preventDefault()}
    >
      <h2 id={id}>{r.convert}</h2>
      <div>
        <label>
          {r.amount}
          <span className="workspace-joined">
            <input
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              maxLength={16}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
            <SelectField
              dir="ltr"
              aria-label={r.amount + " · " + c.currency}
              value={from}
              onValueChange={(code) => setPair([code, code === to ? from : to])}
              options={options}
            />
          </span>
        </label>
        <button
          type="button"
          className="workspace-button icon-only"
          aria-label={r.swap}
          title={r.swap}
          onClick={() => setPair([to, from])}
        >
          <ArrowUpDown aria-hidden="true" />
        </button>
        <label>
          {r.into}
          <SelectField
            dir="ltr"
            value={to}
            onValueChange={(code) => setPair([code === from ? to : from, code])}
            options={options}
          />
        </label>
      </div>
      <dl aria-live="polite">
        {offer ? (
          sides.map((side) => (
            <div key={side}>
              <dt>
                {sides.length > 1 ? r[side] : r.rate} <bdi dir="ltr">{priceText(offer[side])}</bdi>
              </dt>
              <dd dir="ltr">
                {result(side)} <span>{to}</span>
              </dd>
            </div>
          ))
        ) : (
          <div>
            <dt>{r.none}</dt>
          </div>
        )}
      </dl>
    </form>
  );
}
