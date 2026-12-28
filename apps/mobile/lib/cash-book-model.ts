import { isMetal } from "./receipt-method";
import { CostRemainder, saleCost, type CostCatalog } from "./sale-cost";
import { transactionDay } from "./transaction-date";
import {
  isIncome,
  needsReview,
  postedCashTransaction,
  transactionUUID,
  type BookTransaction,
} from "./transaction-model";

export type CashMovement = {
  source: "private" | "shared" | "transaction" | "hawala" | "exchange";
  id: string;
  name: string;
  kind: "received" | "lent" | "income" | "spent" | "exchangeIn" | "exchangeOut";
  amount: bigint;
  cash: boolean | null;
  canClassify: boolean;
  problem: boolean;
  transaction?: BookTransaction;
  customer?: CashCustomer;
  exchange?: CashExchange;
  canEditExchange?: boolean;
  canVoidExchange?: boolean;
  date: string;
  occurredAt: number | null;
  token: string;
};

export type CashCustomer = {
  personId: string;
  relationshipId: string;
  name: string;
} & ({ state: "active" } | { state: "removed"; removedAt: number });

export type CashDay = {
  currency: string;
  date: string;
  opening: bigint;
  explicitOpening: number | null;
  carriedFrom: string | null;
  carry: bigint | null;
  noBaseline: boolean;
  incompleteCarry: boolean;
  counted: number | null;
  received: bigint;
  lent: bigint;
  spent: bigint;
  income: bigint;
  exchangeIn: bigint;
  exchangeOut: bigint;
  sales: bigint;
  soldCost: bigint | null;
  estimatedCost: boolean;
  expected: bigint;
  difference: bigint | null;
  unclassified: number;
  problem: boolean;
  token: string;
};

export type CashBook = {
  day: CashDay;
  history: CashDay[];
  rows: CashMovement[];
  currency: string;
  currencies: string[];
  enabled: string[];
  canSave: boolean;
  canCreate: boolean;
  canEdit: boolean;
  supportsExchanges: boolean;
  canShowSaleCost: boolean;
  missing: boolean;
  pending: boolean;
  review: boolean;
  transactionProblem: boolean;
  /** What moved that day in the shop's other drawers. */
  others?: { currency: string; amount: bigint }[];
};

type CashDayRecord = {
  kind: "day";
  opening_minor: number | null;
  counted_minor: number | null;
};
type CashMark = {
  kind: "private" | "shared";
  direction: "in" | "out";
  currency: string;
  amount_minor: number;
  occurred_at_ms: number;
  cash: boolean;
};

export type CashExchange = {
  kind: "exchange";
  date: string;
  from_currency: string;
  to_currency: string;
  from_minor: number;
  to_minor: number;
  note: string;
  voided: boolean;
};
export type CashExchangeDraft = Omit<CashExchange, "kind" | "voided">;

export type CashRecord = (CashDayRecord | CashMark | CashExchange) & {
  id: string;
  mutation_id: string;
  revision: number;
};

export type CashState = {
  confirmed: CashRecord | null;
  pending: CashRecord | null;
  sending: CashRecord | null;
  problem: "conflict" | "blocked" | null;
};
export type StoredCash = {
  account_id: string;
  kind: CashRecord["kind"];
  id: string;
  confirmed: string | null;
  pending: string | null;
  sending: string | null;
  problem: CashState["problem"];
};

export function cashCurrency(currency: string) {
  return typeof currency === "string" && /^[A-Z]{3}$/.test(currency) && !isMetal(currency);
}

export function cashDayId(currency: string, date: string) {
  if (
    !cashCurrency(currency) ||
    typeof date !== "string" ||
    !/^(?:19|[2-9]\d)\d{2}-\d{2}-\d{2}$/.test(date) ||
    new Date(date + "T00:00:00Z").toISOString().slice(0, 10) !== date
  )
    throw new Error("Invalid cash book day");
  return currency + "-" + date;
}

function validCount(amount: number | null) {
  return amount === null || (Number.isSafeInteger(amount) && amount >= 0 && amount <= 999999999999);
}

