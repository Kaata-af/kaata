import { BACKEND_URL } from "../env";
import type { Lang } from "./language";
import { parseSharedLedger, type MultiCurrencyBill, type SharedEntry } from "./shared-ledger";
import {
  getWebSession,
  isSameWebSession,
  WebApiError,
  webRequest,
  type WebSession,
} from "./web-auth";
import { sameBillSettings, webBillSettings, type WebBillSettings } from "./web-bill-settings";
import { getWebLedger, onlyUnusedInvitations, type WebLedger, type WebPerson } from "./web-ledger";
import { billHawalaDescription } from "./web-hawala-notes";
import { webAmountMinor } from "./web-ledger-protocol";
import { fetchTallyMedia, type MediaItem } from "./web-tally-media";

export class WebBillError extends Error {
  constructor(public code: "unavailable" | "invalid" | "stale" | "publish_failed") {
    super(code);
  }
}

export function canPreviewWebBill(person: WebPerson): boolean {
  return (
    (person.read_only_reason !== "shared_tab" && person.shared == null) ||
    onlyUnusedInvitations(person)
  );
}

function majorUnits(minor: bigint): number {
  const exactMinor = Number(minor);
  const amount = exactMinor / 100;
  if (
    !Number.isSafeInteger(exactMinor) ||
    Math.round(amount * 100) !== exactMinor ||
    webAmountMinor(String(Math.abs(amount))) !== Math.abs(exactMinor)
  )
    throw new WebBillError("invalid");
  return amount;
}

function billRows(ledger: WebLedger, personID: string) {
  const person = ledger.people.find((row) => row.relationship_id === personID);
  if (!person || !canPreviewWebBill(person)) throw new WebBillError("unavailable");
  const entries = (
    onlyUnusedInvitations(person) ? (ledger.shared_private_entries ?? []) : ledger.entries
  )
    .filter(
      (entry) =>
        entry.relationship_id === personID && !entry.is_deleted && entry.disputed_at == null,
    )
    .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));
  if (entries.length > 5000) throw new WebBillError("invalid");
  return { person, entries };
}

export type BillMediaReview = {
  customerID: string;
  entryIDs: string[];
  files: Pick<MediaItem, "id" | "entry_id" | "scope" | "kind">[];
};

/** Read only attachment metadata for rows that the bill actually includes. */
export async function reviewBillMedia(
  session: WebSession,
  ledger: WebLedger,
  personID: string,
  signal: AbortSignal,
): Promise<BillMediaReview> {
  if (!ledger.bill_links_enabled || !isSameWebSession(getWebSession(), session))
    throw new WebBillError("unavailable");
  const { person, entries } = billRows(ledger, personID);
  const entryIDs = entries.map((entry) => entry.id);
  const rows = await fetchTallyMedia(
    { session, vaultID: ledger.vault_id, scope: "private", signal },
    entryIDs,
    true,
  );
  signal.throwIfAborted();
  // The index already orders each tally's photos by upload time.
  const files = [...rows.values()].flatMap((row) =>
    row.items.map(({ id, entry_id, scope, kind }) => ({ id, entry_id, scope, kind })),
  );
  if (new Set(files.map((file) => file.id)).size !== files.length)
    throw new WebBillError("invalid");
  return { customerID: person.user_id, entryIDs, files };
}

export function buildWebBill(
  ledger: WebLedger,
  personID: string,
  locale: Lang,
  generatedAt = Date.now(),
  includeEntryIDs = false,
  includeHawalaDetails = false,
): MultiCurrencyBill {
  const { person, entries } = billRows(ledger, personID);

  const currencies = new Map<
    string,
    { balance: bigint; entries: SharedEntry[]; boundaries: Set<number> }
  >();
  for (const entry of entries) {
    let section = currencies.get(entry.currency);
    if (!section) {
      section = { balance: 0n, entries: [], boundaries: new Set() };
      currencies.set(entry.currency, section);
    }
    let minor: bigint;
    try {
      minor = BigInt(webAmountMinor(entry.amount_afn));
    } catch {
      throw new WebBillError("invalid");
    }
    section.balance += entry.type === "debt" ? minor : -minor;
    const description = includeHawalaDetails ? billHawalaDescription(entry, locale) : null;
    section.entries.push({
      ...(includeEntryIDs ? { id: entry.id } : {}),
      currency: entry.currency,
      type: entry.type,
      amount: majorUnits(minor),
      note: entry.note,
      ...(description ? { description } : {}),
      date: entry.created_at,
      recorded_at_ms: entry.recorded_at_ms ?? entry.created_at,
    });
    if (entry.settled_at != null) section.boundaries.add(entry.settled_at);
  }

  const fallback = person.default_entry_currency ?? ledger.default_entry_currency;
  if (!currencies.size)
    currencies.set(fallback, { balance: 0n, entries: [], boundaries: new Set() });
  const codes = [...currencies.keys()].sort((a, b) =>
    a === fallback ? -1 : b === fallback ? 1 : a.localeCompare(b),
  );
  const bill: MultiCurrencyBill = {
    v: 2,
    shop: ledger.name,
    person: person.name,
    locale,
    calendar: locale === "en" ? "gregorian" : "jalali",
    generated_at: generatedAt,
    currencies: codes.map((code) => {
      const { balance, entries, boundaries } = currencies.get(code)!;
      const latest = person.settled_through?.[code] ?? null;
      if (latest != null) boundaries.add(latest);
      return {
        currency: code,
        currency_code: code,
        balance: majorUnits(balance),
        entries,
        settled_boundary_ms: latest,
        settled_chapters: boundaries.size,
        settled_boundaries: [...boundaries].sort((a, b) => a - b),
      };
    }),
  };
  if (!parseSharedLedger(bill)) throw new WebBillError("invalid");
  return bill;
}

