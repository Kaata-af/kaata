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
import { BannerForm } from "./SponsorBanners";
import { changeCarousel, makesBannerPublic, MAX_BANNERS } from "./sponsor-carousel";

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
const configured = {
  ...placement,
  banner: { ...placement.banner, eligibility, requirements_enabled: true },
};
const requirementsOff = {
  ...configured,
  banner: { ...configured.banner, requirements_enabled: false },
};
const noMinimums: Placement = {
  ...configured,
  banner: {
    ...configured.banner,
    eligibility: { min_days: 0, min_tallies: 0, min_active_days: 0 },
  },
};
const ad = (id: number) => ({
  image_url: "/v1/sponsor-images/" + String(id).padStart(64, "0"),
  aspect_ratio: 6,
  destination_url: "https://example.test/banner/" + id,
});
const archived = { ...ad(3), tracking_id: "a".repeat(64), locale: "en" as const };
const running: Placement = {
  ...configured,
  banner: { ...configured.banner, enabled: true },
  locales: {
    ...placement.locales,
    en: { button_label: "Promote", slides: [ad(1), ad(2)] },
    fa: { button_label: "تبلیغ", slides: [ad(4)] },
  },
  archived: [archived, { ...ad(5), locale: "fa", tracking_id: "b".repeat(64) }],
};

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

function renderBannerForm(data: Placement, editIndex?: number) {
  const client = new QueryClient();
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AdminTokenContext.Provider value="test">
        <BannerForm
          placement={data}
          slides={data.locales.en.slides}
          editIndex={editIndex}
          busy={false}
          onSave={() => {}}
          onCancel={() => {}}
        />
      </AdminTokenContext.Provider>
    </QueryClientProvider>,
  );
  client.clear();
  return html;
}

test("banner requirements show the saved minimums even with the banner switched off", () => {
  const text = render(configured);
  assert.match(text, /all three minimums for each app installation/);
  assert.match(text, /Gold accounts stay ad-free on updated apps/);
  assert.match(text, /Full days since first check-in 6/);
  assert.match(text, /Tallies created 21/);
  assert.match(text, /Active days in the last 365 4/);
  assert.match(text, /Requirements on/);
  assert.match(text, /Edit requirements/);
  assert.match(text, /Show banner/);
});

test("zero values are shown as no minimum for each banner requirement", () => {
  const text = render(noMinimums);
  assert.match(text, /Set a minimum to 0 to remove that requirement/);
  assert.match(text, /Full days since first check-in No minimum/);
  assert.match(text, /Tallies created No minimum/);
  assert.match(text, /Active days in the last 365 No minimum/);
});

test("turning requirements off keeps the saved minimums visible", () => {
  const text = render(requirementsOff);
  assert.match(text, /Activity minimums are off/);
  assert.match(text, /Requirements off/);
  assert.match(text, /Full days since first check-in 6/);
  assert.match(text, /Tallies created 21/);
  assert.match(text, /Active days in the last 365 4/);
  assert.match(text, /Edit requirements/);
});

test("an older server keeps the existing editors without advertising unsupported rules", () => {
  const text = render(placement);
  assert.doesNotMatch(text, /Edit requirements|Full days since first check-in/);
  assert.match(text, /Change timing/);
  assert.match(text, /Hide promotion button/);
  assert.doesNotMatch(text, /Archived banners/);
  assert.doesNotMatch(text, /Older app versions/);
  const withRules = render({ ...placement, banner: { ...placement.banner, eligibility } });
  assert.match(withRules, /Edit requirements/);
  assert.doesNotMatch(withRules, /Requirements (on|off)|Set a minimum to 0/);
});

