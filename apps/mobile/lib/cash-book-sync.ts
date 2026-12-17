import type { SessionSnapshot } from "./auth";
import { cashRecord, type CashRecord } from "./cash-book-model";
import { cashCursor, nextCash, receiveCash, rejectCash } from "./cash-book-store";
import { transactionUUID } from "./transaction-model";
import { TransactionAccessError } from "./transaction-store";

type Request = (suffix: string, body?: unknown) => Promise<unknown>;

// The transaction sync runner owns session binding, network timeouts, and
// serialization. Always read the cash endpoint before sending any local data.
export async function exchangeCash(session: SessionSnapshot, vault: string, request: Request) {
  async function pull() {
    let cursor = await cashCursor(session, vault);
    for (;;) {
      const page = (await request("?after=" + cursor)) as {
        records: unknown[];
        has_more: boolean;
        permissions: string[];
        can_access_transactions: boolean;
        stock_tallies?: string[];
      };
      if (!page?.can_access_transactions) throw new TransactionAccessError();
      if (
        page.can_access_transactions !== true ||
        !Array.isArray(page.records) ||
        page.records.length > 250 ||
        typeof page.has_more !== "boolean" ||
        (page.has_more && !page.records.length) ||
        !Array.isArray(page.permissions) ||
        !page.permissions.every((p) => typeof p === "string")
      )
        throw new Error("Invalid cash book page");
      const records: CashRecord[] = [];
      const ids = new Set<string>();
      for (const raw of page.records) {
        const record = cashRecord(raw);
        const key = record.kind + ":" + record.id;
        if (record.revision <= cursor || ids.has(key)) throw new Error("Invalid cash book cursor");
        ids.add(key);
        cursor = record.revision;
        records.push(record);
      }
      const stock = page.has_more ? undefined : page.stock_tallies;
      if (
        !page.has_more &&
        (!Array.isArray(stock) ||
          !stock.every(
            (key) =>
              typeof key === "string" &&
              (key.startsWith("private:") || key.startsWith("shared:")) &&
              transactionUUID.test(key.slice(key.indexOf(":") + 1)),
          ))
      )
        throw new Error("Invalid cash book stock exclusions");
      await receiveCash(session, vault, records, true, stock);
      if (!page.has_more) return page.permissions;
    }
  }
  let permissions = await pull();
  const skip = new Set<string>();
  for (let count = 0; count < 100; count++) {
    const record = await nextCash(session, vault, skip);
    if (!record) return;
    if (record === "blocked") continue;
    const { kind, id, revision, ...fields } = record;
    if (!permissions.includes(revision ? "entry.amend" : "entry.create")) {
      await rejectCash(session, vault, record, false);
      continue;
    }
    try {
      const saved = cashRecord(
        await request("/" + kind + "/" + id, { ...fields, base_revision: revision }),
      );
      if (
        saved.revision <= revision ||
        JSON.stringify({ ...record, revision: saved.revision }) !== JSON.stringify(saved)
      )
        throw new Error("Invalid cash book acknowledgment");
      await receiveCash(session, vault, [saved], false);
    } catch (error) {
      const { status, code } = error as { status?: number; code?: string };
      if (status === 404 && code === "tally_missing" && kind !== "day") {
        skip.add(kind + ":" + id);
        continue;
      }
      if (
        !status ||
        ![400, 403, 409, 413, 422].includes(status) ||
        code === "transaction_forbidden"
      )
        throw error;
      await rejectCash(session, vault, record, status === 409);
      if (status === 409 || status === 403) permissions = await pull();
    }
  }
}
