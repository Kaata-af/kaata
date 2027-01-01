// Make the pictures that links show on WhatsApp and Facebook, without internet.
//
//   node --experimental-strip-types scripts/render-social-images.mjs
//     The general one in every language: the home page, the download page,
//     invitations and bills.
//   node --experimental-strip-types scripts/render-social-images.mjs --pages
//     One for every other landing page and language, with that page's headline.
//     Names after it make only those, such as: --pages pricing links
//
// Keep older versioned PNGs available for previously shared links. Bump the
// numbers in src/lib/share-image.ts for new designs, and the one in
// apps/backend/internal/shared/handler.go for the general picture on bills.
// Install Playwright and sharp together for this generator only. Set
// PLAYWRIGHT_MODULE_PATH to Playwright's entry file for an external install.
// CHROME_PATH optionally selects an existing Chromium executable.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../public/", import.meta.url));
const args = process.argv.slice(2);
assert.ok(
  args.length === 0 || args[0] === "--pages",
  "Usage: node [--experimental-strip-types] scripts/render-social-images.mjs [--pages [name ...]]",
);
const viewport = { width: 960, height: 504 };
const dataURL = async (file, mime) =>
  `data:${mime};base64,${(await readFile(path.join(root, file))).toString("base64")}`;
const shared = {
  FONT: await dataURL("fonts/vazirmatn-arabic-700-normal.woff2", "font/woff2"),
  LATIN_FONT: await dataURL("fonts/vazirmatn-latin-700-normal.woff2", "font/woff2"),
  LOGO: await dataURL("logo.png", "image/png"),
  HEADING_FONT: `data:font/woff2;base64,${(
    await readFile(
      new URL("../src/assets/marketing/rethink-sans-latin-700-normal.woff2", import.meta.url),
    )
  ).toString("base64")}`,
};
const { GENERAL_WORDS, shareImage } = await import("../src/lib/share-image.ts");
async function fill(template, words) {
  const html = await readFile(new URL(template, import.meta.url), "utf8");
  return html.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    assert.ok(key in words, "Nothing to put in " + key);
    return words[key];
  });
}

const pictures = args.length ? await pagePictures() : await generalPictures();

function generalPictures() {
  return Promise.all(
    Object.entries(GENERAL_WORDS).map(async ([lang, { gave, received, free }]) => ({
      filename: shareImage("home", lang),
      html: await fill("./social-preview.html", {
        ...shared,
        LANG: lang,
        DIR: lang === "en" ? "ltr" : "rtl",
        GAVE: gave,
        RECEIVED: received,
        FREE: free,
      }),
    })),
  );
}

async function pagePictures() {
  const { siteCopy } = await import("../src/pages/site-copy.ts");
  const copies = {
    personal: (await import("../src/pages/personal-copy.ts")).personalCopy,
    inventory: (await import("../src/pages/inventory-demo-copy.ts")).stockCopy,
    hawala: (await import("../src/pages/hawala-copy.ts")).counterCopy,
    pricing: (await import("../src/pages/pricing-copy.ts")).pricingCopy,
    links: (await import("../src/pages/links-copy.ts")).linksCopy,
  };
  const only = args.slice(1);
  for (const page of only) assert.ok(page in copies, "No landing page has the name " + page);
  const icon = (path) => `<svg viewBox="0 0 24 24"><path d="${path}" /></svg>`;
  // Two slips from the example on that page, the left one first.
  const slips = {
    personal: ({ demo }) => [
      [demo.collect, "2,500", "collect"],
      [demo.pay, "760", "pay"],
    ],
    inventory: ({ demo }) => [
      [demo.book, "+2,000"],
      [demo.items.rice.account, "+1,300", "collect"],
    ],
    hawala: ({ demo, pictures }) => [
      [demo.book, "+25,000"],
      [pictures.accounts[0], "−24,900", "pay"],
    ],
    pricing: ({ picture: [month, year] }) => [
      [month, "200", "gold"],
      [year, "2,000", "gold"],
    ],
    links: () => [
      ["YouTube", icon("M4 4v16l14-8z")],
      ["WhatsApp", icon("M21 11.5a8.5 8.5 0 0 1-12.4 7.6L3 21l1.9-5.6A8.5 8.5 0 1 1 21 11.5z")],
    ],
  };
  const download = icon("M12 3v12 M6 9l6 6 6-6 M4 16v3q0 2 2 2h12q2 0 2-2v-3");
  const open = '<svg class="open" viewBox="0 0 24 24"><path d="M7 17 17 7 M8 7h9v9" /></svg>';
  const made = [];
  for (const [page, copy] of Object.entries(copies))
    for (const lang of ["fa", "ps", "en"]) {
      if (only.length && !only.includes(page)) continue;
      const web = page === "inventory" || page === "hawala";
      const { start, download: get } = siteCopy[lang];
      made.push({
        page,
        filename: shareImage(page, lang),
        html: await fill("./page-preview.html", {
          ...shared,
          LANG: lang,
          DIR: lang === "en" ? "ltr" : "rtl",
          // Two sentences don't share a line.
          HEADLINE: copy[lang].title.replace(". ", ".<br />"),
          ACTION: web ? start + open : download + get,
          SLIPS: slips[page](copy[lang])
            .map(
              ([name, amount, side = ""]) =>
                `<div class="slip" data-side="${side}">${name}<strong>${amount}</strong></div>`,
            )
            .join(""),
        }),
      });
    }
  return made;
}

