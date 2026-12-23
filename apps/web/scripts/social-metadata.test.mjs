import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const image = "https://kaata.af/og/kaata-fa-v5.png?v=5";
function readTags(document) {
  return [...document.matchAll(/<meta\b[\s\S]*?>/g)].map(([tag]) =>
    Object.fromEntries(
      [...tag.matchAll(/([\w:.-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value]),
    ),
  );
}
const tags = readTags(html);
const metadata = (items = tags) =>
  new Map(
    items
      .filter((tag) => tag.property || tag.name)
      .map((tag) => [tag.property ?? tag.name, tag.content]),
  );

test("static social metadata uses the Persian large-image preview without changing brand icons", () => {
  const meta = metadata();
  for (const key of ["og:title", "og:description", "twitter:title", "twitter:description"]) {
    assert.ok(
      meta.get(key).includes("به همیشه رایگان"),
      key + " uses the Dari free forever wording",
    );
    assert.ok(!meta.get(key).includes("برای همیشه"), key + " uses the requested Dari wording");
    assert.ok(/[\u0600-\u06ff]/.test(meta.get(key)));
  }
  assert.equal(meta.get("og:image"), image);
  assert.equal(meta.get("og:image:secure_url"), image);
  assert.equal(meta.get("twitter:image"), image);
  assert.equal(meta.get("og:image:width"), "960");
  assert.equal(meta.get("og:image:height"), "504");
  assert.equal(meta.get("og:image:type"), "image/png");
  assert.equal(meta.get("og:image:alt"), "kaata. چند دادید؟ چند گرفتید؟ دانلود رایگان کاتا");
  assert.equal(meta.get("twitter:image:alt"), meta.get("og:image:alt"));
  assert.equal(meta.get("twitter:card"), "summary_large_image");
  assert.equal(meta.get("og:locale"), "fa_AF");
  assert.deepEqual(
    tags.filter((tag) => tag.property === "og:locale:alternate").map((tag) => tag.content),
    ["en_US", "ps_AF"],
  );
  assert.ok(meta.get("robots").includes("max-image-preview:large"));
  assert.match(html, /rel="icon"[^>]+href="\/favicon\.png\?v=original"/);
  assert.match(html, /rel="apple-touch-icon"[^>]+href="\/apple-touch-icon\.png\?v=original"/);
  const organization = JSON.parse(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1],
  );
  assert.equal(organization.logo, "https://kaata.af/logo.png?v=original");
  for (const key of [
    "og:title",
    "og:description",
    "og:image",
    "og:locale",
    "twitter:card",
    "twitter:image",
  ])
    assert.equal(
      tags.filter((tag) => (tag.property ?? tag.name) === key).length,
      1,
      "no conflicting " + key + " tags",
    );
});

function evaluate(file, dependencies, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  new Function("require", "exports", ...Object.keys(globals), code)(
    (name) => {
      assert.ok(name in dependencies, "unexpected dependency " + name);
      return dependencies[name];
    },
    exports,
    ...Object.values(globals),
  );
  return exports;
}

test("Hawala and Inventory each serve a searchable document and dedicated Dari preview", () => {
  const documents = new Map();
  const i18n = evaluate("../src/lib/i18n.tsx", {
    "./language": evaluate("../src/lib/language.ts", {}),
    "react/jsx-runtime": require("react/jsx-runtime"),
    react: require("react"),
  });
  // Exercise the prerender step in memory. The marketing tests cover the page body.
  evaluate("../src/prerender.tsx", {
    "node:fs": {
      readFileSync: () => html,
      mkdirSync() {},
      writeFileSync: (file, content) => documents.set(file, content),
    },
    "react/jsx-runtime": { jsx: () => null },
    "react-dom/server": { renderToStaticMarkup: () => "" },
    "react-router-dom": {},
    "./lib/i18n": i18n,
    "./components/AppOpening": {},
    ...Object.fromEntries(
      ["Home", "Download", "Hawala", "Inventory", "Privacy", "Terms"].map((name) => [
        "./pages/" + name,
        { [name]: name },
      ]),
    ),
  });

  const { en, fa } = i18n.TABLES;
  const sitemap = readFileSync(new URL("../public/sitemap.xml", import.meta.url), "utf8");
  const config = readFileSync(new URL("../Caddyfile", import.meta.url), "utf8");
  const htmlPaths = /@html path (.+)/.exec(config)[1];
  for (const [slug, alt] of Object.entries({
    hawala: "kaata. همهٔ حواله‌ها در یک دفتر. رایگان امتحان کنید",
    inventory: "kaata. موجودی و قرض در یک دفتر. نمونه را امتحان کنید",
  })) {
    const page = documents.get(`dist/_public/${slug}.html`);
    const pageTags = readTags(page);
    const preview = `https://kaata.af/og/kaata-${slug}-fa-v1.png?v=1`;
    const url = `https://kaata.af/${slug}`;
    assert.ok(page.includes(`<title>${en[`${slug}.title`]}</title>`));
    assert.ok(page.includes(`rel="canonical" href="${url}"`));
    for (const [key, value] of Object.entries({
      description: en[`${slug}.sub`],
      "og:url": url,
      "og:title": fa[`${slug}.title`],
      "og:description": fa[`${slug}.sub`],
      "og:image": preview,
      "og:image:secure_url": preview,
      "og:image:alt": alt,
      "og:image:width": "960",
      "og:image:height": "504",
      "og:image:type": "image/png",
      "twitter:title": fa[`${slug}.title`],
      "twitter:description": fa[`${slug}.sub`],
      "twitter:image": preview,
      "twitter:image:alt": alt,
    })) {
      const values = pageTags
        .filter((tag) => (tag.property ?? tag.name) === key)
        .map((tag) => tag.content);
      assert.deepEqual(values, [value], `${slug} ${key}`);
    }
    checkPreviewPng(metadata(pageTags));
    assert.ok(
      config
        .replace(/\s+/g, " ")
        .includes(`@public_${slug} { host kaata.af www.kaata.af path /${slug} /${slug}/ }`),
    );
    assert.ok(config.includes(`rewrite @public_${slug} /_public/${slug}.html`));
    assert.ok(htmlPaths.includes(`/${slug} /${slug}/`));
    assert.ok(sitemap.includes(`<loc>${url}</loc>`));
  }
  assert.equal(documents.get("dist/_public/home.html"), html);
  assert.ok(documents.get("dist/_public/download.html").includes(en["download.sub"]));
  for (const file of ["home", "download", "privacy", "terms"]) {
    const other = metadata(readTags(documents.get(`dist/_public/${file}.html`)));
    assert.equal(other.get("og:image"), image);
    assert.equal(other.get("twitter:image"), image);
  }
});

test("UI language changes update document language/search copy while Persian social metadata stays fixed", () => {
  const meta = metadata();
  const social = () =>
    [...meta].filter(([key]) => key.startsWith("og:") || key.startsWith("twitter:"));
  const initialSocial = social();
  let canonical;
  const document = {
    documentElement: { lang: "en", dir: "ltr" },
    title: /<title>(.*?)<\/title>/.exec(html)[1],
    querySelector(selector) {
      if (selector === 'link[rel="canonical"]')
        return {
          setAttribute(name, value) {
            assert.equal(name, "href");
            canonical = value;
          },
        };
      const match = /^meta\[(?:name|property)="([^"]+)"\]$/.exec(selector);
      if (!match || !meta.has(match[1])) return null;
      return {
        setAttribute: (name, value) => {
          assert.equal(name, "content");
          meta.set(match[1], value);
        },
      };
    },
  };
  const storage = new Map([["kaata_lang", "en"]]);
  const window = {
    location: { pathname: "/" },
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
  };
  const unset = Symbol();
  let state = unset;
  let effects = [];
  const language = evaluate("../src/lib/language.ts", {});
  const app = evaluate(
    "../src/lib/i18n.tsx",
    {
      "./language": language,
      "react/jsx-runtime": { jsx: (type, props) => ({ type, props }) },
      react: {
        createContext: () => ({ Provider: "Provider" }),
        useState: (initial) => {
          if (state === unset) state = typeof initial === "function" ? initial() : initial;
          return [
            state,
            (value) => {
              state = value;
            },
          ];
        },
        useEffect: (effect) => effects.push(effect),
        useMemo: (compute) => compute(),
        useCallback: (callback) => callback,
        useContext: () => null,
      },
    },
    { document, window, navigator: { languages: ["en-US"] } },
  );
  const render = (visit) => {
    const tree = app.I18nProvider({ children: null, pathname: window.location.pathname, visit });
    const pending = effects;
    effects = [];
    pending.forEach((effect) => effect());
    return tree.props.value;
  };
  let context = render();
  for (const lang of ["ps", "fa", "en"]) {
    const url = new URL(`https://kaata.af/?lang=${lang}#pricing`);
    context = render({ lang: language.pricingLinkLanguage(url), key: lang });
    assert.equal(context.lang, lang);
    assert.equal(document.documentElement.dir, lang === "en" ? "ltr" : "rtl");
    assert.equal(context.t("pricing.pro.name"), app.TABLES[lang]["pricing.pro.name"]);
    assert.equal(storage.get("kaata_lang"), "en");
    assert.equal(render().lang, "en");
  }
  const visit = { lang: "ps", key: "visit-1" };
  render(visit).setLang("fa");
  assert.equal(render(visit).lang, "fa");
  assert.equal(storage.get("kaata_lang"), "fa");
  assert.equal(render({ lang: "ps", key: "visit-2" }).lang, "ps");
  assert.equal(render().lang, "fa");
  context = render();
  for (const lang of ["ps", "fa", "en"]) {
    context.setLang(lang);
    context = render();
    assert.equal(context.lang, lang);
    assert.equal(context.t("brand.wordmark"), app.TABLES[lang]["brand.wordmark"]);
    assert.equal(document.documentElement.lang, lang);
    assert.equal(document.documentElement.dir, lang === "en" ? "ltr" : "rtl");
    assert.equal(storage.get("kaata_lang"), lang);
    assert.equal(meta.get("description"), app.TABLES[lang]["hero.sub"]);
    assert.ok(document.title.startsWith({ en: "Kaata", fa: "کاتا", ps: "کاټه" }[lang]));
    for (const slug of ["hawala", "inventory", "download"]) {
      window.location.pathname = `/${slug}/`;
      render();
      assert.equal(document.title, app.TABLES[lang][`${slug}.title`]);
      assert.equal(meta.get("description"), app.TABLES[lang][`${slug}.sub`]);
      assert.equal(canonical, `https://kaata.af/${slug}`);
    }
    window.location.pathname = "/";
    render();
    assert.equal(meta.get("description"), app.TABLES[lang]["hero.sub"]);
    assert.equal(canonical, "https://kaata.af/");
    assert.deepEqual(
      social(),
      initialSocial,
      "social copy, locale and image must not follow the UI locale",
    );
  }

  window.location.pathname = "/app/sign-in";
  document.title = "کاتا · ورود";
  context.setLang("fa");
  context = render();
  assert.equal(document.title, "کاتا · ورود", "auth routes retain their page-specific title");
  assert.equal(document.documentElement.lang, "fa");
  assert.equal(document.documentElement.dir, "rtl");
  assert.equal(context.lang, "fa");
  assert.deepEqual(social(), initialSocial);
});

