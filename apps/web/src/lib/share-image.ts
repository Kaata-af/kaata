import type { Lang } from "./i18n";
import type { LandingPage } from "./landing";

// WhatsApp and Facebook keep a picture for as long as its address stays the
// same. A new design needs a new number. Earlier files stay for older posts.
const VERSION = 6;

// Their Dari and Pashto words still wait for the translation. Until then a link
// in those languages shows the picture of the main page. Empty this list when
// scripts/render-social-images.mjs has made the pictures.
const WAITING: readonly LandingPage[] = ["pricing", "links"];

/** The page whose picture and headline a link to this page shows. */
export const sharedPage = (page: LandingPage, lang: Lang): LandingPage =>
  lang !== "en" && WAITING.includes(page) ? "home" : page;

/** The picture a link to one of the landing pages shows, in public/og. */
export const shareImage = (page: LandingPage, lang: Lang) =>
  `kaata-${page}-${lang}-v${VERSION}.png`;
