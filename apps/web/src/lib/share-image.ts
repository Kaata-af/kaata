import type { Lang } from "./i18n";
import type { LandingPage } from "./landing";

// WhatsApp and Facebook keep a picture for as long as its address stays the
// same. A new design needs a new number. Earlier files stay for older posts.
const VERSION = 6;

/** The picture a link to one of the landing pages shows, in public/og. */
export const shareImage = (page: LandingPage, lang: Lang) =>
  `kaata-${page}-${lang}-v${VERSION}.png`;
