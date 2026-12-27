import { getCurrencyLabel, getCurrencyName, getCurrencySymbol } from "./currency";
import { toMinorUnits } from "./money";
import { formatTransactionAmount } from "./transaction-view";

/** One line of the strip and of the sheet: a currency, or all of them in one. */
export const COMBINED = "≈";
export type CurrencyLine = {
  key: string;
  currency: string;
  label: string;
  name: string;
  collect: bigint;
  pay: bigint;
  collectCount?: number;
  payCount?: number;
  /** A shared account is still downloading, so no figure here is right yet. */
  pending?: boolean;
};

export function currencyLine(row: {
  currency: string;
  collect: number;
  pay: number;
  collectCount?: number;
  payCount?: number;
  pending?: boolean;
}): CurrencyLine {
  return {
    ...row,
    key: row.currency,
    label: getCurrencyLabel(row.currency),
    name: getCurrencyName(row.currency),
    collect: BigInt(toMinorUnits(row.collect)),
    pay: BigInt(toMinorUnits(row.pay)),
  };
}

export function netOf({
  collect,
  pay,
  pending,
}: Pick<CurrencyLine, "collect" | "pay" | "pending">) {
  const net = pending ? 0n : collect - pay;
  return { net, side: net > 0n ? "collect" : net < 0n ? "pay" : "neutral" } as const;
}

const size = (minor: bigint) => formatTransactionAmount(minor < 0n ? -minor : minor);
/** An amount as its card shows it. An estimate never looks like an exact one. */
export const lineAmount = (line: CurrencyLine, minor: bigint) =>
  line.pending ? "…" : (line.key === COMBINED ? "≈ " : "") + size(minor);
/** The net as the strip shows it, with a sign for its side. */
export const signedAmount = (line: CurrencyLine) => {
  const { net } = netOf(line);
  return line.pending ? "…" : (net > 0n ? "+" : net < 0n ? "−" : "") + size(net);
};
/** What the round badge in front of a currency says. */
export const badgeText = (key: string) =>
  key === COMBINED ? key : key === "AUM" ? "Au" : key === "AGM" ? "Ag" : getCurrencySymbol(key);
