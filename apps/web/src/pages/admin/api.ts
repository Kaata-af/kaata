// Data layer for the admin dashboard. Types mirror the backend structs
// (apps/backend/internal/admin/service.go `Stats`, users.go `UsersResult`,
// outreach.go `OutreachResult`) and the /v1/admin/growth contract from the
// dashboard spec. Every endpoint shares the paste-once Bearer key; a 401
// anywhere throws AuthError, which the QueryCache in AdminApp catches to clear
// the stored key and re-show the prompt (the same "wrong key" UX the old
// single-file dashboard had). Reads are GETs through `fetchAdmin`; the
// Outreach section's writes (2026-09-29; outcome + exclude 2026-09-30) are
// JSON POSTs through `postAdmin`. An outcome's 409 is a
// StaleError ("stale outcome") or a ConflictError (any other reason, e.g.
// "contact stopped"): the write failures the page answers with a refetch,
// never a retry. Standard writes give up after 20 s (2026-09-30) with an error
// that says so; that is never retried either.

import { useQuery } from "@tanstack/react-query";
import { createContext, useContext } from "react";
import { BACKEND_URL } from "../../env";
import type { Lang } from "../../lib/language";
import { enoughDays } from "./day-projection";
import { withOutreachDefaults } from "./outreach-model";

// Key name is load-bearing: existing operator browsers already hold the admin
// key under this exact name — renaming would sign everyone out.
export const TOKEN_KEY = "kaata_admin_token";

export class AuthError extends Error {
  constructor() {
    super("Wrong admin key.");
    this.name = "AuthError";
  }
}

// ---- /v1/admin/stats ----

export type LocaleCount = { locale: string; count: number };
export type SeriesPoint = {
  t: string;
  installs: number;
  active: number;
  first_recognized_devices?: number;
};
export type LatestInstall = {
  install_id: string;
  name: string;
  platform: string;
  installed_at: string;
  first_seen_at: string;
  device_status?: "first_recognized" | "returning" | "unverified";
  existing_account?: boolean;
};

// Separate from installation/activity history. Installs without an identifier
// each contribute one device until an updated app checks in.
export type DeviceEstimate = {
  estimated_devices: number;
  identified_devices: number;
  identified_installs: number;
  unidentified_installs: number;
  total_installs: number;
};

export type AudienceEstimate = {
  estimated_users: number;
  signed_in_accounts: number;
  signed_out_recognized_devices: number;
  signed_out_unidentified_installs: number;
  repeat_signed_out_setups: number;
};

export type Stats = {
  installs_total: number;
  // Same population as the Users page, excluding operator/test records.
  // Optional during independent backend/frontend rollout; never use installs
  // as a fallback for a missing user total.
  users_total?: number;
  users_accounts?: number;
  users_anonymous?: number;
  audience_estimate?: AudienceEstimate;
  web_accounts_total?: number;
  web_active_7d?: number;
  // Optional while the dashboard and backend roll out independently.
  device_estimate?: DeviceEstimate;
  onboarded: number;
  with_entries: number;
  with_shares: number;
  active_7d: number;
  active_30d: number;
  ever_active: number;
  distinct_accounts: number;
  entries_sum: number;
  customers_sum: number;
  shares_sum: number;
  excluded_installs: number;
  dau: number;
  wau: number;
  mau: number;
  ret_d1_eligible: number;
  ret_d1_retained: number;
  ret_d7_eligible: number;
  ret_d7_retained: number;
  ret_d30_eligible: number;
  ret_d30_retained: number;
  languages: LocaleCount[];
  series: SeriesPoint[];
  bucket: string;
  points: number;
  // Older activity was stored as UTC dates without times and cannot be
  // accurately reassigned to Kabul days. Optional during backend rollout.
  activity_timezone_since?: string;
  // Exact start of hourly check-in coverage, separate from legacy daily tracking.
  hourly_tracking_since?: string;
  latest_installs?: LatestInstall[];
  // 6 = Saturday. Missing on older Monday-start backends during rollout.
  week_starts_on?: number;
  generated_at: string;
};

// A scoped read is not a complete dashboard. Keep its type and cache key
// separate even during rollout, when an older server may send every field.
export type ActivityStats = Pick<
  Stats,
  | "series"
  | "points"
  | "bucket"
  | "generated_at"
  | "activity_timezone_since"
  | "hourly_tracking_since"
  | "week_starts_on"
  | "dau"
  | "wau"
  | "mau"
>;

// ---- /v1/admin/day-comparison ----

export type DayComparisonPoint = {
  hour: number;
  active: number | null;
  first_recognized_devices?: number | null;
  // H=1..24 covers the preceding [H-1, H) hour; H=0 has no hourly value.
  // Optional only while an older comparison backend is deployed.
  hourly_active?: number | null;
  hourly_first_recognized_devices?: number | null;
};
export type DayComparisonDay = {
  date: string;
  completed_hours: number;
  activity_available: boolean;
  // Cumulative distinct-install prefixes at H:00, not sums of hourly counts.
  points: DayComparisonPoint[];
};
export type DayComparisonResult = {
  day: DayComparisonDay;
  compare_day: DayComparisonDay;
  days?: DayComparisonDay[];
  generated_at: string;
  tracking_since: string;
  min_date: string;
  max_date: string;
};
export type DayComparisonPreset = "today-yesterday" | "last7" | "last7-complete" | "same-weekday";
export type DayComparisonSelection = { preset: DayComparisonPreset } | { days: string[] };

// ---- /v1/admin/users ----

