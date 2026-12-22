import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import { AppOpening } from "./components/AppOpening";
import { I18nProvider, TABLES } from "./lib/i18n";
import { Download } from "./pages/Download";
import { Hawala } from "./pages/Hawala";
import { Home } from "./pages/Home";
import { Inventory } from "./pages/Inventory";
import { Privacy } from "./pages/Privacy";
import { Terms } from "./pages/Terms";

// Anonymous readers can see the public pages before JavaScript loads. The SPA
// still mounts normally to pick up the visitor's language, device and session.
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

mkdirSync("dist/_public", { recursive: true });
for (const { location, file, Page, title } of [
  { location: "/", file: "home", Page: Home },
  { location: "/hawala", file: "hawala", Page: Hawala, title: TABLES.en["hawala.title"] },
  {
    location: "/inventory",
    file: "inventory",
    Page: Inventory,
    title: TABLES.en["inventory.title"],
  },
  { location: "/download", file: "download", Page: Download, title: TABLES.en["download.title"] },
  { location: "/privacy", file: "privacy", Page: Privacy, title: "Kaata Privacy Policy" },
  { location: "/terms", file: "terms", Page: Terms, title: "Kaata Terms of Service" },
]) {
  const content = renderToStaticMarkup(
    <StaticRouter location={location}>
      <I18nProvider pathname={location}>
        <Page />
      </I18nProvider>
    </StaticRouter>,
  );
  let document = title
    ? shell
        .replace(/<title>.*?<\/title>/, () => `<title>${escapeHtml(title)}</title>`)
        .replace(
          'rel="canonical" href="https://kaata.af/"',
          `rel="canonical" href="https://kaata.af${location}"`,
        )
    : shell;
  if (Page === Download) {
    document = withMetadata(document, { description: TABLES.en["download.sub"] });
  } else if (file === "hawala" || file === "inventory") {
    const { version, alt } = {
      hawala: { version: 1, alt: "kaata. همهٔ حواله‌ها در یک دفتر. رایگان امتحان کنید" },
      inventory: { version: 1, alt: "kaata. موجودی و قرض در یک دفتر. نمونه را امتحان کنید" },
    }[file];
    const image = `https://kaata.af/og/kaata-${file}-fa-v${version}.png?v=${version}`;
    document = withMetadata(document, {
      description: TABLES.en[`${file}.sub`],
      "og:url": `https://kaata.af${location}`,
      "og:title": TABLES.fa[`${file}.title`],
      "og:description": TABLES.fa[`${file}.sub`],
      "og:image": image,
      "og:image:secure_url": image,
      "og:image:alt": alt,
      "og:image:width": "960",
      "og:image:height": "504",
      "og:image:type": "image/png",
      "twitter:title": TABLES.fa[`${file}.title`],
      "twitter:description": TABLES.fa[`${file}.sub`],
      "twitter:image": image,
      "twitter:image:alt": alt,
    });
  }
  writeFileSync(
    `dist/_public/${file}.html`,
    document.replace(root, () => `<div id="root">${content}</div>`),
  );
}