function billURL(response: unknown): string {
  const { url, token, bill_version } = (response ?? {}) as Record<string, unknown>;
  if (
    bill_version !== 2 ||
    typeof url !== "string" ||
    typeof token !== "string" ||
    !/^[A-Za-z0-9_-]{16}$/.test(token)
  )
    throw new WebBillError("publish_failed");
  const parsed = new URL(url);
  const kaataHost = ["kaata.af", "www.kaata.af", "api.kaata.af", "bill.kaata.af"].includes(
    parsed.hostname,
  );
  const trustedOrigin =
    ((parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.origin === new URL(BACKEND_URL).origin) ||
    (parsed.protocol === "https:" && kaataHost && !parsed.port);
  if (
    !trustedOrigin ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.pathname !== `/v2/${token}`
  )
    throw new WebBillError("publish_failed");
  return parsed.href;
}

export async function createWebBillLink(
  session: WebSession,
  vaultID: string,
  personID: string,
  locale: Lang,
  reviewed: MultiCurrencyBill,
  signal: AbortSignal,
  expectedPhone?: string | null,
  expectedSettings?: WebBillSettings,
  media?: BillMediaReview,
): Promise<string> {
  function ensureCurrent() {
    signal.throwIfAborted();
    if (!isSameWebSession(getWebSession(), session)) throw new WebBillError("unavailable");
  }

  ensureCurrent();
  const url = `${BACKEND_URL.replace(/\/$/, "")}/v1/shared`;
  const options: RequestInit = {
    signal,
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
  };
  const capability = await fetch(`${url}/capabilities`, options);
  if (!capability.ok) throw new WebBillError("publish_failed");
  const supported = (await capability.json()) as {
    bill_versions?: unknown;
    bill_attachments?: boolean;
  } | null;
  if (!Array.isArray(supported?.bill_versions) || !supported.bill_versions.includes(2))
    throw new WebBillError("publish_failed");

  // Re-read the private ledger before publishing the exact rows the sender reviewed.
  ensureCurrent();
  const ledger = await getWebLedger(vaultID);
  ensureCurrent();
  if (ledger.vault_id !== vaultID || ledger.bill_links_enabled !== true)
    throw new WebBillError("unavailable");
  const recipient = ledger.people.find((person) => person.relationship_id === personID);
  if (expectedSettings && !sameBillSettings(expectedSettings, webBillSettings(ledger, recipient)))
    throw new WebBillError("stale");
  if (expectedPhone !== undefined && recipient?.phone_e164 !== expectedPhone) {
    throw new WebBillError("stale");
  }
  const includeHawalaDetails = reviewed.currencies.some((section) =>
    section.entries.some((entry) => !!entry.description),
  );
  const snapshot = buildWebBill(
    ledger,
    personID,
    locale,
    reviewed.generated_at,
    false,
    includeHawalaDetails,
  );
  const body = JSON.stringify(snapshot);
  if (body !== JSON.stringify(reviewed)) throw new WebBillError("stale");
  if (new TextEncoder().encode(body).length > 4 * 1024 * 1024) throw new WebBillError("invalid");

  if (media?.files.length) {
    if (supported.bill_attachments !== true) throw new WebBillError("publish_failed");
    const current = await reviewBillMedia(session, ledger, personID, signal);
    ensureCurrent();
    if (JSON.stringify(media) !== JSON.stringify(current)) throw new WebBillError("stale");
    // Only the authenticated endpoint receives the binding IDs. The server
    // takes immutable copies of exactly these files, without browser uploads.
    const bill = buildWebBill(
      ledger,
      personID,
      locale,
      reviewed.generated_at,
      true,
      includeHawalaDetails,
    );
    const attachments = current.files.map(({ id, entry_id, scope }) => ({ id, entry_id, scope }));
    const result = await webRequest<{ attachment_count?: number }>(`/v1/vaults/${vaultID}/shared`, {
      method: "POST",
      signal,
      body: JSON.stringify({ bill, customer_id: current.customerID, attachments }),
    }).catch((error) => {
      if (error instanceof WebApiError && error.status === 409) throw new WebBillError("stale");
      throw error;
    });
    ensureCurrent();
    if (result.attachment_count !== attachments.length) throw new WebBillError("publish_failed");
    return billURL(result);
  }

  const response = await fetch(url, {
    ...options,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  if (!response.ok) throw new WebBillError("publish_failed");
  const result = await response.json();
  ensureCurrent();
  return billURL(result);
}