test("public social-image route keeps PNG MIME/cache headers and avoids SPA fallback", () => {
  const config = readFileSync(new URL("../Caddyfile", import.meta.url), "utf8");
  const start = config.indexOf("handle /og/*");
  const end = config.indexOf("# Everything else:", start);
  assert.ok(start > 0 && end > start);
  const route = config.slice(start, end);
  assert.match(route, /path \/og\/\*\.png/);
  assert.match(route, /file \{path\}/);
  assert.match(route, /Content-Type "image\/png"/);
  assert.match(route, /Content-Disposition "inline"/);
  assert.match(route, /Cache-Control "public, max-age=31536000, immutable"/);
  assert.match(route, /respond "Not found" 404/);
  assert.ok(
    !route.includes("try_files") && !route.includes("rewrite"),
    "missing images are not HTML previews",
  );
  assert.match(
    config,
    /@sharessr path \/v\/\* \/v2\/\* \/v3\/\* \/v1\/shared\/\* \/t\/\* \/v1\/tabs\/\*/,
  );
  assert.ok(config.includes("script-src 'self';"));
});

function checkPreviewPng(meta) {
  const path = new URL(meta.get("og:image")).pathname;
  const png = readFileSync(new URL("../public" + path, import.meta.url));
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(png.subarray(12, 16).toString(), "IHDR");
  assert.equal(png.readUInt32BE(16), Number(meta.get("og:image:width")));
  assert.equal(png.readUInt32BE(20), Number(meta.get("og:image:height")));
  assert.equal(png.subarray(-8, -4).toString(), "IEND");
  assert.ok(png.length < 24 * 1024, "Keep the WhatsApp preview under 24 KiB");
}

test("the advertised social PNG is compact and matches its metadata", () => {
  checkPreviewPng(metadata());
});

test("previously shared previews stay available at their original dimensions", () => {
  for (const [file, width, height] of [
    ["kaata-fa-v3.png", 1200, 630],
    ["kaata-bill-fa-v3.png", 1200, 630],
    ["kaata-fa-v4.png", 960, 504],
  ]) {
    const png = readFileSync(new URL("../public/og/" + file, import.meta.url));
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(png.subarray(12, 16).toString(), "IHDR");
    assert.equal(png.readUInt32BE(16), width);
    assert.equal(png.readUInt32BE(20), height);
    assert.equal(png.subarray(-8, -4).toString(), "IEND");
  }
});
