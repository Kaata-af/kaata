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
import {
  HAWALA_JOURNAL_VERSION,
  hawalaChangePayloads,
  hawalaDeltas,
  hawalaHistoryRecord,
  hawalaPayloads,
  hawalaRecord,
  hawalaSettings,
  hawalaSettlement,
  sameHawalaInput,
  type HawalaCalendar,
  type HawalaChange,
  type HawalaInput,
  type HawalaRecord,
  type HawalaSettings,
} from "./hawala-model";
import {
  hawalaChangeNote,
  hawalaDetails,
  hawalaNoteKey,
  openHawalaNote,
  postedHawalaNote,
  type HawalaLanguage,
  type HawalaNote,
  type HawalaNotes,
} from "./hawala-notes";
import { hawalaNumbering, type HawalaNumbering } from "./hawala-numbering";
import type { HawalaRow } from "./hawala-queue";
import { deserializeHLC, serializeHLC, tickLocal } from "./hlc";
import { getDeviceSigner } from "./mesh/device-key";
import { fromMinorUnits, toMinorUnits } from "./money";
import { beginTransactionCheck, setTransactionAccess } from "./transaction-access";
import { transactionUUID } from "./transaction-model";
import { withBookStore } from "./transaction-store";
import { readTransferAccounts } from "./transfers";

/** Someone who never wrote a hawala has no use for the journal. One that was
 * cash on both sides has no entry in anyone's account. */
export async function hasHawalas(vault: string): Promise<boolean> {
  const row = await (
    await getDb()
  ).getFirstAsync<{ found: number }>(
    `SELECT EXISTS (SELECT 1 FROM entries WHERE vault_id=? AND hawala_id IS NOT NULL)
       OR EXISTS (SELECT 1 FROM hawala_outbox WHERE vault_id=?)
       OR EXISTS (SELECT 1 FROM book_hawala_cash WHERE vault_id=?)
       OR EXISTS (SELECT 1 FROM hawala_journal WHERE vault_id=?) AS found`,
    vault,
    vault,
    vault,
    vault,
  );
  return !!row?.found;
}

export class HawalaError extends Error {
  constructor(
    readonly code:
      | "access"
      | "changed"
      | "credit"
      | "duplicate"
      | "invalid"
      | "storage"
      | "stale"
      | "upgrade"
      | "reasonRequired"
      | "noChanges"
      | "needsInternet"
      | "unsaved",
  ) {
    super(code);
  }
}

export function hawalaRefusal(reason?: string | null) {
  switch (reason) {
    case "hawala_number_taken":
      return new HawalaError("duplicate");
    case "hawala_conflict":
      return new HawalaError("stale");
    case "hawala_upgrade_required":
      return new HawalaError("upgrade");
    case "invalid_hawala":
      return new HawalaError("invalid");
    case "credit_limit_exceeded":
      return new HawalaError("credit");
    case "insufficient_role":
    case "transaction_forbidden":
      return new HawalaError("access");
    default:
      return new HawalaError("changed");
  }
}

/** The answer exactly as the server gave it. Work saved on this phone goes out
 * for any kaata, everything else only for the open one. */