export type KaataMember = { name: string; email: string; role: string };
export type UserKaata = {
  vault_id: string;
  name: string;
  role: string;
  archived: boolean;
  member_count: number;
  tally_count: number;
  customer_count: number;
  members: KaataMember[];
};
export type UserRow = {
  billing_unavailable?: boolean;
  account_id: string;
  // The account ID people see in their settings. Absent on an older server.
  account_number?: string;
  // Signing in also takes a code from an authenticator app.
  two_step?: boolean;
  name: string;
  email: string;
  locale: string;
  created_at: string;
  last_login_at: string;
  last_seen: string;
  ledger_name: string;
  ledger_phone: string;
  shop_name: string;
  platform: string;
  // All platforms linked to this account. Optional during server rollout;
  // platform/app_version remain the latest installation's pair.
  platforms?: string[];
  app_version: string;
  installed_at: string;
  // Optional so a dashboard deployed ahead of the backend that adds it still
  // renders — an older backend leaves it out. The install time shown
  // is the earlier of installed_at and first_seen (users-model installTime):
  // installed_at is device-supplied, often empty, and for the oldest
  // installs a back-filled later check-in time.
  first_seen?: string;
  last_activity_at: string;
  // Omitted by older servers. A blank value means no confirmed check-in.
  last_web_active_at?: string;
  last_mobile_seen_at?: string;
  has_onboarded: boolean;
  source: string;
  install_count: number;
  web_session_count?: number;
  kaatas: UserKaata[];
  // Test data (2026-10-12; optional while an older backend is live). An
  // account excluded by hand (outreach_exclusions kind "account") leaves
  // every device it uses out of every install metric. excluded_installs is
  // how many of install_count the metrics leave out.
  excluded?: boolean;
  exclusion_reason?: string;
  excluded_installs?: number;
};
// Why the install metrics leave a device out: "install" = excluded by hand
// (undo with "Include again"); "operator" = it is or was linked to an
// operator account (OPERATOR_ACCOUNT_IDS); "account" = linked to an account
// excluded as test data.
export type InstallExclusionSource = "install" | "operator" | "account";
export type InstallRow = {
  install_id: string;
  self_name: string;
  self_phone: string;
  shop_name: string;
  platform: string;
  app_version: string;
  locale: string;
  installed_at: string;
  first_seen: string;
  last_seen: string;
  last_activity_at: string;
  has_onboarded: boolean;
  source: string;
  attribution_method: string;
  usage_entries: number;
  usage_customers: number;
  usage_shares: number;
  check_in_count: number;
  // Optional while an older backend is live; see InstallExclusionSource.
  excluded?: boolean;
  excluded_by?: InstallExclusionSource | "";
  exclusion_reason?: string;
};
export type UsersResult = {
  users: UserRow[];
  anonymous_installs: InstallRow[];
  signed_in_count: number;
  anonymous_count: number;
  total_installs: number;
  device_estimate?: DeviceEstimate;
  generated_at: string;
};

// ---- /v1/admin/growth (typed from the spec; endpoint may not be live yet) ----

export type WeeklyCohort = {
  week: string; // ISO week start (Monday), date only
  size: number;
  retained: number[]; // index i = active in week+i; [0] = install week
};
export type GrowthWeek = {
  week: string;
  new: number;
  retained: number;
  resurrected: number;
  churned: number; // positive number; chart negates it below the axis
  // Optional during the frontend/backend rollout. Never infer tracking coverage
  // or a completed-week verdict from the older accounting-only response.
  active?: number;
  previous_active?: number;
  change?: number;
  complete?: boolean;
  tracking_complete?: boolean;
  previous_tracking_complete?: boolean;
  calendar_comparable?: boolean;
  growth_rate_percent?: number | null;
  target_active?: number | null;
  target_met?: boolean | null;
  // When a completed week's counts were recorded (2026-10-12): closed weeks
  // keep the numbers they were first reported with until the exclusion
  // rules change. "" for the unfinished week, which is always live.
  recorded_at?: string;
};
export type Adoption = {
  signed_in: number;
  multi_member: number;
  with_shares: number;
  with_settlements: number;
};
export type Growth = {
  weekly_cohorts: WeeklyCohort[];
  growth_accounting: GrowthWeek[];
  adoption: Adoption | null;
  generated_at: string;
  activity_timezone_since?: string;
  activity_tracking_since?: string;
  week_starts_on?: number;
  growth_target_percent?: number;
  // Installs every install metric leaves out as operator or test data.
  excluded_installs?: number;
};

// ---- fetch + hooks ----

// A slow report should fail visibly before the next 60 s poll. Only a network
// interruption gets one automatic retry. Repeating a slow 500 or timeout
// immediately would keep the operator waiting and add another expensive read.
export function retryAdminRead(failures: number, error: Error) {
  return failures === 0 && error instanceof TypeError;
}

type ReadOptions = { signal?: AbortSignal; timeoutMs?: number };

// The last answer of every report, in memory only: customer data never goes
// into the browser's storage. The server marks each answer, and when nothing
// changed it says so in a few bytes instead of sending the report again.
const remembered = new Map<string, { etag: string; data: object }>();
const REMEMBERED_REPORTS = 40;
export function forgetReports() {
  remembered.clear();
}
function remember(key: string, etag: string, data: object) {
  remembered.delete(key);
  remembered.set(key, { etag, data });
  if (remembered.size > REMEMBERED_REPORTS) remembered.delete(remembered.keys().next().value!);
}

