import { languageLabel } from "./outreach-model";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useContext, useDeferredValue, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useToast } from "../../components/Toast";
import { SelectField } from "../../components/ui/select-field";
import { postExclusion, useAdminToken, useUsers, type OutreachExclusionBody } from "./api";
import { reportingDay } from "./dates";
import { ErrorCard, SkeletonCard, fmtDateTime, fmtInt } from "./ui";
import { AccountDetail, InstallDetail } from "./UsersDetails";
import { AdminAccountAds } from "./AdminAccountAds";
import { Button } from "../../components/ui/button";
import { AdminNavigation } from "./admin-navigation";
import { ArrowLeft, ChartNoAxesColumn, ChevronDown, ChevronRight } from "lucide-react";
import { DeviceEstimateCard } from "./DeviceEstimateCard";
import { platformFacets, platformLabel, platformsLabel } from "./platforms";
import { AccountOverview } from "./AccountOverview";
import { customerURL } from "./customers";
import { ago, shortDay } from "./format";
import { Head, Segments } from "./kit/parts";
import "./users.css";
import {
  DEFAULT_FILTERS,
  PRESETS,
  activityChannel,
  activePreset,
  filterUsers,
  isIdentified,
  lastSeenAt,
  matchesActivity,
  parseAppVersion,
  parsePreferences,
  presetFilters,
  quickDateRange,
  reportedDevices,
  reportedRows,
  sortUsers,
  userRows,
  type ActivityChannel,
  type SortKey,
  type UserFilters,
  type UserListRow,
  type UserPreferences,
  type UserPreset,
} from "./users-model";

// Test data (2026-10-12): a row's details can exclude the account or device
// from every install metric — the Overview, weekly growth (past weeks
// included) and cohorts — through the same POST the Outreach page uses, so
// one "this is test data" decision applies everywhere and shows in both
// places with its Undo. Excluded rows are hidden unless the directory is
// asked to include them.
type ExclusionHandler = (body: OutreachExclusionBody, message: string) => void;

const STORAGE_KEY = "kaata_admin_user_filters_v1";
const FIELD =
  "min-h-11 min-w-0 w-full max-w-full rounded-lg border border-brand-border bg-white px-3 py-2 text-base text-brand-ink outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/10 md:text-sm";
const BUTTON =
  "inline-flex min-h-11 min-w-11 max-w-full items-center justify-center gap-2 rounded-lg border border-brand-border bg-white px-3 py-2 text-sm font-medium text-brand-ink transition hover:border-neutral-300 hover:bg-brand-ivory focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40";
const PAGE_SIZES = [25, 50, 100];
const SORT_OPTIONS: [SortKey, string][] = [
  ["last_seen", "Last seen"],
  ["installed_at", "First used"],
  ["name", "Name"],
  ["entries", "Entries"],
  ["customers", "Customers"],
  ["shares", "Shares"],
];
const SELECTS: {
  key: "signIn" | "onboarding" | "activity" | "entries" | "contact";
  label: string;
  options: [string, string][];
}[] = [
  {
    key: "signIn",
    label: "Sign-in status",
    options: [
      ["all", "Everyone"],
      ["signed-in", "Signed in"],
      ["signed-out", "Signed out"],
    ],
  },
  {
    key: "onboarding",
    label: "Onboarding",
    options: [
      ["all", "Any status"],
      ["complete", "Completed"],
      ["incomplete", "Not completed"],
    ],
  },
  {
    key: "activity",
    label: "Last seen",
    options: [
      ["all", "Any time"],
      ["online", "Within 10 minutes"],
      ["today", "Today · Kabul"],
      ["web-today", "Web today · Kabul"],
      ["web-recent", "Web in last 5 minutes"],
      ["phone-recent", "Phone in last 5 minutes"],
      ["7d", "Within 7 days"],
      ["30d", "Within 30 days"],
      ["inactive", "7+ days ago"],
      ["never", "No valid check-in time"],
    ],
  },
  {
    key: "entries",
    label: "Reported entries",
    options: [
      ["all", "Any count"],
      ["with", "Has entries"],
      ["without", "No entries reported"],
    ],
  },
  {
    key: "contact",
    label: "Contact details",
    options: [
      ["all", "Any profile"],
      ["available", "Phone or email available"],
      ["missing", "No phone or email"],
    ],
  },
];

