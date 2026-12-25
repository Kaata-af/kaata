import { useI18n } from "../../lib/i18n";
import { quoteUnit } from "./exchange-quote";
import { originName, ratesCopy } from "./rates-copy";
import {
  converted,
  offerFor,
  offerSides,
  priceText,
  rateTime,
  type Offer,
  type OfferSide,
} from "./rates-model";
import { useRates } from "./useExchangeRates";
import "./Rates.css";

// Today's price beside a field. It is only an offer: nothing is filled in, or
// converted, until somebody taps it.
export function RateSuggestion({
  from,
  to,
  named = false,
  onPick,
}: {
  from: string;
  to: string;
  // Says what the price is for, where no question above it does.
  named?: boolean;
  onPick: (offer: Offer, side: OfferSide) => void;
}) {
  const { lang } = useI18n();
  const { rates } = useRates();
  const r = ratesCopy[lang];
  const offer = rates && offerFor(rates, from, to);
  if (!offer) return null;
  const sides = offer.buy === offer.sell ? offerSides.slice(0, 1) : offerSides;
  const source = originName(r, offer, rates.settings.source);
  return (
    <div className="rate-suggestion" role="group" aria-label={r.use}>
      {named && <bdi dir="ltr">{quoteUnit(offer)}</bdi>}
      {sides.map((side) => (
        <button type="button" key={side} onClick={() => onPick(offer, side)}>
          {sides.length > 1 && r[side] + " "}
          <bdi dir="ltr">
            {priceText(offer[side])} {named && offer.other}
          </bdi>
        </button>
      ))}
      {source && (
        <small>
          {source} · <bdi>{rateTime(offer.at, lang)}</bdi>
        </small>
      )}
    </div>
  );
}

type Known = { currency: string; minor: number };

// The same below two amounts in different currencies. Once one of them is
// typed, a tap works out the other.
export function AmountRate({
  from,
  to,
  onChange,
}: {
  from: Known;
  to: Known;
  onChange: (side: "from" | "to", amount: string) => void;
}) {
  if (from.currency === to.currency || !(from.minor > 0 || to.minor > 0)) return null;
  const [known, side] = from.minor > 0 ? ([from, "to"] as const) : ([to, "from"] as const);
  return (
    <RateSuggestion
      named
      from={from.currency}
      to={to.currency}
      onPick={(offer, price) => {
        const minor = converted(known.minor, known.currency, offer, price);
        if (minor > 0) onChange(side, String(minor / 100));
      }}
    />
  );
}
