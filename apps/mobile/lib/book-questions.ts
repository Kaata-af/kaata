// What is asked before something leaves the books: a transaction, an exchange, the
// count of a day, a product, a stock change, the tally of a customer who is not in
// the list any more. Everything a question says is known before it opens.
// components/RecordQuestion.tsx shows it, lib/edit-text.ts writes it out.
import type { CashExchange, CashMovement } from "./cash-book-model";
import { amountText } from "./edit-text";
import { getLocale } from "./i18n";
import type { Product } from "./inventory-model";
import type { RecordQuestion, RecordText, RecordValue } from "./record-view";
import { transactionCopy } from "./transaction-copy";
import type { TransactionInput } from "./transaction-model";
import { isIncome, transactionTime } from "./transaction-view";

const firstLine = (note: string | null | undefined): string | null =>
  note?.trim().split(/\r?\n/, 1)[0]?.trim() || null;

const cash = (incoming: boolean, minor: number, currency: string): RecordText => ({
  key: incoming ? "cashMinus" : "cashPlus",
  values: { amount: { money: { minor, currency } } },
});

/** An income, an expense, a sale or a purchase. A bill has its own question.
 *  `undo`: what canUndoTransaction said about it. */
export function deleteTransactionQuestion(row: TransactionInput, undo: boolean): RecordQuestion {
  const { kind, currency, amount_minor: minor } = row;
  const body: RecordText[] = [];
  if (row.payment_method === "cash") body.push(cash(isIncome(kind), minor, currency));
  if (row.stock?.length) body.push({ key: kind === "purchase" ? "stockOut" : "stockBack" });
  body.push({ key: undo ? "canUndo" : "cantUndo" });
  const what = `${transactionCopy[getLocale()][kind]} ${amountText(minor, currency)}`;
  return {
    title: { key: "askDeleteTally", values: { what: { text: what } } },
    about: {
      date: transactionTime(row.date),
      note: row.category?.trim() || firstLine(row.note),
    },
    body,
    confirm: "delete",
    red: true,
    undo,
  };
}

export function deleteExchangeQuestion(exchange: CashExchange): RecordQuestion {
  return {
    title: { key: "deleteExchange" },
    about: { date: transactionTime(exchange.date), note: firstLine(exchange.note) },
    body: [
      {
        key: "exchangeBody",
        values: {
          out: { money: { minor: exchange.from_minor, currency: exchange.from_currency } },
          in: { money: { minor: exchange.to_minor, currency: exchange.to_currency } },
        },
      },
      { key: "cantUndo" },
    ],
    confirm: "delete",
    red: true,
    undo: false,
  };
}

export function deleteCountQuestion(
  counted: number,
  currency: string,
  date: string,
): RecordQuestion {
  return {
    title: { key: "deleteCount" },
    about: {
      lead: [{ money: { minor: counted, currency } }],
      date: transactionTime(date),
      note: null,
    },
    body: [{ key: "countBody" }, { key: "cantUndo" }],
    confirm: "delete",
    red: true,
    undo: false,
  };
}

/** The tally of a customer who is not in the list, from its line in the cash book. */
export function deleteLeftoverQuestion(row: CashMovement, currency: string): RecordQuestion {
  const minor = Number(row.amount);
  const received = row.kind === "received";
  const name: RecordValue = { text: row.name };
  return {
    title: {
      key: "askDeleteTally",
      values: { what: { tally: { side: received ? "received" : "gave", minor, currency } } },
    },
    about: { lead: [name], date: row.occurredAt ?? transactionTime(row.date), note: null },
    body: [...(row.cash ? [cash(received, minor, currency)] : []), { key: "cantUndo" }],
    confirm: "delete",
    red: true,
    undo: false,
  };
}

export function removeProductQuestion(product: Pick<Product, "name">): RecordQuestion {
  return {
    title: { key: "askRemoveProduct", values: { name: { text: product.name } } },
    about: null,
    body: [{ key: "removeProductBody" }],
    confirm: "removeFromList",
    red: false,
    undo: true,
  };
}

/** `change` and `after` with their unit, as they stand on the product's page. */
export function undoAdjustQuestion(
  change: string,
  after: string,
  date: string,
  note: string,
): RecordQuestion {
  return {
    title: { key: "askUndoAdjust" },
    about: { lead: [{ text: change }], date: transactionTime(date), note: firstLine(note) },
    body: [{ key: "undoAdjustBody", values: { after: { text: after } } }],
    confirm: "undoAdjust",
    red: false,
    undo: false,
  };
}
