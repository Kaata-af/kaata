import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const image = "https://kaata.af/og/kaata-fa-v7.png";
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
  assert.equal(meta.get("og:image:alt"), "kaata. چقدر دادید؟ چقدر گرفتید؟ به همیشه رایگان");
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

test("every public page is written in the language of its address", () => {
  const documents = new Map();
  const language = evaluate("../src/lib/language.ts", {});
  const i18n = evaluate("../src/lib/i18n.tsx", {
    "./language": language,
    "react/jsx-runtime": require("react/jsx-runtime"),
    react: require("react"),
  });
  const { homeCopy } = evaluate("../src/pages/home-copy.ts", {});
  const { personalCopy } = evaluate("../src/pages/personal-copy.ts", {});
  const { stockCopy } = evaluate("../src/pages/inventory-demo-copy.ts", {});
  const { counterCopy } = evaluate("../src/pages/hawala-copy.ts", {});
  const { pricingCopy } = evaluate("../src/pages/pricing-copy.ts", {});
  const { linksCopy } = evaluate("../src/pages/links-copy.ts", {});
  const share = evaluate("../src/lib/share-image.ts", {});
  // Exercise the prerender step in memory. The marketing tests cover the page body.
  evaluate("../src/prerender.tsx", {
    "node:crypto": require("node:crypto"),
    "node:fs": {
      readFileSync: (file) => (file.endsWith(".json") ? "{}" : html),
      mkdirSync() {},
      rmSync() {},
      writeFileSync: (file, content) => documents.set(file, content),
    },
    "react/jsx-runtime": { jsx: () => null },
    "react-dom/server": { renderToStaticMarkup: () => "" },
    "react-router-dom": {},
    "./app-files": { appFiles: () => [] },
    "./lib/appearance": { appearanceScript: "look()" },
    "./lib/i18n": i18n,
    "./lib/language": language,
    "./lib/share-image": share,
    "./components/AppOpening": {},
    "./pages/home-copy": { homeCopy },
    "./pages/personal-copy": { personalCopy },
    "./pages/inventory-demo-copy": { stockCopy },
    "./pages/hawala-copy": { counterCopy },
    "./pages/pricing-copy": { pricingCopy },
    "./pages/links-copy": { linksCopy },
    ...Object.fromEntries(
      [
        "Home",
        "Personal",
        "Inventory",
        "Hawala",
        "PricingPage",
        "Links",
        "Download",
        "Privacy",
        "Terms",
      ].map((name) => ["./pages/" + name, { [name]: name }]),
    ),
  });

  // Only the web app can be dark, so only its page decides that before it is drawn.
  for (const [file, content] of documents) {
    if (!file.endsWith(".html")) continue;
    const head = content.slice(0, content.indexOf("</head>"));
    assert.equal(head.includes("<script>look()</script>"), file === "dist/_workspace.html", file);
  }

  const config = readFileSync(new URL("../Caddyfile", import.meta.url), "utf8");
  const sitemap = readFileSync(new URL("../public/sitemap.xml", import.meta.url), "utf8");
  const listed = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(([, url]) => url);
  const served = (url) => documents.get("dist" + servedFile(config, new URL(url)));
  const expected = [];
  const locales = { fa: "fa_AF", ps: "ps_AF", en: "en_US" };
  const general = metadata();
  const copies = {
    home: homeCopy,
    personal: personalCopy,
    inventory: stockCopy,
    hawala: counterCopy,
    pricing: pricingCopy,
    links: linksCopy,
  };
  for (const [path, landing] of [
    ["/", "home"],
    ["/personal", "personal"],
    ["/inventory", "inventory"],
    ["/hawala", "hawala"],
    ["/pricing", "pricing"],
    ["/links", "links"],
    ["/download", "home"],
  ]) {
    const plain = "https://kaata.af" + path;
    const inside = path === "/" ? "" : path;
    for (const [base, lang] of [
      ["", "fa"],
      ["/af", "fa"],
      ["/fa", "fa"],
      ["/ps", "ps"],
      ["/en", "en"],
    ]) {
      const url = base ? "https://kaata.af" + base + inside : plain;
      const page = served(url);
      const canonical = lang === "fa" ? plain : url;
      const words = i18n.pageWords(lang, path);
      assert.ok(page.includes(`<html lang="${lang}" dir="${lang === "en" ? "ltr" : "rtl"}">`), url);
      assert.ok(page.includes(`<title>${words.title}</title>`), url);
      assert.ok(page.includes(`<link rel="canonical" href="${canonical}" />`), url);
      const alternates = [...page.matchAll(/hreflang="(.*?)" href="(.*?)"/g)];
      assert.deepEqual(Object.fromEntries(alternates.map(([, code, href]) => [code, href])), {
        fa: plain,
        ps: "https://kaata.af/ps" + inside,
        en: "https://kaata.af/en" + inside,
        "x-default": plain,
      });
      const tags = readTags(page);
      const meta = metadata(tags);
      assert.equal(meta.get("description"), words.description, url);
      assert.equal(meta.get("og:url"), canonical, url);
      // A shared link shows the page's own picture and words, in its language.
      // The Dari download link keeps the general ones.
      checkPreviewPng(meta);
      const own = path !== "/download" || lang !== "fa";
      const preview = own ? "https://kaata.af/og/" + share.shareImage(landing, lang) : image;
      for (const key of ["og:image", "og:image:secure_url", "twitter:image"])
        assert.equal(meta.get(key), preview, `${url} ${key}`);
      const says =
        landing === "home" ? share.generalAlt(lang) : "kaata. " + copies[landing][lang].title;
      for (const network of ["og", "twitter"]) {
        const [title, description, alt] = own
          ? [words.title, words.description, says]
          : ["title", "description", "image:alt"].map((key) => general.get(network + ":" + key));
        assert.equal(meta.get(network + ":title"), title, url);
        assert.equal(meta.get(network + ":description"), description, url);
        assert.equal(meta.get(network + ":image:alt"), alt, url);
      }
      const every = (key) =>
        tags.filter(({ property }) => property === key).map(({ content }) => content);
      assert.deepEqual(every("og:locale"), [locales[lang]], url);
      assert.deepEqual(
        every("og:locale:alternate").sort(),
        Object.values(locales)
          .filter((locale) => locale !== locales[lang])
          .sort(),
        url,
      );
      // With a slash at the end it is the same page.
      if (url !== plain || inside) assert.equal(served(url + "/"), page, url);
      if (canonical === url) expected.push(url);
    }
    // Links from before the addresses had a language.
    for (const lang of ["ps", "en"])
      assert.equal(
        served(`${plain}?s=ad&lang=${lang}`),
        served(`https://kaata.af/${lang}${inside}`),
      );
    assert.equal(served(plain + "?lang=fa&fbclid=1"), served(plain));
  }
  assert.deepEqual(listed.sort(), expected.sort());

  for (const [path, title] of [
    ["/privacy", "Kaata Privacy Policy"],
    ["/terms", "Kaata Terms of Service"],
  ]) {
    assert.ok(served("https://kaata.af" + path).includes('<html lang="en" dir="ltr">'));
    for (const base of ["", "/af", "/ps", "/en"]) {
      const page = served("https://kaata.af" + base + path);
      assert.ok(page.includes(`<title>${title}</title>`));
      assert.ok(page.includes(`rel="canonical" href="https://kaata.af${path}"`));
      assert.ok(!page.includes("hreflang"));
    }
  }
  // Anything that isn't built, and the whole admin host, gets the plain shell.
  for (const url of [
    "https://kaata.af/af/unknown",
    "https://kaata.af/ps/app",
    "https://kaata.af/i/token",
    "https://admin.kaata.af/",
    "http://localhost/",
  ])
    assert.equal(served(url), undefined, url);

  const noCache = /@html path (.+)/.exec(config)[1].split(" ");
  for (const path of [
    "/",
    "/personal",
    "/hawala",
    "/download/",
    "/af",
    "/fa/hawala",
    "/ps/",
    "/ps/personal",
    "/en/inventory",
    "/pricing",
    "/ps/pricing",
    "/links/",
    "/en/links",
  ])
    assert.ok(
      noCache.some((pattern) => matchesPath(pattern, path)),
      path,
    );
});

