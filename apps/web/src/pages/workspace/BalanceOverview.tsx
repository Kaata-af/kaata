import { useI18n } from "../../lib/i18n";
import { metalUnitLabel } from "../../lib/mobile-domain";
import { Icon } from "./WorkspaceUI";
import type { WorkspaceCopy } from "./copy";
import { money, type CurrencyTotal } from "./model";
import "./BalanceOverview.css";

const moreCurrencies = {
  en: "Other currencies",
  fa: "واحدهای پول دیگر",
  ps: "نورې پولي واحدونه",
};

export function BalanceOverview({
  totals,
  copy,
}: {
  totals: readonly CurrencyTotal[];
  copy: WorkspaceCopy;
}) {
  const { lang } = useI18n();
  const [primary, ...others] = totals;
  if (!primary) return null;

  return (
    <section className="balance-overview" aria-label={copy.balance}>
      <div className="balance-overview-grid">
        <BalanceCard
          label={copy.totalCollect}
          amount={primary.collect}
          currency={primary.currency}
          side="collect"
        />
        <BalanceCard
          label={copy.totalPay}
          amount={primary.pay}
          currency={primary.currency}
          side="pay"
        />
      </div>
      {others.length > 0 && (
        <details className="balance-overview-currencies">
          <summary>
            {moreCurrencies[lang]} <span>({others.length})</span>
          </summary>
          <table>
            <thead>
              <tr>
                <th scope="col">{copy.currency}</th>
                <th scope="col">{copy.totalCollect}</th>
                <th scope="col">{copy.totalPay}</th>
              </tr>
            </thead>
            <tbody>
              {others.map(({ currency, collect, pay }) => (
                <tr key={currency}>
                  <th scope="row">
                    <bdi>{metalUnitLabel(currency)}</bdi>
                  </th>
                  <td>
                    <bdi>{money(collect)}</bdi>
                  </td>
                  <td>
                    <bdi>{money(pay)}</bdi>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}

function BalanceCard({
  label,
  amount,
  currency,
  side,
}: {
  label: string;
  amount: bigint;
  currency: string;
  side: "collect" | "pay";
}) {
  return (
    <div className="balance-overview-card" data-side={side}>
      <div className="balance-overview-heading">
        <span className="balance-overview-arrow" aria-hidden="true">
          <Icon name={side === "collect" ? "down" : "up"} />
        </span>
        <span>{label}</span>
      </div>
      <div className="balance-overview-value" dir="ltr">
        <strong>{money(amount)}</strong> <span>{metalUnitLabel(currency)}</span>
      </div>
    </div>
  );
}