// Discard extra wire fields. Only the validated, canonical shape may be
// replayed as an offline mutation or imported from a portable backup.
export function cashRecord(input: unknown, local = false): CashRecord {
  const row = input as CashRecord;
  if (
    !row ||
    typeof row.id !== "string" ||
    typeof row.mutation_id !== "string" ||
    !transactionUUID.test(row.mutation_id) ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < (local ? 0 : 1)
  )
    throw new Error("Invalid cash book record");
  const { kind, id, mutation_id, revision } = row;
  if (kind === "day") {
    const { opening_minor, counted_minor } = row;
    if (
      id !== cashDayId(id.slice(0, 3), id.slice(4)) ||
      !validCount(opening_minor) ||
      !validCount(counted_minor)
    )
      throw new Error("Invalid cash count");
    return { kind, id, mutation_id, revision, opening_minor, counted_minor };
  }
  if (kind === "exchange") {
    const { date, from_currency, to_currency, from_minor, to_minor, note, voided } = row;
    cashDayId(from_currency, date);
    if (
      !transactionUUID.test(id) ||
      !cashCurrency(to_currency) ||
      from_currency === to_currency ||
      !validCount(from_minor) || !from_minor ||
      !validCount(to_minor) || !to_minor ||
      typeof note !== "string" || Array.from(note).length > 500 || /[\u0000\uD800-\uDFFF]/u.test(note) ||
      typeof voided !== "boolean"
    ) throw new Error("Invalid cash exchange");
    return { kind, id, mutation_id, revision, date, from_currency, to_currency, from_minor, to_minor, note, voided };
  }
  const { direction, currency, amount_minor, occurred_at_ms, cash } = row;
  if (
    (kind !== "private" && kind !== "shared") ||
    !transactionUUID.test(id) ||
    (direction !== "in" && direction !== "out") ||
    !cashCurrency(currency) ||
    !Number.isSafeInteger(amount_minor) ||
    amount_minor <= 0 ||
    !Number.isSafeInteger(occurred_at_ms) ||
    occurred_at_ms < 1 ||
    occurred_at_ms > 8640000000000000 ||
    typeof cash !== "boolean"
  )
    throw new Error("Invalid cash classification");
  return {
    kind,
    id,
    mutation_id,
    revision,
    direction,
    currency,
    amount_minor,
    occurred_at_ms,
    cash,
  };
}

export function decodeCash(row: StoredCash): CashState {
  const parse = (raw: string | null, local: boolean) => {
    if (raw === null) return null;
    const record = cashRecord(JSON.parse(raw), local);
    if (record.kind !== row.kind || record.id !== row.id) throw new Error("Wrong cash record");
    return record;
  };
  const confirmed = parse(row.confirmed, false),
    pending = parse(row.pending, true),
    sending = parse(row.sending, true);
  const revision = confirmed?.revision ?? 0;
  if (
    (!pending && (!confirmed || sending || row.problem)) ||
    (pending && !row.problem && pending.revision !== revision) ||
    (sending && (row.problem || sending.revision !== revision)) ||
    (row.problem !== null && row.problem !== "conflict" && row.problem !== "blocked")
  )
    throw new Error("Inconsistent cash record");
  return { confirmed, pending, sending, problem: row.problem };
}

export function cashExchangeCurrencies(records: StoredCash[], owner: string): string[] {
  const currencies = new Set<string>();
  for (const row of records) {
    if (row.kind !== "exchange") continue;
    const { pending, confirmed } = decodeCash(row);
    const own = !row.account_id || row.account_id === owner;
    for (const exchange of [confirmed, own ? pending : null]) {
      if (exchange?.kind !== "exchange" || exchange.voided) continue;
      currencies.add(exchange.from_currency);
      currencies.add(exchange.to_currency);
    }
  }
  return [...currencies];
}

export const cashBase = (confirmed: CashRecord | null): CashState => ({
  confirmed,
  pending: null,
  sending: null,
  problem: null,
});

