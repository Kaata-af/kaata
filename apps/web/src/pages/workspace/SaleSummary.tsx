import { formatBillDate } from "../../lib/customer-dates";
import { useI18n } from "../../lib/i18n";
import { billBookCopy, billNumber, formatQuantity, stockTotal } from "../../lib/mobile-domain";
import type { Transaction } from "../../lib/web-transactions";
import { money } from "./model";
import "./SaleSummary.css";

// What was sold, for how much, and what is still owed. Shown after checkout
// and wherever the same sale is opened again.
export function SaleSummary({ sale }: { sale: Transaction }) {
  const { lang } = useI18n();
  const b = billBookCopy[lang];
  const { bill, currency } = sale;
  if (!bill) return null;
  const due = sale.amount_minor - bill.paid_minor;
  const amount = (minor: number) => (
    <bdi dir="ltr">
      {money(BigInt(minor))} {currency}
    </bdi>
  );
  return (
    <div className="sale-summary">
      <p>
        <strong>
          {b.bill} <bdi dir="ltr">#{billNumber(sale.id, bill)}</bdi>
        </strong>
        <span>
          <time dateTime={sale.date}>
            {formatBillDate(new Date(sale.date + "T12:00:00").getTime(), lang, "gregorian")}
          </time>
          {" · "}
          <bdi>{bill.customer || b.walkIn}</bdi>
        </span>
      </p>
      <ul>
        {bill.items.map((item, index) => (
          <li key={item.product_id ?? index}>
            <span>
              <bdi>{item.name}</bdi>{" "}
              <small>
                <bdi dir="ltr">
                  {formatQuantity(item.qty_milli)} × {money(BigInt(item.unit_minor))}
                </bdi>
              </small>
            </span>
            {amount(stockTotal([{ ...item, product_id: "" }]))}
          </li>
        ))}
      </ul>
      <dl>
        {bill.discount_minor > 0 && (
          <div>
            <dt>{b.discount}</dt>
            <dd>
              <bdi dir="ltr">
                −{money(BigInt(bill.discount_minor))} {currency}
              </bdi>
            </dd>
          </div>
        )}
        <div className="sale-summary-total">
          <dt>{b.total}</dt>
          <dd>{amount(sale.amount_minor)}</dd>
        </div>
        <div>
          <dt>{b.paid}</dt>
          <dd>{amount(bill.paid_minor)}</dd>
        </div>
        {due > 0 && (
          <div>
            <dt>{b.due}</dt>
            <dd>{amount(due)}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}
