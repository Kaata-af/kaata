import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { QRCodeSVG } from "qrcode.react";
import { createElement as el } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom";

const section = (html, id) =>
  html.match(new RegExp(`<section\\b[^>]*id="${id}"[^>]*>([\\s\\S]*?)</section>`))[1];
// The text of a piece of the page, the way someone reads it.
const words = (html) =>
  html
    .replace(/<\/?bdi[^>]*>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

test("marketing pages render through Vite with localized app captures", { timeout: 60_000 }, marketingPages);

async function marketingPages(t) {
  // Vite's SSR module loader and node:test's scoped getter mocks need Node.
  // Run the same suite when invoked as part of the wider Bun test command.
  if (process.versions.bun) {
    execFileSync("node", ["--test", fileURLToPath(import.meta.url)], { stdio: "inherit", timeout: 55_000 });
    return;
  }
  const { createServer } = await import("vite");
  const vite = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    server: { middlewareMode: true, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    // Match Node 22's ESM resolution for React Router and its provider context.
    ssr: { resolve: { externalConditions: ["node", "module-sync"] } },
  });
  t.after(() => vite.close());
  const { Home } = await vite.ssrLoadModule("/src/pages/Home.tsx");
  const { homeCopy } = await vite.ssrLoadModule("/src/pages/home-copy.ts");
  const { siteCopy } = await vite.ssrLoadModule("/src/pages/site-copy.ts");
  const { Personal } = await vite.ssrLoadModule("/src/pages/Personal.tsx");
  const { personalCopy } = await vite.ssrLoadModule("/src/pages/personal-copy.ts");
  const { Hawala } = await vite.ssrLoadModule("/src/pages/Hawala.tsx");
  const { counterCopy } = await vite.ssrLoadModule("/src/pages/hawala-copy.ts");
  const { Inventory } = await vite.ssrLoadModule("/src/pages/Inventory.tsx");
  const { stockCopy } = await vite.ssrLoadModule("/src/pages/inventory-demo-copy.ts");
  const { PricingPage } = await vite.ssrLoadModule("/src/pages/PricingPage.tsx");
  const { pricingCopy } = await vite.ssrLoadModule("/src/pages/pricing-copy.ts");
  const { Links } = await vite.ssrLoadModule("/src/pages/Links.tsx");
  const { linksCopy } = await vite.ssrLoadModule("/src/pages/links-copy.ts");
  const env = await vite.ssrLoadModule("/src/env.ts");
  const { GUIDE_URL } = await vite.ssrLoadModule("/src/components/DownloadDemo.tsx");
  const { contactHref } = await vite.ssrLoadModule("/src/lib/whatsapp.ts");
  const { Download } = await vite.ssrLoadModule("/src/pages/Download.tsx");
  const { AppScreen } = await vite.ssrLoadModule("/src/components/Marketing.tsx");
  const { I18nProvider, TABLES } = await vite.ssrLoadModule("/src/lib/i18n.tsx");
  const { COMPARISON_BRANDS, COMPARISON_ROWS } = await vite.ssrLoadModule(
    "/src/components/comparison-data.ts",
  );
  const shell = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const organization = JSON.parse(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(shell)[1],
  );
  const linkedIn = organization.sameAs.find((url) =>
    url.startsWith("https://www.linkedin.com/company/"),
  );
  assert.equal(linkedIn, "https://www.linkedin.com/company/145638225/");

  const location = new URL("https://kaata.af/download?s=bill_share");
  globalThis.window = { location, matchMedia: () => ({ matches: false }) };
  t.after(() => delete globalThis.window);
  function render(content) {
    return renderToStaticMarkup(
      el(
        StaticRouter,
        { location: location.pathname + location.search },
        el(I18nProvider, { pathname: location.pathname }, content),
      ),
    );
  }

  // A question reaches a person and says which page it is about. The button
  // that follows the reader stays off the first screen.
  function assertAsks(html, ask) {
    const [, attributes] = html.match(/<a\b([^>]*class="landing-ask"[^>]*)>/);
    assert.ok(attributes.includes(`href="${contactHref(ask)}"`), attributes);
    assert.ok(attributes.includes('data-shown="false"'), attributes);
  }

  for (const lang of ["en", "fa", "ps"]) {
    await t.test(`home and balance previews in ${lang}`, (t) => {
      location.pathname = "/";
      t.mock.getter(globalThis, "navigator", () => ({ languages: [lang], userAgent: "Desktop" }));
      const html = render(el(Home));
      const { title, doors, demo, ask } = homeCopy[lang];
      assert.match(html, new RegExp(`<h1>${title}</h1>`));
      assertAsks(html, ask);
      // The menu names the reader, and the page has a door for each of them.
      for (const [page, label] of [
        ["personal", "nav.personal"],
        ["inventory", "nav.shop"],
        ["hawala", "nav.sarraf"],
      ]) {
        const links = [
          ...html.matchAll(new RegExp(`<a\\b[^>]*href="/${page}"[^>]*>(.*?)</a>`, "g")),
        ];
        assert.ok(links[0][1].includes(TABLES[lang][label]), page);
        assert.ok(
          links.some(([, text]) => text.includes(doors[page].title)),
          page,
        );
      }
      // Flour on top of what was owed before, on everyone's phone at once.
      const example = section(html, "home-demo");
      assert.ok(words(example).includes(`${demo.owe} 2,950 ${siteCopy[lang].currency}`));
      assert.ok(words(example).includes(demo.notice.replace("{amount}", "(−1,700 AFN)")));
      assert.equal(words(example).split(demo.told).length - 1, demo.family.length);
      assert.ok(html.includes(`dir="${lang === "en" ? "ltr" : "rtl"}"`));
      assert.ok(html.includes('href="/download?s=bill_share"'));
      assert.ok(html.includes(`src="/src/assets/marketing/home-${lang}.webp"`));
      for (const page of [html, render(el(Download))]) {
        const footer = page.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/)[1];
        assert.ok(footer.includes(`href="${linkedIn}"`));
        assert.ok(footer.includes(`aria-label="${TABLES[lang]["footer.followLinkedIn"]}"`));
      }
      for (const screen of ["collect", "pay", "person"]) {
        const preview = render(el(AppScreen, { screen }));
        assert.ok(preview.includes(`src="/src/assets/marketing/${screen}-${lang}.webp"`), preview);
      }
    });
  }

  await t.test("the ledger comparison starts closed and offers every alternative on phones", () => {
    const html = render(el(Home));
    const details = html.match(/<details([^>]*)>\s*<summary id="compare"/);
    assert.ok(details);
    assert.doesNotMatch(details[1], /\bopen\b/);
    const comparison = html.slice(details.index);
    const options = comparison.match(/<select\b[^>]*>([\s\S]*?)<\/select>/)[1];
    for (const { id, name } of COMPARISON_BRANDS) {
      assert.equal(options.includes(`value="${id}"`), id !== "kaata", name);
    }
    const rows = comparison.match(/<tbody>([\s\S]*?)<\/tbody>/)[1].match(/<tr\b/g);
    assert.equal(rows.length, COMPARISON_ROWS.length);
  });

  // Every page an ad can open: its own words, and one button for the device
  // that opened it.
  function renderStart(t, lang, page, Page, copy) {
    location.pathname = "/" + page;
    let html;
    for (const [userAgent, header, main] of [
      ["Android Mobile", "https://play.google.com/", "https://play.google.com/"],
      ["iPhone", ...Array(2).fill("https://apps.apple.com/")],
      page === "personal" || page === "pricing"
        ? ["Desktop", "/app", "/download?s=bill_share"]
        : ["Desktop", `/app/${page}`, `/app/${page}`],
    ]) {
      t.mock.getter(globalThis, "navigator", () => ({ languages: [lang], userAgent }));
      html = render(el(Page));
      const start = html.match(/<a class="market-download" href="([^"]*)"/)[1];
      const action = html.match(/<a[^>]*class="[^"]*site-action[^"]*"[^>]*>/)[0];
      assert.ok(start.startsWith(main), `${userAgent}: ${start}`);
      assert.ok(action.includes(`href="${header}`), `${userAgent}: ${action}`);
    }
    assert.ok(html.includes(`lang="${lang}" dir="${lang === "en" ? "ltr" : "rtl"}"`));
    assert.match(html, new RegExp(`<h1>${copy.title}</h1>`));
    assertAsks(html, copy.ask);
    return html;
  }
  // The ones for a kind of reader also show a finished example, without a link
  // out of it.
  function renderLanding(t, lang, page, Page, copy) {
    const html = renderStart(t, lang, page, Page, copy);
    for (const { title } of [...copy.gains.points, ...copy.steps.points])
      assert.ok(html.includes(`<h3>${title}</h3>`), title);
    const demo = section(html, `${page}-demo`);
    assert.doesNotMatch(demo, /(?:href|action)=/i);
    assert.ok(demo.includes(copy.demo.note));
    return demo;
  }
  const values = (html) =>
    [...html.matchAll(/<input\b[^>]*value="([^"]*)"/g)].map(([, text]) => text);

  for (const lang of ["en", "fa", "ps"]) {
    const currency = siteCopy[lang].currency;
    await t.test(`Hawala shows a sent hawala in the till and on the account in ${lang}`, (t) => {
      const { demo } = counterCopy[lang];
      const html = renderLanding(t, lang, "hawala", Hawala, counterCopy[lang]);
      assert.deepEqual(values(html), ["25,000", "24,900"]);
      const text = words(html);
      assert.ok(text.includes(`${demo.commission} 100 ${currency}`));
      assert.ok(text.includes(`${demo.till} 25,000 ${currency}`));
      assert.ok(text.includes(`${demo.owe} 24,900 ${currency}`));
    });

    await t.test(`Inventory shows a bill paid in part, with both of its pages in ${lang}`, (t) => {
      const { demo } = stockCopy[lang];
      const { rice } = demo.items;
      const html = renderLanding(t, lang, "inventory", Inventory, stockCopy[lang]);
      // What was paid and what is left can both be typed.
      assert.deepEqual(values(html), ["2,000", "1,300"]);
      const text = words(html);
      assert.ok(text.includes(`1,650 ${currency} / ${rice.unit}`));
      assert.ok(text.includes(`${demo.stock} 18 16 ${rice.plural}`));
      assert.ok(text.includes(`${demo.total} 3,300 ${currency}`));
      assert.ok(text.includes(`${demo.bill} 1042 +2,000 ${demo.today} 7,050 ${currency}`));
      assert.ok(text.includes(`${demo.bill} 1042 +1,300 ${demo.owes} 3,700 ${currency}`));
    });

    await t.test(`Personal loans add up on two pages in ${lang}`, (t) => {
      const { demo } = personalCopy[lang];
      const html = renderLanding(t, lang, "personal", Personal, personalCopy[lang]);
      assert.deepEqual(values(html), ["2,000", "760", "500"]);
      const [, collect, pay] = html.split(/<div class="demo-sheet"/).map(words);
      assert.ok(collect.includes(`${demo.short.maryam} 2,000 ${demo.short.nargis} 500`));
      assert.ok(collect.includes(`${demo.total} 2,500 ${currency}`));
      assert.ok(pay.includes(`${demo.short.shop} 760 ${demo.total} 760 ${currency}`));
    });

    await t.test(`Pricing has both prices in front and how to pay in ${lang}`, (t) => {
      const html = renderStart(t, lang, "pricing", PricingPage, pricingCopy[lang]);
      const text = words(html);
      for (const price of ["0", "200", "2,000"])
        assert.ok(text.includes(` ${price} ${TABLES[lang]["pricing.free.currency"]} `), price);
      for (const { title } of pricingCopy[lang].pay.points)
        assert.ok(html.includes(`<h3>${title}</h3>`), title);
      // The same way to Gold twice: at the top, and where paying is explained.
      for (const plan of ["month", "year"])
        assert.equal(html.split(`href="/app/subscription?plan=${plan}"`).length - 1, 2, plan);
    });

    await t.test(`Links has every official address once, for each device in ${lang}`, (t) => {
      location.pathname = "/links";
      const { title, ask } = linksCopy[lang];
      // The same order for everybody, so that no row moves under a thumb while
      // the page starts. Links.css puts the App Store first on an iPhone.
      const css = readFileSync(new URL("../src/pages/Links.css", import.meta.url), "utf8");
      assert.match(
        css,
        /@supports \(-webkit-touch-callout: none\) \{\s*\.links-groups \.links-apple \{\s*order: -1;/,
      );
      for (const userAgent of ["Android Mobile", "iPhone", "Desktop"]) {
        t.mock.getter(globalThis, "navigator", () => ({ languages: [lang], userAgent }));
        const main = render(el(Links)).match(/<main\b[^>]*>([\s\S]*?)<\/main>/)[1];
        assert.ok(main.includes(`<h1>${title}</h1>`));
        assert.ok(main.includes(`>kaata.af${lang === "fa" ? "" : "/" + lang}/links</bdi>`));
        const links = [...main.matchAll(/<a\b[^>]*href="([^"]*)"/g)].map(([, href]) => href);
        assert.match(links[0], /^https:\/\/play\.google\.com\//, userAgent);
        assert.match(links[1], /^https:\/\/apps\.apple\.com\//, userAgent);
        assert.match(main, /<li class="links-apple"><a href="https:\/\/apps\.apple\.com\//);
        assert.deepEqual(links.slice(2), [
          "/app",
          GUIDE_URL.replaceAll("&", "&amp;"),
          contactHref(ask),
          env.FACEBOOK_URL,
          env.INSTAGRAM_URL,
          env.TIKTOK_URL,
          env.YOUTUBE_URL,
          env.LINKEDIN_URL,
        ]);
      }
    });
  }

  location.pathname = "/download";
  for (const [userAgent, appleFirst, showQR] of [
    ["Desktop", false, true],
    ["Android Mobile", false, false],
    ["iPhone", true, false],
    ["iPad", true, true],
  ]) {
    await t.test(`download choices on ${userAgent}`, (t) => {
      t.mock.getter(globalThis, "navigator", () => ({ languages: ["en"], userAgent }));
      const html = render(el(Download));
      // The mobile header has its own store link, separate from the badge pair.
      const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)[1];
      const apple = main.indexOf("https://apps.apple.com/");
      const play = main.indexOf("https://play.google.com/");
      assert.ok(apple >= 0 && play >= 0);
      assert.equal(apple < play, appleFirst);
      assert.ok(main.includes("referrer=kaata_source%3Dbill_share"));
      assert.equal(main.includes(TABLES.en["download.scan"]), showQR);
      if (showQR) {
        // Compare the encoded modules, independent of the displayed size and title.
        const qr = renderToStaticMarkup(
          el(QRCodeSVG, { value: location.href, level: "M", marginSize: 4 }),
        );
        const modules = [...qr.matchAll(/ d="[^"]+"/g)].at(-1)[0];
        assert.ok(main.includes(modules), "QR should retain the campaign URL");
      }
    });
  }
}