export function mergeCash(state: CashState, remote: CashRecord): CashState {
  const { confirmed, pending, sending } = state;
  if (confirmed && remote.revision <= confirmed.revision) return state;
  const matches = (draft: CashRecord) =>
    JSON.stringify({ ...draft, revision: remote.revision }) === JSON.stringify(remote);
  if (!pending || matches(pending)) return cashBase(remote);
  // An earlier edit can be acknowledged after the user continued working
  // offline. Rebase only when that exact frozen request reached the server.
  if (sending && matches(sending))
    return { ...cashBase(remote), pending: { ...pending, revision: remote.revision } };
  return { ...cashBase(remote), pending, problem: "conflict" };
}

export function cashToken(state: CashState | undefined): string {
  // Acknowledging exactly the displayed value is safe while a form is open.
  return [
    state?.pending?.mutation_id ?? state?.confirmed?.mutation_id,
    state?.problem,
    state?.problem ? state.confirmed?.mutation_id : "",
  ].join(":");
}

export type CashSource = {
  source: "private" | "shared";
  id: string;
  name: string;
  person_id?: string;
  relationship_id?: string;
  archived_at?: number | null;
  direction: "in" | "out";
  currency: string;
  amount_minor: number;
  occurred_at_ms: number;
  method: "cash" | "bank" | "other" | null;
  pending: number;
};
export function matchesSource(mark: CashRecord, source: CashSource) {
  return (
    (mark.kind === "private" || mark.kind === "shared") &&
    mark.kind === source.source &&
    mark.id === source.id &&
    !source.pending &&
    source.method === null &&
    mark.currency === source.currency &&
    mark.direction === source.direction &&
    mark.amount_minor === source.amount_minor &&
    mark.occurred_at_ms === source.occurred_at_ms
  );
}

export type HawalaCash = {
  id: string;
  number: string;
  currency: string;
  occurred_at_ms: number;
  cash_in: number;
  cash_out: number;
};

type Permissions = { canCreate: boolean; canEdit: boolean; canDelete?: boolean; owner: string };
export function canWriteCash(caps: Permissions, state?: CashState) {
  return state?.confirmed || state?.sending ? caps.canEdit : caps.canCreate;
}
export function cashPermission(record: CashRecord) {
  if (record.kind === "exchange" && record.voided) return "entry.delete";
  return record.revision ? "entry.amend" : "entry.create";
}

/** Recompute in business-day order. Counts replace the next day's opening,
 * not today's expected balance. A counted zero is as meaningful as a surplus. */
