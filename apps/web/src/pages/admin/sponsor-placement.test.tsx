import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AdminTokenContext,
  ConflictError,
  saveSponsorPlacement,
  sponsorPlacementKey,
  type SponsorPlacement as Placement,
} from "./api";
import { SponsorPlacement } from "./SponsorPlacement";

const placement: Placement = {
  button: { enabled: true },
  banner: { enabled: false, rotation_seconds: 7 },
  locales: {
    en: { button_label: "Promote", slides: [] },
    fa: { button_label: "", slides: [] },
    ps: { button_label: "", slides: [] },
  },
  updated_at: "2026-12-15T11:30:04.123456Z",
};
const eligibility = { min_days: 6, min_tallies: 21, min_active_days: 4 };
const configured = { ...placement, banner: { ...placement.banner, eligibility } };

function render(data: Placement) {
  const client = new QueryClient();
  client.setQueryData(sponsorPlacementKey("test"), data);
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AdminTokenContext.Provider value="test">
        <SponsorPlacement />
      </AdminTokenContext.Provider>
    </QueryClientProvider>,
  );
  client.clear();
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

test("banner requirements show the saved minimums even with the banner switched off", () => {
  const text = render(configured);
  assert.match(text, /next Home visit/);
  assert.match(text, /Full days since onboarding 6/);
  assert.match(text, /Tallies saved 21/);
  assert.match(text, /Separate days with saves 4/);
  assert.match(text, /Edit requirements/);
  assert.match(text, /Show banner/);
});

test("an older server keeps the existing editors without advertising unsupported rules", () => {
  const text = render(placement);
  assert.doesNotMatch(text, /Edit requirements|Full days since onboarding/);
  assert.match(text, /Change timing/);
  assert.match(text, /Hide promotion button/);
});

test("saving requirements preserves all languages and the revision used for conflict checks", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      assert.match(String(url), /\/v1\/admin\/sponsor-placement$/);
      assert.equal(init?.method, "PUT");
      assert.deepEqual(JSON.parse(String(init?.body)), {
        button: placement.button,
        banner: { ...placement.banner, eligibility },
        locales: placement.locales,
        expected_updated_at: placement.updated_at,
      });
      return Response.json(configured);
    };
    assert.deepEqual(await saveSponsorPlacement("test", configured), configured);
    globalThis.fetch = async () => Response.json({ error: "Changed" }, { status: 409 });
    await assert.rejects(saveSponsorPlacement("test", configured), ConflictError);
  } finally {
    globalThis.fetch = original;
  }
});
