export type BillRate = {
  unit: string;
  count: number;
  other: string;
  price: string;
  source: string;
  at: number;
};
export type BillBook<Row> = {
  current: readonly Row[];
  all: readonly Row[];
  boundary: number | null;
  boundaries: readonly number[];
};
export type MergedTally<Row> =
  | { kind: "entry"; from: number; place: number; at: number; row: Row; settled: boolean }
  | { kind: "marker"; from: number; place: number; at: number };
export function mergeTallies<Row extends { at: number; entry: { date: number } }>(
  books: readonly BillBook<Row>[],
  open: boolean,
): MergedTally<Row>[];
export function historicalEntries<Entry extends { date: number }>(
  entries: readonly Entry[],
  markers: ReadonlyMap<number, number>,
): Entry[];
export function aboutAmount(
  amount: number,
  from: string,
  to: string,
  rates: readonly BillRate[],
): number | null;
export function aboutTotal(
  balances: readonly { code: string; balance: number }[],
  to: string,
  rates: readonly BillRate[],
): { parts: (number | null)[]; sum: number; used: BillRate[]; without: string[] };
export function readRates(answer: { rates: BillRate[] }): BillRate[];
export function bySource(
  rates: readonly BillRate[],
): { source: string; at: number; minute: number; rates: BillRate[] }[];
export function priceText(price: string): string;
export function daysAgo(time: number, now: number): number;
