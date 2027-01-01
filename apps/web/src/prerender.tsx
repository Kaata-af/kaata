import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import { appFiles } from "./app-files";
import { AppOpening } from "./components/AppOpening";
import { appearanceScript } from "./lib/appearance";
import { I18nProvider, pageWords } from "./lib/i18n";
import type { LandingPage } from "./lib/landing";
import { canonicalHref, isEnglishPath, languageHref, type Lang } from "./lib/language";
import { generalAlt, shareImage } from "./lib/share-image";
import { Download } from "./pages/Download";
import { Hawala } from "./pages/Hawala";
import { counterCopy } from "./pages/hawala-copy";
import { Home } from "./pages/Home";
import { homeCopy } from "./pages/home-copy";
import { Inventory } from "./pages/Inventory";
import { stockCopy } from "./pages/inventory-demo-copy";
import { Links } from "./pages/Links";
import { linksCopy } from "./pages/links-copy";
import { Personal } from "./pages/Personal";
import { personalCopy } from "./pages/personal-copy";
import { pricingCopy } from "./pages/pricing-copy";
import { PricingPage } from "./pages/PricingPage";
import { Privacy } from "./pages/Privacy";
import { Terms } from "./pages/Terms";

// Anonymous readers can see the public pages before JavaScript loads, in the
// language of the address. The SPA still mounts normally to pick up the
// visitor's saved language, device and session.
const root = '<div id="root"></div>';
const shell = readFileSync("dist/index.html", "utf8");
if (!shell.includes(root)) throw new Error("The built HTML is missing the Kaata root element");

function escapeHtml(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

// Replace the shell's existing tags, so crawlers never see two competing previews.
// A list fills the tags that repeat, one after the other.
type Metadata = Record<string, string | string[]>;
function withMetadata(document: string, fields: Metadata) {
  const used = new Map<string, number>();
  return document.replace(
    /(<meta\s+(?:name|property)="([^"]+)"\s+content=")[^"]*"/g,
    (tag, prefix, key) => {
      if (!Object.hasOwn(fields, key)) return tag;
      const nth = used.get(key) ?? 0;
      used.set(key, nth + 1);
      return prefix + escapeHtml([fields[key]].flat()[nth]) + '"';
    },
  );
}

// No account data goes into the private document. The same mark stays in
// place while React starts, redirects, checks the profile and opens the book.
// Its own small script comes first, for the people who chose the dark look.
const scheme = '<meta name="color-scheme" content="only light" />';
if (!shell.includes(scheme)) throw new Error("The built HTML is missing its color scheme");
const opening = renderToStaticMarkup(
  <I18nProvider>
    <AppOpening />
  </I18nProvider>,
);
const workspace = shell
  .replace(scheme, () => `${scheme}<script>${appearanceScript}</script>`)
  .replace(root, () => `<div id="root">${opening}</div>`);

// The worker keeps this page and its files in browsers that work offline. False
// sends one instead that deletes them and removes itself, for the case that the
// saved page ever has to go.
const KEEP_APP = true;
const files = appFiles(JSON.parse(readFileSync("dist/chunks.json", "utf8")));
rmSync("dist/chunks.json");
// The Caddyfile is part of it, because the page is kept with its headers.
const version = createHash("sha256")
  .update([workspace, ...files, readFileSync("Caddyfile", "utf8")].join("\n"))
  .update(readFileSync("dist/logo.png"))
  .digest("hex")
  .slice(0, 16);
writeFileSync(
  "dist/_workspace.html",
  workspace.replace(scheme, () => `${scheme}<meta name="kaata-version" content="${version}" />`),
);
writeFileSync(
  "dist/app-sw.js",
  KEEP_APP
    ? readFileSync("src/app-sw.js", "utf8")
        .replace('"__VERSION__"', () => JSON.stringify(version))
        .replace("__FILES__", () => JSON.stringify(files, null, 2))
    : readFileSync("src/app-sw-off.js", "utf8"),
);