const suppliedModule = process.env.PLAYWRIGHT_MODULE_PATH;
const playwright = await import(
  suppliedModule ? pathToFileURL(path.resolve(suppliedModule)).href : "playwright"
);
const { chromium } = playwright.default ?? playwright;
const sharp = createRequire(suppliedModule ? path.resolve(suppliedModule) : import.meta.url)(
  "sharp",
);
const executablePath =
  process.env.CHROME_PATH ||
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find(existsSync);
// WhatsApp shows a square from the middle in a small preview. The general
// picture has its wordmark outside of it, the pages keep everything inside.
const cropLeft = (viewport.width - viewport.height) / 2;
const side = cropLeft + 16;
const browser = await chromium.launch({
  headless: true,
  args: ["--disable-lcd-text"],
  ...(executablePath ? { executablePath } : {}),
});
try {
  const tab = await browser.newPage({ viewport, deviceScaleFactor: 1, offline: true });
  await mkdir(path.join(root, "og"), { recursive: true });
  for (const { page, filename, html } of pictures) {
    await tab.setContent(html);
    const layout = await tab.evaluate(async (room) => {
      const heading = document.querySelector("h1");
      const family = getComputedStyle(heading).fontFamily.split(",")[0];
      const fonts = await Promise.all([
        document.fonts.load(`700 68px ${family}`, heading.textContent),
        document.fonts.load('700 45px "Vazirmatn Latin"', "kaata."),
      ]);
      await document.images[0].decode();
      const lines = () => {
        const range = document.createRange();
        range.selectNodeContents(heading);
        return new Set([...range.getClientRects()].map(({ bottom }) => Math.round(bottom / 9)))
          .size;
      };
      const set = (px) => (heading.style.fontSize = px + "px");
      if (document.querySelector(".question")) {
        for (let size = 72; size > 40 && heading.offsetWidth > room; ) set(--size);
      } else {
        // As large as two lines allow, or three when the headline is long.
        const fits = (most) => heading.scrollWidth <= heading.clientWidth && lines() <= most;
        let size = 78;
        for (set(size); size > 50 && !fits(2); ) set(--size);
        if (!fits(2)) for (set((size = 66)); size > 44 && !fits(3); ) set(--size);
      }
      return {
        fontReady: fonts.every((faces) => faces.some((font) => font.status === "loaded")),
        wordmark: document.querySelector(".brand").textContent.trim(),
        width: document.documentElement.scrollWidth,
        height: document.documentElement.scrollHeight,
        size: getComputedStyle(heading).fontSize,
        lines: lines(),
        fits: heading.scrollWidth <= heading.clientWidth,
        blocks: [...document.querySelectorAll(".brand, h1:not(:has(.question)), .question, .action")]
          .filter((el) => el.getClientRects().length)
          .map((el) => el.getBoundingClientRect().toJSON()),
      };
    }, viewport.width - 2 * side);
    assert.ok(layout.fontReady, "The bundled fonts must load");
    assert.equal(layout.wordmark, "kaata.");
    assert.equal(layout.width, viewport.width);
    assert.equal(layout.height, viewport.height);
    assert.ok(layout.fits, `The headline is too long: ${filename}`);
    const [brand, ...message] = layout.blocks;
    assert.equal(message.length, page ? 2 : 3);
    if (!page) {
      assert.ok(
        brand.left >= 20 &&
          brand.right <= cropLeft &&
          brand.top >= 20 &&
          brand.bottom < message[0].top,
        `Keep the full brand in the top-left margin: ${JSON.stringify(brand)}`,
      );
    }
    for (const block of page ? layout.blocks : message) {
      assert.ok(
        block.left >= side &&
          block.right <= viewport.width - side &&
          block.top >= 20 &&
          block.bottom <= viewport.height - 20,
        `Keep the message visible in a square crop: ${filename} ${JSON.stringify(block)}`,
      );
    }
    // Use an indexed PNG for the flat artwork. Avoid dithering around small text.
    const screenshot = await tab.screenshot({ type: "png", animations: "disabled" });
    const png = await sharp(screenshot)
      .png({ palette: true, dither: 0, compressionLevel: 9 })
      .toBuffer();
    assert.equal(png.readUInt32BE(16), viewport.width);
    assert.equal(png.readUInt32BE(20), viewport.height);
    assert.ok(png.length < 24 * 1024, `Keep the preview lightweight: ${png.length} bytes`);
    await writeFile(path.join(root, "og", filename), png);
    console.log(
      `${filename}: ${png.length} bytes, headline ${layout.size} on ${layout.lines} lines`,
    );
  }
} finally {
  await browser.close();
}
