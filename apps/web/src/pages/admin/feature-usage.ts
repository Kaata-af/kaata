import { useQuery } from "@tanstack/react-query";
import { BACKEND_URL } from "../../env";
import { AuthError, useAdminToken } from "./api";

export type FeatureUsageWindow = 7 | 30;

export type FeatureUsage = {
  generated_at: string;
  timezone: "Asia/Kabul";
  window_days: FeatureUsageWindow;
  period_start: string;
  eligible_accounts: number;
  friends: {
    accounts: number;
    connections: number;
    pending_requests: number;
    new_connections: number;
  };
  shared_tallies: {
    accounts: number;
    tallies: number;
    pending_invites: number;
    recording_accounts: number;
    entries: number;
  };
  shared_kaatas: { accounts: number; kaatas: number; pending_invites: number };
  tally_notes: { accounts: number; notes: number; kaatas: number };
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function counts(value: unknown, fields: string[]): boolean {
  return (
    record(value) &&
    fields.every((field) => {
      const count = value[field];
      return typeof count === "number" && Number.isSafeInteger(count) && count >= 0;
    })
  );
}

function timestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

export function parseFeatureUsage(value: unknown, days?: FeatureUsageWindow): FeatureUsage {
  if (
    !record(value) ||
    !timestamp(value.generated_at) ||
    !timestamp(value.period_start) ||
    Date.parse(value.period_start) > Date.parse(value.generated_at) ||
    value.timezone !== "Asia/Kabul" ||
    (value.window_days !== 7 && value.window_days !== 30) ||
    (days !== undefined && value.window_days !== days) ||
    !counts(value, ["eligible_accounts"]) ||
    !counts(value.friends, ["accounts", "connections", "pending_requests", "new_connections"]) ||
    !counts(value.shared_tallies, [
      "accounts",
      "tallies",
      "pending_invites",
      "recording_accounts",
      "entries",
    ]) ||
    !counts(value.shared_kaatas, ["accounts", "kaatas", "pending_invites"]) ||
    !counts(value.tally_notes, ["accounts", "notes", "kaatas"])
  ) {
    throw new Error("Feature usage report was incomplete.");
  }
  return value as FeatureUsage;
}

export async function fetchFeatureUsage(
  token: string,
  days: FeatureUsageWindow,
  signal?: AbortSignal,
): Promise<FeatureUsage | null> {
  const response = await fetch(`${BACKEND_URL}/v1/admin/feature-usage?days=${days}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
  if (response.status === 401) throw new AuthError();
  if (response.status === 404 || response.status === 501) return null;
  if (!response.ok) throw new Error(`Server error (${response.status}).`);
  return parseFeatureUsage(await response.json(), days);
}

export function useFeatureUsage(days: FeatureUsageWindow) {
  const token = useAdminToken();
  return useQuery({
    queryKey: ["admin", "feature-usage", days, token],
    queryFn: ({ signal }) => fetchFeatureUsage(token, days, signal),
    enabled: !!token,
  });
}
