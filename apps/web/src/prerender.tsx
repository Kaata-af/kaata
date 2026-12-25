import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import { AppOpening } from "./components/AppOpening";
import { I18nProvider, pageWords } from "./lib/i18n";
import { canonicalHref, isEnglishPath, languageHref, type Lang } from "./lib/language";
import { Download } from "./pages/Download";
import { Hawala } from "./pages/Hawala";
import { Home } from "./pages/Home";
import { Inventory } from "./pages/Inventory";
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
function withMetadata(document: string, fields: Record<string, string>) {
  return document.replace(
    /(<meta\s+(?:name|property)="([^"]+)"\s+content=")[^"]*"/g,
    (tag, prefix, key) =>
      Object.hasOwn(fields, key) ? prefix + escapeHtml(fields[key]) + '"' : tag,
  );
}

// No account data goes into the private document. The same mark stays in
// place while React starts, redirects, checks the profile and opens the book.
const opening = renderToStaticMarkup(
  <I18nProvider>
    <AppOpening />
  </I18nProvider>,
);
writeFileSync(
  "dist/_workspace.html",
  shell.replace(root, () => `<div id="root">${opening}</div>`),
);

const pages = [
  { path: "/", Page: Home },
  { path: "/hawala", Page: Hawala },
  { path: "/inventory", Page: Inventory },
  { path: "/download", Page: Download },
  { path: "/privacy", Page: Privacy, title: "Kaata Privacy Policy" },
  { path: "/terms", Page: Terms, title: "Kaata Terms of Service" },
];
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
        ...(path === "/hawala" || path === "/inventory" ? sharePreview(path) : {}),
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

function sharePreview(path: "/hawala" | "/inventory") {
  const words = pageWords("fa", path);
  const { version, alt } = {
    "/hawala": { version: 1, alt: "kaata. همهٔ حواله‌ها در یک دفتر. رایگان امتحان کنید" },
    "/inventory": { version: 1, alt: "kaata. موجودی و قرض در یک دفتر. نمونه را امتحان کنید" },
  }[path];
  const image = `https://kaata.af/og/kaata-${path.slice(1)}-fa-v${version}.png?v=${version}`;
  return {
    "og:title": words.title,
    "og:description": words.description,
    "og:image": image,
    "og:image:secure_url": image,
    "og:image:alt": alt,
    "og:image:width": "960",
    "og:image:height": "504",
    "og:image:type": "image/png",
    "twitter:title": words.title,
    "twitter:description": words.description,
    "twitter:image": image,
    "twitter:image:alt": alt,
  };
}