test("the older app switch explains anonymous requests and retains both states on save", async () => {
  const allowed = render({ ...running, legacy_enabled: true });
  assert.match(allowed, /Older app versions General ads allowed Stop ads on older versions/);
  assert.match(allowed, /Even Gold accounts and people marked No ads may see general ads/);
  assert.match(allowed, /Individual banner choices don’t apply/);
  assert.match(allowed, /Banners for selected accounts stay hidden/);
  const stopped = render({ ...running, legacy_enabled: false });
  assert.match(stopped, /Older app versions Ads off Allow general ads on older versions/);
  const original = globalThis.fetch;
  try {
    for (const legacy_enabled of [false, true]) {
      const settings = { ...running, legacy_enabled };
      globalThis.fetch = async (_, init) => {
        const body = JSON.parse(String(init?.body));
        assert.equal(body.legacy_enabled, legacy_enabled);
        assert.equal(body.expected_updated_at, running.updated_at);
        assert.deepEqual(body.banner, running.banner);
        assert.deepEqual(body.button, running.button);
        return Response.json(settings);
      };
      assert.equal((await saveSponsorPlacement("test", settings)).legacy_enabled, legacy_enabled);
    }
  } finally {
    globalThis.fetch = original;
  }
});

test("every current banner and only the selected language's archive have quick actions", () => {
  const text = render(running);
  assert.match(text, /English carousel 2 of 8 banners/);
  assert.match(text, /New banner/);
  assert.match(text, /Banner 1 Live .*Edit banner Archive Banner 2 Live .*Edit banner Archive/);
  assert.match(text, /Archived banners \(1\).*banner\/3 Restore Swap/);
  assert.doesNotMatch(text, /banner\/[45]/);
  assert.match(render({ ...configured, archived: [archived] }), /Restore &amp; show/);
});

test("audience restrictions survive archive, restore, duplicate edits and reordering", () => {
  const restricted = { ...archived, selected_only: true };
  const base = { ...running, archived: [restricted] };
  assert.match(render(base), /Archived Selected accounts only/);
  const restored = changeCarousel(base, "en", { type: "put", slide: restricted });
  assert.ok(!("error" in restored));
  assert.match(render(restored), /Banner 3 Live Selected accounts only/);
  assert.equal(makesBannerPublic(base, restored), false);
  const moved = changeCarousel(restored, "en", { type: "move", index: 2, offset: -1 });
  assert.ok(!("error" in moved));
  assert.equal(makesBannerPublic(restored, moved), false);
  const duplicates = {
    ...running,
    locales: { ...running.locales, en: { button_label: "Ad", slides: [ad(1), ad(1)] } },
  };
  const edited = changeCarousel(duplicates, "en", {
    type: "put",
    index: 1,
    slide: { ...ad(1), selected_only: true },
  });
  assert.ok(!("error" in edited));
  assert.ok(edited.locales.en.slides.every((ad) => ad.selected_only));
  assert.equal(makesBannerPublic(edited, duplicates), true, "Undo requires confirmation");
  const reuploaded = changeCarousel(base, "en", { type: "put", slide: ad(3) });
  assert.ok(!("error" in reuploaded));
  assert.equal(makesBannerPublic(base, reuploaded), true, "Re-upload requires confirmation");
  const widened = changeCarousel(restored, "en", { type: "put", slide: ad(3), index: 2 });
  assert.ok(!("error" in widened));
  assert.equal(makesBannerPublic(restored, widened), true, "Public edit requires confirmation");
});

