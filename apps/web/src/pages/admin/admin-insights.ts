import { useQuery } from "@tanstack/react-query";
import { fetchAdmin, useAdminToken } from "./api";
import { networkReport, type NetworkReport } from "./network-model";
import { revenueModel, type RevenueDays } from "./revenue-model";

export function revenueQuery(token: string, days: RevenueDays) {
  return {
    queryKey: ["admin", "revenue", token, days] as const,
    enabled: !!token,
    queryFn: async ({ signal }: { signal: AbortSignal }) =>
      revenueModel(
        await fetchAdmin<unknown>("/v1/admin/pro/revenue?days=" + days, token, { signal }),
        days,
      ),
  };
}
export function networksQuery(token: string) {
  return {
    queryKey: ["admin", "big-networks", token] as const,
    enabled: !!token,
    queryFn: async ({ signal }: { signal: AbortSignal }) =>
      networkReport(await fetchAdmin<NetworkReport>("/v1/admin/big-networks", token, { signal })),
  };
}

export function useRevenue(days: RevenueDays) {
  return useQuery(revenueQuery(useAdminToken(), days));
}
export function useBigNetworks() {
  return useQuery(networksQuery(useAdminToken()));
}

const formatNumber = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
export function afn(minor: number) {
  return formatNumber.format(minor / 100) + " AFN";
}
export function quantity(value: number, label: string) {
  return value.toLocaleString("en-US") + " " + label + (value === 1 ? "" : "s");
}
