import {
  cashCurrency,
  cashRecord,
  deriveCashBook,
  transactionUUID,
  type CashRecord,
  type CashSource,
  type CostCatalog,
} from "./mobile-domain";
import {
  getWebSession,
  isSameWebSession,
  WebApiError,
  webRequest,
  type WebSession,
} from "./web-auth";
import { hawalaCashSides, type HawalaRecord } from "./web-hawala";
import type { Transaction } from "./web-transactions";

type Context = { session: WebSession; vaultID: string; signal: AbortSignal };
type CashOrigin<T> = T extends CashRecord ? Omit<T, "id" | "revision" | "mutation_id"> : never;
type CashInput = CashOrigin<CashRecord>;

export type WebCashbook = {
  after: number;
  records: CashRecord[];
  permissions: string[];
  sources: CashSource[];
  sourcesIncomplete: boolean;
  supportsExchanges: boolean;
};

type CashPage = {
  can_access_transactions?: boolean;
  records?: unknown[];
  permissions?: string[];
  has_more?: boolean;
  stock_tallies?: string[];
  supports_exchanges?: boolean;
  sources?: unknown[];
  sources_incomplete?: boolean;
};

function route(ctx: Context) {
  if (ctx.signal.aborted || !isSameWebSession(getWebSession(), ctx.session))
    throw new DOMException("Session changed", "AbortError");
  if (!transactionUUID.test(ctx.vaultID)) throw new Error("Invalid book");
  return "/v1/vaults/" + ctx.vaultID + "/cashbook";
}

function sourceOf(value: unknown): CashSource {
  const source = value as CashSource;
  if (
    !source ||
    (source.source !== "private" && source.source !== "shared") ||
    typeof source.id !== "string" ||
    !transactionUUID.test(source.id) ||
    typeof source.name !== "string" ||
    (source.direction !== "in" && source.direction !== "out") ||
    !cashCurrency(source.currency) ||
    !Number.isSafeInteger(source.amount_minor) ||
    source.amount_minor <= 0 ||
    !Number.isSafeInteger(source.occurred_at_ms) ||
    source.occurred_at_ms <= 0 ||
    source.occurred_at_ms > 8_640_000_000_000_000 ||
    ![null, "cash", "bank", "other"].includes(source.method) ||
    (source.pending !== 0 && source.pending !== 1)
  )
    throw new Error("Invalid cash book source");
  return source;
}

export function cashKey(row: Pick<CashRecord, "kind" | "id">) {
  return row.kind + ":" + row.id;
}

export function mergeCashRecords(
  previous: ReadonlyMap<string, CashRecord>,
  incoming: readonly CashRecord[],
) {
  const next = new Map(previous);
  for (const row of incoming) {
    const key = cashKey(row);
    if ((next.get(key)?.revision ?? 0) < row.revision) next.set(key, row);
  }
  return next;
}

export async function readWebCashbook(ctx: Context, after: number): Promise<WebCashbook> {
  const records = [];
  for (;;) {
    const page = await webRequest<CashPage>(
      route(ctx) + "?exchanges=1&include_sources=1&after=" + after,
      { signal: ctx.signal },
    );
    route(ctx);
    if (page?.can_access_transactions !== true)
      throw new WebApiError("Cash book permission required.", 403, "transaction_forbidden");
    if (
      !Array.isArray(page.records) ||
      page.records.length > 250 ||
      !Array.isArray(page.permissions) ||
      !page.permissions.every((value) => typeof value === "string") ||
      typeof page.has_more !== "boolean" ||
      (page.has_more && !page.records.length)
    )
      throw new Error("Invalid cash book page");
    const pageKeys = new Set<string>();
    for (const raw of page.records) {
      const row = cashRecord(raw);
      const key = cashKey(row);
      if (row.revision <= after || pageKeys.has(key)) throw new Error("Invalid cash book revision");
      pageKeys.add(key);
      after = row.revision;
      records.push(row);
    }
    if (page.has_more) continue;
    if (!Array.isArray(page.sources))
      throw new WebApiError("Cash book sources are unavailable.", 426, "cashbook_sources_required");
    if (
      !Array.isArray(page.stock_tallies) ||
      !page.stock_tallies.every(
        (key) =>
          typeof key === "string" &&
          /^(private|shared):/.test(key) &&
          transactionUUID.test(key.slice(key.indexOf(":") + 1)),
      ) ||
      (page.sources_incomplete !== undefined && typeof page.sources_incomplete !== "boolean")
    )
      throw new Error("Invalid cash book source list");
    const stock = new Set(page.stock_tallies);
    const sources = new Map<string, CashSource>();
    for (const raw of page.sources) {
      const source = sourceOf(raw);
      const key = source.source + ":" + source.id;
      if (sources.has(key)) throw new Error("Duplicate cash book source");
      if (!stock.has(key)) sources.set(key, source);
    }
    return {
      after,
      records,
      permissions: page.permissions,
      sources: [...sources.values()],
      sourcesIncomplete: page.sources_incomplete === true,
      supportsExchanges: page.supports_exchanges === true,
    };
  }
}

