import assert from "node:assert/strict";
import { test } from "node:test";
import type { InstallRow, UserRow, UsersResult } from "./api";
import { accountPlatforms, platformFacets, platformsLabel } from "./platforms.ts";
import {
  DEFAULT_FILTERS,
  activityChannel,
  activePreset,
  filterUsers,
  installTime,
  matchesActivity,
  parsePreferences,
  presetFilters,
  quickDateRange,
  reportedDevices,
  reportedRows,
  sortUsers,
  userRows,
} from "./users-model.ts";

const NOW = Date.parse("2026-09-13T20:00:00Z"); // September 14, 00:30 in Kabul.
function install(id: string, overrides: Partial<InstallRow> = {}): InstallRow {
  return {
    install_id: id,
    self_name: "Ahmad",
    self_phone: "+93700123456",
    shop_name: "Sabz Grocery",
    platform: "android",
    app_version: "1.0.9",
    locale: "fa",
    installed_at: "2026-09-01T20:00:00Z",
    first_seen: "2026-09-01T20:00:00Z",
    last_seen: "2026-09-13T19:45:00Z",
    last_activity_at: "",
    has_onboarded: true,
    source: "market-qr",
    attribution_method: "qr",
    usage_entries: 3,
    usage_customers: 2,
    usage_shares: 1,
    check_in_count: 5,
    ...overrides,
  };
}
function account(overrides: Partial<UserRow> = {}): UserRow {
  return {
    account_id: "account-1",
    name: "Sara",
    email: "sara@example.test",
    locale: "en",
    created_at: "",
    last_login_at: "",
    last_seen: "2026-09-05T20:00:00Z",
    ledger_name: "",
    ledger_phone: "",
    shop_name: "Sara Shop",
    platform: "iOS",
    app_version: "1.0.8",
    installed_at: "",
    first_seen: "2026-09-01T20:00:00Z",
    last_activity_at: "",
    has_onboarded: true,
    source: "",
    install_count: 2,
    kaatas: [
      {
        vault_id: "vault-1",
        name: "Shop",
        role: "owner",
        archived: false,
        member_count: 1,
        tally_count: 12,
        customer_count: 4,
        members: [],
      },
    ],
    ...overrides,
  };
}
function data(installs: InstallRow[] = [], users: UserRow[] = []): UsersResult {
  return {
    users,
    anonymous_installs: installs,
    signed_in_count: users.length,
    anonymous_count: installs.length,
    total_installs: installs.length + users.reduce((sum, u) => sum + u.install_count, 0),
    generated_at: "",
  };
}

test("rows retain account versus device units, date fallback, Kabul install day and reported totals", () => {
  const rows = userRows(data([install("device-1")], [account()]));
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((row) => row.id),
    ["a:account-1", "i:device-1"],
  );
  // 20:00 UTC is 00:30 the next morning in Kabul: the day the row shows.
  assert.equal(rows[0].installed_at, "2026-09-01T20:00:00Z");
  assert.equal(rows[0].installed_day, "2026-09-02");
  assert.equal(rows[0].platform, "ios");
  assert.equal(rows[0].entries, 12);
  assert.equal(rows[0].shares, null);
  assert.equal(rows[1].shares, 1);
  assert.equal(rows[1].installed_day, "2026-09-02");
  assert.equal(rows[0].excluded, false);
  assert.equal(rows[1].excludedBy, "");
  assert.deepEqual(userRows(undefined), []);
});

test("the install time is the earlier of the device's mint time and the server's first record", () => {
  // Device clock first (installed offline, checked in later).
  assert.equal(installTime("2026-09-01T08:00:00Z", "2026-09-01T18:00:00Z"), "2026-09-01T08:00:00Z");
  // A legacy install whose installed_at was back-filled by a later check-in.
  assert.equal(installTime("2026-06-02T10:00:00Z", "2026-05-17T09:00:00Z"), "2026-05-17T09:00:00Z");
  assert.equal(installTime("", "2026-05-17T09:00:00Z"), "2026-05-17T09:00:00Z");
  assert.equal(installTime("not a timestamp", undefined), "");
  assert.equal(installTime(undefined, undefined), "");
  const [legacy] = userRows(
    data([
      install("legacy", {
        installed_at: "2026-06-02T10:00:00Z",
        first_seen: "2026-05-17T09:00:00Z",
      }),
    ]),
  );
  assert.equal(legacy.installed_at, "2026-05-17T09:00:00Z");
  assert.equal(legacy.installed_day, "2026-05-17");
});

