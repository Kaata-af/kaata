import { Fragment, useMemo } from "react";
import { useI18n } from "../../lib/i18n";
import { getCurrencyNameForLocale, isMetal } from "../../lib/mobile-domain";
import { workspaceCopy } from "./copy";
import { netOf } from "./CurrencyRail";
import { money, type CurrencyTotal } from "./model";
import { originName, ratesCopy } from "./rates-copy";
import { combinedTotal, rateTime, type CombinedTotal } from "./rates-model";
import { useRates } from "./useExchangeRates";
import "./Rates.css";

// Everything in one currency, for a kaata that asked for it. The accounts keep
// their own currencies, so this is always an estimate and says so.
export function useCombined(totals: readonly CurrencyTotal[]): CombinedTotal | null {
  const { rates } = useRates();
  return useMemo(
    () => (rates?.settings.total && totals.length > 1 ? combinedTotal(totals, rates) : null),
    [rates, totals],
  );
}

// What the estimate is made of, and what it leaves out.
export function CombinedNote({ total }: { total: CombinedTotal }) {
  const { lang } = useI18n();
  const { rates } = useRates();
  const r = ratesCopy[lang];
  const { at, origin, without } = total;
  const source =
    rates && at > 0 && (origin === "own" ? r.own : originName(r, total, rates.settings.source));
  return (
    <small className="combined-note">
      <span className="dotted">
        {source && (
          <>
            <span>{r.middle}</span>
            <span>{source}</span>
            <span>
              <bdi>{rateTime(at, lang)}</bdi>
            </span>
          </>
        )}
        {without.length > 0 && (
          <span>
            {r.without.split(/(\{\w+\})/).map((part, index) =>
              part !== "{codes}"
                ? part
                : without.map((code, place) => (
                    <Fragment key={index + code}>
                      {place > 0 && (lang === "en" ? ", " : "، ")}
                      <bdi>
                        {isMetal(code)
                          ? getCurrencyNameForLocale(code, lang).replace(/ \(.*\)$/, "")
                          : code}
                      </bdi>
                    </Fragment>
                  )),
            )}
          </span>
        )}
      </span>
    </small>
  );
}

// The same for one customer, below the balance of each currency.
export function PersonTotal({
  balances,
}: {
  balances: readonly { currency: string; balance: bigint }[];
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const total = useCombined(
    useMemo(
      () =>
        balances
          .filter(({ balance }) => balance !== 0n)
          .map(({ currency, balance }) => ({
            currency,
            collect: balance > 0n ? balance : 0n,
            pay: balance < 0n ? -balance : 0n,
          })),
      [balances],
    ),
  );
  if (!total) return null;
  const { net, side } = netOf(total);
  return (
    <div className="person-total">
      <span>{ratesCopy[lang].all.replace("{currency}", total.currency)}</span>
      <strong data-side={side}>
        <small>{side === "collect" ? c.theyOwe : side === "pay" ? c.youOwe : c.allClear}</small>{" "}
        <bdi dir="ltr">
          ≈ {money(net)} <small>{total.currency}</small>
        </bdi>
      </strong>
      <CombinedNote total={total} />
    </div>
  );
}
