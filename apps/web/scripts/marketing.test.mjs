import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { QRCodeSVG } from "qrcode.react";
import { createElement as el } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom";

test("marketing pages render through Vite with localized app captures", async (t) => {
  // Vite's SSR module loader and node:test's scoped getter mocks need Node.
  // Run the same suite when invoked as part of the wider Bun test command.
  if (process.versions.bun) {
    execFileSync("node", ["--test", fileURLToPath(import.meta.url)], { stdio: "inherit" });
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
  const { Hawala } = await vite.ssrLoadModule("/src/pages/Hawala.tsx");
  const { counterCopy } = await vite.ssrLoadModule("/src/pages/hawala-copy.ts");
  const { Inventory } = await vite.ssrLoadModule("/src/pages/Inventory.tsx");
  const { stockCopy } = await vite.ssrLoadModule("/src/pages/inventory-demo-copy.ts");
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
  globalThis.window = { location };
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

  for (const lang of ["en", "fa", "ps"]) {
    await t.test(`home and balance previews in ${lang}`, (t) => {
      location.pathname = "/";
      t.mock.getter(globalThis, "navigator", () => ({ languages: [lang], userAgent: "Desktop" }));
      const html = render(el(Home));
      assert.ok(html.includes(TABLES[lang]["hero.title"]));
      const hawalaLink = html.match(/<a\b[^>]*href="\/hawala"[^>]*>([\s\S]*?)<\/a>/);
      assert.ok(hawalaLink?.[1].includes(TABLES[lang]["nav.hawala"]));
      const inventoryLink = html.match(/<a\b[^>]*href="\/inventory"[^>]*>([\s\S]*?)<\/a>/);
      assert.ok(inventoryLink?.[1].includes(TABLES[lang]["nav.inventory"]));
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

  function renderProduct(t, lang, product, Page) {
    location.pathname = "/" + product;
    t.mock.getter(globalThis, "navigator", () => ({
      languages: [lang],
      userAgent: "Android Mobile",
    }));
    const html = render(el(Page));
    assert.ok(html.includes(`lang="${lang}" dir="${lang === "en" ? "ltr" : "rtl"}"`));
    // On phones each product should still open its own web tool instead of a store.
    const header = html.match(/<header\b[^>]*>([\s\S]*?)<\/header>/)[1];
    const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)[1];
    assert.ok(header.includes(`href="/${product}#${product}-demo"`));
    assert.ok(header.includes(`href="/app/${product}"`));
    assert.ok(main.includes(`href="/app/${product}"`));
    return main;
  }

  for (const lang of ["en", "fa", "ps"]) {
    await t.test(`Hawala offers a local demo and links to the web journal in ${lang}`, (t) => {
      const main = renderProduct(t, lang, "hawala", Hawala);
      assert.ok(main.includes(counterCopy[lang].title));
      const demo = main.match(/id="hawala-demo"[^>]*>([\s\S]*?)<\/section>/)[1];
      assert.ok(demo.includes(counterCopy[lang].sample));
      assert.doesNotMatch(demo, /(?:href|action)="(?:https?:|whatsapp:|tg:)/i);
      assert.match(demo, /<input\b[^>]*value="15,?000"/);
      assert.match(demo, /<input\b[^>]*value="14,?900"/);
      const commission = demo.match(/<output\b[^>]*>([\s\S]*?)<\/output>/)[1];
      assert.equal(commission.replace(/<[^>]+>/g, "").trim(), "100 AFN");
    });

    await t.test(`Inventory opens with a sample credit sale in ${lang}`, (t) => {
      const main = renderProduct(t, lang, "inventory", Inventory);
      const copy = stockCopy[lang];
      assert.ok(main.includes(copy.title));
      const demo = main.match(/id="inventory-demo"[^>]*>([\s\S]*?)<\/section>/)[1];
      assert.ok(demo.includes(copy.note));
      for (const item of Object.values(copy.items)) assert.ok(demo.includes(item.name), item.name);
      const text = demo.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      const rice = copy.items.rice;
      assert.ok(text.includes(`1,650 AFN / ${rice.unit}`));
      assert.ok(text.includes(`2 ${rice.plural}`));
      assert.ok(text.includes(`${copy.left} 18 ${rice.plural}`));
      assert.ok(text.includes(`${rice.account} 0 AFN`));
      assert.ok(text.includes(`${copy.cash} 0 AFN`));
      assert.ok(text.includes(`${copy.sell} · 3,300 AFN`));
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
});