test("app audiences are shown and retained through edits, reordering, archive restore and swaps", () => {
  const older = { ...archived, app_audience: "legacy" as const };
  const updated = { ...ad(2), app_audience: "modern" as const, selected_only: true };
  const base: Placement = {
    ...running,
    legacy_enabled: false,
    supports_app_audience: true,
    locales: { ...running.locales, en: { button_label: "Promote", slides: [ad(1), updated] } },
    archived: [older],
  };
  assert.match(render(base), /Set each banner’s app versions in its editor/);
  assert.match(render(base), /Banner 1 Live Older and updated apps/);
  assert.match(render(base), /Banner 2 Live Selected accounts only Updated apps only/);
  assert.match(render(base), /Archived Older apps only/);

  const restored = changeCarousel(base, "en", { type: "put", slide: older });
  assert.ok(!("error" in restored));
  assert.match(render(restored), /Banner 3 Paused Older apps only/);
  const moved = changeCarousel(restored, "en", { type: "move", index: 2, offset: -1 });
  assert.ok(!("error" in moved));
  assert.equal(moved.locales.en.slides[1].app_audience, "legacy");
  assert.equal(moved.locales.en.slides[2].app_audience, "modern");
  const swapped = changeCarousel(base, "en", { type: "put", index: 1, slide: older });
  assert.ok(!("error" in swapped));
  assert.equal(swapped.locales.en.slides[1].app_audience, "legacy");

  assert.doesNotMatch(renderBannerForm(running), /name="app_audience"/);
  assert.match(renderBannerForm(base), /<option value="all" selected="">/);
  const updatedForm = renderBannerForm(base, 1);
  assert.match(updatedForm, /<option value="modern" selected="">/);
  assert.match(updatedForm, /<option value="legacy" disabled="">/);
  assert.match(updatedForm, /Selected accounts can see their banners on updated apps only/);
  const olderForm = renderBannerForm(restored, 2);
  assert.match(olderForm, /<option value="legacy" selected="">/);
  const accountsInput = olderForm.match(/<input\b[^>]*name="selected_only"[^>]*>/)?.[0];
  assert.match(accountsInput ?? "", /disabled=""/);
  assert.match(olderForm, /Ads are off on older apps/);
  assert.deepEqual(
    changeCarousel(base, "en", { type: "put", slide: { ...older, selected_only: true } }),
    {
      error: "Banners for older apps can’t be limited to selected accounts.",
    },
  );

  const duplicates: Placement = {
    ...base,
    locales: {
      ...base.locales,
      en: { ...base.locales.en, slides: [updated, updated] },
    },
  };
  const edited = changeCarousel(duplicates, "en", {
    type: "put",
    index: 1,
    slide: { ...updated, app_audience: undefined },
  });
  assert.ok(!("error" in edited));
  assert.ok(edited.locales.en.slides.every((ad) => ad.app_audience === undefined));
  assert.ok(edited.locales.en.slides.every((ad) => ad.selected_only));
});