function presetFromHash(): UserPreset | undefined {
  if (window.location.hash.split("?")[0].replace(/^#\/?/, "") !== "users") return undefined;
  const value = new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("view");
  return PRESETS.find((p) => p.id === value)?.id;
}
function initialPreferences(): UserPreferences {
  let saved: unknown;
  try {
    saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null");
  } catch {
    /* Storage may be unavailable. */
  }
  const preferences = parsePreferences(saved);
  const preset = presetFromHash();
  return preset ? { ...preferences, filters: presetFilters(preset) } : preferences;
}
function fmtDay(day: string): string {
  if (!day) return "—";
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
function initials(row: UserListRow): string {
  return (row.name || row.shop || row.email || "?")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("")
    .toUpperCase() || "?";
}
function displayName(row: UserListRow): string {
  return (
    row.name ||
    row.shop ||
    row.email ||
    row.phone ||
    (row.kind === "account" ? "Signed-in account" : "Unidentified install")
  );
}
function humanValue(value: string): string {
  return value === "__unknown__" ? "Unknown" : value;
}

export function Users() {
  const nav = useContext(AdminNavigation);
  const params = new URLSearchParams(nav?.hash.split("?")[1]);
  const accountID = params.get("account");
  const installID = params.get("install");
  const from = params.get("from");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    document.getElementById("admin-main")?.scrollTo(0, 0);
    window.scrollTo(0, 0);
  }, [accountID, installID]);
  if (accountID) {
    return (
      <AccountOverview key={accountID} id={accountID} from={from}>
        <DirectoryDetails accountID={accountID} />
      </AccountOverview>
    );
  }
  if (installID) return <InstallOverview key={installID} id={installID} />;
  return <UserDirectory search={search} setSearch={setSearch} page={page} setPage={setPage} />;
}

function DirectoryDetails({ accountID, installID }: { accountID?: string; installID?: string }) {
  const users = useUsers();
  const token = useAdminToken();
  const client = useQueryClient();
  const toast = useToast();
  const exclusion = useMutation({
    mutationFn: (body: OutreachExclusionBody) => postExclusion(token, body),
    onError: (error) => toast.push(error.message || "Couldn't update the exclusion.", "error"),
    onSettled: () => client.invalidateQueries({ queryKey: ["admin"] }),
  });
  const onExclusion: ExclusionHandler = (body, message) =>
    exclusion.mutate(body, { onSuccess: () => toast.push(message, "success") });
  const row = useMemo(() => {
    if (!users.data) return undefined;
    const account = users.data.users.find((item) => item.account_id === accountID);
    const install = users.data.anonymous_installs?.find((item) => item.install_id === installID);
    return userRows({
      ...users.data,
      users: account ? [account] : [],
      anonymous_installs: install ? [install] : [],
    })[0];
  }, [users.data, accountID, installID]);
  if (users.isPending) return <SkeletonCard lines={5} />;
  if (!row || users.isError) {
    return (
      <ErrorCard
        message={users.isError ? "Details couldn’t be loaded." : "This profile is no longer in the directory."}
        onRetry={() => void users.refetch()}
      />
    );
  }
  return (
    <>
      {installID && <h1 className="mb-4 [overflow-wrap:anywhere]"><bdi>{displayName(row)}</bdi></h1>}
      <UserDetails row={row} busy={exclusion.isPending} onExclusion={onExclusion} />
    </>
  );
}

function InstallOverview({ id }: { id: string }) {
  return (
    <div className="ka-stack">
      <a className="ka-admin-back justify-self-start" href="#users">
        <ArrowLeft size={15} aria-hidden="true" />
        People
      </a>
      <section className="ku-detail-card" aria-label="Installation details">
        <DirectoryDetails installID={id} />
      </section>
    </div>
  );
}

function UserDirectory({
  search,
  setSearch,
  page,
  setPage,
}: {
  search: string;
  setSearch: (search: string) => void;
  page: number;
  setPage: (page: number) => void;
}) {
  const users = useUsers();
  const deferredSearch = useDeferredValue(search);
  const [preferences, setPreferences] = useState(initialPreferences);
  const { filters, sortKey, sortDesc, pageSize } = preferences;
  const [showSummary, setShowSummary] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [clockTick, setNow] = useState(Date.now);
  // Fresh query results can contain check-ins after the last local clock tick.
  const now = Math.max(clockTick, users.dataUpdatedAt);
  const selectedPreset = activePreset(filters);
  const channel = activityChannel(filters.activity, filters.platform);
  const webActivityUnavailable =
    channel === "web" &&
    !!users.data?.users.length &&
    users.data.users.every((user) => user.last_web_active_at === undefined);
  const allRows = useMemo(() => userRows(users.data), [users.data]);
  const result = useMemo(
    () => filterUsers(allRows, filters, deferredSearch, now),
    [allRows, filters, deferredSearch, now],
  );
  const sorted = useMemo(
    () => sortUsers(result.visible, sortKey, sortDesc, channel),
    [result.visible, sortKey, sortDesc, channel],
  );
  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const pageRows = sorted.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const invalidRange = !!(filters.from && filters.to && filters.from > filters.to);
  const activeFilters = filterChips(filters);
  // The cards count what the reports count (test data left out), so each
  // equals the list its click opens, which hides test data the same way.
  const summary = useMemo(() => {
    const counted = reportedRows(allRows);
    return {
      known: counted.filter(isIdentified).length,
      active: counted.filter((row) => matchesActivity(row, "7d", now) && isIdentified(row)).length,
      onboarding: counted.filter((row) => !row.onboarded).length,
      accounts: counted.filter((row) => row.kind === "account").length,
      installations: reportedDevices(allRows),
    };
  }, [allRows, now]);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
    } catch {
      /* Filters still work without storage. */
    }
  }, [preferences]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (page >= pageCount) setPage(pageCount - 1);
  }, [page, pageCount, setPage]);
  useEffect(() => {
    const onHash = () => {
      const preset = presetFromHash();
      if (!preset) return;
      setPreferences((p) => ({ ...p, filters: presetFilters(preset) }));
      setSearch("");
      setPage(0);
      // Consume preset links once so later section navigation restores edits.
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}#users`,
      );
    };
    onHash();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [setPage, setSearch]);

  function updateFilters(patch: Partial<UserFilters>) {
    setPreferences((p) => {
      const next = { ...p.filters, ...patch };
      if (next.versionOrNewer && !parseAppVersion(next.version)) next.versionOrNewer = false;
      return { ...p, filters: next };
    });
    setPage(0);
  }
  function applyPreset(preset: UserPreset) {
    setShowSummary(false);
    setPreferences((p) => ({ ...p, filters: presetFilters(preset) }));
    setSearch("");
    setPage(0);
  }
  function reset() {
    applyPreset("all");
  }
  function sortBy(key: SortKey) {
    setPreferences((p) => ({
      ...p,
      sortKey: key,
      sortDesc: p.sortKey === key ? !p.sortDesc : key !== "name",
    }));
    setPage(0);
  }
  const facetOptions = (
    field: "platform" | "locale" | "source" | "version",
    selected: string,
  ): [string, string][] => {
    const values = [
      ...new Set(
        allRows.flatMap((row) =>
          field === "platform" ? [...platformFacets(row.platforms)] : [row[field] || "__unknown__"],
        ),
      ),
    ];
    if (selected && !values.includes(selected)) values.push(selected);
    return [
      ["", "All"],
      ...values
        .sort()
        .map((value): [string, string] => [
          value,
          field === "platform"
            ? platformLabel(value)
            : field === "locale"
              ? value === "__unknown__"
                ? humanValue(value)
                : languageLabel(value)
              : field === "version" && value !== "__unknown__"
                ? `v${value}`
                : humanValue(value),
        ]),
    ];
  };

  return (
    <div className="ka-stack min-w-0">
      <Head title="People">
        <Button
          variant="outline"
          aria-expanded={showSummary}
          aria-controls="user-statistics"
          onClick={() => setShowSummary(!showSummary)}
          disabled={!users.data}
        >
          <ChartNoAxesColumn aria-hidden="true" /> Usage summary{" "}
          <ChevronDown aria-hidden="true" className={showSummary ? "rotate-180" : ""} />
        </Button>
      </Head>
      {!users.data && users.isPending ? (
        <SkeletonCard lines={10} />
      ) : !users.data ? (
        <ErrorCard message="Couldn't load users." onRetry={() => void users.refetch()} />
      ) : (
        <>
          {users.isError && (
            <ErrorCard message="Showing the last available directory." onRetry={() => void users.refetch()} />
          )}
          <div id="user-statistics" hidden={!showSummary}>
            <div className="mb-5 grid min-w-0 grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
              <SummaryCard
                label="Identified people"
                value={summary.known}
                sub="Accounts and reported profiles"
                onClick={() => applyPreset("all")}
                icon="people"
              />
              <SummaryCard
                label="Signed-in accounts"
                value={summary.accounts}
                sub={`${fmtInt(summary.installations)} app installations in total`}
                onClick={() => {
                  reset();
                  updateFilters({ signIn: "signed-in" });
                }}
                icon="account"
              />
              <SummaryCard
                label="Seen in 7 days"
                value={summary.active}
                sub="Identified people · check-ins"
                onClick={() => applyPreset("active")}
                icon="activity"
              />
              <SummaryCard
                label="Not onboarded"
                value={summary.onboarding}
                sub="Includes unidentified installs"
                onClick={() => applyPreset("onboarding")}
                icon="onboarding"
              />
            </div>
            <div className="mb-5 min-w-0">
              <DeviceEstimateCard
                estimate={users.data.device_estimate}
                installations={summary.installations}
              />
            </div>
          </div>
          <section
            className="ka-card w-full"
            aria-label="User directory"
          >
            <div className="ku-toolbar">
              <Segments
                label="Quick views"
                value={selectedPreset ?? ""}
                options={PRESETS.map((preset) => ({ value: preset.id, label: preset.label }))}
                onChange={(value) => {
                  if (value) applyPreset(value);
                }}
              />
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2 sm:gap-3">
                <div className="relative min-w-0">
                  <span className="pointer-events-none absolute left-3 top-3 text-neutral-400">
                    <Icon name="search" />
                  </span>
                  <input
                    aria-label="Search people by name, phone, email or shop"
                    type="search"
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value);
                      setPage(0);
                    }}
                    placeholder="Search people…"
                    className={`${FIELD} pl-10`}
                  />
                </div>
                <button
                  className={BUTTON}
                  aria-expanded={showFilters}
                  aria-controls="user-filters"
                  onClick={() => setShowFilters((show) => !show)}
                >
                  <Icon name="filter" />
                  Filters
                  {activeFilters.length > 0 ? (
                    <span className="rounded bg-brand-faint px-1.5 text-xs text-brand-ink">
                      {activeFilters.length}
                    </span>
                  ) : null}
                  <Icon
                    name="chevron"
                    className={`hidden sm:block ${showFilters ? "rotate-180" : ""}`}
                  />
                </button>
              </div>
              {webActivityUnavailable ? (
                <p className="text-xs leading-5 text-brand-muted" role="status">
                  Visible web check-in details are unavailable from this server.
                </p>
              ) : null}
              {showFilters ? (
                <div
                  id="user-filters"
                  className="min-w-0 max-w-full rounded-xl border border-brand-border bg-brand-ivory p-3 sm:p-4"
                >
                  <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {SELECTS.slice(0, 3).map((field) => (
                      <FilterSelect
                        key={field.key}
                        label={field.label}
                        value={filters[field.key]}
                        options={field.options}
                        onChange={(value) => updateFilters({ [field.key]: value })}
                      />
                    ))}
                    <FilterSelect
                      label="Platform used"
                      value={filters.platform}
                      options={facetOptions("platform", filters.platform)}
                      onChange={(platform) => updateFilters({ platform })}
                    />
                    <FilterSelect
                      label="Language"
                      value={filters.language}
                      options={facetOptions("locale", filters.language)}
                      onChange={(language) => updateFilters({ language })}
                    />
                    <FilterSelect
                      label="Acquisition source"
                      value={filters.source}
                      options={facetOptions("source", filters.source)}
                      onChange={(source) => updateFilters({ source })}
                    />
                    <div className="min-w-0">
                      <FilterSelect
                        label="App version"
                        value={filters.version}
                        options={facetOptions("version", filters.version)}
                        onChange={(version) => updateFilters({ version })}
                      />
                      <label className="mt-1 flex min-h-7 w-fit items-center gap-2 text-xs font-medium text-brand-muted has-[:disabled]:opacity-50">
                        <input
                          type="checkbox"
                          checked={filters.versionOrNewer}
                          disabled={!parseAppVersion(filters.version)}
                          onChange={(event) =>
                            updateFilters({ versionOrNewer: event.target.checked })
                          }
                          className="size-4 accent-brand-primary"
                        />
                        Or newer
                      </label>
                    </div>
                    {SELECTS.slice(3).map((field) => (
                      <FilterSelect
                        key={field.key}
                        label={field.label}
                        value={filters[field.key]}
                        options={field.options}
                        onChange={(value) => updateFilters({ [field.key]: value })}
                      />
                    ))}
                  </div>
                  <div className="mt-3 flex min-w-0 flex-wrap items-center gap-x-4 border-t border-brand-border">
                    <label className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2 text-xs text-brand-sub">
                      <input
                        type="checkbox"
                        checked={filters.includeUnidentified}
                        onChange={(event) =>
                          updateFilters({ includeUnidentified: event.target.checked })
                        }
                        className="h-4 w-4 shrink-0 rounded accent-brand-primary"
                      />
                      Include unidentified installs
                    </label>
                    <label
                      className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2 text-xs text-brand-sub"
                      title="Accounts and installations left out of the reports as operator or test data"
                    >
                      <input
                        type="checkbox"
                        checked={filters.includeExcluded}
                        onChange={(event) => updateFilters({ includeExcluded: event.target.checked })}
                        className="h-4 w-4 shrink-0 rounded accent-brand-primary"
                      />
                      Include excluded test data
                    </label>
                  </div>
                  {filters.platform === "web" ? (
                    <p className="mt-2 text-xs leading-5 text-brand-muted">
                      With Web selected, general last-seen filters use browser check-ins.
                    </p>
                  ) : null}
                  <div className="mt-4 border-t border-brand-border pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-brand-sub">
                        First used date range
                      </h3>
                      <div
                        className="flex flex-wrap gap-1"
                        aria-label="Quick first used date ranges"
                      >
                        {[
                          [1, "Today"],
                          [7, "Last 7 days"],
                          [30, "Last 30 days"],
                        ].map(([days, label]) => (
                          <button
                            key={days}
                            className="min-h-11 rounded-md px-2 py-1 text-xs font-medium text-brand-ink hover:bg-brand-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
                            onClick={() => updateFilters(quickDateRange(Number(days), Date.now()))}
                          >
                            {label}
                          </button>
                        ))}
                        <button
                          onClick={() => updateFilters({ from: "", to: "" })}
                          className="min-h-11 rounded-md px-2 py-1 text-xs text-brand-muted hover:bg-brand-faint"
                        >
                          Any date
                        </button>
                      </div>
                    </div>
                    <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="min-w-0 text-xs font-medium text-brand-muted">
                        From
                        <input
                          type="date"
                          aria-label="First used from"
                          aria-invalid={invalidRange}
                          value={filters.from}
                          max={reportingDay(now)}
                          onChange={(event) => updateFilters({ from: event.target.value })}
                          className={`${FIELD} mt-1`}
                        />
                      </label>
                      <label className="min-w-0 text-xs font-medium text-brand-muted">
                        Through
                        <input
                          type="date"
                          aria-label="First used through"
                          aria-invalid={invalidRange}
                          value={filters.to}
                          max={reportingDay(now)}
                          onChange={(event) => updateFilters({ to: event.target.value })}
                          className={`${FIELD} mt-1`}
                        />
                      </label>
                    </div>
                    {invalidRange ? (
                      <p role="alert" className="mt-2 text-xs text-red-700">
                        The end date must be on or after the start date.
                      </p>
                    ) : (
                      <p className="mt-2 text-xs leading-5 text-brand-muted">
                        Both dates are included. Dates use Kabul time, the same day each row shows.
                      </p>
                    )}
                  </div>
                </div>
              ) : null}
              {activeFilters.length > 0 || search ? (
                <div
                  className="flex min-w-0 flex-wrap items-center gap-2"
                  aria-label="Active filters"
                >
                  {activeFilters.map((chip) => (
                    <button
                      key={chip.key}
                      className="inline-flex min-h-11 min-w-0 max-w-full items-center gap-1.5 rounded-xl border border-brand-border bg-brand-faint px-2.5 py-1 text-left text-xs text-brand-ink hover:bg-brand-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary md:min-h-8"
                      aria-label={`Remove ${chip.label} filter`}
                      onClick={() => updateFilters({ [chip.key]: DEFAULT_FILTERS[chip.key] })}
                    >
                      <span className="min-w-0 [overflow-wrap:anywhere]">{chip.label}</span>
                      <Icon name="close" className="h-3 w-3" />
                    </button>
                  ))}
                  {search ? (
                    <button
                      className="inline-flex min-h-11 min-w-0 max-w-full items-center gap-1.5 rounded-xl border border-brand-border px-2.5 py-1 text-xs text-brand-sub md:min-h-8"
                      onClick={() => {
                        setSearch("");
                        setPage(0);
                      }}
                      aria-label="Clear search"
                    >
                      Search: <span className="min-w-0 max-w-40 truncate">{search}</span>
                      <Icon name="close" className="h-3 w-3" />
                    </button>
                  ) : null}
                  <button
                    className="min-h-11 px-1 py-1 text-xs font-medium text-brand-muted underline decoration-neutral-300 underline-offset-4 hover:text-brand-ink"
                    onClick={reset}
                  >
                    Reset all
                  </button>
                </div>
              ) : null}
            </div>
            <div className="ku-list-controls">
              <p className="min-w-0 text-xs leading-5 text-brand-muted" role="status">
                <strong className="font-semibold tabular-nums text-brand-ink">
                  {fmtInt(sorted.length)} {sorted.length === 1 ? "profile" : "profiles"}
                </strong>
                {result.hidden ? " · " + fmtInt(result.hidden) + " unidentified hidden" : ""}
                {result.excludedHidden ? " · " + fmtInt(result.excludedHidden) + " test profiles hidden" : ""}
              </p>
              <div className="flex min-w-0 max-w-full items-center gap-2">
                <label className="flex min-w-0 items-center gap-2 text-xs text-brand-muted">
                  Sort by
                  <SelectField
                    dir="ltr"
                    aria-label="Sort by"
                    value={sortKey}
                    onValueChange={(value) => sortBy(value as SortKey)}
                    className="min-h-11 min-w-0 w-auto max-w-full rounded-md border border-brand-border bg-white px-2 py-1.5 text-base text-brand-ink focus-visible:outline-brand-primary md:text-xs"
                    options={SORT_OPTIONS.map(([value, label]) => ({
                      value,
                      label: value === "last_seen" ? lastSeenLabel(channel) : label,
                    }))}
                  />
                </label>
                <button
                  className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md p-1.5 text-brand-muted hover:bg-brand-faint focus-visible:outline-brand-primary"
                  aria-label={sortDesc ? "Sort ascending" : "Sort descending"}
                  title={sortDesc ? "Descending" : "Ascending"}
                  onClick={() => sortBy(sortKey)}
                >
                  <Icon name="sort" className={sortDesc ? "" : "rotate-180"} />
                </button>
              </div>
            </div>
            {pageRows.length ? (
              <UserResults
                rows={pageRows}
                now={now}
                channel={channel}
                sortKey={sortKey}
                sortDesc={sortDesc}
                onSort={sortBy}
              />
            ) : (
              <div className="flex min-h-64 flex-col items-center justify-center px-6 py-10 text-center">
                <span className="mb-4 rounded-full bg-brand-faint p-4 text-neutral-400">
                  <Icon name="search" className="h-6 w-6" />
                </span>
                <h3 className="text-base font-semibold text-brand-ink">
                  {invalidRange
                    ? "Check your date range"
                    : result.hidden
                      ? "These matches have no reported identity"
                      : result.excludedHidden
                        ? "These matches are excluded as test data"
                        : allRows.length
                          ? "No people match these filters"
                          : "Your user directory is ready"}
                </h3>
                <p className="mt-2 max-w-md text-sm leading-6 text-brand-muted">
                  {invalidRange
                    ? "Choose an end date on or after the start date."
                    : result.hidden
                      ? `${fmtInt(result.hidden)} matching installs are hidden. Include unidentified installs to inspect them.`
                      : result.excludedHidden
                        ? `${fmtInt(result.excludedHidden)} matching rows are left out of the reports as operator or test data. Include excluded test data to inspect them.`
                        : allRows.length
                          ? "Try a wider date range, remove a filter, or search with fewer words."
                          : "Profiles and activity appear after devices check in."}
                </p>
                {result.hidden ? (
                  <button
                    className={`${BUTTON} mt-5`}
                    onClick={() => updateFilters({ includeUnidentified: true })}
                  >
                    Show unidentified installs
                  </button>
                ) : result.excludedHidden ? (
                  <button
                    className={`${BUTTON} mt-5`}
                    onClick={() => updateFilters({ includeExcluded: true })}
                  >
                    Show excluded test data
                  </button>
                ) : allRows.length && (activeFilters.length > 0 || search) ? (
                  <button className={`${BUTTON} mt-5`} onClick={reset}>
                    Reset filters
                  </button>
                ) : null}
              </div>
            )}
            {sorted.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-brand-faint px-4 py-4 sm:px-6">
                <label className="flex items-center gap-2 text-xs text-brand-muted">
                  <span className="hidden sm:inline">Rows per page</span>
                  <SelectField
                    dir="ltr"
                    aria-label="Rows per page"
                    className="min-h-11 w-auto rounded-md border border-brand-border bg-white px-2 py-1.5 text-base focus-visible:outline-brand-primary md:text-xs"
                    value={String(pageSize)}
                    onValueChange={(value) => {
                      setPreferences((p) => ({ ...p, pageSize: Number(value) }));
                      setPage(0);
                    }}
                    options={PAGE_SIZES.map((size) => ({
                      value: String(size),
                      label: String(size),
                    }))}
                  />
                </label>
                <nav
                  aria-label="User directory pages"
                  className="flex max-w-full items-center gap-2 sm:gap-3"
                >
                  <button
                    className={BUTTON}
                    disabled={currentPage === 0}
                    onClick={() => {
                      setPage(currentPage - 1);
                    }}
                  >
                    <Icon name="chevron" className="rotate-90" />
                    <span className="hidden sm:inline">Previous</span>
                    <span className="sr-only sm:hidden">Previous page</span>
                  </button>
                  <span className="text-xs tabular-nums text-brand-muted">
                    {fmtInt(currentPage * pageSize + 1)}–{fmtInt(Math.min((currentPage + 1) * pageSize, sorted.length))} of {fmtInt(sorted.length)}
                  </span>
                  <button
                    className={BUTTON}
                    disabled={currentPage >= pageCount - 1}
                    onClick={() => {
                      setPage(currentPage + 1);
                    }}
                  >
                    <span className="hidden sm:inline">Next</span>
                    <span className="sr-only sm:hidden">Next page</span>
                    <Icon name="chevron" className="-rotate-90" />
                  </button>
                </nav>
              </div>
            ) : null}
          </section>
          <details className="ku-method">
            <summary>How activity is counted</summary>
            <p>
              Accounts can include several installations. Account entries come from synced kaatas.
              Signed-out entries come from reported usage. Web and phone check-ins are tracked separately.
            </p>
          </details>
        </>
      )}
    </div>
  );
}

