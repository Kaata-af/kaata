export type Lang = "en" | "fa" | "ps";

// Every public page also has an address for each language: kaata.af/af/hawala.
// Dari uses "af", because that is what people in Afghanistan type.
export const LANGUAGE_BASES = { fa: "/af", ps: "/ps", en: "/en" } as const;
const NAMED_LANGUAGES: Record<string, Lang> = { af: "fa", fa: "fa", ps: "ps", en: "en" };

export const SITE_PATHS = [
  "/",
  "/personal",
  "/inventory",
  "/hawala",
  "/pricing",
  "/links",
  "/download",
  "/privacy",
  "/terms",
  "/delete-account",
] as const;
// What people type or pass on when they mean Kaata on a computer.
const WORKSPACE_PATHS = ["/web", "/login"];
// These documents exist in English only.
const ENGLISH_PATHS = ["/privacy", "/terms", "/delete-account"];

const plainPath = (path: string) => path.toLowerCase().replace(/\/+$/, "") || "/";
export const isSitePath = (path: string) =>
  (SITE_PATHS as readonly string[]).includes(plainPath(path));
export const isEnglishPath = (path: string) => ENGLISH_PATHS.includes(plainPath(path));

/** A public page's address in one language. "/" becomes "/af", not "/af/". */
export function languageHref(base: string, path: string): string {
  return base && path === "/" ? base : base + path;
}

/** The address search engines keep. The plain address is the Dari one. */
export function canonicalHref(base: string, path: string): string {
  const own = base === LANGUAGE_BASES.fa || isEnglishPath(path) ? "" : base;
  return `https://kaata.af${languageHref(own, plainPath(path))}`;
}

/** The same visit in another language. */
export function inLanguage(
  lang: Lang,
  { pathname, search, hash }: Pick<URL, "pathname" | "search" | "hash">,
): string {
  const query = new URLSearchParams(search);
  query.delete("lang");
  const rest = query.toString();
  return languageHref(LANGUAGE_BASES[lang], pathname) + (rest && `?${rest}`) + hash;
}

export type SiteAddress = {
  /** "/af", "/ps" or "/en" when the address names a language, otherwise "". */
  base: string;
  lang?: Lang;
  /** The one form Kaata uses for this address. */
  href: string;
  /** Accounts, bills and invitations have one address. Load that instead. */
  elsewhere?: boolean;
};

/** Reads the language in an address, such as /ps/hawala or an older ?lang=ps. */
export function siteAddress({
  pathname,
  search,
  hash,
}: Pick<URL, "pathname" | "search" | "hash">): SiteAddress {
  const [, named, rest = ""] = /^\/(af|fa|ps|en)(\/.*)?$/i.exec(pathname) ?? [];
  if (WORKSPACE_PATHS.includes(plainPath(named ? rest : pathname)))
    return { base: "", href: "/app" + search + hash, elsewhere: true };
  if (named) {
    if (/^\/(?:app|admin|i|t|v|v2|v3)(?:\/|$)/i.test(rest))
      return { base: "", href: rest + search + hash, elsewhere: true };
    const lang = NAMED_LANGUAGES[named.toLowerCase()];
    const base = LANGUAGE_BASES[lang];
    return { base, lang, href: languageHref(base, rest || "/") + search + hash };
  }
  const asked = new URLSearchParams(search).get("lang")?.toLowerCase();
  const lang = asked && NAMED_LANGUAGES[asked];
  if (lang && isSitePath(pathname) && !pricingLinkLanguage({ pathname, search, hash }))
    return { base: LANGUAGE_BASES[lang], lang, href: inLanguage(lang, { pathname, search, hash }) };
  return { base: "", href: pathname + search + hash };
}

// Only the public comparison links published in the three Gold banners carry
// a temporary language. Other routes, fragments and campaigns keep their defaults.
export function pricingLinkLanguage({
  pathname,
  search,
  hash,
}: Pick<URL, "pathname" | "search" | "hash">) {
  if (pathname !== "/" || hash !== "#pricing") return;
  return (["en", "fa", "ps"] as const).find((lang) => search === `?lang=${lang}`);
}

/** Canonical language for stored choices and browser/snapshot locale tags. */
export function languageForLocale(value: string | null | undefined): Lang | undefined {
  const primary = (value ?? "").trim().toLowerCase().split(/[-_]/)[0];
  if (primary === "ps") return "ps";
  if (primary === "fa" || primary === "prs") return "fa";
  return primary === "en" ? "en" : undefined;
}

// What the page is written in now, for words that are made outside a component,
// such as the unit of a metal. The page's one language provider sets it.
let shown: Lang = "en";
export const shownLanguage = () => shown;
export function setShownLanguage(lang: Lang) {
  shown = lang;
}

export function isRtlLanguage(lang: Lang): boolean {
  return lang !== "en";
}

// Most phones in Afghanistan are set to English, also when their owner doesn't
// read it. A new visitor gets Dari, or Pashto when the phone asks for that.
// English is for people who choose it or open an address with /en.
export function visitorLanguage(stored: string | null, browserLanguages: readonly string[]): Lang {
  const saved = languageForLocale(stored);
  if (saved) return saved;
  const known = browserLanguages.map(languageForLocale);
  return known.find((lang) => lang && lang !== "en") ?? "fa";
}

export function detectLanguage(stored: string | null, browserLanguages: readonly string[]): Lang {
  const saved = languageForLocale(stored);
  if (saved) return saved;
  for (const locale of browserLanguages) {
    const language = languageForLocale(locale);
    if (language) return language;
  }
  return "en";
}