test("placement saves require a server that confirms requested app audiences", async () => {
  const original = globalThis.fetch;
  const scoped: Placement = {
    ...running,
    supports_app_audience: true,
    locales: {
      ...running.locales,
      en: {
        ...running.locales.en,
        slides: [
          { ...ad(1), app_audience: "all" },
          { ...ad(2), app_audience: "legacy" },
        ],
      },
    },
  };
  const canonical: Placement = {
    ...scoped,
    locales: {
      ...scoped.locales,
      en: { ...scoped.locales.en, slides: [ad(1), scoped.locales.en.slides[1]] },
    },
  };
  try {
    globalThis.fetch = async () =>
      assert.fail("Unsupported restrictions must never reach the server");
    await assert.rejects(
      saveSponsorPlacement("test", { ...scoped, supports_app_audience: undefined }),
      /does not support banner app audiences/,
    );
    globalThis.fetch = async (_, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.supports_app_audience, true);
      assert.equal("app_audience" in body.locales.en.slides[0], false);
      assert.equal(body.locales.en.slides[1].app_audience, "legacy");
      return Response.json(canonical);
    };
    assert.deepEqual(await saveSponsorPlacement("test", scoped), canonical);
    globalThis.fetch = async () => Response.json(running);
    await assert.rejects(
      saveSponsorPlacement("test", scoped),
      /didn’t confirm the saved app audiences/,
    );
    globalThis.fetch = async () => Response.json({ ...running, supports_app_audience: true });
    await assert.rejects(
      saveSponsorPlacement("test", scoped),
      /didn’t confirm the saved app audiences/,
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("the ad indicator defaults on, reflects saved settings and survives carousel changes", () => {
  const hidden = { ...archived, hide_ad_indicator: true };
  const base = { ...running, archived: [hidden] };
  assert.match(render(base), /Archived Ad indicator hidden/);
  const restored = changeCarousel(base, "en", { type: "put", slide: hidden });
  assert.ok(!("error" in restored));
  assert.match(render(restored), /Banner 3 Live Ad indicator hidden/);
  const moved = changeCarousel(restored, "en", { type: "move", index: 2, offset: -1 });
  assert.ok(!("error" in moved));
  assert.equal(moved.locales.en.slides[1].hide_ad_indicator, true);
  const swap = changeCarousel(base, "en", { type: "put", slide: hidden, index: 0 });
  assert.ok(!("error" in swap));
  assert.equal(swap.locales.en.slides[0].hide_ad_indicator, true);

  const indicatorInput = (html: string) =>
    html.match(/<input\b[^>]*name="show_ad_indicator"[^>]*>/)?.[0];
  const freshForm = renderBannerForm(restored);
  assert.match(freshForm, /Show ad indicator/);
  assert.match(freshForm, /Keep it on for third-party ads/);
  assert.match(indicatorInput(freshForm) || "", /checked=""/);
  assert.match(indicatorInput(renderBannerForm(restored, 0)) || "", /checked=""/);
  const hiddenInput = indicatorInput(renderBannerForm(restored, 2));
  assert.ok(hiddenInput);
  assert.doesNotMatch(hiddenInput, /checked/);

  const duplicates = {
    ...running,
    locales: { ...running.locales, en: { button_label: "Ad", slides: [hidden, hidden] } },
  };
  const shown = changeCarousel(duplicates, "en", {
    type: "put",
    index: 1,
    slide: { ...hidden, hide_ad_indicator: false },
  });
  assert.ok(!("error" in shown));
  assert.ok(shown.locales.en.slides.every((ad) => !ad.hide_ad_indicator));
  assert.ok(shown.locales.en.slides.every((ad) => ad.tracking_id === hidden.tracking_id));
});

test("animated banners offer opt-in previews in both the carousel and the archive", () => {
  const poster = { poster_url: ad(9).image_url };
  const text = render({
    ...running,
    locales: {
      ...running.locales,
      en: { ...running.locales.en, slides: [ad(1), { ...ad(2), ...poster }] },
    },
    archived: [{ ...archived, ...poster }],
  });
  assert.equal(text.match(/Silent loop Play preview/g)?.length, 2);
  assert.doesNotMatch(text, /Show still/);
});

test("full videos stay distinct from direct links and other clips with the same cover", () => {
  const clip = { ...ad(1), video_url: "/v1/sponsor-videos/" + "a".repeat(64) + ".mp4" };
  const other = { ...clip, video_url: clip.video_url.replace(/a{64}/, "b".repeat(64)) };
  const withClip = changeCarousel(running, "en", { type: "put", slide: clip });
  assert.ok(!("error" in withClip));
  assert.ok("error" in changeCarousel(withClip, "en", { type: "put", slide: clip }));
  const withBoth = changeCarousel(withClip, "en", { type: "put", slide: other });
  assert.ok(!("error" in withBoth));
  const removed = changeCarousel(withBoth, "en", { type: "archive", index: 2 });
  assert.ok(!("error" in removed));
  assert.deepEqual(removed.locales.en.slides, [ad(1), ad(2), other]);
  const text = render({ ...removed, archived: [{ ...archived, ...clip }] });
  assert.equal(text.match(/Preview full video/g)?.length, 2);
});

test("archiving, moving and swapping target just the chosen language and keep the revision", () => {
  const removed = changeCarousel(running, "en", { type: "archive", index: 0 });
  assert.ok(!("error" in removed));
  assert.deepEqual(removed.locales.en.slides, [ad(2)]);
  assert.deepEqual(removed.locales.fa, running.locales.fa);
  assert.equal(removed.banner.enabled, true);
  const moved = changeCarousel(running, "en", { type: "move", index: 1, offset: -1 });
  assert.ok(!("error" in moved));
  assert.deepEqual(moved.locales.en.slides, [ad(2), ad(1)]);
  const swap = changeCarousel(running, "en", { type: "put", slide: archived, index: 1 });
  assert.ok(!("error" in swap));
  assert.deepEqual(swap.locales.en.slides, [ad(1), archived]);
  assert.deepEqual(swap.banner, running.banner);
  assert.deepEqual(swap.button, running.button);
  assert.equal(swap.updated_at, running.updated_at);
  assert.deepEqual(running.locales.en.slides, [ad(1), ad(2)]);
});

test("archiving the last ad turns off banners, restoring it shows it, manual pauses survive swaps", () => {
  const first = changeCarousel(configured, "en", { type: "put", slide: archived });
  assert.ok(!("error" in first));
  assert.equal(first.banner.enabled, true);
  const empty = changeCarousel(first, "en", { type: "archive", index: 0 });
  assert.ok(!("error" in empty));
  assert.deepEqual(empty, configured);
  const paused = { ...running, banner: { ...running.banner, enabled: false } };
  for (const index of [undefined, 0]) {
    const change = changeCarousel(paused, "en", { type: "put", slide: archived, index });
    assert.ok(!("error" in change));
    assert.equal(change.banner.enabled, false);
  }
});

test("a full carousel offers a swap without dropping a banner or adding a duplicate", () => {
  const full = {
    ...running,
    locales: {
      ...running.locales,
      en: {
        ...running.locales.en,
        slides: Array.from({ length: MAX_BANNERS }, (_, i) => ad(i + 10)),
      },
    },
  };
  const text = render(full);
  assert.match(text, /Swap/);
  assert.doesNotMatch(text, /banner\/3 Restore/);
  assert.ok("error" in changeCarousel(full, "en", { type: "put", slide: archived }));
  assert.ok("error" in changeCarousel(full, "en", { type: "put", slide: ad(10), index: 3 }));
  const swapped = changeCarousel(full, "en", { type: "put", slide: archived, index: 3 });
  assert.ok(!("error" in swapped));
  assert.equal(swapped.locales.en.slides.length, MAX_BANNERS);
  assert.equal(swapped.locales.en.slides[3], archived);
});

test("restore saves the video, cover, link and indicator without resubmitting archive or tracking metadata", async () => {
  const original = globalThis.fetch;
  try {
    const clip = {
      ...archived,
      selected_only: true,
      hide_ad_indicator: true,
      video_url: "/v1/sponsor-videos/" + "a".repeat(64) + ".mp4",
    };
    const restored = changeCarousel(running, "en", { type: "put", slide: clip });
    assert.ok(!("error" in restored));
    globalThis.fetch = async (url, init) => {
      assert.match(String(url), /\/v1\/admin\/sponsor-placement$/);
      assert.equal(init?.method, "PUT");
      const body = JSON.parse(String(init.body));
      assert.equal(body.expected_updated_at, running.updated_at);
      assert.equal(body.supports_video, true);
      assert.equal(body.supports_audience, true);
      assert.equal(body.supports_ad_indicator, true);
      assert.equal("archived" in body, false);
      assert.deepEqual(body.locales.en.slides[0], {
        image_url: ad(1).image_url,
        destination_url: ad(1).destination_url,
      });
      assert.deepEqual(body.locales.en.slides.at(-1), {
        image_url: archived.image_url,
        destination_url: archived.destination_url,
        video_url: clip.video_url,
        selected_only: true,
        hide_ad_indicator: true,
      });
      return Response.json({ ...restored, archived: [] });
    };
    assert.deepEqual((await saveSponsorPlacement("test", restored)).archived, []);
    const shown = changeCarousel(restored, "en", {
      type: "put",
      index: restored.locales.en.slides.length - 1,
      slide: { ...clip, hide_ad_indicator: false },
    });
    assert.ok(!("error" in shown));
    globalThis.fetch = async (_, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.supports_ad_indicator, true);
      assert.equal("hide_ad_indicator" in body.locales.en.slides.at(-1), false);
      return Response.json(shown);
    };
    await saveSponsorPlacement("test", shown);
  } finally {
    globalThis.fetch = original;
  }
});

test("saving requirements preserves all languages and the revision used for conflict checks", async () => {
  const original = globalThis.fetch;
  try {
    for (const settings of [configured, noMinimums, requirementsOff]) {
      globalThis.fetch = async (url, init) => {
        assert.match(String(url), /\/v1\/admin\/sponsor-placement$/);
        assert.equal(init?.method, "PUT");
        assert.deepEqual(JSON.parse(String(init?.body)), {
          button: placement.button,
          banner: settings.banner,
          locales: placement.locales,
          expected_updated_at: placement.updated_at,
          supports_video: true,
          supports_audience: true,
          supports_ad_indicator: true,
        });
        return Response.json(settings);
      };
      assert.deepEqual(await saveSponsorPlacement("test", settings), settings);
    }
    globalThis.fetch = async () => Response.json(configured);
    await assert.rejects(saveSponsorPlacement("test", requirementsOff), /did not confirm/);
    globalThis.fetch = async () => Response.json({ error: "Changed" }, { status: 409 });
    await assert.rejects(saveSponsorPlacement("test", configured), ConflictError);
  } finally {
    globalThis.fetch = original;
  }
});
