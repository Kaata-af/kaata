import { ChevronRight } from "lucide-react";
import { useId, type ReactNode } from "react";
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
          amounts={[{ currency: primary.currency, amount: primary.collect }]}
          side="collect"
        />
        <BalanceCard
          label={copy.totalPay}
          amounts={[{ currency: primary.currency, amount: primary.pay }]}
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
    <div
      className={`${compact ? "" : "balance-overview-cell "}balance-overview-net`}
      data-side={side}
      title={compact ? label : undefined}
    >
      {side !== "even" && <Icon name={side === "collect" ? "down" : "up"} />}
      <span className={compact ? "sr-only" : undefined}>{label}</span>
      <bdi dir="ltr">
        <strong>{money(net)}</strong>
        {!compact && <> {metalUnitLabel(total.currency)}</>}
      </bdi>
    </div>
  );
}

// A shop with two currencies must never read one of them as the whole.
export function OtherCurrencies({
  totals,
  copy,
  onPick,
}: {
  totals: readonly { currency: string; amount: bigint }[];
  copy: WorkspaceCopy;
  onPick: (currency: string) => void;
}) {
  const id = useId();
  if (!totals.length) return null;
  return (
    <div className="other-currencies" role="group" aria-labelledby={id}>
      <span id={id}>{copy.moreCurrencies}</span>
      {totals.map(({ currency, amount }) => (
        <button
          key={currency}
          type="button"
          className="workspace-button small"
          onClick={() => onPick(currency)}
        >
          <bdi dir="ltr">
            {metalUnitLabel(currency)}{" "}
            <b data-side={amount > 0n ? "collect" : amount < 0n ? "pay" : undefined}>
              {amount > 0n ? "+" : amount < 0n ? "−" : ""}
              {money(amount)}
            </b>
          </bdi>
          <ChevronRight aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

export function BalanceCard({
  label,
  amounts,
  side,
  icon,
  signed = side === "net",
  className = "",
  detail,
}: {
  label: string;
  amounts: readonly { currency: string; amount: bigint }[];
  side: "collect" | "pay" | "net";
  icon?: ReactNode;
  signed?: boolean;
  className?: string;
  detail?: ReactNode;
}) {
  return (
    <div
      className={`balance-overview-cell balance-overview-card ${side === "net" ? "" : "money-paper"} ${className}`}
      data-side={side}
    >
      <div className="balance-overview-heading">
        <span className="balance-overview-arrow" aria-hidden="true">
          {icon ?? (
            <Icon name={side === "net" ? "transactions" : side === "collect" ? "down" : "up"} />
          )}
        </span>
        <span>{label}</span>
      </div>
      <div className="balance-overview-values">
        {amounts.map(({ currency, amount }) => (
          <div className="balance-overview-value" dir="ltr" key={currency}>
            <strong>
              {signed && amount !== 0n ? (amount < 0n ? "−" : "+") : ""}
              {money(amount)}
            </strong>{" "}
            <span>{metalUnitLabel(currency)}</span>
          </div>
        ))}
      </div>
      {detail}
    </div>
  );
}
