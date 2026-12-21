import { randomUUID } from "expo-crypto";
import { getBackendUrl } from "./api";
import { applyForCurrentSession, type SessionSnapshot } from "./auth";
import { creditWarning } from "./credit-limits";
import { getEnabledCurrencies } from "./currency";
import { entryCurrencyMatchesSql } from "./currency-scope";
import { currencyRequestHeaders } from "./currency-sync";
import {
  getActiveVaultIdSyncMaybe,
  getAppMetaInTx,
  getDb,
  getInstallIdSync,
  isLimitedVault,
  setAppMetaInTx,
} from "./db-tx";
import { signEvent } from "./event-sig";
import { hawalaPayloads, hawalaRecord, type HawalaInput, type HawalaRecord } from "./hawala-model";
import { deserializeHLC, serializeHLC, tickLocal } from "./hlc";
import { getDeviceSigner } from "./mesh/device-key";
import { fromMinorUnits } from "./money";
import { beginTransactionCheck, setTransactionAccess } from "./transaction-access";
import { transactionUUID } from "./transaction-model";
import { withBookStore } from "./transaction-store";
import { readTransferAccounts } from "./transfers";

export class HawalaError extends Error {
  constructor(
    readonly code: "access" | "changed" | "credit" | "duplicate" | "invalid" | "storage",
  ) {
    super(code);
  }
}

function refused(reason?: string): never {
  switch (reason) {
    case "hawala_number_taken":
      throw new HawalaError("duplicate");
    case "invalid_hawala":
      throw new HawalaError("invalid");
    case "credit_limit_exceeded":
      throw new HawalaError("credit");
    case "insufficient_role":
    case "transaction_forbidden":
      throw new HawalaError("access");
    default:
      throw new HawalaError("changed");
  }
}

async function request(session: SessionSnapshot, vault: string, path: string, body?: string) {
  if (!session.jwt || !session.accountId || !transactionUUID.test(vault))
    throw new HawalaError("access");
  const url = (await getBackendUrl()) + path;
  const headers = body ? await currencyRequestHeaders(await getDb(), vault) : {};
  const guard = () =>
    applyForCurrentSession(session, async () => {
      if (isLimitedVault(vault) || (body && vault !== getActiveVaultIdSyncMaybe()))
        throw new HawalaError("access");
    });
  await guard();
  const controller = new AbortController();
  const accessCheck = body ? null : beginTransactionCheck();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const response = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: {
        ...headers,
        Authorization: "Bearer " + session.jwt,
        "Cache-Control": "no-store",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body,
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    await guard();
    if (response.status === 401 || response.status === 403) {
      // The GET checks the same transaction grant used by the cash book.
      // A denied POST may only mean the member lost write permission.
      if (accessCheck !== null)
        await applyForCurrentSession(session, async () =>
          setTransactionAccess(session, vault, accessCheck, false, false),
        );
      throw new HawalaError("access");
    }
    if (!response.ok && [400, 409, 422].includes(response.status)) refused(data?.error_code);
    if (!response.ok || !data) throw new HawalaError("storage");
    return data;
  } finally {
    clearTimeout(timer);
  }
}

// Never advance a sync cursor from the POST response. Another device could
// have recorded a different hawala between the last page and our submission.
export async function listHawalas(
  session: SessionSnapshot,
  vault: string,
  after = 0,
): Promise<HawalaRecord[]> {
  const records: HawalaRecord[] = [];
  const ids = new Set<string>();
  let cursor = after;
  if (!Number.isSafeInteger(cursor) || cursor < 0) throw new HawalaError("invalid");
  for (;;) {
    const page = await request(session, vault, "/v1/vaults/" + vault + "/hawalas?after=" + cursor);
    if (
      !Array.isArray(page.records) ||
      page.records.length > 250 ||
      typeof page.has_more !== "boolean" ||
      (page.has_more && page.records.length === 0)
    )
      throw new HawalaError("storage");
    for (const raw of page.records) {
      const record = hawalaRecord(raw);
      if (record.revision <= cursor || ids.has(record.id)) throw new HawalaError("storage");
      cursor = record.revision;
      ids.add(record.id);
      records.push(record);
    }
    if (!page.has_more) return records;
  }
}

export type HawalaAccount = Awaited<ReturnType<typeof readTransferAccounts>>["accounts"][number];
export type HawalaReview = Awaited<ReturnType<typeof reviewHawala>>;