function filterChips(filters: UserFilters): { key: keyof UserFilters; label: string }[] {
  const chips: { key: keyof UserFilters; label: string }[] = [];
  for (const select of SELECTS) {
    if (filters[select.key] !== DEFAULT_FILTERS[select.key])
      chips.push({
        key: select.key,
        label: `${select.label}: ${select.options.find(([value]) => value === filters[select.key])?.[1]}`,
      });
  }
  for (const [key, label] of [
    ["platform", "Platform used"],
    ["language", "Language"],
    ["source", "Source"],
  ] as const) {
    if (filters[key]) chips.push({ key, label: `${label}: ${humanValue(filters[key])}` });
  }
  if (filters.version) {
    const version = humanValue(filters.version);
    chips.push({
      key: "version",
      label: `Version: ${version}${filters.versionOrNewer ? "+" : ""}`,
    });
  }
  if (filters.from) chips.push({ key: "from", label: `From ${fmtDay(filters.from)}` });
  if (filters.to) chips.push({ key: "to", label: `Through ${fmtDay(filters.to)}` });
  if (filters.includeUnidentified)
    chips.push({ key: "includeUnidentified", label: "Unidentified included" });
  if (filters.includeExcluded)
    chips.push({ key: "includeExcluded", label: "Excluded test data included" });
  return chips;
}
function FilterSelect(props: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
}) {
  return (
    <label className="min-w-0 max-w-full text-xs font-medium text-brand-muted">
      {props.label}
      <SelectField
        dir="ltr"
        aria-label={props.label}
        className={`${FIELD} mt-1`}
        value={props.value}
        onValueChange={props.onChange}
        options={props.options.map(([value, label]) => ({ value, label }))}
      />
    </label>
  );
}
function SummaryCard(props: {
  label: string;
  value: number;
  sub: string;
  onClick: () => void;
  icon: IconName;
}) {
  return (
    <button
      onClick={props.onClick}
      className="group min-w-0 rounded-xl border border-brand-border bg-white p-3 text-left transition hover:border-brand-border hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary sm:p-5"
    >
      <div className="flex min-w-0 items-start justify-between gap-2">
        <span className="min-w-0 text-xs font-medium leading-5 text-brand-muted">
          {props.label}
        </span>
        <span className="hidden shrink-0 rounded-lg bg-brand-faint p-2 text-brand-ink sm:block">
          <Icon name={props.icon} />
        </span>
      </div>
      <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-brand-ink [overflow-wrap:anywhere] sm:text-3xl">
        {fmtInt(props.value)}
      </div>
      <p className="mt-1 text-[11px] leading-5 text-brand-muted">{props.sub}</p>
    </button>
  );
}
const HEADERS: { label: string; key?: SortKey; className?: string }[] = [
  { label: "Person", key: "name" },
  { label: "Status", className: "ku-wide" },
  { label: "Platform", className: "ku-tablet" },
  { label: "First used", key: "installed_at", className: "ku-wide" },
  { label: "Last seen", key: "last_seen" },
  { label: "Entries", key: "entries", className: "ku-tablet ku-number" },
];