test("one account displays every platform and matches any platform without duplicate people", () => {
  const rows = userRows(
    data(
      [],
      [
        account({
          platform: "web",
          platforms: ["iOS", "android", " Web ", "ios", "", "__unknown__"],
          install_count: 2,
        }),
      ],
    ),
  );
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].platforms, ["android", "ios", "web"]);
  assert.equal(platformsLabel(rows[0].platforms), "Android · iOS · Web");
  for (const platform of ["ios", "android", "web"]) {
    const matches = filterUsers(rows, { ...DEFAULT_FILTERS, platform }, "", NOW).visible;
    assert.deepEqual(
      matches.map((row) => row.id),
      ["a:account-1"],
    );
  }
  assert.equal(
    filterUsers(rows, { ...DEFAULT_FILTERS, platform: "__unknown__" }, "", NOW).visible.length,
    0,
  );
  assert.equal(reportedDevices(rows), 2);
});

test("platform rollout keeps latest values, nonstandard labels and true unknowns", () => {
  const rows = userRows(data([install("unknown", { platform: "" })], [account()]));
  assert.deepEqual(rows[0].platforms, ["ios"]);
  assert.deepEqual(platformFacets(rows[1].platforms), ["__unknown__"]);
  assert.deepEqual(accountPlatforms(["linux", " Linux ", "unknown"], "web"), ["linux", "web"]);
  assert.equal(platformsLabel(undefined, "web"), "Web");
  assert.equal(platformsLabel([]), "Unknown");
  assert.deepEqual(
    filterUsers(rows, { ...DEFAULT_FILTERS, platform: "__unknown__" }, "", NOW).visible.map(
      (r) => r.id,
    ),
    ["i:unknown"],
  );
});

test("an account is found by the ID its owner reads out", () => {
  const rows = userRows(
    data(
      [install("device")],
      [
        account({ account_number: "48219073" }),
        account({ account_id: "0b7bd806-6cb5-4f06-b491-5f8bf3488965", email: "b@example.test" }),
      ],
    ),
  );
  const found = (query: string) =>
    filterUsers(rows, DEFAULT_FILTERS, query, NOW).visible.map((row) => row.id);
  for (const query of ["48219073", " 4821 9073", "۴۸۲۱ ۹۰۷۳"])
    assert.deepEqual(found(query), ["a:account-1"], query);
  assert.deepEqual(found("0B7BD806"), ["a:0b7bd806-6cb5-4f06-b491-5f8bf3488965"]);
  assert.deepEqual(found("48219"), []);
  assert.deepEqual(found("0b7b"), []);
});

test("facets combine with search across profile fields and normalized phone digits", () => {
  const rows = userRows(
    data(
      [
        install("match"),
        install("other-version", { app_version: "1.0.8" }),
        install("other-source", { source: "street" }),
        install("not-onboarded", { has_onboarded: false }),
        install("no-entries", { usage_entries: 0 }),
      ],
      [account()],
    ),
  );
  const filters = {
    ...DEFAULT_FILTERS,
    signIn: "signed-out" as const,
    onboarding: "complete" as const,
    platform: "android",
    language: "fa",
    source: "market-qr",
    version: "1.0.9",
    entries: "with" as const,
    contact: "available" as const,
    activity: "today" as const,
  };
  assert.deepEqual(
    filterUsers(rows, filters, "AHMAD grocery", NOW).visible.map((row) => row.id),
    ["i:match"],
  );
  assert.deepEqual(
    filterUsers(rows, filters, "+۹۳ (۷۰۰) ۱۲۳-۴۵۶", NOW).visible.map((row) => row.id),
    ["i:match"],
  );
  assert.deepEqual(
    filterUsers(rows, filters, "0700 123 456", NOW).visible.map((row) => row.id),
    ["i:match"],
  );
  assert.deepEqual(
    filterUsers(rows, DEFAULT_FILTERS, "SARA@EXAMPLE.TEST", NOW).visible.map((row) => row.id),
    ["a:account-1"],
  );
  assert.equal(filterUsers(rows, filters, "Ahmad missing-word", NOW).visible.length, 0);
});

