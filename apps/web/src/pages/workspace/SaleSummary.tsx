import { receiptRates } from "../../../../mobile/lib/bill-rates";
import { formatBillDate } from "../../lib/customer-dates";
import { useI18n } from "../../lib/i18n";
import { billBookCopy, billNumber, formatQuantity, stockTotal } from "../../lib/mobile-domain";
import type { Transaction } from "../../lib/web-transactions";
import { money } from "./model";
import "./SaleSummary.css";

const incompleteBill = {
  en: "The full bill is unavailable.",
  fa: "بل کامل در دسترس نیست.",
  ps: "بشپړ بل نشته.",
};

// What was sold, for how much, and what is still owed. Shown after checkout
// and wherever the same sale is opened again.
export function SaleSummary({
  sale,
  relatedSales = [],
  currencyOnly = false,
}: {
  sale: Transaction;
  relatedSales?: readonly Transaction[];
  currencyOnly?: boolean;
}) {
  const { lang } = useI18n();
  const b = billBookCopy[lang];
  const { bill } = sale;
  if (!bill) return null;

  const checkoutID = bill.checkout_id;
  const salesByCurrency = new Map<string, Transaction>();
  if (!sale.deleted || currencyOnly) salesByCurrency.set(sale.currency, sale);
  if (checkoutID && !currencyOnly) {
    for (const related of relatedSales) {
      if (
        !related.deleted &&
        related.kind === "sale" &&
        related.bill?.checkout_id === checkoutID &&
        !salesByCurrency.has(related.currency)
      ) {
        salesByCurrency.set(related.currency, related);
      }
    }
  }
  const sales = [...salesByCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency));
  const showCurrencyDates = sales.some((part) => part.date !== sale.date);
  const dateLabel = (date: string) => (
    <time dateTime={date}>
      {formatBillDate(new Date(date + "T12:00:00").getTime(), lang, "gregorian")}
    </time>
  );
  return (
    <div className="sale-summary">
      <p>
        <strong>
          {b.bill} <bdi dir="ltr">#{billNumber(sale.id, bill)}</bdi>
        </strong>
        <span>
          {dateLabel(sale.date)}
          {" · "}
          <bdi>{bill.customer || b.walkIn}</bdi>
        </span>
      </p>
      {checkoutID ? (
        sales.map((part) => (
          <section className="sale-summary-currency" key={part.currency}>
            <h3>
              <bdi dir="ltr">{part.currency}</bdi>
              {showCurrencyDates && <small>{dateLabel(part.date)}</small>}
            </h3>
            <SaleLines sale={part} copy={b} />
          </section>
        ))
      ) : (
        <SaleLines sale={sale} copy={b} />
      )}
      {checkoutID && !currencyOnly && sales.length < (bill.checkout_size ?? 2) && (
        <small role="status">{incompleteBill[lang]}</small>
      )}
    </div>
  );
}

function SaleLines({ sale, copy: b }: { sale: Transaction; copy: (typeof billBookCopy)["en"] }) {
  const { bill, currency } = sale;
  if (!bill) return null;
  const due = sale.amount_minor - bill.paid_minor;
  const amount = (minor: number) => (
    <bdi dir="ltr">
      {money(BigInt(minor))} {currency}
    </bdi>
  );
  return (
    <>
      <ul>
        {bill.items.map((item, index) => (
          <li key={index}>
            <span>
              <bdi>{item.size ? `${item.name} (${item.size})` : item.name}</bdi>{" "}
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
      {receiptRates({ bill, currency }).map((rate) => (
        <div key={rate}><bdi dir="ltr">{rate}</bdi></div>
      ))}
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
    </>
  );
}