export async function reviewHawala(session: SessionSnapshot, vault: string, input: HawalaInput) {
  const accounts =
    input.sender.relationship_id || input.recipient.relationship_id
      ? (await readTransferAccounts(session, vault)).accounts
      : [];
  const parties = [];
  let warning = false;
  for (const side of ["sender", "recipient"] as const) {
    const id = input[side].relationship_id;
    if (!id) continue;
    const account = accounts.find((a) => a.relationshipId === id);
    if (!account || account.name.trim() !== input[side].name) throw new HawalaError("changed");
    const balance = account.balances[input.currency] ?? 0;
    parties.push({ side, name: account.name, phone: account.phone, balance });
    const amount = fromMinorUnits(input.amount_minor);
    const type = side === "sender" ? "debt" : "payment";
    if (await creditWarning(account.id, type, amount, vault, input.currency)) warning = true;
  }
  return { input, parties, warning };
}

/** Reserve only clocks locally. The server admits the journal row and all
 * linked entries together. A normal pull then projects the signed entries.
 * Hold onto this exact serialized request across a lost response. */
export async function prepareHawala(session: SessionSnapshot, vault: string, review: HawalaReview) {
  const { input } = review;
  const fresh = await reviewHawala(session, vault, input);
  if (
    JSON.stringify(review.parties) !== JSON.stringify(fresh.parties) ||
    (fresh.warning && !review.warning)
  )
    throw new HawalaError("changed");
  // A key repair needs SecureStore and its own SQLite writes. Take one
  // signer before opening the transaction and use it for both account legs.
  const signer = fresh.parties.length ? await getDeviceSigner({ interactive: true }) : null;
  return withBookStore(session, vault, "write", async (db, access) => {
    if (!session.jwt || !session.accountId || !access.canAccessTransactions || !access.canCreate)
      throw new HawalaError("access");
    if (!(await getEnabledCurrencies(vault)).includes(input.currency))
      throw new HawalaError("changed");
    const device = getInstallIdSync();
    let recorded = Date.now();
    for (const { relationship_id: id } of [input.sender, input.recipient]) {
      if (!id) continue;
      const row = await db.getFirstAsync<{ floor: number | null }>(
        `SELECT MAX(ms) AS floor FROM (
          SELECT linked_at AS ms FROM tab_links WHERE vault_id=? AND relationship_id=?
          UNION ALL SELECT settled_at_ms FROM settlements s WHERE s.vault_id=? AND s.relationship_id=?
            AND ${entryCurrencyMatchesSql("s", input.currency)}
        )`,
        vault,
        id,
        vault,
        id,
      );
      recorded = Math.max(recorded, (row?.floor ?? 0) + 1);
    }
    const last = await getAppMetaInTx(db, "hlc_last");
    let hlc = last ? deserializeHLC(last) : null;
    const events = [];
    for (const payload of hawalaPayloads(input, randomUUID, recorded)) {
      if (!signer) throw new HawalaError("changed");
      hlc = tickLocal(hlc, recorded, device);
      const event = {
        event_id: randomUUID(),
        event_type: "entry_created",
        actor_account_id: session.accountId,
        target_id: payload.entry_id,
        relationship_id: payload.relationship_id,
        hlc,
        payload,
      };
      const signature = await signEvent(
        { ...event, vault_id: vault, device_id: device, payload_schema: 1 },
        signer.sign,
      );
      events.push({
        ...event,
        schema_version: 1,
        hlc: { physical_ms: hlc.pms, logical: hlc.l, device_id: device },
        event_sig_b64: signature,
        signer_device_pubkey: signer.pubkey_b64,
      });
    }
    if (events.length && hlc) await setAppMetaInTx(db, "hlc_last", serializeHLC(hlc));
    const body = JSON.stringify({ vault_id: vault, device_id: device, hawala: input, events });
    return { session, vault, body, input, ids: events.map((e) => e.event_id) };
  });
}

export async function submitHawala(pending: Awaited<ReturnType<typeof prepareHawala>>) {
  const { session, vault, body, input, ids } = pending;
  const result = await request(session, vault, "/v1/sync/hawala", body);
  if (result.rejected?.length) refused(result.rejected[0].reason);
  const accepted = new Set([
    ...(result.accepted ?? []).map((event: { event_id: string }) => event.event_id),
    ...(result.duplicates ?? []),
  ]);
  const record = hawalaRecord(result.hawala);
  if (
    ids.some((id) => !accepted.has(id)) ||
    JSON.stringify(record) !== JSON.stringify(hawalaRecord({ ...input, revision: record.revision }))
  )
    throw new HawalaError("storage");
  return record;
}