const matchesPath = (pattern, path) =>
  pattern.endsWith("*")
    ? path.toLowerCase().startsWith(pattern.slice(0, -1))
    : path.toLowerCase() === pattern;

// Follows the rules for public pages in the Caddyfile: the first matching
// rewrite wins, and joining it with the site root removes double slashes.
function servedFile(config, url) {
  const rules = config.slice(config.indexOf("# Everything else:"));
  const matchers = new Map(
    [...rules.matchAll(/@(\w+) \{([^}]*)\}/g)].map(([, name, body]) => [
      name,
      body
        .trim()
        .split(/\n\s*/)
        .map((line) => line.split(" ")),
    ]),
  );
  for (const [, name, target] of rules.matchAll(/rewrite @(\w+) (\S+)/g)) {
    const matches = matchers.get(name).every(([kind, ...values]) => {
      if (kind === "host") return values.includes(url.hostname);
      if (kind === "path") return values.some((pattern) => matchesPath(pattern, url.pathname));
      assert.equal(kind, "query");
      const [key, value] = values[0].split("=");
      return url.searchParams.getAll(key).includes(value);
    });
    if (matches) return target.replace("{path}", url.pathname).replace(/\/+/g, "/");
  }
}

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
    assert.equal(meta.get("description"), app.TABLES[lang]["home.sub"]);
    assert.ok(document.title.startsWith({ en: "Kaata", fa: "کاتا", ps: "کاټه" }[lang]));
    for (const slug of ["personal", "inventory", "hawala", "download"]) {
      window.location.pathname = `/${slug}/`;
      render();
      assert.equal(document.title, app.TABLES[lang][`${slug}.title`]);
      assert.equal(meta.get("description"), app.TABLES[lang][`${slug}.sub`]);
      assert.equal(canonical, `https://kaata.af/${slug}`);
    }
    window.location.pathname = "/";
    render();
    assert.equal(meta.get("description"), app.TABLES[lang]["home.sub"]);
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

