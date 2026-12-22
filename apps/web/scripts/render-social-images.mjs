// Generate the public WhatsApp artwork offline. Keep older versioned PNGs
// available for previously shared links. Bump the filename for new designs.
// Install Playwright and sharp together for this generator only. Set
// PLAYWRIGHT_MODULE_PATH to Playwright's entry file for an external install.
// CHROME_PATH optionally selects an existing Chromium executable.
// Pass --hawala or --inventory to generate only that product's preview.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../public/", import.meta.url));
const args = process.argv.slice(2);
const products = {
  "--hawala": {
    filename: "kaata-hawala-fa-v1.png",
    headline: "همهٔ حواله‌ها",
    action: "رایگان امتحان کنید",
  },
  "--inventory": {
    filename: "kaata-inventory-fa-v1.png",
    headline: "موجودی و قرض",
    action: "نمونه را امتحان کنید",
  },
};
assert.ok(
  args.length === 0 || (args.length === 1 && Object.hasOwn(products, args[0])),
  "Usage: node scripts/render-social-images.mjs [--hawala | --inventory]",
);
const product = products[args[0]];
const filename = product?.filename ?? "kaata-fa-v5.png";
const viewport = { width: 960, height: 504 };
const dataURL = async (file, mime) =>
  `data:${mime};base64,${(await readFile(path.join(root, file))).toString("base64")}`;
const template = await readFile(new URL("./social-preview.html", import.meta.url), "utf8");
const html = template
  .replace("{{PREVIEW}}", product ? "product " + args[0].slice(2) : "home")
  .replace("{{HEADLINE}}", product?.headline ?? "")
  .replace("{{ACTION}}", product?.action ?? "")
  .replace("{{FONT}}", await dataURL("fonts/vazirmatn-arabic-700-normal.woff2", "font/woff2"))
  .replace("{{LATIN_FONT}}", await dataURL("fonts/vazirmatn-latin-700-normal.woff2", "font/woff2"))
  .replace("{{LOGO}}", await dataURL("logo.png", "image/png"));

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
const browser = await chromium.launch({
  headless: true,
  args: ["--disable-lcd-text"],
  ...(executablePath ? { executablePath } : {}),
});
try {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1, offline: true });
  await page.setContent(html);
  const layout = await page.evaluate(async () => {
    const fonts = await Promise.all([
      document.fonts.load("700 68px Vazirmatn", "چند گرفتید؟"),
      document.fonts.load('700 45px "Vazirmatn Latin"', "kaata."),
    ]);
    await document.images[0].decode();
    return {
      fontReady: fonts.every((faces) => faces.some((font) => font.status === "loaded")),
      wordmark: document.querySelector(".brand").textContent.trim(),
      width: document.documentElement.scrollWidth,
      height: document.documentElement.scrollHeight,
      blocks: [...document.querySelectorAll(".brand, .question, .action")]
        .filter((el) => el.getClientRects().length)
        .map((el) => el.getBoundingClientRect().toJSON()),
    };
  });
  assert.ok(layout.fontReady, "The bundled Dari and English fonts must load");
  assert.equal(layout.wordmark, "kaata.");
  assert.equal(layout.width, viewport.width);
  assert.equal(layout.height, viewport.height);
  // On the homepage the wordmark stays entirely outside a square thumbnail.
  // On product pages the wordmark and message both fit inside that crop.
  const cropLeft = (viewport.width - viewport.height) / 2;
  const side = cropLeft + 16;
  assert.equal(layout.blocks.length, 4);
  const [brand, ...message] = layout.blocks;
  if (!product) {
    assert.ok(
      brand.left >= 20 &&
        brand.right <= cropLeft &&
        brand.top >= 20 &&
        brand.bottom < message[0].top,
      `Keep the full brand in the top-left margin: ${JSON.stringify(brand)}`,
    );
  }
  for (const block of product ? layout.blocks : message) {
    assert.ok(
      block.left >= side &&
        block.right <= viewport.width - side &&
        block.top >= 20 &&
        block.bottom <= viewport.height - 20,
      `Keep the message visible in a square crop: ${JSON.stringify(block)}`,
    );
  }
  // Use an indexed PNG for the flat artwork. Avoid dithering around small text.
  const screenshot = await page.screenshot({ type: "png", animations: "disabled" });
  const png = await sharp(screenshot)
    .png({ palette: true, dither: 0, compressionLevel: 9 })
    .toBuffer();
  assert.equal(png.readUInt32BE(16), viewport.width);
  assert.equal(png.readUInt32BE(20), viewport.height);
  assert.ok(png.length < 24 * 1024, `Keep the preview lightweight: ${png.length} bytes`);
  await mkdir(path.join(root, "og"), { recursive: true });
  await writeFile(path.join(root, "og", filename), png);
  console.log(`${filename}: ${viewport.width}x${viewport.height}, ${png.length} bytes`);
} finally {
  await browser.close();
}
