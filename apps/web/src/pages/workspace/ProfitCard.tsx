import * as Popover from "@radix-ui/react-popover";
import { ChevronRight, CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { cashCopy } from "../../lib/mobile-domain";
import { WORKSPACE_PATHS } from "../../lib/web-routes";
import { BalanceCard } from "./BalanceOverview";
import { MenuSheet, usePanel } from "./MenuSheet";
import { PageLink } from "./PageLink";
import { money } from "./model";
import { transactionsCopy } from "./transactions-copy";
import type { Profit } from "./transactions-model";
import "./ProfitCard.css";

// What the shop earned, and on request every figure that made it.
export function ProfitCard({
  profit,
  currency,
  waiting,
  showProducts,
}: {
  profit: Profit;
  currency: string;
  waiting: boolean;
  showProducts: boolean;
}) {
  const { lang } = useI18n();
  const t = transactionsCopy[lang];
  const panel = usePanel();
  const missing = profit.unknownSales;
  const amount = (minor: bigint) => (
    <bdi dir="ltr">
      {minor < 0n && "−"}
      {money(minor)} {currency}
    </bdi>
  );
  const lines: readonly [string, bigint, ReactNode?][] = [
    [t.sales, profit.sales],
    [t.unknownCost, -profit.unknown],
    [cashCopy[lang].costOfSales, -profit.cost, profit.estimated && t.estimatedCost],
    [t.income, profit.income],
    [t.commission, profit.commission],
    [t.expenses, -profit.expenses],
    [t.purchases, -profit.purchases],
  ];
  return (
    <BalanceCard
      side="net"
      label={t.profit}
      amounts={[{ currency, amount: profit.profit }]}
      waiting={waiting}
      detail={
        !waiting && (
          <MenuSheet
            label={t.profitTitle}
            panel={panel}
            align="start"
            className="profit-sheet"
            trigger={
              <Popover.Trigger asChild>
                <button
                  type="button"
                  ref={panel.button}
                  className="profit-why"
                  data-attention={missing > 0 || undefined}
                >
                  {missing > 0 && <CircleAlert aria-hidden="true" />}
                  <span>
                    {!missing
                      ? t.profitWhy
                      : missing === 1
                        ? t.uncountedOne
                        : t.uncounted.replace("{count}", String(missing))}
                  </span>
                  <ChevronRight aria-hidden="true" />
                </button>
              </Popover.Trigger>
            }
          >
            <h2>{t.profitTitle}</h2>
            <dl>
              {lines.map(
                ([label, minor, hint]) =>
                  minor !== 0n && (
                    <div key={label}>
                      <dt>
                        {label}
                        {hint && <small>{hint}</small>}
                      </dt>
                      <dd>{amount(minor)}</dd>
                    </div>
                  ),
              )}
              <div data-total={profit.profit < 0n ? "pay" : "collect"}>
                <dt>{t.profit}</dt>
                <dd>{amount(profit.profit)}</dd>
              </div>
            </dl>
            {missing > 0 && (
              <div className="profit-note" data-attention>
                {profit.needsCost && <p>{t.needsCost}</p>}
                {profit.needsRate && <p>{t.needsRate}</p>}
                {profit.needsCost && showProducts && (
                  <PageLink
                    className="workspace-button small"
                    to={WORKSPACE_PATHS.inventory}
                    onClick={panel.leave}
                  >
                    {t.openProducts}
                  </PageLink>
                )}
              </div>
            )}
            {profit.stocked > 0n && (
              <p className="profit-note">
                {t.stocked
                  .split("{amount}")
                  .flatMap((part, index) =>
                    index ? [<b key={index}>{amount(profit.stocked)}</b>, part] : [part],
                  )}
              </p>
            )}
            {profit.purchases > 0n && profit.cost > 0n && (
              <p className="profit-note">{t.countedTwice}</p>
            )}
          </MenuSheet>
        )
      }
    />
  );
}
