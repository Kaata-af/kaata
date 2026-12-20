import type { Lang } from "../../lib/language";
import type { SponsorPlacement, SponsorSlide } from "./api";

export const MAX_BANNERS = 8;

export function hasBanners(placement: SponsorPlacement) {
  return Object.values(placement.locales).some(({ slides }) => slides.length > 0);
}

type Change =
  | { type: "archive"; index: number }
  | { type: "move"; index: number; offset: -1 | 1 }
  | { type: "put"; slide: SponsorSlide; index?: number };

function sameAd(a: SponsorSlide, b: SponsorSlide) {
  return (
    a.image_url === b.image_url &&
    a.destination_url === b.destination_url &&
    (a.video_url || "") === (b.video_url || "")
  );
}

// Check every path to publication, including Undo and re-uploading archived
// artwork. Changing a banner's position alone does not change its audience.
export function makesBannerPublic(previous: SponsorPlacement, next: SponsorPlacement) {
  return (["en", "fa", "ps"] as const).some((language) => {
    const before = previous.locales[language].slides;
    const after = next.locales[language].slides;
    const archived = previous.archived?.filter((ad) => ad.locale === language && ad.selected_only);
    return after.some((ad, index) => {
      if (ad.selected_only || before.some((old) => !old.selected_only && sameAd(ad, old)))
        return false;
      return (
        before[index]?.selected_only ||
        before.some((old) => old.selected_only && sameAd(ad, old)) ||
        archived?.some((old) => sameAd(ad, old))
      );
    });
  });
}

// The server archives displaced creatives as part of the same revision-checked
// write. Never send a temporary empty carousel during a swap.
export function changeCarousel(
  placement: SponsorPlacement,
  language: Lang,
  change: Change,
): SponsorPlacement | { error: string } {
  const current = placement.locales[language];
  let slides = [...current.slides];
  const index = change.index;
  if (index !== undefined && !slides[index]) return { error: "Choose a banner in this carousel." };
  if (change.type === "put" && change.slide.app_audience === "legacy" && change.slide.selected_only)
    return { error: "Banners for older apps can’t be limited to selected accounts." };
  if (change.type === "archive") {
    // Legacy editors allowed duplicates. All copies share one analytics ID.
    const removed = slides[change.index];
    slides = slides.filter((item) => !sameAd(item, removed));
  } else if (change.type === "move") {
    const to = change.index + change.offset;
    if (!slides[to]) return { error: "That banner cannot move any further." };
    [slides[change.index], slides[to]] = [slides[to], slides[change.index]];
  } else if (index !== undefined && sameAd(slides[index], change.slide)) {
    // Settings-only edits must update every occurrence of a legacy duplicate.
    slides = slides.map((item) =>
      sameAd(item, change.slide)
        ? {
            ...item,
            selected_only: change.slide.selected_only,
            hide_ad_indicator: change.slide.hide_ad_indicator,
            app_audience: change.slide.app_audience,
          }
        : item,
    );
  } else {
    if (slides.some((item, position) => position !== index && sameAd(item, change.slide))) {
      return { error: "This banner is already in the carousel." };
    }
    if (index === undefined && slides.length >= MAX_BANNERS) {
      return { error: "The carousel is full. Choose a banner to replace." };
    }
    slides[index ?? slides.length] = change.slide;
  }
  const locales = { ...placement.locales, [language]: { ...current, slides } };
  const anyLeft = Object.values(locales).some((locale) => locale.slides.length > 0);
  // Publishing the first ad is explicit. Adding to a paused carousel must
  // never also switch other languages back on.
  const enabled = anyLeft && (placement.banner.enabled || !hasBanners(placement));
  return { ...placement, locales, banner: { ...placement.banner, enabled } };
}