export async function callHawalas(
  session: SessionSnapshot,
  vault: string,
  path: string,
  body?: string,
  method: "GET" | "POST" | "PUT" = body ? "POST" : "GET",
  open = !!body,
) {
  if (!session.jwt || !session.accountId || !transactionUUID.test(vault))
    throw new HawalaError("access");
  const url = (await getBackendUrl()) + path;
  const headers = method === "POST" ? await currencyRequestHeaders(await getDb(), vault) : {};
  const guard = () =>
    applyForCurrentSession(session, async () => {
      if (isLimitedVault(vault) || (open && vault !== getActiveVaultIdSyncMaybe()))
        throw new HawalaError("access");
    });
  await guard();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const response = await fetch(url, {
      method,
      headers: {
        ...headers,
        "X-Kaata-Hawala": HAWALA_JOURNAL_VERSION,
        Authorization: "Bearer " + session.jwt,
        "Cache-Control": "no-store",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body,
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    await guard();
    return { status: response.status, ok: response.ok, data };
  } finally {
    clearTimeout(timer);
  }
}

async function request(
  session: SessionSnapshot,
  vault: string,
  path: string,
  body?: string,
  method: "GET" | "POST" | "PUT" = body ? "POST" : "GET",
) {
  const accessCheck = body ? null : beginTransactionCheck();
  const { status, ok, data } = await callHawalas(session, vault, path, body, method);
  // A login page of a network can answer 403 too. Only our own code counts.
  if (status === 401 || (status === 403 && data?.error_code)) {
    // The GET checks the same transaction grant used by the cash book.
    // A denied POST may only mean the member lost write permission.
    if (accessCheck !== null)
      await applyForCurrentSession(session, async () =>
        setTransactionAccess(session, vault, accessCheck, false, false),
      );
    throw new HawalaError("access");
  }
  if (method === "PUT" && status === 409) throw new HawalaError("stale");
  if (!ok && [400, 409, 422, 426].includes(status)) throw hawalaRefusal(data?.error_code);
  if (!ok || !data) throw new HawalaError("storage");
  return data;
}

export async function readHawalaSettings(
  session: SessionSnapshot,
  vault: string,
  fallback: HawalaCalendar,
) {
  const result = await request(session, vault, "/v1/vaults/" + vault + "/hawala-settings");
  return hawalaSettings(result, fallback);
}

export async function saveHawalaSettings(
  session: SessionSnapshot,
  vault: string,
  draft: HawalaSettings,
) {
  const clean = hawalaSettings(draft, draft.calendar);
  const result = await request(
    session,
    vault,
    "/v1/vaults/" + vault + "/hawala-settings",
    JSON.stringify(clean),
    "PUT",
  );
  const saved = hawalaSettings(result, draft.calendar);
  if (
    saved.revision <= draft.revision ||
    (clean.amount_mode !== undefined && saved.amount_mode !== clean.amount_mode)
  )
    throw new HawalaError("storage");
  return saved;
}

/** Every note that was reworded after its hawala was saved. */
export type EditedNotes = { version: string; notes: [string, string][] };
function editedNotes(raw: unknown): EditedNotes | null {
  const list = raw as { version?: unknown; notes?: unknown } | null | undefined;
  // An older server doesn't send them, and neither does one with nothing new.
  if (!list) return null;
  const notes = Object.entries(list.notes ?? {});
  if (
    typeof list.version !== "string" ||
    !notes.every(([id, note]) => transactionUUID.test(id) && typeof note === "string" && !!note)
  )
    throw new HawalaError("storage");
  return { version: list.version, notes: notes as [string, string][] };
}

// Never advance the journal's cursor from a POST response. Another device could
// have recorded a different hawala between the last page and our submission.
// The rule is null when this version doesn't know it.
export async function hawalaPage(
  session: SessionSnapshot,
  vault: string,
  after: number,
  notes = "",
): Promise<{
  records: HawalaRecord[];
  more: boolean;
  numbering: HawalaNumbering | null;
  notes: EditedNotes | null;
}> {
  if (!Number.isSafeInteger(after) || after < 0) throw new HawalaError("invalid");
  const page = await request(
    session,
    vault,
    "/v1/vaults/" + vault + "/hawalas?after=" + after + "&notes=" + encodeURIComponent(notes),
  );
  if (
    !Array.isArray(page.records) ||
    page.records.length > 250 ||
    typeof page.has_more !== "boolean" ||
    (page.has_more && page.records.length === 0)
  )
    throw new HawalaError("storage");
  const records = page.records.map(hawalaRecord);
  for (const record of records) {
    if (record.revision <= after) throw new HawalaError("storage");
    after = record.revision;
  }
  return {
    records,
    more: page.has_more,
    numbering: hawalaNumbering(page.numbering),
    notes: editedNotes(page.notes),
  };
}

export async function hawalaHistory(session: SessionSnapshot, vault: string, id: string) {
  if (!transactionUUID.test(id)) throw new HawalaError("invalid");
  const page = await request(session, vault, "/v1/vaults/" + vault + "/hawalas/" + id + "/history");
  if (!Array.isArray(page.records) || !page.records.length) throw new HawalaError("storage");
  const history = [];
  for (const raw of page.records) {
    const row = hawalaHistoryRecord(raw);
    const last = history.at(-1);
    if (
      row.id !== id ||
      (last
        ? last.cancelled || last.revision >= row.revision || row.action === "create"
        : row.action !== "create")
    )
      throw new HawalaError("storage");
    history.push(row);
  }
  return history;
}

/** What each customer reads: their own bill language, else the kaata's, else Dari. */
export async function hawalaNoteLanguages(vault: string, relationships: string[]) {
  const rows = await (
    await getDb()
  ).getAllAsync<{ id: string; own: string | null; usual: string | null }>(
    `SELECT r.id,
      (SELECT value FROM vault_settings WHERE vault_id=r.vault_id
        AND key='bill_language:'||r.user_b_id) AS own,
      (SELECT value FROM vault_settings WHERE vault_id=r.vault_id AND key='bill_language') AS usual
     FROM relationships r WHERE r.vault_id=? AND r.id IN (SELECT value FROM json_each(?))`,
    vault,
    JSON.stringify(relationships),
  );
  const known = (value: string | null) => value === "en" || value === "fa" || value === "ps";
  const languages = new Map(
    rows.map(({ id, own, usual }) => [id, (known(own) ? own : usual) as HawalaLanguage]),
  );
  return (id: string): HawalaLanguage => {
    const language = languages.get(id) ?? null;
    return known(language) ? language! : "fa";
  };
}

type Change = { relationship_id: string; currency: string };
/** The first note of this hawala in each account. */
async function firstNotes(vault: string, id: string) {
  const rows = await (
    await getDb()
  ).getAllAsync<{ relationship_id: string; note: string | null }>(
    `SELECT relationship_id,note FROM entries WHERE vault_id=? AND hawala_id=? AND is_deleted=0
     ORDER BY COALESCE(json_extract(field_hlcs,'$.recorded_at_ms.pms'),created_at) DESC,id DESC`,
    vault,
    id,
  );
  return new Map(rows.map((row) => [row.relationship_id, row.note]));
}

/** What a new hawala says in each account. One that takes the place of another
 * keeps the words that were written there. */
async function noteDrafts(vault: string, changes: Change[], replaces?: HawalaRow) {
  if (!changes.length) return {};
  const language = await hawalaNoteLanguages(
    vault,
    changes.map((change) => change.relationship_id),
  );
  const old = replaces ? await firstNotes(vault, replaces.id) : null;
  const drafts: Record<string, HawalaNote> = {};
  for (const { relationship_id: id, currency } of changes) {
    const note = old?.get(id);
    drafts[hawalaNoteKey(id, currency)] =
      replaces && note
        ? openHawalaNote(
            {
              note,
              hawala_description: { ...hawalaDetails(replaces), number: replaces.number },
            },
            language(id),
          ).note
        : { language: language(id), follows: "all", words: "" };
  }
  return drafts;
}

async function changeNotes(
  vault: string,
  previous: HawalaRecord,
  next: HawalaInput | null,
  changes: Change[],
) {
  const language = await hawalaNoteLanguages(
    vault,
    changes.map((change) => change.relationship_id),
  );
  const first = await firstNotes(vault, previous.id);
  const details = { ...hawalaDetails(previous), number: previous.number };
  const notes: HawalaNotes = {};
  for (const change of changes) {
    const { relationship_id: id, currency } = change;
    const note = first.get(id);
    notes[hawalaNoteKey(id, currency)] = hawalaChangeNote(
      previous,
      next,
      change,
      language(id),
      note === undefined ? undefined : { note, hawala_description: details },
    );
  }
  return notes;
}

export type HawalaAccount = Awaited<ReturnType<typeof readTransferAccounts>>["accounts"][number];
export type HawalaReview = Awaited<ReturnType<typeof reviewHawala>>;
type Correction = { previous: HawalaRecord; change: HawalaChange };

/** With `replaces`, a hawala that never reached the server makes room for this
 * one, so its amounts don't count in the balances that are shown. */
export async function reviewHawala(
  session: SessionSnapshot,
  vault: string,
  input: HawalaInput,
  correction?: Correction,
  replaces?: HawalaRow,
) {
  const cancellation = correction?.change.action === "cancel";
  if (correction) {
    const { previous, change } = correction;
    if (
      previous.cancelled ||
      previous.revision !== change.expected_revision ||
      previous.id !== input.id
    )
      throw new HawalaError("stale");
    if (!transactionUUID.test(change.id)) throw new HawalaError("invalid");
    if (
      !change.reason.trim() ||
      Array.from(change.reason).length > 240 ||
      /[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069]/u.test(change.reason)
    )
      throw new HawalaError("reasonRequired");
    const same = sameHawalaInput(previous, input);
    if (cancellation && !same) throw new HawalaError("invalid");
    if (!cancellation && same) throw new HawalaError("noChanges");
  }
  const changes = hawalaDeltas(correction?.previous ?? null, cancellation ? null : input);
  const accounts =
    input.sender.relationship_id || input.recipient.relationship_id || changes.length
      ? (await readTransferAccounts(session, vault)).accounts
      : [];
  if (replaces && replaces.unsent?.status !== "refused" && !replaces.unsent?.deferred)
    for (const { relationship_id, currency, amount_minor } of hawalaDeltas(null, replaces)) {
      const account = accounts.find((a) => a.relationshipId === relationship_id);
      if (!account) continue;
      const balance = toMinorUnits(account.balances[currency] ?? 0) - amount_minor;
      account.balances = { ...account.balances, [currency]: fromMinorUnits(balance) };
    }
  const parties = [];
  for (const side of ["sender", "recipient"] as const) {
    const id = input[side].relationship_id;
    if (!id || cancellation) continue;
    const account = accounts.find((a) => a.relationshipId === id);
    if (!account || account.name.trim() !== input[side].name) throw new HawalaError("changed");
    const balance =
      hawalaSettlement(input[side]) === "ledger" ? (account.balances[input.currency] ?? 0) : null;
    parties.push({ side, name: account.name, phone: account.phone, balance });
  }
  let warning = false;
  const deltas = [];
  for (const delta of changes) {
    if (Math.abs(delta.amount_minor) > 999_999_999_999) throw new HawalaError("invalid");
    const account = accounts.find((a) => a.relationshipId === delta.relationship_id);
    if (!account) throw new HawalaError("changed");
    const balance = account.balances[delta.currency] ?? 0;
    deltas.push({ ...delta, name: account.name, balance });
    const amount = fromMinorUnits(Math.abs(delta.amount_minor));
    const type = delta.amount_minor > 0 ? "debt" : "payment";
    if (await creditWarning(account.id, type, amount, vault, delta.currency)) warning = true;
  }
  return {
    input,
    parties,
    warning,
    deltas,
    correction,
    replaces,
    // Written by the person for a new hawala, and by Kaata for a correction.
    drafts: correction ? {} : await noteDrafts(vault, changes, replaces),
    notes: correction
      ? await changeNotes(vault, correction.previous, cancellation ? null : input, changes)
      : ({} as HawalaNotes),
  };
}

/** Reserve only clocks locally. The server admits the journal row and all
 * linked entries together. A normal pull then projects the signed entries.
 * Hold onto this exact serialized request across a lost response. */
export async function prepareHawala(session: SessionSnapshot, vault: string, review: HawalaReview) {
  const { input, correction } = review;
  const fresh = await reviewHawala(session, vault, input, correction);
  if (
    JSON.stringify(review.parties) !== JSON.stringify(fresh.parties) ||
    JSON.stringify(review.deltas) !== JSON.stringify(fresh.deltas) ||
    (fresh.warning && !review.warning)
  )
    throw new HawalaError("changed");
  // A key repair needs SecureStore and its own SQLite writes. Take one
  // signer before opening the transaction and use it for every affected account.
  const signer = fresh.deltas.length ? await getDeviceSigner({ interactive: true }) : null;
  return withBookStore(session, vault, "write", async (db, access) => {
    const change = correction?.change;
    if (
      !session.jwt ||
      !session.accountId ||
      !access.canAccessTransactions ||
      !access.canCreate ||
      (change?.action === "edit" && !access.canEdit) ||
      (change?.action === "cancel" && !access.canDelete)
    )
      throw new HawalaError("access");
    if (
      change?.action !== "cancel" &&
      !(await getEnabledCurrencies(vault)).includes(input.currency)
    )
      throw new HawalaError("changed");
    const device = getInstallIdSync();
    let recorded = Date.now();
    for (const { relationship_id: id, currency } of fresh.deltas) {
      const row = await db.getFirstAsync<{ floor: number | null }>(
        `SELECT MAX(ms) AS floor FROM (
          SELECT linked_at AS ms FROM tab_links WHERE vault_id=? AND relationship_id=?
          UNION ALL SELECT settled_at_ms FROM settlements s WHERE s.vault_id=? AND s.relationship_id=?
            AND ${entryCurrencyMatchesSql("s", currency)}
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
    const payloads = correction
      ? hawalaChangePayloads(correction.previous, input, correction.change, randomUUID, recorded)
      : hawalaPayloads(input, randomUUID, recorded);
    for (const posting of payloads) {
      if (!signer) throw new HawalaError("changed");
      const payload = { ...posting, note: postedHawalaNote(review.notes, posting) };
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
    const body = JSON.stringify({
      vault_id: vault,
      device_id: device,
      hawala: input,
      events,
      change,
    });
    return { session, vault, body, input, change, ids: events.map((e) => e.event_id) };
  });
}

export async function submitHawala(pending: Awaited<ReturnType<typeof prepareHawala>>) {
  const { session, vault, body, input, ids, change } = pending;
  const result = await request(
    session,
    vault,
    change ? "/v1/sync/hawala-change" : "/v1/sync/hawala",
    body,
  );
  if (result.rejected?.length) throw hawalaRefusal(result.rejected[0].reason);
  return confirmedHawala(result, input, ids, change);
}

/** Take an answer as saved only if it names every entry and the same hawala. */
export function confirmedHawala(
  result: any,
  input: HawalaInput,
  ids: string[],
  change?: HawalaChange,
) {
  const accepted = new Set([
    ...(result.accepted ?? []).map((event: { event_id: string }) => event.event_id),
    ...(result.duplicates ?? []),
  ]);
  const record = hawalaRecord(result.hawala);
  if (
    ids.some((id) => !accepted.has(id)) ||
    record.revision <= (change?.expected_revision ?? 0) ||
    !!record.cancelled !== (change?.action === "cancel") ||
    !sameHawalaInput(record, input)
  )
    throw new HawalaError("storage");
  return record;
}
