import { billNumber, type CashRecord, type InventoryRecord } from "./mobile-domain";
import type { WebSession } from "./web-auth";
import { saveWebCashbook } from "./web-cashbook";
import { feedKey, type FeedName, type FeedRow, type FeedRows } from "./web-feeds";
import { saveInventory, type InventoryChange } from "./web-inventory";
import type { SignedPushEvent } from "./web-ledger";
import { putLinkedSale } from "./web-linked-bill";
import type { EventDraft } from "./web-operations";
import { bookVersion } from "./web-sync-headers";
import type { OutboxItem } from "./web-outbox";
import { saveTransaction, saveTransactionCheckout, type Transaction } from "./web-transactions";

// Sales, stock and the cash book are records and not signed events. The server
// knows a repeat by its mutation, so the same request can go again unchanged.

export type RecordFeed = Exclude<FeedName, "hawalas">;

export type BillBalanceCorrection = {
  type: "entry_created" | "entry_amended" | "entry_deleted";
  entryId: string;
};

/** A record as it should be. Its revision is the one that it replaces. */
export type RecordChange<Feed extends RecordFeed> = {
  record: FeedRow<Feed>;
  /** The mutation of the version that the person changed. Nothing for a new record. */
  base: string | null;
};

/** Several changes are the parts of one checkout. They are saved together. */
export type RecordsOperation = {
  [Feed in RecordFeed]: {
    action: "records";
    feed: Feed;
    changes: RecordChange<Feed>[];
    /** What the "Not sent" list calls it when the record has no name of its own. */
    label?: string;
    billBalanceCorrection?: Feed extends "sales" ? BillBalanceCorrection : never;
  };
}[RecordFeed];
type RecordRow = FeedRow<RecordFeed>;

/**
 * The sale that puts an amount on a customer's account, or takes it off again.
 * Only this one needs a signature. A correction of its note does not.
 */
export function creditSale(op: RecordsOperation): Transaction | undefined {
  if (op.feed !== "sales") return;
  const [{ record, base }] = op.changes;
  if (op.billBalanceCorrection || (record.bill?.entry_id && (base === null || record.deleted)))
    return record;
}

/** The customers whose balance moves. */
export function recordPeople(op: RecordsOperation): string[] {
  const customer = creditSale(op)?.bill?.relationship_id;
  return customer ? [customer] : [];
}

const names = (op: RecordsOperation) =>
  op.changes.map(({ record }) => `${op.feed}:${feedKey<RecordFeed>(op.feed, record)}`);

/** Ids that exist only once these records are saved. */
export function recordsProvided(op: RecordsOperation): string[] {
  return [
    ...(op.changes[0].base === null ? names(op) : []),
    ...op.changes.map(({ record }) => record.mutation_id),
  ];
}

/** What has to be saved before these records can be. */
export function recordsNeeded(op: RecordsOperation): string[] {
  const needed = op.changes.flatMap(({ base }) => base ?? []);
  const products = (row: { stock?: { product_id: string }[] }) =>
    (row.stock ?? []).map((line) => `stock:product:${line.product_id}`);
  if (op.feed === "sales")
    for (const { record } of op.changes)
      needed.push(
        ...products(record),
        ...(record.bill?.relationship_id ? [record.bill.relationship_id] : []),
      );
  if (op.feed === "stock")
    for (const { record } of op.changes) {
      if (record.kind === "adjustment") needed.push(`stock:product:${record.product_id}`);
      // The tally that these products belong to.
      if (record.kind === "private" || record.kind === "shared")
        needed.push(record.id, ...products(record));
    }
  if (op.feed === "cash")
    for (const { record } of op.changes)
      if (record.kind === "private" || record.kind === "shared") needed.push(record.id);
  return needed;
}

/** The part of a sale that its customer still owes, as a tally. */
export function billDraft(
  sale: Transaction,
  recordedAt: number,
  correction?: BillBalanceCorrection,
): EventDraft & { relationship: string } {
  const bill = sale.bill!;
  const target = {
    eventID: sale.mutation_id,
    target: correction?.entryId ?? bill.entry_id!,
    relationship: bill.relationship_id!,
  };
  if (sale.deleted || correction?.type === "entry_deleted")
    return { ...target, type: "entry_deleted", payload: { bill_balance: true } };
  if (correction?.type === "entry_amended")
    return {
      ...target,
      type: "entry_amended",
      payload: {
        bill_balance: true,
        changes: {
          amount_afn: (sale.amount_minor - bill.paid_minor) / 100,
          occurred_at_ms: Date.parse(`${sale.date}T12:00:00Z`),
        },
      },
    };
  return {
    ...target,
    type: "entry_created",
    payload: {
      bill_balance: true,
      entry_id: target.target,
      relationship_id: target.relationship,
      type: "debt",
      currency: sale.currency,
      amount_afn: (sale.amount_minor - bill.paid_minor) / 100,
      occurred_at_ms: Date.parse(`${sale.date}T12:00:00Z`),
      recorded_at_ms: recordedAt,
      note: `#${billNumber(sale.id, bill)}`,
    },
  };
}

const asChange = <Row extends { revision: number }>({ revision, ...row }: Row) => ({
  ...row,
  base_revision: revision,
});

/** Sends it once. The same call again is safe. */
export async function pushRecords(
  session: WebSession,
  vaultID: string,
  op: RecordsOperation,
  event?: SignedPushEvent,
): Promise<RecordRow[]> {
  const place = { session, vaultID, signal: new AbortController().signal };
  switch (op.feed) {
    case "sales": {
      const changes = op.changes.map(({ record }) => asChange(record));
      if (event) return [await putLinkedSale(place, changes[0], event)];
      if (changes.length > 1) return saveTransactionCheckout(place, changes);
      return [await saveTransaction(place, changes[0])];
    }
    case "stock":
      return [await saveInventory(place, asChange(op.changes[0].record) as InventoryChange)];
    case "cash":
      return [await saveWebCashbook(place, op.changes[0].record)];
  }
}