export function deriveCashBook(
  currency: string,
  date: string,
  currencies: string[],
  enabled: string[],
  caps: Permissions,
  records: StoredCash[],
  customers: CashSource[],
  transactions: BookTransaction[],
  missing: boolean,
  hawalas: HawalaCash[] = [],
  supportsExchanges = false,
  costCatalog?: CostCatalog,
): CashBook {
  const id = cashDayId(currency || "AFN", date);
  const choices = new Set(currencies.filter(cashCurrency));
  const states = new Map<string, CashState>();
  const foreign = new Set<string>();
  const days = new Map<string, CashDay>();
  const rows: CashMovement[] = [];
  let pending = false,
    review = false,
    transactionProblem = false;
  function day(key: string): CashDay {
    const existing = days.get(key);
    if (existing) return existing;
    const result: CashDay = {
      currency,
      date: key,
      opening: 0n,
      explicitOpening: null,
      carriedFrom: null,
      carry: null,
      noBaseline: true,
      incompleteCarry: false,
      counted: null,
      received: 0n,
      lent: 0n,
      spent: 0n,
      income: 0n,
      exchangeIn: 0n,
      exchangeOut: 0n,
      sales: 0n,
      soldCost: costCatalog ? 0n : null,
      estimatedCost: false,
      expected: 0n,
      difference: null,
      unclassified: 0,
      problem: false,
      token: cashToken(undefined),
    };
    days.set(key, result);
    return result;
  }
  const selected = day(date);
  for (const stored of records) {
    const key = stored.kind + ":" + stored.id;
    const own = !stored.account_id || stored.account_id === caps.owner;
    if (!own) foreign.add(key);
    const decoded = decodeCash(stored);
    const state = own ? decoded : cashBase(decoded.confirmed);
    const record = state.pending ?? state.confirmed;
    if (!record) continue;
    states.set(key, state);
    if (record.kind === "exchange") {
      const confirmed = state.confirmed?.kind === "exchange" ? state.confirmed : null;
      const effective = state.problem && confirmed && !confirmed.voided ? confirmed : record;
      choices.add(effective.from_currency);
      choices.add(effective.to_currency);
      const outgoing = effective.from_currency === currency;
      if ((!outgoing && effective.to_currency !== currency) || effective.date > date) continue;
      if (state.pending) pending = true;
      if (state.problem) review = true;
      if (effective.voided && !state.problem) continue;
      add({
        source: "exchange",
        id: effective.id,
        name: effective.note,
        kind: outgoing ? "exchangeOut" : "exchangeIn",
        amount: BigInt(outgoing ? effective.from_minor : effective.to_minor),
        cash: !state.problem || (!!confirmed && !confirmed.voided),
        canClassify: false,
        problem: !!state.problem,
        exchange: effective,
        canEditExchange: own && !confirmed?.voided && canWriteCash(caps, state),
        canVoidExchange: own && !confirmed?.voided && (!!caps.canDelete || (!state.confirmed && !state.sending && caps.canCreate)),
        date: effective.date,
        occurredAt: null,
        token: cashToken(state),
      });
      continue;
    }
    if (record.kind !== "day") continue;
    const code = record.id.slice(0, 3),
      keyDate = record.id.slice(4);
    choices.add(code);
    if (code !== currency || keyDate > date) continue;
    if (state.pending) pending = true;
    if (state.problem) review = true;
    if (
      keyDate !== date &&
      record.opening_minor === null &&
      record.counted_minor === null &&
      !state.problem
    )
      continue;
    Object.assign(day(keyDate), {
      explicitOpening: record.opening_minor,
      counted: record.counted_minor,
      problem: !!state.problem,
      token: cashToken(state),
    });
  }

  function add(entry: CashMovement) {
    // Keep days marked as credit in history too, so owners can revisit them.
    const current = day(entry.date);
    if (entry.cash === true) current[entry.kind] += entry.amount;
    else if (entry.cash === null) current.unclassified++;
    if (entry.date === date) rows.push(entry);
  }
  for (const item of customers) {
    if (item.currency !== currency) continue;
    const keyDate = transactionDay(item.occurred_at_ms);
    if (keyDate > date) continue;
    if (item.pending) {
      pending = true;
      missing = true;
      continue;
    }
    if (item.method === "bank" || item.method === "other") continue;
    const key = item.source + ":" + item.id;
    const state = states.get(key),
      mark = state?.pending ?? state?.confirmed;
    const matches = mark && (mark.kind === "private" || mark.kind === "shared") && matchesSource(mark, item);
    const problem = !!(matches && state?.problem);
    if (problem) review = true;
    if (matches && state?.pending) pending = true;
    const customer =
      item.person_id && item.relationship_id
        ? {
            personId: item.person_id,
            relationshipId: item.relationship_id,
            name: item.name,
            ...(item.archived_at == null
              ? { state: "active" as const }
              : { state: "removed" as const, removedAt: item.archived_at }),
          }
        : undefined;
    add({
      source: item.source,
      id: item.id,
      name: item.name,
      ...(customer && { customer }),
      kind: item.direction === "in" ? "received" : "lent",
      amount: BigInt(item.amount_minor),
      date: keyDate,
      occurredAt: item.occurred_at_ms,
      cash: item.method === "cash" ? true : matches ? mark.cash : null,
      canClassify:
        item.method === null &&
        !foreign.has(key) &&
        transactionUUID.test(item.id) &&
        canWriteCash(caps, state),
      problem,
      token: cashToken(state),
    });
  }
  // Journal direction describes the route. It is the two settlement choices
  // that determine whether money actually entered or left the drawer.
  for (const row of hawalas) {
    if (row.currency !== currency) continue;
    const keyDate = transactionDay(row.occurred_at_ms);
    if (keyDate > date) continue;
    for (const kind of ["received", "lent"] as const) {
      const amount = kind === "received" ? row.cash_in : row.cash_out;
      if (amount <= 0) continue;
      add({
        source: "hawala",
        id: row.id + ":" + kind,
        kind,
        name: "حواله #" + row.number,
        amount: BigInt(amount),
        date: keyDate,
        occurredAt: row.occurred_at_ms,
        cash: true,
        canClassify: false,
        problem: false,
        token: row.id,
      });
    }
  }
  const dailyCosts = new Map<string, CostRemainder>();
  for (const draft of transactions) {
    if (draft.date <= date && draft.currency === currency) {
      if (needsReview(draft)) transactionProblem = true;
      if (draft.posting?.deferred) pending = true;
    }
    const tx = postedCashTransaction(draft);
    if (!tx) continue;
    if (!cashCurrency(tx.currency)) continue;
    if (!tx.deleted) choices.add(tx.currency);
    if (tx.currency !== currency || tx.date > date) continue;
    if (needsReview(draft)) transactionProblem = true;
    if (tx.status === "pending") pending = true;
    if (tx.deleted) continue;
    if (tx.kind === "sale") {
      const current = day(tx.date);
      current.sales += BigInt(tx.amount_minor);
      if (costCatalog && current.soldCost !== null) {
        const remainder = dailyCosts.get(tx.date) ?? new CostRemainder();
        dailyCosts.set(tx.date, remainder);
        const { cost, estimated } = saleCost(tx, costCatalog, remainder);
        current.soldCost = cost === null ? null : current.soldCost + cost;
        current.estimatedCost ||= estimated;
      }
    }
    if (tx.payment_method === "bank" || tx.payment_method === "other") continue;
    const amount = tx.bill?.paid_minor ?? tx.amount_minor;
    if (!amount) continue;
    add({
      source: "transaction",
      id: tx.id,
      name: tx.bill?.customer || tx.category || tx.note,
      kind: isIncome(tx.kind) ? "income" : "spent",
      amount: BigInt(amount),
      cash: tx.payment_method === "cash" ? true : null,
      canClassify: !tx.payment_method && !needsReview(draft) && !draft.posting?.deferred && caps.canEdit,
      date: tx.date,
      occurredAt: null,
      token: tx.mutation_id,
      problem: false,
      transaction: tx,
    });
  }
  const ordered = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  let carry: CashDay | undefined;
  let incomplete = false;
  let noBaseline = true;
  for (const entry of ordered) {
    entry.noBaseline = noBaseline;
    if (entry.explicitOpening !== null || entry.counted !== null) noBaseline = false;
    entry.carry = carry ? (carry.counted !== null ? BigInt(carry.counted) : carry.expected) : null;
    if (entry.explicitOpening !== null) incomplete = false;
    entry.incompleteCarry = incomplete;
    incomplete = entry.counted === null && (incomplete || entry.unclassified > 0);
    if (entry.explicitOpening != null) entry.opening = BigInt(entry.explicitOpening);
    else if (carry) {
      entry.carriedFrom = carry.date;
      entry.opening = entry.carry!;
    }
    const inflow = entry.received + entry.income + entry.exchangeIn;
    const outflow = entry.spent + entry.lent + entry.exchangeOut;
    entry.expected = entry.opening + inflow - outflow;
    if (entry.counted !== null) entry.difference = BigInt(entry.counted) - entry.expected;
    if (
      entry.explicitOpening !== null ||
      entry.counted !== null ||
      entry.received ||
      entry.income ||
      entry.spent ||
      entry.lent ||
      entry.exchangeIn ||
      entry.exchangeOut
    )
      carry = entry;
  }
  rows.sort((a, b) => (b.occurredAt ?? 0) - (a.occurredAt ?? 0) || a.id.localeCompare(b.id));
  return {
    day: selected,
    history: ordered.slice(0, -1).reverse(),
    rows,
    currency,
    currencies: [...choices],
    enabled,
    canSave: !!currency && !foreign.has("day:" + id) && canWriteCash(caps, states.get("day:" + id)),
    canCreate: !!currency && caps.canCreate,
    canEdit: caps.canEdit,
    supportsExchanges,
    canShowSaleCost: costCatalog !== undefined,
    pending,
    review,
    transactionProblem,
    missing,
  };
}
