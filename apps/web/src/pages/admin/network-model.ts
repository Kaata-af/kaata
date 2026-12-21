import { ADMIN_PRO_UUID, adminProTimestamp } from "./admin-pro-request";

type Limits = {
  members: number;
  joins: number;
  days: number;
  kaatas: number;
  collaborators: number;
};
type Activity = { joins: number; last_join_at: string | null };
type Book = { vault_id: string; name: string; members: number };
export type NetworkKaata = Book & Activity & { owner_id: string; owner_name: string };
export type NetworkAccount = Activity & {
  account_id: string;
  name: string;
  kaatas: number;
  owned: number;
  collaborators: number;
  largest_kaatas: Book[];
};
export type NetworkReport = {
  generated_at: string;
  thresholds: Limits;
  kaatas: NetworkKaata[];
  accounts: NetworkAccount[];
};

function id(value: unknown) {
  return typeof value === "string" && ADMIN_PRO_UUID.test(value);
}
function count(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}
function book(row: Book) {
  return !!row && id(row.vault_id) && typeof row.name === "string" && count(row.members);
}
function activity(row: Activity) {
  return (
    count(row.joins) &&
    (row.last_join_at === null ? row.joins === 0 : adminProTimestamp(row.last_join_at))
  );
}

// The server supplies the watchlist criteria. Use those same values for the
// explanations so a threshold change doesn't require deploying the UI first.
export function networkReport(data: NetworkReport) {
  const limits = data?.thresholds;
  const invalid = new Error("The network report was incomplete.");
  if (
    !limits ||
    !adminProTimestamp(data.generated_at) ||
    !Array.isArray(data.kaatas) ||
    !Array.isArray(data.accounts) ||
    ![limits.members, limits.joins, limits.days, limits.kaatas, limits.collaborators].every(
      (value) => count(value) && value > 0,
    )
  )
    throw invalid;
  const seenBooks = new Set<string>();
  for (const row of data.kaatas) {
    if (
      !book(row) ||
      !activity(row) ||
      !id(row.owner_id) ||
      typeof row.owner_name !== "string" ||
      row.joins > row.members ||
      seenBooks.has(row.vault_id) ||
      (row.members < limits.members && row.joins < limits.joins)
    )
      throw invalid;
    seenBooks.add(row.vault_id);
  }
  const seenAccounts = new Set<string>();
  for (const row of data.accounts) {
    if (
      !row ||
      !id(row.account_id) ||
      typeof row.name !== "string" ||
      !activity(row) ||
      ![row.kaatas, row.owned, row.collaborators].every(count) ||
      row.owned > row.kaatas ||
      row.joins > row.kaatas ||
      seenAccounts.has(row.account_id) ||
      !Array.isArray(row.largest_kaatas) ||
      !row.largest_kaatas.every(book) ||
      (row.kaatas < limits.kaatas && (row.owned < 2 || row.collaborators < limits.collaborators))
    )
      throw invalid;
    seenAccounts.add(row.account_id);
  }
  return data;
}

export function networkSummary(report: NetworkReport) {
  let largest = 0;
  let growing = 0;
  for (const kaata of report.kaatas) {
    largest = Math.max(largest, kaata.members);
    if (kaata.joins >= report.thresholds.joins) growing++;
  }
  return { largest, growing, books: report.kaatas.length, accounts: report.accounts.length };
}

export type NetworkSort = "size" | "joins" | "latest" | "collaborators";
export type NetworkRow = NetworkKaata | NetworkAccount;
function normalized(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[كي]/g, (char) => (char === "ك" ? "ک" : "ی"));
}
export function findNetworks(rows: NetworkRow[], query: string, sort: NetworkSort) {
  const search = normalized(query);
  function order(row: NetworkRow) {
    if (sort === "latest") return row.last_join_at ? Date.parse(row.last_join_at) : 0;
    if (sort === "joins") return row.joins;
    if (sort === "collaborators" && "collaborators" in row) return row.collaborators;
    return "members" in row ? row.members : row.kaatas;
  }
  return rows
    .filter((row) => {
      if (!search) return true;
      const fields =
        "vault_id" in row
          ? [row.name, row.owner_name, row.vault_id, row.owner_id]
          : [
              row.name,
              row.account_id,
              ...row.largest_kaatas.flatMap((book) => [book.name, book.vault_id]),
            ];
      return fields.some((s) => normalized(s).includes(search));
    })
    .sort((a, b) => order(b) - order(a) || b.joins - a.joins || a.name.localeCompare(b.name));
}
