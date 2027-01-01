import type { Lang } from "./i18n";
import type { LandingPage } from "./landing";

// WhatsApp and Facebook keep a picture for as long as its address stays the
// same. A new design needs a new number. Earlier files stay for older posts.
const GENERAL_VERSION = 7;
const VERSION = 6;

/** What the general picture says. The home page, the download page, invitations and every
 *  bill show it. The server writes these words, too (apps/backend/internal/shared/handler.go). */
export const GENERAL_WORDS: Record<Lang, { gave: string; received: string; free: string }> = {
  fa: { gave: "چقدر دادید؟", received: "چقدر گرفتید؟", free: "به همیشه رایگان" },
  ps: { gave: "څومره مو ورکړل؟", received: "څومره مو واخیستل؟", free: "د تل لپاره وړیا" },
  en: { gave: "How much went out?", received: "How much came in?", free: "Free forever" },
};

/** The general picture in words, for people who can't see it. */
export const generalAlt = (lang: Lang) => {
  const { gave, received, free } = GENERAL_WORDS[lang];
  return `kaata. ${gave} ${received} ${free}`;
};

/** The picture a link to one of the landing pages shows, in public/og. */
export const shareImage = (page: LandingPage, lang: Lang) =>
  page === "home"
    ? `kaata-${lang}-v${GENERAL_VERSION}.png`
    : `kaata-${page}-${lang}-v${VERSION}.png`;