export function cashChange(input: CashInput, id: string = crypto.randomUUID(), revision = 0) {
  return cashRecord({ ...input, id, revision, mutation_id: crypto.randomUUID() }, true);
}

export async function saveWebCashbook(ctx: Context, change: CashRecord) {
  const { id, kind, revision, ...fields } = cashRecord(change, true);
  const result = await webRequest<unknown>(route(ctx) + "/" + kind + "/" + id + "?exchanges=1", {
    method: "PUT",
    body: JSON.stringify({ ...fields, base_revision: revision }),
    signal: ctx.signal,
  });
  route(ctx);
  const saved = cashRecord(result);
  if (
    saved.revision <= revision ||
    JSON.stringify(saved) !== JSON.stringify(cashRecord({ ...change, revision: saved.revision }))
  )
    throw new WebApiError("The cash book change could not be confirmed.", 502, "invalid_response");
  return saved;
}

export function cashbookCurrencies(
  enabled: readonly string[],
  records: readonly CashRecord[],
  sources: readonly CashSource[],
  transactions: readonly Transaction[],
  hawalas: readonly HawalaRecord[],
) {
  const choices = new Set(enabled.filter(cashCurrency));
  for (const row of records) {
    if (row.kind === "day") choices.add(row.id.slice(0, 3));
    if (row.kind === "exchange") {
      choices.add(row.from_currency);
      choices.add(row.to_currency);
    }
  }
  for (const row of [...sources, ...transactions.filter((row) => !row.deleted), ...hawalas]) {
    if (cashCurrency(row.currency)) choices.add(row.currency);
  }
  return [...choices];
}

export function webCashbookView({
  currency,
  date,
  enabled,
  caps,
  records,
  snapshot,
  transactions,
  hawalas,
  costs,
}: {
  currency: string;
  date: string;
  enabled: string[];
  caps: { create: boolean; amend: boolean; delete: boolean };
  records: CashRecord[];
  snapshot: WebCashbook;
  transactions: readonly Transaction[];
  hawalas: readonly HawalaRecord[];
  // Absent when this seat may not see what products cost.
  costs?: CostCatalog;
}) {
  return deriveCashBook(
    currency,
    date,
    cashbookCurrencies(enabled, records, snapshot.sources, transactions, hawalas),
    enabled,
    { owner: "", canCreate: caps.create, canEdit: caps.amend, canDelete: caps.delete },
    records.map((record) => ({
      account_id: "",
      kind: record.kind,
      id: record.id,
      confirmed: JSON.stringify(record),
      pending: null,
      sending: null,
      problem: null,
    })),
    snapshot.sources,
    transactions.map((record) => ({ ...record, status: "saved" })),
    snapshot.sourcesIncomplete,
    hawalas.map((row) => ({
      id: row.id,
      number: row.number,
      currency: row.currency,
      occurred_at_ms: row.occurred_at_ms,
      ...hawalaCashSides(row),
    })),
    snapshot.supportsExchanges,
    costs,
  );
}
