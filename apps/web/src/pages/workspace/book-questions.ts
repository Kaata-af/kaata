// What is asked before something leaves the books of the website: a transaction, a
// bill, an exchange, the count of a day, a product, a change of the stock, a group, a
// hawala. The phone asks with the same words (book-questions.ts and bill-again.ts
// there). Everything a question says is known before it opens.
import {
  billBookCopy,
  billNumber,
  transactionTime,
  type CashExchange,
  type CashMovement,
  type Product,
  type RecordQuestion,
  type RecordText,
  type RecordValue,
} from "../../lib/mobile-domain";
import type { Transaction } from "../../lib/web-transactions";
import type { QuestionWords, TallyWords } from "./tally-words";
import { transactionsCopy } from "./transactions-copy";
import { incoming } from "./transactions-model";

const firstLine = (note: string | null | undefined): string | null =>
  note?.trim().split(/\r?\n/, 1)[0]?.trim() || null;

const cash = (received: boolean, minor: number, currency: string): RecordText => ({
  key: received ? "cashMinus" : "cashPlus",
  values: { amount: { money: { minor, currency } } },
});

/** Money of this bill that stands in the customer's account. */
export const openMoney = ({ amount_minor, bill }: Pick<Transaction, "amount_minor" | "bill">) =>
  bill?.entry_id ? amount_minor - bill.paid_minor : 0;

/** "Sale 500 AFN": what a row is, in one breath. */
export const transactionName = (
  row: Pick<Transaction, "kind" | "amount_minor" | "currency">,
  words: TallyWords,
): string =>
  `${transactionsCopy[words.lang][row.kind]} ${words.amount(row.amount_minor, row.currency)}`;

/** An income, an expense, a sale or a purchase, or a bill. */
export function deleteTransactionQuestion(row: Transaction, words: TallyWords): QuestionWords {
  const { kind, currency, amount_minor: minor, bill } = row;
  if (bill) return deleteBillQuestion(row, words);
  const body: RecordText[] = [];
  if (row.payment_method === "cash") body.push(cash(incoming(kind), minor, currency));
  if (row.stock?.length) body.push({ key: kind === "purchase" ? "stockOut" : "stockBack" });
  body.push({ key: "cantUndo" });
  return words.question({
    title: { key: "askDeleteTally", values: { what: { text: transactionName(row, words) } } },
    about: { date: transactionTime(row.date), note: row.category.trim() || firstLine(row.note) },
    body,
    confirm: "delete",
    red: true,
    undo: false,
  });
}

function deleteBillQuestion(row: Transaction, words: TallyWords): QuestionWords {
  const { currency, amount_minor: minor, bill } = row;
  const number = billNumber(row.id, bill);
  const name: RecordValue = { text: bill?.customer || billBookCopy[words.lang].walkIn };
  const open = openMoney(row);
  const body: RecordText[] = [{ key: "billSale" }];
  if (open)
    body.push({ key: "billDebt", values: { amount: { money: { minor: open, currency } }, name } });
  if (row.stock?.length) body.push({ key: "stockBack" });
  body.push({ key: "cantUndo" });
  const asked = words.question({
    title: { key: "askDeleteBill", values: { number: { text: number } } },
    about: {
      lead: [name, { money: { minor, currency } }],
      date: transactionTime(row.date),
      note: null,
    },
    body,
    confirm: "delete",
    red: true,
    undo: false,
  });
  // One sale in two currencies is one bill with two parts, and each part is deleted
  // on its own.
  if (!bill?.checkout_id) return asked;
  const t = transactionsCopy[words.lang];
  return {
    ...asked,
    title: t.deletePart
      .replace("{currency}", () => currency)
      .replace("{number}", () => number),
    lines: [t.deletePartHint, ...asked.lines],
  };
}

export const deleteExchangeQuestion = (exchange: CashExchange): RecordQuestion => ({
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
});

export const deleteCountQuestion = (
  counted: number,
  currency: string,
  date: string,
): RecordQuestion => ({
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
});

/** The tally of a customer who is not in the list, from its line in the cash book. */
export function deleteLeftoverQuestion(
  row: Pick<CashMovement, "amount" | "kind" | "cash" | "occurredAt" | "date">,
  name: string,
  currency: string,
  undo: boolean,
): RecordQuestion {
  const minor = Number(row.amount);
  const received = row.kind === "received";
  return {
    title: {
      key: "askDeleteTally",
      values: { what: { tally: { side: received ? "received" : "gave", minor, currency } } },
    },
    about: {
      lead: [{ text: name }],
      date: row.occurredAt ?? transactionTime(row.date),
      note: null,
    },
    body: [
      ...(row.cash ? [cash(received, minor, currency)] : []),
      { key: undo ? "canUndo" : "cantUndo" },
    ],
    confirm: "delete",
    red: true,
    undo,
  };
}

export const removeProductQuestion = (product: Pick<Product, "name">): RecordQuestion => ({
  title: { key: "askRemoveProduct", values: { name: { text: product.name } } },
  about: null,
  body: [{ key: "removeProductBody" }],
  confirm: "removeFromList",
  red: false,
  undo: true,
});

/** `change` and `after` with their unit, as they stand on the product's page. */
export const undoAdjustQuestion = (
  change: string,
  after: string,
  date: string,
  note: string,
): RecordQuestion => ({
  title: { key: "askUndoAdjust" },
  about: { lead: [{ text: change }], date: transactionTime(date), note: firstLine(note) },
  body: [{ key: "undoAdjustBody", values: { after: { text: after } } }],
  confirm: "undoAdjust",
  red: false,
  undo: false,
});

export const deleteGroupQuestion = (name: string, count: number): RecordQuestion => ({
  title: { key: "askDeleteGroup", values: { name: { text: name } } },
  about: null,
  body: [
    ...(count === 1
      ? [{ key: "groupBodyOne" as const }]
      : count > 1
        ? [{ key: "groupBody" as const, values: { count: { text: String(count) } } }]
        : []),
    { key: "cantUndo" },
  ],
  confirm: "delete",
  red: true,
  undo: false,
});
