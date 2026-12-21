import type { ReactNode } from "react";
import { metalUnitLabel } from "../../lib/mobile-domain";
import { Icon } from "./WorkspaceUI";
import type { WorkspaceCopy } from "./copy";
import { money, type CurrencyTotal } from "./model";
import "./BalanceOverview.css";

export function BalanceOverview({
  totals,
  copy,
}: {
  totals: readonly CurrencyTotal[];
  copy: WorkspaceCopy;
}) {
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
        <NetBalance total={primary} copy={copy} />
      </div>
      {others.length > 0 && (
        <details className="balance-overview-currencies">
          <summary>
            <Icon name="chevron" />
            {copy.moreCurrencies} <span>({others.length})</span>
          </summary>
          <div
            className="balance-overview-scroll"
            role="region"
            aria-label={copy.moreCurrencies}
            tabIndex={0}
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">{copy.currency}</th>
                  <th scope="col">{copy.totalCollect}</th>
                  <th scope="col">{copy.totalPay}</th>
                  <th scope="col">{copy.netBalance}</th>
                </tr>
              </thead>
              <tbody>
                {others.map((total) => (
                  <tr key={total.currency}>
                    <th scope="row">
                      <bdi>{metalUnitLabel(total.currency)}</bdi>
                    </th>
                    <td>
                      <bdi>{money(total.collect)}</bdi>
                    </td>
                    <td>
                      <bdi>{money(total.pay)}</bdi>
                    </td>
                    <td>
                      <NetBalance total={total} copy={copy} compact />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}

function NetBalance({
  total,
  copy,
  compact = false,
}: {
  total: CurrencyTotal;
  copy: WorkspaceCopy;
  compact?: boolean;
}) {
  const net = total.collect - total.pay;
  const side = net > 0n ? "collect" : net < 0n ? "pay" : "even";
  const label =
    side === "collect" ? copy.netCollect : side === "pay" ? copy.netPay : copy.netBalance;
  return (
    <div className="balance-overview-net" data-side={side} title={compact ? label : undefined}>
      {side !== "even" && <Icon name={side === "collect" ? "down" : "up"} />}
      <span className={compact ? "sr-only" : undefined}>{label}</span>
      <bdi dir="ltr">
        <strong>{money(net)}</strong>
        {!compact && <> {metalUnitLabel(total.currency)}</>}
      </bdi>
    </div>
  );
}

export function BalanceCard({
  label,
  amount,
  currency,
  side,
  detail,
}: {
  label: string;
  amount: bigint;
  currency: string;
  side: "collect" | "pay" | "net";
  detail?: ReactNode;
}) {
  return (
    <div className="balance-overview-card" data-side={side}>
      <div className="balance-overview-heading">
        <span className="balance-overview-arrow" aria-hidden="true">
          <Icon name={side === "net" ? "transactions" : side === "collect" ? "down" : "up"} />
        </span>
        <span>{label}</span>
      </div>
      <div className="balance-overview-value" dir="ltr">
        <strong>
          {side === "net" && amount < 0n ? "−" : ""}
          {money(amount)}
        </strong>{" "}
        <span>{metalUnitLabel(currency)}</span>
      </div>
      {detail}
    </div>
  );
}