const pages = [
  { path: "/", Page: Home },
  { path: "/personal", Page: Personal },
  { path: "/inventory", Page: Inventory },
  { path: "/hawala", Page: Hawala },
  { path: "/pricing", Page: PricingPage },
  { path: "/links", Page: Links },
  { path: "/download", Page: Download },
  { path: "/privacy", Page: Privacy, title: "Kaata Privacy Policy" },
  { path: "/terms", Page: Terms, title: "Kaata Terms of Service" },
];
// The pages with a picture of their own, and the headline on it.
const headlines: Record<LandingPage, Record<Lang, { title: string }>> = {
  home: homeCopy,
  personal: personalCopy,
  inventory: stockCopy,
  hawala: counterCopy,
  pricing: pricingCopy,
  links: linksCopy,
};
// The plain address is in Dari. /fa isn't one of ours, but people try it.
const editions: { base: string; lang: Lang; also?: string }[] = [
  { base: "", lang: "fa" },
  { base: "/af", lang: "fa", also: "/fa" },
  { base: "/ps", lang: "ps" },
  { base: "/en", lang: "en" },
];

for (const { path, Page, title } of pages) {
  const legal = isEnglishPath(path);
  for (const { base, also, ...edition } of editions) {
    const lang = legal && !base ? "en" : edition.lang;
    const content = renderToStaticMarkup(
      <StaticRouter basename={base || "/"} location={languageHref(base, path)}>
        <I18nProvider pathname={path} base={base} initial={lang}>
          <Page />
        </I18nProvider>
      </StaticRouter>,
    );
    const words = pageWords(lang, path);
    const address = canonicalHref(base, path);
    const others = legal
      ? []
      : Object.entries({ fa: "", ps: "/ps", en: "/en", "x-default": "" }).map(
          ([code, other]) =>
            `<link rel="alternate" hreflang="${code}" href="${canonicalHref(other, path)}" />`,
        );
    const document = withMetadata(
      shell
        .replace('<html lang="en">', `<html lang="${lang}" dir="${lang === "en" ? "ltr" : "rtl"}">`)
        .replace(/<title>.*?<\/title>/, () => `<title>${escapeHtml(title ?? words.title)}</title>`)
        .replace(
          '<link rel="canonical" href="https://kaata.af/" />',
          [`<link rel="canonical" href="${address}" />`, ...others].join("\n    "),
        ),
      {
        description: words.description,
        "og:url": address,
        ...(legal ? {} : sharePreview(path, lang)),
      },
    ).replace(root, () => `<div id="root">${content}</div>`);
    for (const folder of [base, also]) {
      if (folder === undefined) continue;
      const target = `dist/_public${languageHref(folder, path === "/" ? "" : path)}`;
      mkdirSync(target, { recursive: true });
      writeFileSync(`${target}/index.html`, document);
    }
  }
}

// What a link to this page shows on WhatsApp and Facebook, in its own language.
function sharePreview(path: string, lang: Lang): Metadata {
  // The Dari download link goes around on WhatsApp the most. It keeps the
  // general preview from the shell.
  if (path === "/download" && lang === "fa") return {};
  const { title, description } = pageWords(lang, path);
  const own = (Object.keys(headlines) as LandingPage[]).find((page) => path === "/" + page);
  const page = own ?? "home";
  const image = "https://kaata.af/og/" + shareImage(page, lang);
  const alt = page === "home" ? generalAlt(lang) : "kaata. " + headlines[page][lang].title;
  const locales: Record<Lang, string> = { fa: "fa_AF", ps: "ps_AF", en: "en_US" };
  return {
    "og:title": title,
    "og:description": description,
    "og:image": image,
    "og:image:secure_url": image,
    "og:image:alt": alt,
    "og:locale": locales[lang],
    "og:locale:alternate": Object.values(locales).filter((locale) => locale !== locales[lang]),
    "twitter:title": title,
    "twitter:description": description,
    "twitter:image": image,
    "twitter:image:alt": alt,
  };
}