test("a full email matches the account address without matching profile text", () => {
  const email = "sara@example.test";
  const rows = userRows(
    data(
      [install("copied-shop-label", { shop_name: email })],
      [
        account(),
        account({ account_id: "different-email", email: "other@example.test", shop_name: email }),
        account({ account_id: "same-email", name: "Other Sara", email }),
      ],
    ),
  );
  assert.deepEqual(
    filterUsers(rows, DEFAULT_FILTERS, " SARA@EXAMPLE.TEST ", NOW).visible.map((row) => row.id),
    ["a:account-1", "a:same-email"],
  );
  assert.equal(filterUsers(rows, DEFAULT_FILTERS, "sara@example", NOW).visible.length, 4);
});

test("the inclusive version filter compares numbered releases and combines with other filters", () => {
  const rows = userRows(
    data(
      [
        install("equal", { app_version: "2.3.9" }),
        install("older", { app_version: "2.3.8" }),
        install("newer-patch", { app_version: "2.3.10" }),
        install("newer-minor", { app_version: "2.4" }),
        install("with-build", { app_version: "v2.3.9+94" }),
        install("prerelease", { app_version: "2.4.0-beta" }),
        install("web", { app_version: "web", platform: "web" }),
        install("missing", { app_version: "" }),
        install("malformed", { app_version: "2.4..0" }),
        install("other-source", { app_version: "2.4.0", source: "other" }),
      ],
      [account({ app_version: "3.0.0" })],
    ),
  );
  const version = { ...DEFAULT_FILTERS, version: "2.3.9" };
  assert.deepEqual(
    filterUsers(rows, version, "", NOW).visible.map((row) => row.id),
    ["i:equal"],
  );
  assert.deepEqual(
    filterUsers(rows, { ...version, versionOrNewer: true }, "", NOW).visible.map((row) => row.id),
    ["a:account-1", "i:equal", "i:newer-patch", "i:newer-minor", "i:with-build", "i:other-source"],
  );
  assert.deepEqual(
    filterUsers(
      rows,
      { ...version, version: "2.4.0", versionOrNewer: true, source: "market-qr" },
      "Ahmad",
      NOW,
    ).visible.map((row) => row.id),
    ["i:newer-minor"],
  );
  assert.deepEqual(
    filterUsers(rows, { ...version, version: "web" }, "", NOW).visible.map((row) => row.id),
    ["i:web"],
  );
});

test("unidentified counts reflect the other filters and remain explicit when hidden", () => {
  const rows = userRows(
    data([
      install("named"),
      install("anonymous", { self_name: "", self_phone: "", shop_name: "" }),
      install("anonymous-ios", { self_name: "", self_phone: "", shop_name: "", platform: "ios" }),
    ]),
  );
  const result = filterUsers(rows, { ...DEFAULT_FILTERS, platform: "android" }, "", NOW);
  assert.equal(result.matching.length, 2);
  assert.equal(result.identified, 1);
  assert.equal(result.unidentified, 1);
  assert.equal(result.hidden, 1);
  assert.equal(result.visible.length, 1);
  const included = filterUsers(
    rows,
    { ...DEFAULT_FILTERS, platform: "android", includeUnidentified: true },
    "",
    NOW,
  );
  assert.equal(included.visible.length, 2);
  assert.equal(included.hidden, 0);
});

test("inclusive install ranges compare the Kabul day each row shows, old installs included", () => {
  const at = (value: string) => ({ installed_at: value, first_seen: value });
  const rows = userRows(
    data([
      install("history"),
      install("before", at("2026-09-12T19:29:59Z")),
      install("boundary", at("2026-09-12T19:30:00Z")),
      install("missing", { installed_at: "", first_seen: "" }),
    ]),
  );
  // "history" was installed at 20:00 UTC on Sep 1 — Sep 2, 00:30 in Kabul,
  // which is what the row shows, so a Sep 1 filter does not list it.
  assert.deepEqual(
    filterUsers(rows, { ...DEFAULT_FILTERS, from: "2026-09-01", to: "2026-09-01" }, "", NOW)
      .visible,
    [],
  );
  assert.deepEqual(
    filterUsers(
      rows,
      { ...DEFAULT_FILTERS, from: "2026-09-02", to: "2026-09-12" },
      "",
      NOW,
    ).visible.map((r) => r.id),
    ["i:history", "i:before"],
  );
  assert.deepEqual(
    filterUsers(
      rows,
      { ...DEFAULT_FILTERS, from: "2026-09-13", to: "2026-09-13" },
      "",
      NOW,
    ).visible.map((r) => r.id),
    ["i:boundary"],
  );
  assert.equal(
    filterUsers(rows, { ...DEFAULT_FILTERS, from: "2026-09-14", to: "2026-09-13" }, "", NOW)
      .matching.length,
    0,
  );
});

