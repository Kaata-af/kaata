import { ADMIN_PRO_UUID, adminProTimestamp } from "./admin-pro-request";
import { fetchAdmin } from "./api";
import { fmtDateTimeParts, reportingDay } from "./dates";
import type { DirectoryAccount } from "./directory";
import { normalizeSearch as normalize, phoneDigits } from "./search";

type Summary = {
  account_id: string;
  paid_expires_at: string | null;
  grant_expires_at: string | null;
  open_invoices: number;
  outstanding_minor: number;
  next_due_on: string | null;
  last_payment_at: string | null;
  last_activity_at: string | null;
};
export type BillingIndex = Map<string, Summary>;
export type BillingAction = "payment" | "invoice" | "grant";
export type BillingFilter = "all" | "unpaid" | "overdue" | "active" | "complimentary";
export type BillingRow = ReturnType<typeof billingRow>;

export async function getBillingIndex(token: string, signal: AbortSignal) {
  const data = await fetchAdmin<{ accounts: Summary[] }>("/v1/admin/pro/billing-index", token, {
    signal,
    unavailable: [404],
  });
  return data === null ? null : parseBillingIndex(data);
}

export function parseBillingIndex(data: { accounts: Summary[] }): BillingIndex {
  const index: BillingIndex = new Map();
  const invalid = new Error("Invalid billing summary.");
  if (!Array.isArray(data.accounts)) throw invalid;
  for (const row of data.accounts) {
    if (
      !row ||
      typeof row.account_id !== "string" ||
      !ADMIN_PRO_UUID.test(row.account_id) ||
      index.has(row.account_id) ||
      ![row.paid_expires_at, row.grant_expires_at, row.last_payment_at, row.last_activity_at].every(
        (v) => v === null || adminProTimestamp(v),
      ) ||
      ![row.open_invoices, row.outstanding_minor].every((v) => Number.isSafeInteger(v) && v >= 0) ||
      row.outstanding_minor < row.open_invoices ||
      (row.open_invoices === 0 && (row.outstanding_minor !== 0 || row.next_due_on !== null)) ||
      (row.next_due_on !== null &&
        (typeof row.next_due_on !== "string" ||
          !/^\d{4}-\d\d-\d\d$/.test(row.next_due_on) ||
          fmtDateTimeParts(row.next_due_on).date === "—"))
    )
      throw invalid;
    index.set(row.account_id, row);
  }
  return index;
}

function compactNumber(value: string) {
  return value
    .normalize("NFKC")
    .replace(/[\s\p{Bidi_Control}\p{Dash_Punctuation}+.()\u200b\u2060]/gu, "");
}

function billingRow(
  user: DirectoryAccount,
  index: BillingIndex | null | undefined,
  now: number,
  today: string,
) {
  const summary = index?.get(user.account_id);
  const paid = Date.parse(summary?.paid_expires_at || "") > now;
  const grant = Date.parse(summary?.grant_expires_at || "") > now;
  const expires = Math.max(
    Date.parse(summary?.paid_expires_at || "") || 0,
    Date.parse(summary?.grant_expires_at || "") || 0,
  );
  const due = summary?.next_due_on;
  const fields = [
    user.ledger_name,
    user.name,
    user.shop_name,
    user.email,
    user.account_id,
    user.ledger_phone,
  ].map((value) => normalize(value ?? ""));
  return {
    id: user.account_id,
    name: user.ledger_name || user.name || user.shop_name || "Unnamed account",
    email: user.email,
    phone: user.ledger_phone,
    shop: user.shop_name,
    firstActiveOn: user.first_active_on,
    searchable: fields.filter(Boolean).join(" "),
    // Keep field boundaries so a name and shop cannot form one number.
    numericText: fields.map(compactNumber).join(" "),
    digits: phoneDigits(user.ledger_phone || ""),
    number: user.account_number,
    summary,
    paid,
    grant,
    active: paid || grant,
    expires,
    unpaid: !!summary?.open_invoices,
    overdue: !!due && due < today,
    last: Date.parse(summary?.last_activity_at || "") || 0,
    created: Date.parse(user.created_at) || 0,
  };
}

export function billingRows(
  users: DirectoryAccount[],
  index: BillingIndex | null | undefined,
  now: number,
) {
  const today = reportingDay(now);
  return users
    .filter((user) => !user.billing_unavailable && ADMIN_PRO_UUID.test(user.account_id))
    .map((user) => billingRow(user, index, now, today))
    .sort((a, b) => b.last - a.last || b.created - a.created || a.id.localeCompare(b.id));
}

export function filterRows(rows: BillingRow[], search: string, filter: BillingFilter) {
  const q = normalize(search);
  const compact = compactNumber(q);
  const digits = /^\d+$/.test(compact) ? compact : "";
  const phone = phoneDigits(digits);
  const matches = rows.filter(
    (row) =>
      (filter === "all" || (filter === "complimentary" ? row.grant : row[filter])) &&
      (!q ||
        (digits
          ? row.numericText.includes(digits) || row.digits.includes(phone) || row.number === digits
          : row.searchable.includes(q))),
  );
  if (filter === "unpaid" || filter === "overdue") {
    matches.sort((a, b) =>
      (a.summary?.next_due_on || "9999").localeCompare(b.summary?.next_due_on || "9999"),
    );
  }
  return matches;
}

export function billingAccount(hash: string) {
  const [section, query] = hash.replace(/^#\/?/, "").split("?");
  if (section !== "billing") return null;
  return new URLSearchParams(query).get("account");
}

export function billingURL(id: string) {
  return "#billing?account=" + encodeURIComponent(id);
}