// Turns a report into what a page shows, once per answer. An unchanged report
// is the same object again, so nothing is worked out or drawn a second time.
export function derived<T extends object, R>(work: (data: T) => R) {
  const known = new WeakMap<T, R>();
  return (data: T): R => {
    if (!known.has(data)) known.set(data, work(data));
    return known.get(data)!;
  };
}
export function fetchAdmin<T>(path: string, token: string, options?: ReadOptions): Promise<T>;
export function fetchAdmin<T>(
  path: string,
  token: string,
  options: ReadOptions & { unavailable: number[] },
): Promise<T | null>;
export async function fetchAdmin<T>(
  path: string,
  token: string,
  { signal, timeoutMs = 20_000, unavailable = [] }: ReadOptions & { unavailable?: number[] } = {},
): Promise<T | null> {
  // Support iPhones without AbortSignal.any and cover the response body too.
  const controller = new AbortController();
  const cancel = () => controller.abort(signal?.reason);
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(
    () => controller.abort(new DOMException("Report timed out", "TimeoutError")),
    timeoutMs,
  );
  const key = `${token} ${path}`;
  const last = remembered.get(key);
  try {
    const res = await fetch(`${BACKEND_URL.replace(/\/+$/, "")}${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        ...(last && { "If-None-Match": last.etag }),
      },
      cache: "no-store",
      signal: controller.signal,
    });
    if (res.status === 401) throw new AuthError();
    if (res.status === 304 && last) {
      remember(key, last.etag, last.data);
      return last.data as T;
    }
    if (unavailable.includes(res.status)) return null;
    if (!res.ok) throw new Error(`Server error (${res.status}).`);
    const data = await res.json();
    if (!data || typeof data !== "object") throw new Error("The report was incomplete.");
    const etag = res.headers?.get("ETag");
    if (etag) remember(key, etag, data);
    return data as T;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

// The admin key flows to the query hooks via context so every section shares
// one source of truth (and sign-out invalidates everything at once).
export const AdminTokenContext = createContext("");
export const useAdminToken = () => useContext(AdminTokenContext);

export type GoldSalesDestination = "website" | "whatsapp" | "telegram";

export type GoldSalesContact = {
  destination: GoldSalesDestination;
  whatsapp_e164: string;
  telegram_username: string;
  message: string;
  monthly_message: string;
  yearly_message: string;
  help_message: string;
  revision: number;
};

const GOLD_SALES_CONTACT_PATH = "/v1/admin/pro/sales-contact";
export const goldSalesContactKey = (token: string) =>
  ["admin", "gold-sales-contact", token] as const;
export const goldSalesPhone = /^\+[1-9][0-9]{7,14}$/;
export const goldSalesTelegramUsername = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;

function readGoldSalesContact(data: GoldSalesContact) {
  const destination = data?.destination ?? "website";
  const telegram_username = data?.telegram_username ?? "";
  const monthly_message = data?.monthly_message ?? "";
  const yearly_message = data?.yearly_message ?? "";
  const help_message = data?.help_message ?? "";
  if (
    (destination !== "website" && destination !== "whatsapp" && destination !== "telegram") ||
    typeof data?.whatsapp_e164 !== "string" ||
    !goldSalesPhone.test(data.whatsapp_e164) ||
    typeof telegram_username !== "string" ||
    ((destination === "telegram" || telegram_username) &&
      !goldSalesTelegramUsername.test(telegram_username)) ||
    typeof data.message !== "string" ||
    typeof monthly_message !== "string" ||
    typeof yearly_message !== "string" ||
    typeof help_message !== "string" ||
    !Number.isSafeInteger(data.revision) ||
    data.revision < 1
  )
    throw new Error("The Gold sales settings were incomplete.");
  return { ...data, destination, telegram_username, monthly_message, yearly_message, help_message };
}

export async function getGoldSalesContact(token: string, signal?: AbortSignal) {
  return readGoldSalesContact(
    await fetchAdmin<GoldSalesContact>(GOLD_SALES_CONTACT_PATH, token, { signal }),
  );
}

export async function saveGoldSalesContact(token: string, next: GoldSalesContact) {
  const res = await writeAdminResponse(GOLD_SALES_CONTACT_PATH, token, next, "PUT");
  if (res.status === 409) throw new ConflictError((await responseError(res)).message);
  if (!res.ok) throw await responseError(res);
  return readGoldSalesContact(await readJson<GoldSalesContact>(res));
}

export type SponsorArtwork = { image_url: string; aspect_ratio: number; poster_url?: string };
export type SponsorAppAudience = "all" | "legacy" | "modern";
export type SponsorSlide = SponsorArtwork & {
  destination_url: string;
  video_url?: string;
  // Assigned when saved. Unsaved artwork has no stable ID for targeting.
  tracking_id?: string;
  selected_only?: boolean;
  hide_ad_indicator?: boolean;
  app_audience?: SponsorAppAudience;
};
export type ArchivedBanner = SponsorSlide & {
  tracking_id: string;
  locale: Lang;
  stopped_at?: string | null;
};
export type SponsorEligibility = {
  min_days: number;
  min_tallies: number;
  min_active_days: number;
};
export type SponsorPlacement = {
  legacy_enabled?: boolean;
  supports_app_audience?: true;
  button: { enabled: boolean };
  // Older servers reject unknown fields. Only offer the editor once the server sends rules.
  banner: {
    enabled: boolean;
    rotation_seconds: number;
    eligibility?: SponsorEligibility;
    requirements_enabled?: boolean;
  };
  locales: Record<Lang, { button_label: string; slides: SponsorSlide[] }>;
  // Older servers only return the carousel. Archives are read-only and are
  // deliberately omitted from the placement PUT.
  archived?: ArchivedBanner[];
  updated_at: string;
};

const SPONSOR_PLACEMENT_PATH = "/v1/admin/sponsor-placement";
export const sponsorPlacementKey = (token: string) =>
  ["admin", "sponsor-placement", token] as const;

export function useSponsorPlacement(enabled = true) {
  const token = useAdminToken();
  return useQuery({
    queryKey: sponsorPlacementKey(token),
    queryFn: ({ signal }) =>
      fetchAdmin<SponsorPlacement>(SPONSOR_PLACEMENT_PATH, token, { signal }),
    enabled: enabled && !!token,
  });
}

export type AccountAds = {
  mode: "default" | "off" | "selected";
  tracking_ids: string[];
  pro: boolean;
  updated_at: string | null;
};

const accountAdsPath = (accountID: string) =>
  `/v1/admin/users/${encodeURIComponent(accountID)}/ads`;
export const accountAdsKey = (token: string, accountID: string) =>
  ["admin", "account-ads", token, accountID] as const;

function readAccountAds(data: AccountAds) {
  if (
    !data ||
    !["default", "off", "selected"].includes(data.mode) ||
    typeof data.pro !== "boolean" ||
    !(data.updated_at === null || (typeof data.updated_at === "string" && data.updated_at)) ||
    !Array.isArray(data.tracking_ids) ||
    data.tracking_ids.some((id) => typeof id !== "string" || !/^[0-9a-f]{64}$/.test(id))
  )
    throw new Error("The account ad settings were incomplete.");
  return data;
}

export async function getAccountAds(token: string, accountID: string, signal?: AbortSignal) {
  return readAccountAds(await fetchAdmin<AccountAds>(accountAdsPath(accountID), token, { signal }));
}

export async function saveAccountAds(
  token: string,
  accountID: string,
  { mode, tracking_ids, updated_at }: AccountAds,
) {
  const res = await writeAdminResponse(
    accountAdsPath(accountID),
    token,
    {
      mode,
      tracking_ids: mode === "selected" ? tracking_ids : [],
      expected_updated_at: updated_at,
    },
    "PUT",
  );
  if (res.status === 409) throw new ConflictError((await responseError(res)).message);
  if (!res.ok) throw await responseError(res);
  return readAccountAds(await readJson<AccountAds>(res));
}

export type SponsorPeriod = 1 | 7 | 30 | 90;
export type SponsorCounts = {
  impressions: number;
  clicks: number;
  unique_viewers: number;
  unique_clickers: number;
  video_plays?: number;
  unique_video_viewers?: number;
  video_completions?: number;
};
export type SponsorReport = {
  days: SponsorPeriod;
  totals: SponsorCounts;
  daily: (SponsorCounts & { date: string })[];
  ads: (SponsorCounts & {
    tracking_id: string;
    locale: Lang;
    image_url: string;
    poster_url?: string;
    video_url?: string;
    destination_url: string;
    active: boolean;
  })[];
};

export const sponsorAnalyticsKey = (token: string) =>
  ["admin", "sponsor-analytics", token] as const;

export function sponsorAnalyticsQuery(token: string, days: SponsorPeriod) {
  return {
    queryKey: [...sponsorAnalyticsKey(token), days] as const,
    queryFn: ({ signal }: ReadOptions = {}) =>
      fetchAdmin<SponsorReport>(`/v1/admin/sponsor-analytics?days=${days}`, token, { signal }),
    enabled: !!token,
  };
}

export function useSponsorAnalytics(days: SponsorPeriod) {
  return useQuery(sponsorAnalyticsQuery(useAdminToken(), days));
}

export function validSponsorUrl(value: string) {
  if (
    !/^https?:\/\//i.test(value) ||
    /[ \\]/.test(value) ||
    new TextEncoder().encode(value).length > 2048
  ) {
    return false;
  }
  try {
    const url = new URL(value);
    return Boolean(url.hostname && !url.username && !url.password);
  } catch {
    return false;
  }
}

export type SponsorProposalStatus =
  | "new"
  | "reviewing"
  | "contacted"
  | "accepted"
  | "declined"
  | "archived";

export type SponsorProposal = {
  id: number;
  submission_id: string;
  business_name: string;
  contact_name: string;
  phone: string;
  proposal: string;
  budget_offer?: string | null;
  budget_amount: string;
  budget_currency: string;
  duration: string | null;
  app_locale: "en" | "fa" | "ps";
  status: SponsorProposalStatus;
  notes: string;
  created_at: string;
  updated_at: string;
};

const SPONSOR_PROPOSALS_PATH = "/v1/admin/sponsor-proposals";
export const sponsorProposalsKey = (token: string) =>
  ["admin", "sponsor-proposals", token] as const;

export function useSponsorProposals() {
  const token = useAdminToken();
  return useQuery({
    queryKey: sponsorProposalsKey(token),
    queryFn: ({ signal }) =>
      fetchAdmin<{ proposals: SponsorProposal[] }>(SPONSOR_PROPOSALS_PATH, token, { signal }),
    enabled: !!token,
  });
}

export function useStats(points = 30, bucket: "day" | "hour" = "day") {
  const token = useAdminToken();
  return useQuery({
    queryKey: ["admin", "stats", token, points, bucket],
    // Only the chart range changes; DAU/WAU/MAU retain their fixed windows.
    queryFn: ({ signal }) =>
      fetchAdmin<Stats>(`/v1/admin/stats?bucket=${bucket}&points=${points}`, token, { signal }),
    enabled: !!token,
  });
}

export function activityQuery(token: string, points: number, bucket: "day" | "hour") {
  return {
    queryKey: ["admin", "activity", token, points, bucket] as const,
    queryFn: async ({ signal }: ReadOptions) => {
      const report = await fetchAdmin<ActivityStats>(
        `/v1/admin/stats?scope=activity&bucket=${bucket}&points=${points}`,
        token,
        { signal },
      );
      // Never label a different range or a partial payload as this report.
      if (
        report.bucket !== bucket ||
        report.points !== points ||
        !Array.isArray(report.series) ||
        report.series.length !== points ||
        report.series.some(
          (point) =>
            !point ||
            typeof point.t !== "string" ||
            !Number.isSafeInteger(point.active) ||
            !Number.isSafeInteger(point.installs),
        )
      ) {
        throw new Error("The activity report was incomplete.");
      }
      return report;
    },
  };
}

export function useActivityStats(points: number, bucket: "day" | "hour", enabled: boolean) {
  const token = useAdminToken();
  return useQuery({
    ...activityQuery(token, points, bucket),
    enabled: !!token && enabled,
  });
}

export function dayComparisonQuery(token: string, selection: DayComparisonSelection) {
  const preset = "preset" in selection ? selection.preset : "custom";
  const days = "days" in selection ? selection.days.join(",") : "";
  return {
    queryKey: ["admin", "day-comparison", token, preset, days] as const,
    queryFn: ({ signal }: ReadOptions) => {
      // Presets remain relative to the server's Kabul reporting day, including
      // after midnight or when the operator's browser timezone differs.
      const params = new URLSearchParams();
      if (preset === "custom") params.set("days", days);
      else params.set("preset", preset);
      const query = `?${params.toString()}`;
      return fetchAdmin<DayComparisonResult>(`/v1/admin/day-comparison${query}`, token, {
        signal,
        unavailable: [404],
      });
    },
  };
}

export function useDayComparison(selection: DayComparisonSelection) {
  const token = useAdminToken();
  // Different dates never borrow the previous pair's totals or curves.
  return useQuery({ ...dayComparisonQuery(token, selection), enabled: !!token });
}

/** Finished days to measure today against: the same weekday of the last four
 * weeks or, where Kaata doesn't know enough of those, the last seven days. */
export function pastDaysQuery(token: string, today: string) {
  return {
    queryKey: ["admin", "day-projection", token, today] as const,
    queryFn: async (options: ReadOptions) => {
      const weekdays = await dayComparisonQuery(token, { preset: "same-weekday" }).queryFn(options);
      if (enoughDays(weekdays, today)) return [weekdays];
      const week = await dayComparisonQuery(token, { preset: "last7-complete" }).queryFn(options);
      return [weekdays, week];
    },
    // Finished days don't change, so one read lasts until Kabul midnight.
    staleTime: Infinity,
    refetchInterval: false as const,
  };
}

export function usePastDays(today: string) {
  const token = useAdminToken();
  return useQuery({ ...pastDaysQuery(token, today), enabled: !!token && !!today });
}

export function useUsers() {
  const token = useAdminToken();
  return useQuery({
    queryKey: ["admin", "users", token],
    queryFn: ({ signal }) =>
      fetchAdmin<UsersResult>("/v1/admin/users", token, { signal, timeoutMs: 45_000 }),
    enabled: !!token,
  });
}

// The growth endpoint is deployed separately from this frontend — a 404 means
// "not shipped yet", which is data (`null`), not an error, so the dashboard
// renders honest em-dashes instead of a retry loop against a missing route.
export function useGrowth() {
  const token = useAdminToken();
  return useQuery({
    queryKey: ["admin", "growth", token],
    queryFn: async ({ signal }): Promise<Growth | null> => {
      const g = await fetchAdmin<Partial<Growth>>("/v1/admin/growth", token, {
        signal,
        unavailable: [404],
      });
      if (g === null) return null;
      // Defensive normalization — never let an absent array crash a render.
      return {
        weekly_cohorts: Array.isArray(g.weekly_cohorts) ? g.weekly_cohorts : [],
        growth_accounting: Array.isArray(g.growth_accounting) ? g.growth_accounting : [],
        adoption: g.adoption ?? null,
        generated_at: g.generated_at ?? "",
        activity_timezone_since: g.activity_timezone_since ?? "",
        activity_tracking_since: g.activity_tracking_since ?? "",
        week_starts_on: g.week_starts_on,
        growth_target_percent: g.growth_target_percent,
        excluded_installs: g.excluded_installs,
      };
    },
    enabled: !!token,
  });
}

// ---- /v1/admin/outreach (mirrors internal/admin/outreach.go field-for-field) ----

export type OutreachStatus =
  | "new"
  | "sent"
  | "replied"
  | "interested"
  | "installed"
  | "declined"
  | "do_not_contact"
  | "no_whatsapp"
  | "invalid";
// libphonenumber's verdict on the normalized number (backend
// describeOutreachNumber). Plausibility only — nothing here says whether the
// number uses WhatsApp.
export type OutreachNumber = {
  valid: boolean;
  possible: boolean;
  // mobile | fixed_line | fixed_line_or_mobile | voip | toll_free | premium_rate
  // | shared_cost | personal | pager | uan | voicemail | unknown
  type: string;
  region: string; // "AF"; "" when unknown
  national: string; // "070 000 0001"; "" when unparsable
};
export type OutreachKaata = {
  currency_totals?: { currency: string; receivable: string; payable: string }[];
  vault_id: string;
  name: string;
  currency: string;
  role: string;
  archived: boolean;
  member_count: number;
  people: number;
  tallies: number;
  receivable: string; // "1234.50"
  payable: string;
  last_tally_at: string; // RFC3339 UTC or ""
};
export type OutreachShopkeeper = {
  currency_totals?: { currency: string; receivable: string; payable: string }[];
  account_id: string;
  email: string;
  signed_in: boolean;
  install_count: number;
  web_session_count?: number;
  platform: string;
  platforms?: string[];
  app_version: string;
  locale: string;
  source: string;
  attribution: string;
  installed_at: string;
  first_seen: string;
  last_seen: string;
  last_activity_at: string;
  has_onboarded: boolean;
  check_in_count: number;
  usage_entries: number;
  usage_customers: number;
  usage_shares: number;
  kaatas: OutreachKaata[]; // never null
  people: number;
  tallies: number;
  receivable_total: string;
  payable_total: string;
  currency: string;
  last_tally_at: string;
  // Every install that contributed this number, so one anonymous install can
  // be excluded as a test source on its own. Never null.
  install_ids: string[];
};
export type OutreachListing = {
  balances?: { currency: string; balance: string }[];
  vault_id: string;
  vault_name: string;
  currency: string;
  owner_name: string;
  owner_phone: string;
  person_name: string;
  context: string;
  archived: boolean;
  first_added_at: string;
  last_tally_at: string;
  tallies: number;
  balance: string; // signed "300.00"; positive = the person owes the shop
  role: string; // customer | supplier | settled
  // The contact is linked to a mutual tab in this kaata (tab_parties). The
  // fold covers local entries only, so `balance`/`tallies` leave the tab's
  // rows out.
  linked: boolean;
};
export type OutreachCustomer = {
  listings: OutreachListing[]; // never null
  // Distinct BOOKS that list the number (2026-09-30), not listings: one book
  // can list it twice (two people saved with one phone), and counts once.
  mention_count: number;
  first_added_at: string;
  last_tally_at: string;
  tallies_total: number;
  archived_everywhere: boolean;
  is_supplier_anywhere: boolean;
  is_customer_anywhere: boolean;
  is_wholesaler: boolean;
};
export type OutreachTouch = {
  kind: "sent" | "replied" | "status" | "note" | "opened" | "skipped" | "retry";
  detail: string;
  at: string;
};
// The operator's per-number message language (2026-09-30, migration 046):
// "" follows the session-wide choice (setting `pref.message_lang`), "fa" is
// Dari, "ps" Pashto, "en" English. A preference, not an outreach event: setting it writes
// no touch.
export type OutreachLang = "" | "en" | "fa" | "ps";
export type OutreachState = {
  phone: string;
  status: OutreachStatus;
  contacted_at: string;
  first_contacted_at: string;
  replied_at: string;
  contact_count: number;
  // First contact only (2026-09-30), read over the WHOLE touch log
  // server-side: true when no send was ever recorded AND every chat ever
  // opened for the number was resolved as "nothing sent" (skip, retry, not
  // on WhatsApp, invalid). A pending chat reads false; any counted send makes
  // it false for good; a number with no row reads true. Open next and the
  // Prospects view offer only these. An older backend omits it and
  // withStateDefaults derives it conservatively.
  never_messaged: boolean;
  note: string;
  updated_at: string;
  touches: OutreachTouch[]; // never null; newest first; max 20
  opened_at: string; // last chat open; RFC3339 UTC or ""
  pending_since: string; // opened, no outcome recorded since; "" otherwise
  skipped_at: string; // "skip for now"; a Kabul-day fact, see isSkippedToday
  open_count: number;
  // Bumped on every write. Outcome POSTs send it back as `expected_version`;
  // a mismatch is a 409 (StaleError), never a silent overwrite. 0 = no row.
  version: number;
  // "" for a number with no row, and from a backend that predates it
  // (withStateDefaults).
  lang: OutreachLang;
};
export type OutreachContact = {
  phone: string;
  kind: "shopkeeper" | "customer" | "both";
  name: string;
  shop_name: string;
  locale: string;
  number: OutreachNumber;
  shopkeeper: OutreachShopkeeper | null; // null for pure customers
  customer: OutreachCustomer | null; // null for pure shopkeepers
  outreach: OutreachState;
  converted: boolean;
  follow_up_due: boolean;
};
export type OutreachCounts = {
  total: number;
  shopkeepers: number;
  customers: number;
  both: number;
  wholesalers: number;
  to_contact: number;
  sent: number;
  replied: number;
  interested: number;
  installed: number;
  declined: number; // declined + do_not_contact
  follow_ups_due: number;
  converted: number;
  sent_today: number; // since Kabul midnight
  replied_today: number;
  pending: number; // pending_since set
  unreachable: number; // status no_whatsapp + invalid
  invalid: number; // number.valid == false
  opened_today: number; // opened touches since Kabul midnight
};
// An operator-verified test source. Excluding one drops only that source's
// contribution to a number; a number that also appears in a real book stays.
// An account (2026-09-30) takes its own number AND every book it owns, like
// OPERATOR_ACCOUNT_IDS; books it is merely a member of stay.
export type OutreachExclusionKind = "vault" | "account" | "install";
export type OutreachExclusion = {
  kind: OutreachExclusionKind;
  id: string;
  // vault: "<vault name> · <owner name>"; account: name or email, plus
  // " · owns N books" when it owns any; install: self_name / shop_name /
  // install id prefix.
  label: string;
  reason: string;
  created_at: string;
};
// One book whose people feed the list (2026-09-30): every non-purged vault
// that is not operator-owned, not excluded, and whose owner is not an
// excluded account. The server orders them by numbers, then last tally, then
// name and vault id byte-wise; the page's Numbers sort is that order as-is.
export type OutreachBook = {
  vault_id: string;
  name: string;
  currency: string;
  archived: boolean; // vaults.archived_at set
  created_at: string; // RFC3339 UTC
  owner_account_id: string;
  owner_name: string; // "" when unset
  owner_email: string;
  owner_phone: string; // resolved like a listing's owner_phone
  member_count: number; // accepted, non-revoked members
  people: number; // non-archived relationships
  // Distinct normalized phones among this book's listings (archived
  // relationships included while a phone remains).
  numbers: number;
  tallies: number; // non-deleted entries
  last_tally_at: string; // RFC3339 UTC or ""
};
export type OutreachResult = {
  contacts: OutreachContact[]; // never null
  settings: Record<string, string>; // never null
  counts: OutreachCounts;
  exclusions: OutreachExclusion[]; // never null
  // Never null; [] from a backend that predates it (withOutreachDefaults).
  books: OutreachBook[];
  generated_at: string;
};
// POST /v1/admin/outreach/mark. Absent fields are left alone server-side, so
// every optional key is genuinely optional — never send `note: ""` to mean
// "unchanged". A `status` together with `contacted` or `replied` is refused
// whole (400 invalid body, 2026-09-30): the page never combines them.
export type OutreachMarkBody = {
  phones: string[];
  status?: OutreachStatus;
  note?: string;
  contacted?: boolean;
  replied?: boolean;
  template_key?: string;
  // Lifts a stop (2026-09-30). A status mark that would move a Declined or
  // Do-not-contact row to any other status skips that row unless this is
  // true. Only a row's own status menu sends it; bulk actions never do, so a
  // stop is lifted one row at a time. Setting a stop needs no flag.
  lift_stop?: boolean;
  // The per-number message language (2026-09-30); "" clears it. Bumps the
  // version like every write, records no touch, and applies to a stopped row
  // without lifting anything. A `contacted` mark that skips a row skips its
  // lang too. Only a row's own language menu sends it.
  lang?: OutreachLang;
};
// `updated` carries every requested phone's CURRENT state, in input order.
// `skipped` (2026-09-30) lists every row the mark left untouched: a bulk
// `contacted` mark records only a FIRST message, so it counts rows that are
// New, Not on WhatsApp or Invalid AND never recorded as sent, and skips the
// rest (already messaged, stopped); a status mark skips Declined /
// Do-not-contact rows it would move to another status without `lift_stop`.
// Optional for a backend that predates it.
export type OutreachMarkResult = { updated: OutreachState[]; skipped?: string[] };
export type OutreachSettingResult = { key: string; value: string; updated_at: string };
// POST /v1/admin/outreach/outcome — ONE contact, one outcome. `opened` is what
// a chat open records (never sent); `sent` is the operator's confirmation;
// `no_whatsapp` / `invalid` / `skip` / `retry` are the other verdicts.
// `expected_version` is the row's `version` as last read; the server refuses
// a mismatch with 409 (StaleError). The page sends it with EVERY outcome,
// `opened` included (2026-09-30): a chat opens only after its record was
// accepted, so refusing a stale open loses nothing. Required here so no call
// site can drop it.
export type OutreachOutcome = "opened" | "sent" | "no_whatsapp" | "invalid" | "skip" | "retry";
export type OutreachOutcomeBody = {
  phone: string;
  outcome: OutreachOutcome;
  template_key?: string;
  reason?: string;
  expected_version: number;
};
export type OutreachOutcomeResult = { state: OutreachState };
// POST /v1/admin/outreach/exclude — `excluded: true` upserts (reason
// replaces), `false` deletes. The answer is the full current list.
export type OutreachExclusionBody = {
  kind: OutreachExclusionKind;
  id: string;
  excluded: boolean;
  reason?: string;
};
export type OutreachExclusionResult = { exclusions: OutreachExclusion[] };

// 409 "stale outcome": the row's version moved since this page last read it
// (another tab, or an earlier click that already landed). The write was not
// applied; the page refetches instead of retrying, because retrying is how a
// second message gets sent.
export class StaleError extends Error {
  constructor(message: string) {
    super(message || "Changed elsewhere.");
    this.name = "StaleError";
  }
}
// Any other 409 from an outcome (2026-09-30): the row's CURRENT status
// refuses it — "contact stopped" (Declined / Do not contact refuse opened,
// sent, not-on-WhatsApp and invalid) or "not retryable" (retry on a row that
// is not unreachable). Nothing was written; the message is the server's
// reason, which the page maps to its own wording.
export class ConflictError extends Error {
  constructor(message: string) {
    super(message || "Refused by the server.");
    this.name = "ConflictError";
  }
}

// Standard POSTs give up after 20 s (2026-09-30). A write that never answers
// would otherwise hold the page's `busy` flag, and with it every outcome
// button, until the tab is closed. The timeout is surfaced, never retried:
// the server may still have applied the write, so the operator refreshes
// before trying again (the page refetches once the write settles anyway).
const POST_TIMEOUT_MS = 20_000;
const POST_TIMEOUT_MESSAGE = "No answer from the server in 20 s — refresh before trying again.";
// AbortSignal.timeout rejects with a TimeoutError DOMException, and the same
// reason again if it fires while the body is read. Nothing here aborts a
// POST any other way, so an AbortError is the timeout too.
function isTimeout(error: unknown): boolean {
  return (
    error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")
  );
}
async function readJson<T>(res: Response): Promise<T> {
  try {
    return (await res.json()) as T;
  } catch (error) {
    throw isTimeout(error) ? new Error(POST_TIMEOUT_MESSAGE) : error;
  }
}

// A 4xx from the outreach writes carries `{"error":"invalid phone"}` etc.;
// surface that text so the toast says why, and fall back to the status.
async function responseError(res: Response): Promise<Error> {
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error) return new Error(body.error);
  } catch (error) {
    if (isTimeout(error)) return new Error(POST_TIMEOUT_MESSAGE);
    /* Not JSON — the status is all we know. */
  }
  return new Error(`Server error (${res.status}).`);
}

async function writeAdminResponse(
  path: string,
  token: string,
  body: unknown,
  method: "POST" | "PUT" | "DELETE" = "POST",
): Promise<Response> {
  let res: Response;
  const form = body instanceof FormData ? body : null;
  try {
    res = await fetch(`${BACKEND_URL}${path}`, {
      method,
      headers: form
        ? { Authorization: `Bearer ${token}` }
        : { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: form ?? JSON.stringify(body),
      signal: AbortSignal.timeout(POST_TIMEOUT_MS),
    });
  } catch (error) {
    throw isTimeout(error) ? new Error(POST_TIMEOUT_MESSAGE) : error;
  }
  if (res.status === 401) throw new AuthError();
  return res;
}

export async function postAdmin<T>(
  path: string,
  token: string,
  body: unknown,
  method: "POST" | "PUT" | "DELETE" = "POST",
): Promise<T> {
  const res = await writeAdminResponse(path, token, body, method);
  if (!res.ok) throw await responseError(res);
  return readJson<T>(res);
}

export async function saveSponsorPlacement(
  token: string,
  { button, banner, locales, updated_at, legacy_enabled, supports_app_audience }: SponsorPlacement,
): Promise<SponsorPlacement> {
  const content = Object.fromEntries(
    Object.entries(locales).map(([language, { button_label, slides }]) => [
      language,
      {
        button_label,
        slides: slides.map(
          ({
            image_url,
            destination_url,
            video_url,
            selected_only,
            hide_ad_indicator,
            app_audience,
          }) => {
            const audience = app_audience === "all" ? undefined : app_audience;
            if (audience && supports_app_audience !== true)
              throw new Error("The server does not support banner app audiences yet.");
            return {
              image_url,
              destination_url,
              video_url: video_url || undefined,
              selected_only: selected_only || undefined,
              hide_ad_indicator: hide_ad_indicator || undefined,
              app_audience: audience,
            };
          },
        ),
      },
    ]),
  );
  const res = await writeAdminResponse(
    SPONSOR_PLACEMENT_PATH,
    token,
    {
      button,
      banner,
      legacy_enabled,
      locales: content,
      expected_updated_at: updated_at,
      supports_video: true,
      supports_audience: true,
      supports_ad_indicator: true,
      supports_app_audience: supports_app_audience === true ? true : undefined,
    },
    "PUT",
  );
  if (res.status === 409) throw new ConflictError((await responseError(res)).message);
  if (!res.ok) throw await responseError(res);
  const saved = await readJson<SponsorPlacement>(res);
  if (
    banner.requirements_enabled !== undefined &&
    saved.banner?.requirements_enabled !== banner.requirements_enabled
  ) {
    throw new Error("The server did not confirm the banner requirements switch.");
  }
  if (
    supports_app_audience === true &&
    (saved.supports_app_audience !== true ||
      Object.entries(locales).some(([language, { slides }]) => {
        const savedSlides = saved.locales?.[language as Lang]?.slides;
        return (
          savedSlides?.length !== slides.length ||
          slides.some(
            (slide, index) =>
              (slide.app_audience ?? "all") !== (savedSlides[index]?.app_audience ?? "all"),
          )
        );
      }))
  )
    throw new Error("The server didn’t confirm the saved app audiences. Refresh and try again.");
  return saved;
}

export function uploadSponsorImage(token: string, file: File): Promise<SponsorArtwork> {
  const form = new FormData();
  form.append("image", file);
  return postAdmin("/v1/admin/sponsor-images", token, form);
}

// Large MP4s need a separate timeout and byte-level progress. The normal
// 20-second deadline still applies to the subsequent placement update.
export function uploadSponsorVideo(
  token: string,
  file: File,
  signal: AbortSignal,
  progress: (percent: number) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const form = new FormData();
    form.append("video", file);
    const xhr = new XMLHttpRequest();
    const cancel = () => xhr.abort();
    xhr.open("POST", BACKEND_URL + "/v1/admin/sponsor-videos");
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.timeout = 13 * 60_000;
    xhr.responseType = "json";
    xhr.upload.onprogress = ({ loaded, total, lengthComputable }) => {
      if (lengthComputable && total > 0) progress(Math.floor((100 * loaded) / total));
    };
    xhr.onload = () => {
      if (xhr.status === 401) return reject(new AuthError());
      const { video_url, error } = xhr.response ?? {};
      if (xhr.status < 200 || xhr.status >= 300) {
        return reject(
          new Error(typeof error === "string" ? error : `Upload failed (${xhr.status}).`),
        );
      }
      if (
        typeof video_url !== "string" ||
        !/^\/v1\/sponsor-videos\/[a-f0-9]{64}\.mp4$/.test(video_url)
      ) {
        return reject(new Error("The server didn’t return a valid video. Try again."));
      }
      resolve(video_url);
    };
    xhr.onerror = () =>
      reject(new Error("Video upload failed. Check your connection and try again."));
    xhr.ontimeout = () => reject(new Error("Video upload timed out. Try a smaller file."));
    xhr.onabort = () => reject(signal.reason);
    xhr.onloadend = () => signal.removeEventListener("abort", cancel);
    signal.addEventListener("abort", cancel, { once: true });
    xhr.send(form);
  });
}

export async function saveSponsorProposal(
  token: string,
  proposal: Pick<SponsorProposal, "id" | "updated_at">,
  body: { status: SponsorProposalStatus; notes: string },
): Promise<SponsorProposal> {
  const res = await writeAdminResponse(
    `${SPONSOR_PROPOSALS_PATH}/${proposal.id}`,
    token,
    { ...body, expected_updated_at: proposal.updated_at },
    "PUT",
  );
  if (!res.ok) throw await responseError(res);
  return readJson<SponsorProposal>(res);
}

// Like useGrowth: the outreach endpoints deploy with the backend, so a 404
// resolves to `null` ("not deployed yet") rather than an error. Fields added
// after the first deploy are defaulted by `withOutreachDefaults`, so a page
// deployed ahead of its backend still renders every row.
const outreachReport = derived(withOutreachDefaults);
export function useOutreach() {
  const token = useAdminToken();
  return useQuery({
    queryKey: ["admin", "outreach", token],
    queryFn: async ({ signal }): Promise<OutreachResult | null> => {
      const data = await fetchAdmin<OutreachResult>("/v1/admin/outreach", token, {
        signal,
        unavailable: [404],
        timeoutMs: 45_000,
      });
      return data === null ? null : outreachReport(data);
    },
    enabled: !!token,
  });
}

export function markOutreach(token: string, body: OutreachMarkBody): Promise<OutreachMarkResult> {
  return postAdmin<OutreachMarkResult>("/v1/admin/outreach/mark", token, body);
}

export async function postOutcome(
  token: string,
  body: OutreachOutcomeBody,
): Promise<OutreachOutcomeResult> {
  const res = await writeAdminResponse("/v1/admin/outreach/outcome", token, body);
  if (res.status === 409) {
    const reason = (await responseError(res)).message;
    throw reason === "stale outcome" ? new StaleError(reason) : new ConflictError(reason);
  }
  if (!res.ok) throw await responseError(res);
  return readJson<OutreachOutcomeResult>(res);
}

export function postExclusion(
  token: string,
  body: OutreachExclusionBody,
): Promise<OutreachExclusionResult> {
  return postAdmin<OutreachExclusionResult>("/v1/admin/outreach/exclude", token, body);
}

/** For someone who lost their phone and their recovery codes. They get an email. */
export function turnOffTwoStep(token: string, accountID: string): Promise<{ was_on: boolean }> {
  return postAdmin(`/v1/admin/users/${encodeURIComponent(accountID)}/mfa/off`, token, {});
}

// An empty/whitespace value deletes the row server-side (back to the default).
export function saveOutreachSetting(
  token: string,
  key: string,
  value: string,
): Promise<OutreachSettingResult> {
  return postAdmin<OutreachSettingResult>("/v1/admin/outreach/setting", token, { key, value });
}