test("today follows Kabul midnight while recency uses elapsed time and rejects future timestamps", () => {
  const [yesterday, today, weekOld, invalid, future] = userRows(
    data([
      install("yesterday", { last_seen: "2026-09-13T19:29:59Z" }),
      install("today", { last_seen: "2026-09-13T19:30:00Z" }),
      install("week-old", { last_seen: new Date(NOW - 7 * 86_400_000).toISOString() }),
      install("invalid", { last_seen: "invalid" }),
      install("future", { last_seen: new Date(NOW + 1).toISOString() }),
    ]),
  );
  assert.equal(matchesActivity(yesterday, "today", NOW), false);
  assert.equal(matchesActivity(today, "today", NOW), true);
  assert.equal(matchesActivity(weekOld, "7d", NOW), false);
  assert.equal(matchesActivity(weekOld, "inactive", NOW), true);
  assert.equal(matchesActivity(invalid, "7d", NOW), false);
  assert.equal(matchesActivity(future, "online", NOW), false);
  assert.equal(matchesActivity(invalid, "never", NOW), true);
});

test("recent web and phone activity uses separate check-ins instead of linked or latest platforms", () => {
  const recent = new Date(NOW - 2 * 60_000).toISOString();
  const boundary = new Date(NOW - 5 * 60_000).toISOString();
  const stale = new Date(NOW - 5 * 60_000 - 1).toISOString();
  const future = new Date(NOW + 1).toISOString();
  const rows = userRows(
    data(
      [
        install("native", { last_seen: recent }),
        install("native-auth-stub", { last_seen: recent, check_in_count: 0 }),
        install("unknown-platform", { last_seen: recent, platform: "unknown" }),
      ],
      [
        account({
          account_id: "both",
          platform: "ios",
          platforms: ["ios", "web"],
          last_seen: recent,
          last_web_active_at: boundary,
          last_mobile_seen_at: recent,
        }),
        account({ account_id: "web-only", platform: "web", last_web_active_at: recent }),
        account({
          account_id: "phone-only",
          platform: "android",
          platforms: ["android", "web"],
          last_web_active_at: stale,
          last_mobile_seen_at: recent,
        }),
        account({ account_id: "legacy", platform: "web", last_seen: recent }),
        account({ account_id: "invalid", last_web_active_at: future, last_mobile_seen_at: "bad" }),
        account({ account_id: "test", last_web_active_at: recent, excluded: true }),
      ],
    ),
  );
  assert.deepEqual(
    filterUsers(rows, presetFilters("web-recent"), "", NOW).visible.map((row) => row.id),
    ["a:both", "a:web-only"],
  );
  assert.deepEqual(
    filterUsers(rows, { ...DEFAULT_FILTERS, activity: "phone-recent" }, "", NOW).visible.map(
      (row) => row.id,
    ),
    ["a:both", "a:phone-only", "i:native"],
  );
  assert.equal(activePreset(presetFilters("web-recent")), "web-recent");
  assert.equal(
    parsePreferences({ filters: { activity: "web-recent" } }).filters.activity,
    "web-recent",
  );
  assert.equal(
    parsePreferences({ filters: { activity: "phone-recent" } }).filters.activity,
    "phone-recent",
  );
});

