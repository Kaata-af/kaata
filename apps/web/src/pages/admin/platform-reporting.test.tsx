import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { ToastProvider } from "../../components/Toast";
import { I18nProvider } from "../../lib/i18n";
import { AdminTokenContext, type Stats, type UserRow } from "./api";
import { RecentInstalls } from "./ActivityInsights";
import { AccountDetail } from "./UsersDetails";
import { WebAccounts } from "./Overview";

test("account detail separates web and phone check-ins while version belongs to the latest installation", () => {
  const html = renderToStaticMarkup(
    <AccountDetail
      u={
        {
          account_id: "885fe408-1f07-421e-8521-e6d5f41f593c",
          account_number: "48219073",
          name: "Ahmad",
          platform: "web",
          platforms: ["ios", "android", "web"],
          app_version: "web",
          install_count: 2,
          web_session_count: 3,
          last_web_active_at: "2026-11-10T01:05:00Z",
          last_mobile_seen_at: "2026-11-10T01:00:00Z",
          kaatas: [],
        } as unknown as UserRow
      }
    />,
  );
  assert.match(html, /Account ID<\/dt><dd[^>]*><bdi>4821 9073<\/bdi><\/dd>/);
  const fields = html.replace(/<\/?bdi>/g, "");
  assert.match(fields, /Internal ID<\/dt><dd[^>]*>885fe408-1f07-421e-8521-e6d5f41f593c<\/dd>/);
  assert.match(fields, /Platforms<\/dt><dd[^>]*>Android · iOS · Web/);
  assert.match(fields, /Latest platform<\/dt><dd[^>]*>Web<\/dd>/);
  assert.doesNotMatch(html, /vweb/);
  assert.match(fields, /Linked app installations<\/dt><dd[^>]*>2/);
  assert.match(fields, /Browser sessions<\/dt><dd[^>]*>3/);
  assert.match(fields, /Last web check-in<\/dt><dd[^>]*>Nov 10, 2026, 05:35/);
  assert.match(fields, /Last phone check-in<\/dt><dd[^>]*>Nov 10, 2026, 05:30/);
});

test("two-step verification can be turned off only for an account that has it", () => {
  const detail = (two_step?: boolean) =>
    renderToStaticMarkup(
      <I18nProvider>
        <ToastProvider>
          <QueryClientProvider client={new QueryClient()}>
            <AdminTokenContext.Provider value="test-only">
              <AccountDetail
                u={{ account_id: "a", name: "Ahmad", kaatas: [], two_step } as unknown as UserRow}
              />
            </AdminTokenContext.Provider>
          </QueryClientProvider>
        </ToastProvider>
      </I18nProvider>,
    );
  assert.match(detail(true), /Two-step verification is on/);
  assert.match(detail(true), />Turn off…<\/button>/);
  assert.doesNotMatch(detail(), /Two-step/);
});

test("a web platform in an older latest-installs response is identified correctly", () => {
  const html = renderToStaticMarkup(
    <RecentInstalls
      stats={
        {
          latest_installs: [
            {
              install_id: "old-web-session",
              name: "Ahmad",
              platform: "web",
              installed_at: "2026-10-31T08:00:00Z",
              first_seen_at: "2026-10-31T08:00:00Z",
            },
          ],
        } as Stats
      }
    />,
  );
  assert.match(html, />Web<\/p>/);
  assert.doesNotMatch(html, /Platform unknown/);
});

test("setup history keeps recognized devices and account status independent", () => {
  const setup = {
    platform: "android",
    installed_at: "2026-10-31T08:00:00Z",
    first_seen_at: "2026-10-31T08:00:00Z",
  };
  const html = renderToStaticMarkup(
    <RecentInstalls
      stats={
        {
          latest_installs: [
            {
              ...setup,
              install_id: "reset",
              name: "Reset phone",
              device_status: "returning",
              existing_account: true,
            },
            {
              ...setup,
              install_id: "another",
              name: "New phone",
              device_status: "first_recognized",
              existing_account: true,
            },
            { ...setup, install_id: "unknown", name: "Unknown phone", device_status: "unverified" },
          ],
        } as Stats
      }
    />,
  );
  assert.match(html, /Latest app setups/);
  assert.match(html, /Reset phone.*Returning device.*Existing account/);
  assert.match(html, /New phone.*First recognized device.*Existing account/);
  assert.match(html, /Unknown phone.*Device unverified/);
});

test("web account metrics remain separate from installs and rollout unknowns never become zero", () => {
  const html = renderToStaticMarkup(
    <WebAccounts stats={{ web_accounts_total: 12, web_active_7d: 5 }} />,
  );
  assert.match(html, /Web accounts/);
  assert.match(html, /Active on web · 7 days/);
  assert.match(html, />12<\/dd>/);
  assert.match(html, />5<\/dd>/);
  assert.match(html, /counted once across browsers/);
  const pending = renderToStaticMarkup(<WebAccounts stats={{}} />);
  assert.equal((pending.match(/>—<\/dd>/g) ?? []).length, 2);
  assert.doesNotMatch(pending, />0<\/dd>/);
});
