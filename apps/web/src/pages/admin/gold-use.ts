import { useQuery } from "@tanstack/react-query";
import { ADMIN_PRO_UUID } from "./admin-pro-request";
import { fetchAdmin, useAdminToken } from "./api";

// How much somebody used Gold in the last 30 days, so that the people who enjoy
// it get a reminder and the others are left alone. Counts only; the server says
// what counts in internal/admin/gold_use.go.
export type GoldUse = {
  account_id: string;
  days: number;
  inventory_days: number;
  photos: number;
  voice_notes: number;
  pdfs: number;
};
/** Everybody who used Gold. Whoever is missing did not. */
export type GoldUseIndex = Map<string, GoldUse>;
export type GoldUseLevel = "a lot" | "a little" | "not at all";

export function parseGoldUse(data: { accounts: GoldUse[] }): GoldUseIndex {
  const index: GoldUseIndex = new Map();
  const invalid = new Error("Invalid Gold use report.");
  if (!Array.isArray(data?.accounts)) throw invalid;
  for (const use of data.accounts) {
    if (
      !use ||
      !ADMIN_PRO_UUID.test(use.account_id) ||
      ![use.days, use.inventory_days, use.photos, use.voice_notes, use.pdfs].every(
        (n) => Number.isSafeInteger(n) && n >= 0,
      )
    )
      throw invalid;
    index.set(use.account_id, use);
  }
  return index;
}

// One request for the whole list. The customer's page reads the same answer.
export function goldUseQuery(token: string) {
  return {
    queryKey: ["admin", "gold-use", token] as const,
    queryFn: async ({ signal }: { signal: AbortSignal }) =>
      parseGoldUse(
        await fetchAdmin<{ accounts: GoldUse[] }>("/v1/admin/gold-use", token, { signal }),
      ),
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
  };
}
export function useGoldUse() {
  const token = useAdminToken();
  return useQuery({ ...goldUseQuery(token), enabled: !!token });
}

export function goldUseLevel(use?: GoldUse): GoldUseLevel {
  if (!use?.days) return "not at all";
  return use.days >= 8 ? "a lot" : "a little";
}

/** "a lot · Inventory on 14 days · 8 photos", without the parts that are zero. */
export function goldUseText(use?: GoldUse) {
  const some = (n: number, one: string) =>
    n > 0 && `${n.toLocaleString("en-US")}\u00a0${one}${n === 1 ? "" : "s"}`;
  return [
    goldUseLevel(use),
    ...(use
      ? [
          use.inventory_days > 0 && "Inventory on " + some(use.inventory_days, "day"),
          some(use.photos, "photo"),
          some(use.voice_notes, "voice note"),
          some(use.pdfs, "PDF"),
        ]
      : []),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The word for the customer list. Who never had Gold had nothing to use. */
export function goldUseMark(
  row: { id: string; expires: number },
  index: GoldUseIndex | undefined,
): GoldUseLevel | null {
  const use = index?.get(row.id);
  return index && (use || row.expires) ? goldUseLevel(use) : null;
}