test("web today requires a browser check-in on the current Kabul day and sorts by it", () => {
  const phoneSeen = "2026-09-13T19:59:00Z";
  const rows = userRows(
    data(
      [],
      [
        account({
          account_id: "phone-today",
          platforms: ["ios", "web"],
          last_seen: phoneSeen,
          last_mobile_seen_at: phoneSeen,
        }),
        account({ account_id: "auth-only", platform: "web", last_seen: phoneSeen }),
        account({
          account_id: "web-yesterday",
          platform: "web",
          last_seen: phoneSeen,
          last_web_active_at: "2026-09-13T19:29:59Z",
        }),
        account({
          account_id: "web-at-midnight",
          platforms: ["ios", "web"],
          last_seen: phoneSeen,
          last_mobile_seen_at: phoneSeen,
          last_web_active_at: "2026-09-13T19:30:00Z",
        }),
        account({
          account_id: "web-later",
          platform: "web",
          last_seen: "2026-09-13T19:45:00Z",
          last_web_active_at: "2026-09-13T19:45:00Z",
        }),
        account({
          account_id: "future",
          platform: "web",
          last_web_active_at: "2026-09-13T20:00:01Z",
        }),
        account({ account_id: "invalid", platform: "web", last_web_active_at: "invalid" }),
      ],
    ),
  );
  const filters = presetFilters("web-today");
  const expected = ["a:web-at-midnight", "a:web-later"];
  for (const selection of [
    filters,
    { ...DEFAULT_FILTERS, activity: "today" as const, platform: "web" },
  ]) {
    const { visible } = filterUsers(rows, selection, "", NOW);
    assert.deepEqual(
      visible.map((row) => row.id),
      expected,
    );
    assert.deepEqual(
      sortUsers(
        visible,
        "last_seen",
        true,
        activityChannel(selection.activity, selection.platform),
      ).map((row) => row.id),
      [...expected].reverse(),
    );
  }
  assert.equal(
    filterUsers(rows, { ...DEFAULT_FILTERS, platform: "web" }, "", NOW).visible.length,
    rows.length,
  );
  assert.equal(activePreset(filters), "web-today");
  assert.equal(parsePreferences({ filters }).filters.activity, "web-today");
});

test("active and onboarding presets have explicit useful definitions", () => {
  const rows = userRows(
    data(
      [
        install("active"),
        install("unreachable", { last_seen: "2026-09-01T10:00:00Z", self_phone: "" }),
        install("not-onboarded", {
          self_name: "",
          self_phone: "",
          shop_name: "",
          has_onboarded: false,
        }),
        install("not-seen", { last_seen: "" }),
      ],
      [account()],
    ),
  );
  // The old "needs follow-up" preset (onboarded, inactive, reachable) is gone
  // on purpose: outreach has its own section (outreach-model.ts, 2026-09-29)
  // and the Users directory stays a reporting surface.
  assert.deepEqual(
    filterUsers(rows, presetFilters("active"), "", NOW).visible.map((r) => r.id),
    ["i:active"],
  );
  assert.deepEqual(
    filterUsers(rows, presetFilters("onboarding"), "", NOW).visible.map((r) => r.id),
    ["i:not-onboarded"],
  );
  assert.equal(activePreset(presetFilters("active")), "active");
  assert.equal(activePreset({ ...presetFilters("active"), platform: "ios" }), undefined);
});

test("unknown facets and no-entry/contact filters never drop a zero or unknown value silently", () => {
  const rows = userRows(
    data([
      install("unknown", {
        source: "",
        locale: "",
        app_version: "",
        usage_entries: 0,
        self_phone: "",
      }),
      install("known"),
    ]),
  );
  assert.deepEqual(
    filterUsers(
      rows,
      {
        ...DEFAULT_FILTERS,
        source: "__unknown__",
        language: "__unknown__",
        version: "__unknown__",
        entries: "without",
        contact: "missing",
      },
      "",
      NOW,
    ).visible.map((r) => r.id),
    ["i:unknown"],
  );
});

test("sorting compares timestamp instants and keeps missing values last in both directions", () => {
  const rows = userRows(
    data(
      [
        install("earlier", { last_seen: "2026-09-13T20:00:00+04:30", usage_shares: 0 }),
        install("later", { last_seen: "2026-09-13T17:00:00Z", usage_shares: 3 }),
        install("missing", { last_seen: "" }),
      ],
      [account()],
    ),
  );
  assert.deepEqual(
    sortUsers(rows.slice(1), "last_seen", true).map((r) => r.id),
    ["i:later", "i:earlier", "i:missing"],
  );
  assert.equal(sortUsers(rows, "shares", true).at(-1)?.id, "a:account-1");
  assert.equal(sortUsers(rows, "shares", false).at(-1)?.id, "a:account-1");
  assert.deepEqual(
    rows.map((r) => r.id),
    ["a:account-1", "i:earlier", "i:later", "i:missing"],
  );
});

test("preferences restore only whitelisted fields and never search or user identities", () => {
  const restored = parsePreferences({
    filters: {
      platform: "ios",
      search: "private phone",
      from: "2026-02-30",
      to: "2026-09-14",
      onboarding: "invalid",
      includeUnidentified: true,
    },
    search: "private name",
    expanded: { "account-id": true },
    sortKey: "name",
    sortDesc: false,
    pageSize: 50,
  });
  assert.equal(restored.filters.platform, "ios");
  assert.equal(restored.filters.from, "");
  assert.equal(restored.filters.to, "2026-09-14");
  assert.equal(restored.filters.onboarding, "all");
  assert.equal(restored.pageSize, 50);
  assert.equal(JSON.stringify(restored).includes("private"), false);
  assert.equal(JSON.stringify(restored).includes("account-id"), false);
  assert.equal(parsePreferences({ pageSize: 999 }).pageSize, 25);
});

