import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { AccountAdsEditor, AdminAccountAds } from "./AdminAccountAds";
import {
  accountAdsKey,
  AdminTokenContext,
  AuthError,
  ConflictError,
  getAccountAds,
  saveAccountAds,
  sponsorPlacementKey,
  type AccountAds,
  type SponsorPlacement,
} from "./api";

const account = "00000000-0000-4000-8000-000000000001";
const token = "test-operator";
const stamp = "2026-12-19T12:31:42.123455Z";
const ad = (id: string) => ({
  tracking_id: id.repeat(64),
  image_url: "/v1/sponsor-images/" + id.repeat(64),
  aspect_ratio: 6,
  destination_url: "https://example.test/" + id,
});
const placement: SponsorPlacement = {
  button: { enabled: true },
  banner: { enabled: false, rotation_seconds: 8 },
  locales: {
    en: {
      button_label: "",
      slides: [
        { ...ad("a"), selected_only: true, app_audience: "modern" },
        { ...ad("a"), app_audience: "modern" },
        { ...ad("f"), app_audience: "legacy" },
      ],
    },
    fa: { button_label: "", slides: [{ ...ad("b"), poster_url: ad("e").image_url }] },
    ps: { button_label: "", slides: [ad("c")] },
  },
  archived: [{ ...ad("d"), locale: "en" }],
  updated_at: stamp,
};
const standard: AccountAds = { mode: "default", tracking_ids: [], pro: false, updated_at: null };
const selected: AccountAds = {
  mode: "selected",
  tracking_ids: [ad("b").tracking_id],
  pro: true,
  updated_at: stamp,
};
const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});

function render(data: AccountAds, open = true) {
  const client = new QueryClient();
  client.setQueryData(accountAdsKey(token, account), data);
  client.setQueryData(sponsorPlacementKey(token), placement);
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AdminTokenContext.Provider value={token}>
        {open ? (
          <AccountAdsEditor accountID={account} onClose={() => {}} />
        ) : (
          <AdminAccountAds accountID={account} accountName="Test account" />
        )}
      </AdminTokenContext.Provider>
    </QueryClientProvider>,
  );
  client.clear();
  return html;
}

test("account overrides keep Gold ad-free and list each saved banner once in language order", () => {
  const summary = render(standard, false);
  assert.match(summary, /Test account/);
  assert.match(summary, /Manage ads/);
  assert.match(summary, /Older versions may still show general ads, including on Gold accounts/);
  assert.doesNotMatch(summary, /Save ad settings/);
  const html = render(selected);
  assert.match(html, /Gold is active/);
  assert.match(html, /Languages without a selection show no banners/);
  assert.match(html, /Banners are currently paused/);
  assert.match(html, /English banner 1 · Selected accounts only.*Dari banner 1.*Pashto banner 1/);
  assert.equal(html.match(/type="checkbox"/g)?.length, 3);
  assert.equal(html.match(/type="checkbox"[^>]*checked/g)?.length, 1);
  assert.match(html, new RegExp(ad("e").image_url));
  assert.doesNotMatch(html, /example.test\/[df]|English banner [23]/);
  assert.doesNotMatch(render(standard), /type="checkbox"|Gold is active/);
  assert.match(render({ ...standard, mode: "off" }), /Hide all banners and the promotion button/);
  const retired = render({ ...selected, tracking_ids: [ad("d").tracking_id] });
  assert.match(retired, /no longer in a carousel/);
  assert.match(retired, /<button [^>]*disabled[^>]*>Save ad settings/);
  const olderOnly = render({ ...selected, tracking_ids: [ad("f").tracking_id] });
  assert.match(olderOnly, /limited to older app versions/);
  assert.match(olderOnly, /<button [^>]*disabled[^>]*>Save ad settings/);
});

test("GET and versioned PUT use the operator token and keep the server in charge of Gold", async () => {
  const requests: unknown[] = [];
  globalThis.fetch = async (input, init) => {
    assert.equal(new URL(String(input)).pathname, `/v1/admin/users/${account}/ads`);
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer " + token);
    if (!init?.method) {
      assert.equal(init?.cache, "no-store");
      return Response.json(standard);
    }
    assert.equal(init.method, "PUT");
    const payload = JSON.parse(String(init.body));
    requests.push(payload);
    return Response.json({ ...selected, mode: payload.mode, tracking_ids: payload.tracking_ids });
  };
  assert.deepEqual(await getAccountAds(token, account), standard);
  const saved = await saveAccountAds(token, account, { ...selected, updated_at: null });
  assert.deepEqual(saved, selected);
  await saveAccountAds(token, account, { ...saved, mode: "off" });
  await saveAccountAds(token, account, { ...saved, mode: "default" });
  assert.deepEqual(requests, [
    { mode: "selected", tracking_ids: selected.tracking_ids, expected_updated_at: null },
    { mode: "off", tracking_ids: [], expected_updated_at: stamp },
    { mode: "default", tracking_ids: [], expected_updated_at: stamp },
  ]);
  assert.notDeepEqual(accountAdsKey(token, account), accountAdsKey(token, "other"));
});

test("unavailable or conflicting account settings never silently revert to defaults", async () => {
  globalThis.fetch = async () => Response.json({ error: "Changed" }, { status: 409 });
  await assert.rejects(saveAccountAds(token, account, selected), ConflictError);
  globalThis.fetch = async () => Response.json({}, { status: 401 });
  await assert.rejects(getAccountAds(token, account), AuthError);
  await assert.rejects(saveAccountAds(token, account, selected), AuthError);
  globalThis.fetch = async () => Response.json({ ...selected, tracking_ids: ["bad-id"] });
  await assert.rejects(getAccountAds(token, account), /incomplete/);
});