test("a script from an earlier build is missing, never the page itself", () => {
  const config = readFileSync(new URL("../Caddyfile", import.meta.url), "utf8");
  const start = config.indexOf("handle /assets/*");
  const route = config.slice(start, config.indexOf("# Everything else:", start));
  assert.ok(start > 0 && !route.includes("try_files") && !route.includes("index.html"));
  assert.match(route, /@built file \{path\}/);
  assert.match(route, /Cache-Control "no-store"\s+respond "Not found" 404/);
});

test("an admin address opens the dashboard and is never kept as an old page", () => {
  const config = readFileSync(new URL("../Caddyfile", import.meta.url), "utf8");
  const route = config.slice(config.indexOf("# Everything else:"));
  assert.match(route, /try_files \{path\} \/index\.html/);
  assert.match(route, /@admin host admin\.kaata\.af\s+header @admin Cache-Control "no-cache"/);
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

test("a bill's link shows the same picture and the same words", () => {
  const { shareImage, generalAlt } = evaluate("../src/lib/share-image.ts", {});
  const handler = readFileSync(
    new URL("../../backend/internal/shared/handler.go", import.meta.url),
    "utf8",
  );
  const [, before, after] = /"(\/og\/kaata-)" \+ v\.Language\(\) \+ "(-v\d+\.png)"/.exec(handler);
  for (const lang of ["fa", "ps", "en"]) {
    assert.equal(before + lang + after, "/og/" + shareImage("home", lang));
    assert.ok(handler.includes(`"${lang}": "${generalAlt(lang)}"`), lang);
  }
  assert.equal(metadata().get("og:image:alt"), generalAlt("fa"));
});

test("previously shared previews stay available at their original dimensions", () => {
  for (const [file, width, height] of [
    ["kaata-fa-v3.png", 1200, 630],
    ["kaata-bill-fa-v3.png", 1200, 630],
    ["kaata-fa-v4.png", 960, 504],
    ["kaata-fa-v5.png", 960, 504],
    ["kaata-home-fa-v6.png", 960, 504],
    ["kaata-inventory-fa-v1.png", 960, 504],
    ["kaata-hawala-fa-v1.png", 960, 504],
  ]) {
    const png = readFileSync(new URL("../public/og/" + file, import.meta.url));
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(png.subarray(12, 16).toString(), "IHDR");
    assert.equal(png.readUInt32BE(16), width);
    assert.equal(png.readUInt32BE(20), height);
    assert.equal(png.subarray(-8, -4).toString(), "IEND");
  }
});