test("saved app-version filters preserve a valid minimum and default older preferences to exact", () => {
  assert.equal(parsePreferences({ filters: { version: "2.3.9" } }).filters.versionOrNewer, false);
  assert.equal(
    parsePreferences({ filters: { version: "2.3.9", versionOrNewer: true } }).filters
      .versionOrNewer,
    true,
  );
  for (const version of ["", "__unknown__", "web", "2.3.9-beta", "9007199254740993"]) {
    const saved = parsePreferences({ filters: { version, versionOrNewer: true } }).filters;
    assert.equal(saved.version, version);
    assert.equal(saved.versionOrNewer, false);
  }
  assert.equal(activePreset(presetFilters("active")), "active");
  assert.equal(presetFilters("active").versionOrNewer, false);
});

test("test data is hidden by default, counted, and shown with its reason on request", () => {
  const rows = userRows(
    data(
      [
        install("robot", {
          self_name: "Pixel robot",
          excluded: true,
          excluded_by: "install",
          exclusion_reason: "robot",
        }),
        install("old-operator-phone", { excluded: true, excluded_by: "operator" }),
        install("real"),
        // A backend that predates exclusions sends no flags: counted.
        install("legacy"),
      ],
      [
        account({
          account_id: "qa",
          excluded: true,
          exclusion_reason: "QA",
          install_count: 1,
          excluded_installs: 1,
        }),
        account({ account_id: "shop", install_count: 3, excluded_installs: 1 }),
      ],
    ),
  );
  const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
  assert.equal(byId["i:robot"].excludedBy, "install");
  assert.equal(byId["i:robot"].exclusionReason, "robot");
  assert.equal(byId["i:old-operator-phone"].excludedBy, "operator");
  assert.equal(byId["a:qa"].excludedBy, "account");
  assert.equal(byId["a:shop"].excluded, false);
  assert.equal(byId["a:shop"].excludedDevices, 1);

  const hidden = filterUsers(rows, DEFAULT_FILTERS, "", NOW);
  assert.deepEqual(hidden.visible.map((row) => row.id).sort(), ["a:shop", "i:legacy", "i:real"]);
  assert.equal(hidden.excluded, 3);
  assert.equal(hidden.excludedHidden, 3);
  // Hidden test data never counts as unidentified or identified.
  assert.equal(hidden.identified + hidden.unidentified, hidden.matching.length);

  const shown = filterUsers(rows, { ...DEFAULT_FILTERS, includeExcluded: true }, "", NOW);
  assert.equal(shown.visible.length, 6);
  assert.equal(shown.excluded, 3);
  assert.equal(shown.excludedHidden, 0);
  // A search that only matches test data finds nothing visible but reports
  // the hidden match, so the page can offer to show it.
  const onlyTest = filterUsers(rows, DEFAULT_FILTERS, "Pixel", NOW);
  assert.equal(onlyTest.visible.length, 0);
  assert.equal(onlyTest.excludedHidden, 1);
  assert.equal(filterUsers(rows, DEFAULT_FILTERS, "Ahmad", NOW).excludedHidden, 1);

  // Counted rows and devices leave test data out: 2 shop devices + 2 installs.
  assert.equal(reportedRows(rows).length, 3);
  assert.equal(reportedDevices(rows), 4);
  assert.equal(activePreset({ ...DEFAULT_FILTERS, includeExcluded: true }), undefined);
  assert.equal(
    parsePreferences({ filters: { includeExcluded: true } }).filters.includeExcluded,
    true,
  );
  assert.equal(
    parsePreferences({ filters: { includeExcluded: "yes" } }).filters.includeExcluded,
    false,
  );
});

test("quick ranges include today and cross calendar months without browser timezone drift", () => {
  assert.deepEqual(quickDateRange(1, NOW), { from: "2026-09-14", to: "2026-09-14" });
  assert.deepEqual(quickDateRange(7, Date.parse("2028-03-01T19:30:00Z")), {
    from: "2028-02-25",
    to: "2028-03-02",
  });
});