function lastSeenLabel(channel: ActivityChannel): string {
  if (channel === "web") return "Web check-in";
  if (channel === "phone") return "Phone check-in";
  return "Last seen";
}

function UserResults(props: {
  rows: UserListRow[];
  now: number;
  channel: ActivityChannel;
  sortKey: SortKey;
  sortDesc: boolean;
  onSort: (key: SortKey) => void;
}) {
  return (
    <table className="ku-table" aria-label="People and reported activity">
      <thead>
        <tr>
          {HEADERS.map((column) => {
            const sortKey = column.key;
            const active = sortKey === props.sortKey;
            return (
              <th
                key={column.label}
                scope="col"
                className={column.className}
                aria-sort={active ? (props.sortDesc ? "descending" : "ascending") : undefined}
              >
                {sortKey ? (
                  <button type="button" onClick={() => props.onSort(sortKey)}>
                    {sortKey === "last_seen" ? lastSeenLabel(props.channel) : column.label}
                    <span aria-hidden="true">{active ? (props.sortDesc ? "↓" : "↑") : "↕"}</span>
                  </button>
                ) : (
                  column.label
                )}
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {props.rows.map((row) => {
          const name = displayName(row);
          const hint = [...new Set([row.shop, row.phone || row.email])]
            .filter((value) => value && value !== name);
          const at = lastSeenAt(row, props.channel);
          const seen = Date.parse(at) <= props.now ? at : "";
          const status = row.excluded ? "Excluded" : row.kind === "account" ? "Signed in" : "Signed out";
          const href = row.account
            ? customerURL(row.account.account_id)
            : "#users?install=" + encodeURIComponent(row.id.slice(2));
          return (
            <tr key={row.id}>
              <td>
                <a className="ku-person" href={href}>
                  <span className="ku-avatar" aria-hidden="true">{initials(row)}</span>
                  <span className="ku-identity">
                    <strong><bdi>{name}</bdi></strong>
                    <small title={hint.join(" · ")}>
                      {hint.length ? hint.map((value, index) => (
                        <span key={value}>{index > 0 && " · "}<bdi>{value}</bdi></span>
                      )) : status}
                    </small>
                  </span>
                  <ChevronRight size={14} aria-hidden="true" />
                </a>
              </td>
              <td className="ku-wide">
                <span className="ka-pill">{status}</span>
                {!row.onboarded && <small>Needs onboarding</small>}
              </td>
              <td className="ku-tablet" title={row.version && row.version !== "web" ? "v" + row.version : undefined}>
                {platformsLabel(row.platforms)}
              </td>
              <td className="ku-wide" title={fmtDateTime(row.installed_at)}>
                {shortDay(row.installed_at, props.now)}
              </td>
              <td title={seen ? fmtDateTime(seen) : undefined} className="ku-seen">
                {seen ? ago(seen, props.now) : "—"}
              </td>
              <td className="ku-tablet ku-number">{fmtInt(row.entries)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function UserDetails({
  row,
  busy,
  onExclusion,
}: {
  row: UserListRow;
  busy: boolean;
  onExclusion: ExclusionHandler;
}) {
  return (
    <div className="min-w-0 space-y-5">
      <div className="flex min-w-0 flex-wrap gap-2">
        <span className="ka-pill">{row.kind === "account" ? "Signed in" : "Signed out"}</span>
        <span className="ka-pill">{fmtInt(row.entries)} entries</span>
        <span className="ka-pill">{fmtInt(row.customers)} customers</span>
        {row.shares !== null && <span className="ka-pill">{fmtInt(row.shares)} shares</span>}
      </div>
      <dl className="grid min-w-0 grid-cols-1 gap-3 border-y border-brand-border py-4 text-xs sm:grid-cols-3">
        <Detail label="Phone" value={row.phone} />
        <Detail label="Shop" value={row.shop} />
        {row.kind === "account" && <Detail label="Email" value={row.email} />}
        <Detail label="Language" value={row.locale ? languageLabel(row.locale) : ""} />
        <Detail label="Source" value={row.source} />
        <Detail label="First used" value={fmtDateTime(row.installed_at)} />
      </dl>
      {row.account ? (
        <>
          <AccountDetail u={row.account} />
          <AdminAccountAds
            accountID={row.account.account_id}
            accountName={displayName(row)}
          />
        </>
      ) : row.install ? (
        <InstallDetail d={row.install} />
      ) : null}
      <ReportStatus row={row} busy={busy} onExclusion={onExclusion} />
    </div>
  );
}

// Whether the reports count this row, why not, and the way to change it.
// Only a row's own decision can be undone here: a device left out because it
// was used with an operator account, or with an account excluded as test
// data, comes back through OPERATOR_ACCOUNT_IDS or that account's Undo.
function ReportStatus(props: { row: UserListRow; busy: boolean; onExclusion: ExclusionHandler }) {
  const { row } = props;
  const kind = row.kind === "account" ? "account" : "install";
  const id = row.account?.account_id ?? row.install?.install_id ?? "";
  if (!id) return null;
  const subject = row.kind === "account" ? "account" : "installation";
  let body: ReactNode;
  if (row.excluded && row.excludedBy === kind) {
    body = (
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 text-xs leading-5 text-brand-sub [overflow-wrap:anywhere]">
          <span className="font-medium text-brand-ink">Excluded from reports</span>
          {row.exclusionReason ? (
            <>
              {" "}
              · <span dir="auto">{row.exclusionReason}</span>
            </>
          ) : null}
          . The Overview, weekly growth and cohorts leave this {subject} out, past weeks included.
        </p>
        <button
          className={BUTTON}
          disabled={props.busy}
          aria-label={`Include again: ${displayName(row)}`}
          onClick={() =>
            props.onExclusion(
              { kind, id, excluded: false },
              `${displayName(row)} is counted in reports again`,
            )
          }
        >
          Include again
        </button>
      </div>
    );
  } else if (row.excluded) {
    body = (
      <p className="text-xs leading-5 text-brand-sub">
        <span className="font-medium text-brand-ink">Excluded from reports</span>: this installation{" "}
        {row.excludedBy === "operator"
          ? "is or was signed in to an operator account (OPERATOR_ACCOUNT_IDS), deleted accounts included."
          : "is or was signed in to an account excluded as test data; that account's Undo counts it again."}
      </p>
    );
  } else {
    body = (
      <div className="min-w-0 space-y-2">
        <p className="text-xs leading-5 text-brand-sub">
          Counted in reports.{" "}
          {row.kind === "account"
            ? "Excluding leaves out every installation this account has used — in the Overview, weekly growth and cohorts, past weeks included — and drops its number and the books it owns from Outreach."
            : "Excluding leaves this installation out of the Overview, weekly growth and cohorts, past weeks included."}
        </p>
        {row.kind === "account" && row.excludedDevices > 0 ? (
          <p className="text-xs leading-5 text-brand-muted">
            {fmtInt(row.excludedDevices)} of {fmtInt(row.account?.install_count ?? 0)} installations
            are already left out on their own.
          </p>
        ) : null}
        <ExcludeForm
          label={row.kind === "account" ? "Exclude account from reports" : "Exclude from reports"}
          name={displayName(row)}
          busy={props.busy}
          onSubmit={(reason) =>
            props.onExclusion(
              { kind, id, excluded: true, reason },
              `${displayName(row)} excluded from reports`,
            )
          }
        />
      </div>
    );
  }
  return (
    <section className="min-w-0 border-t border-brand-border pt-3" aria-label="Reports">
      <h4 className="mb-2 text-xs font-semibold text-brand-sub">Reports</h4>
      {body}
    </section>
  );
}

// "Exclude …" asks for a one-line reason in place, like Outreach's buttons.
function ExcludeForm(props: {
  label: string;
  name: string;
  busy: boolean;
  onSubmit: (reason: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("test data");
  const inputId = useId();
  if (!open)
    return (
      <button
        className={BUTTON}
        disabled={props.busy}
        aria-label={`${props.label}: ${props.name}`}
        onClick={() => setOpen(true)}
      >
        {props.label}
      </button>
    );
  return (
    <form
      className="flex min-w-0 max-w-full flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmit(reason.trim() || "test data");
        setOpen(false);
      }}
    >
      <label className="sr-only" htmlFor={inputId}>
        Reason for excluding
      </label>
      <input
        id={inputId}
        autoFocus
        className={`${FIELD} sm:w-56 sm:flex-none`}
        value={reason}
        maxLength={200}
        dir="auto"
        placeholder="Reason"
        onChange={(event) => setReason(event.target.value)}
      />
      <button
        type="submit"
        className={BUTTON}
        disabled={props.busy}
        aria-label={`Exclude: ${props.name}`}
      >
        Exclude
      </button>
      <button type="button" className={BUTTON} onClick={() => setOpen(false)}>
        Cancel
      </button>
    </form>
  );
}
function Detail(props: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium text-brand-muted">{props.label}</dt>
      <dd className="mt-1 leading-5 text-brand-ink [overflow-wrap:anywhere]">
        <bdi>{props.value || "Not provided"}</bdi>
      </dd>
    </div>
  );
}

type IconName =
  | "search"
  | "filter"
  | "chevron"
  | "close"
  | "sort"
  | "people"
  | "account"
  | "activity"
  | "onboarding";
function Icon(props: { name: IconName; className?: string }) {
  const paths: Record<IconName, ReactNode> = {
    search: (
      <>
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m16 16 4 4" />
      </>
    ),
    filter: (
      <>
        <path d="M4 7h16M4 17h16" />
        <circle cx="9" cy="7" r="2" fill="currentColor" />
        <circle cx="15" cy="17" r="2" fill="currentColor" />
      </>
    ),
    chevron: <path d="m6 9 6 6 6-6" />,
    close: <path d="m6 6 12 12M6 18 18 6" />,
    sort: <path d="M8 4v16m-4-4 4 4 4-4M15 5h5m-5 5h4m-4 5h2" />,
    people: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v2" />
      </>
    ),
    account: (
      <>
        <circle cx="12" cy="8" r="3" />
        <path d="M5 21v-2a7 7 0 0 1 14 0v2" />
      </>
    ),
    activity: <path d="M3 12h4l3-8 4 16 3-8h4" />,
    onboarding: (
      <>
        <rect x="5" y="5" width="14" height="16" rx="2" />
        <path d="M9 3h6v4H9zM9 13h6m-6 4h4" />
      </>
    ),
  };
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`h-[18px] w-[18px] shrink-0 ${props.className ?? ""}`}
    >
      {paths[props.name]}
    </svg>
  );
}