/** The same work with the revisions that earlier saves got from the server. */
export function onSavedBase(
  op: RecordsOperation,
  revisions: ReadonlyMap<string, number>,
): RecordsOperation {
  const known = op.changes.some(({ base }) => base !== null && revisions.has(base));
  if (!known) return op;
  const changes = (op.changes as RecordChange<RecordFeed>[]).map(({ record, base }) => ({
    base,
    record: { ...record, revision: (base && revisions.get(base)) || record.revision },
  }));
  return { ...op, changes } as RecordsOperation;
}

/** New work with the same content, for something the server said no to. */
export function recordedAgain(op: RecordsOperation): RecordsOperation {
  const changes = (op.changes as RecordChange<RecordFeed>[]).map(({ record, base }) => ({
    base,
    record: { ...record, mutation_id: crypto.randomUUID() },
  }));
  return { ...op, changes } as RecordsOperation;
}

const isLive = (item: OutboxItem) => item.state === "waiting" || item.state === "uncertain";

/** An edit leaves out what it does not touch, and the server keeps that. */
function filled(record: RecordRow, saved: RecordRow | undefined): RecordRow {
  if (!saved || !("amount_minor" in record) || !("date" in record) || !("date" in saved))
    return record;
  const { payment_method, bill, stock } = saved as Transaction;
  const kept = Object.entries({ payment_method, bill, stock }).filter(
    ([key, value]) =>
      value !== undefined && (record as object as Record<string, unknown>)[key] === undefined,
  );
  return kept.length ? { ...record, ...Object.fromEntries(kept) } : record;
}

/**
 * The list as it will be once everything has arrived. A change counts only
 * while the saved record is still the one that the person changed.
 */
export function withUnsentRecords<Feed extends RecordFeed>(
  feed: Feed,
  saved: FeedRows<Feed>,
  items: readonly OutboxItem[],
  vaultID: string,
): FeedRows<Feed> {
  let rows: Map<string, RecordRow> | undefined;
  const get = (key: string) => (rows ?? saved).get(key) as RecordRow | undefined;
  const set = (key: string, row: RecordRow) =>
    (rows ??= new Map<string, RecordRow>(saved)).set(key, row);
  for (const item of items) {
    const { op } = item;
    if (item.vault !== vaultID || (item.rial_version ?? 0) !== bookVersion(vaultID) ||
        item.state === "refused" || (item.deferred && isLive(item)))
      continue;
    if (op.action === "records") {
      if (op.feed !== feed) continue;
      op.changes.forEach(({ record, base }, index) => {
        const key = feedKey<RecordFeed>(feed, record);
        const now = get(key);
        const answer = item.records?.[index];
        if (answer) {
          if ((now?.revision ?? 0) < answer.revision) set(key, answer);
        } else if ((now?.mutation_id ?? null) === base) set(key, filled(record, now));
      });
    } else if (feed === "stock") {
      // The server moves the products of a tally together with the tally.
      const change = (
        id: string,
        values: Partial<Extract<InventoryRecord, { stock: unknown }>>,
        kind: "private" | "shared" = "private",
      ) => {
        const link = get(`${kind}:${id}`) as InventoryRecord | undefined;
        if (link?.kind !== kind || link.voided) return;
        if (Object.entries(values).some(([name, value]) => link[name as "voided"] !== value))
          set(`${kind}:${id}`, { ...link, ...values } as InventoryRecord);
      };
      if (op.action === "entries-delete")
        for (const entry of op.entries) change(entry.id, { voided: true });
      if (op.action === "entry-edit")
        change(op.entry.id, { direction: op.input.type === "debt" ? "out" : "in" });
      if (op.action === "shared" && op.change.kind === "void")
        change(op.change.entry.id, { voided: true }, "shared");
    }
  }
  return (rows ?? saved) as FeedRows<Feed>;
}

/** Amounts and names for the "Not sent" list, also when the kaata is not open. */
export function aboutRecords(op: RecordsOperation): OutboxItem["about"] {
  const amount = (side: "in" | "out", minor: number, currency: string) => ({
    type: side === "in" ? ("payment" as const) : ("debt" as const),
    amount: String(minor / 100),
    currency,
  });
  const label = op.label ? [op.label] : [];
  if (op.feed === "sales") {
    const [{ record }] = op.changes;
    const name = record.bill?.customer || record.category || op.label;
    return {
      names: name ? [name] : [],
      amounts: op.changes.map(({ record: { kind, amount_minor, currency } }) =>
        amount(kind === "sale" || kind === "income" ? "in" : "out", amount_minor, currency),
      ),
    };
  }
  if (op.feed === "stock") {
    const [{ record }] = op.changes;
    return { names: record.kind === "product" ? [record.name] : label, amounts: [] };
  }
  return { names: label, amounts: cashAmounts(op.changes[0].record, amount) };
}

function cashAmounts(
  row: CashRecord,
  amount: (
    side: "in" | "out",
    minor: number,
    currency: string,
  ) => OutboxItem["about"]["amounts"][0],
) {
  if (row.kind === "exchange")
    return [
      amount("out", row.from_minor, row.from_currency),
      amount("in", row.to_minor, row.to_currency),
    ];
  if (row.kind === "day") {
    const count = row.counted_minor ?? row.opening_minor;
    return count === null ? [] : [amount("in", count, row.id.slice(0, 3))];
  }
  return [amount(row.direction, row.amount_minor, row.currency)];
}
