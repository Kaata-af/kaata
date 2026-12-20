// Static artwork, with illustrative data from Kaata's store scenes and web bill.
// Run with Node from the repository root. No account, network or device required.
const fs = require("node:fs");
const path = require("node:path");
const { homedir } = require("node:os");
const { pathToFileURL } = require("node:url");
const { FONTS, ion, screenSearch } = require("../../docs/store-assets/gen-screens");
const { SCENE_CSS } = require("../../docs/store-assets/store-scenes");
const copy = require("./copy.json");

const modules = path.join(
  homedir(),
  ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules",
);
const load = (name) => require(require.resolve(name, { paths: [__dirname, modules] }));
const { chromium } = load("playwright");
const JSZip = load("jszip");
const build = path.resolve(__dirname, "../../build/facebook");
const local = (file) => pathToFileURL(path.resolve(__dirname, file)).href;
const names = ["01-balance", "02-offline", "03-search", "04-bill"];
const formats = { feed: 1350, square: 1080, story: 1920 };
const logo = `<div class="logo" dir="ltr"><img src="${local("../../apps/web/public/logo.png")}" alt="">kaata.</div>`;
const install = (c) => `<div class="install">${c.install}${ion("download-outline", 39)}</div>`;
const photo = (file) => `<img class="photo" alt="" src="${local("assets/" + file + ".png")}">`;
const header = (c) => `<header>${logo}${install(c)}</header>`;
const money = (amount) => `<bdi dir="ltr">${amount.toLocaleString("en-US")}</bdi>`;

function balance(c, a) {
  const entry = (label, amount) => `<div class="entry"><span>${label}</span>${money(amount)}</div>`;
  const flour = 10000,
    groceries = 5000,
    payment = 2500;
  return `${photo("receipt")}
    <div class="balance-title">${logo}<h1>${a.hook}</h1></div>
    <section class="slip">
      <div class="slip-top"><strong>${c.sample}</strong><span>${c.afn} / AFN</span></div>
      ${entry(c.flour, flour)}${entry(c.groceries, groceries)}${entry(c.payment, -payment)}
      <div class="total"><strong>${ion("arrow-down-outline", 49)}${c.remaining}</strong>${money(flour + groceries - payment)}</div>
    </section>
    <footer><p>${a.sub}</p>${install(c)}</footer>`;
}

function offline(c, a) {
  return `${photo("shop")}<div class="shade"></div>
    <div class="offline-title">${logo}<h1>${a.hook}</h1><p>${a.sub}</p></div>
    <footer><div class="proof"><strong dir="ltr">1,000+</strong><p>${c.downloads}</p></div>${install(c)}</footer>`;
}

function search(c, a) {
  // Use the existing app preview. Enlarge the results and add direction captions
  // in place of relative times so the meaning survives grayscale and small crops.
  let preview = screenSearch({ bar: "" });
  if (c.lang === "ps-AF") {
    preview = preview
      .replace("دکان من", "زما دوکان")
      .replace("2 مشتری مطابق", "2 پېرودونکي وموندل شول")
      .replace("احمد ولی", "احمد ولي")
      .replace("احمد رحیمی", "احمد رحیمي");
  }
  preview = preview
    .replace("2 ساعت پیش", ion("arrow-down-outline", 14) + " " + c.collect)
    .replace("دیروز", ion("arrow-up-outline", 14) + " " + c.pay);
  return `${header(c)}<div class="search-title"><h1>${a.hook}</h1><p>${a.sub}</p></div>
    <div class="device" dir="ltr"><div class="case">${preview}</div><i></i></div>
    <div class="example">${c.sample}</div>`;
}

function bill(c, a) {
  // Customer-side view. Positive sales are amounts owed to the shop.
  const rows = [
    [c.payment, -500],
    [c.supplies, 750],
    [c.groceries, 1000],
  ];
  const total = rows.reduce((sum, [, value]) => sum + value, 0);
  const details = rows
    .map(
      ([label, value]) => `<div class="bill-row">
    <span>${label}</span><bdi dir="ltr">${value > 0 ? "+" : "−"}${money(Math.abs(value))}</bdi></div>`,
    )
    .join("");
  return `<div class="stage">${photo("phone")}
    <section class="browser">
      <div class="address" dir="ltr">${ion("globe-outline", 23)} kaata.af/v/…</div>
      <h2>${c.shop}</h2><div class="date">${c.sampleBill} · <bdi>02/11/2026</bdi></div>
      <div class="debt">${c.owes}<strong dir="ltr">${money(total)} <small>AFN</small></strong></div>
      ${details}
    </section></div>
    ${header(c)}<div class="bill-title"><h1>${a.hook}</h1><p>${a.sub}</p></div>`;
}

const css = fs.readFileSync(path.join(__dirname, "art.css"), "utf8");
function frame(c, i, format) {
  const body = [balance, offline, search, bill][i](c, c.ads[i]);
  return `<!DOCTYPE html><html lang="${c.lang}" dir="rtl"><meta charset="utf-8">
    <style>${FONTS}${SCENE_CSS}${css}</style>
    <body class="${format} ${names[i].slice(3)}">${body}</body></html>`;
}

async function render(page, html, width, height, filename) {
  const src = path.join(build, "canvas.html");
  fs.writeFileSync(src, html);
  await page.setViewportSize({ width, height });
  await page.goto(pathToFileURL(src).href);
  const errors = await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((img) => img.decode()));
    const issues = [...document.fonts].filter((f) => f.status === "error").map((f) => f.family);
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const safe = document.body.classList.contains("story") ? [265, 1545] : [0, innerHeight];
    while (walk.nextNode()) {
      const node = walk.currentNode;
      if (!node.data.trim() || !node.parentElement.getClientRects().length) continue;
      const r = document.createRange();
      r.selectNodeContents(node);
      const { left, right, top, bottom } = r.getBoundingClientRect();
      if (left < 0 || right > innerWidth || top < safe[0] || bottom > safe[1])
        issues.push([node.data, Math.round(left), Math.round(top), Math.round(bottom)]);
    }
    return issues;
  });
  if (errors.length) throw Error(filename + " " + JSON.stringify(errors));
  const opts = filename.endsWith(".jpg") ? { type: "jpeg", quality: 96 } : { type: "png" };
  await page.screenshot({ path: filename, ...opts });
}

async function main() {
  const chrome =
    process.env.CHROME_PATH ||
    path.join(process.env.PROGRAMFILES || "", "Google/Chrome/Application/chrome.exe");
  const browser = await chromium.launch({
    executablePath: fs.existsSync(chrome) ? chrome : undefined,
  });
  const zip = new JSZip();
  fs.mkdirSync(build, { recursive: true });
  try {
    const page = await browser.newPage({ offline: true });
    const sheets = {};
    const captions = [
      "Kaata   /   Facebook   /   Single image",
      "Download button",
      "https://kaata.af/download?s=facebook_ads",
    ];
    for (const [language, c] of Object.entries(copy)) {
      for (const [i, ad] of c.ads.entries()) {
        captions.push(
          "",
          "──────────────────────────",
          language + "    /    " + names[i],
          "",
          "Primary text",
          ad.primary,
          "",
          "Headline",
          ad.headline,
          "",
          "Description",
          ad.description,
        );
      }
      for (const [format, height] of Object.entries(formats)) {
        const folder = path.join(__dirname, language, format);
        fs.mkdirSync(folder, { recursive: true });
        for (const [i, name] of names.entries()) {
          const file = path.join(folder, name + (i === 2 ? ".png" : ".jpg"));
          await render(page, frame(c, i, format), 1080, height, file);
          zip.file([language, format, path.basename(file)].join("/"), fs.readFileSync(file));
          (sheets[format] ??= []).push(file);
        }
      }
    }
    fs.writeFileSync(path.join(__dirname, "ad-copy.txt"), captions.join("\n") + "\n");
    for (const [format, files] of Object.entries(sheets)) {
      const height = formats[format] / 3;
      const sheet = files
        .map((file) => `<img width="360" height="${height}" src="${local(file)}">`)
        .join("");
      const preview =
        format === "feed" ? path.join(__dirname, "preview.jpg") : path.join(build, format + ".jpg");
      await render(
        page,
        `<style>body{display:grid;grid-template-columns:repeat(4,360px);gap:12px;margin:12px;background:#ddd}</style>${sheet}`,
        1500,
        height * 2 + 36,
        preview,
      );
    }
    for (const file of ["README.md", "ad-copy.txt", "preview.jpg"])
      zip.file(file, fs.readFileSync(path.join(__dirname, file)));
    fs.writeFileSync(
      path.join(build, "Kaata-Facebook.zip"),
      await zip.generateAsync({ type: "nodebuffer" }),
    );
    console.log("Exported 24 images and campaign kit.");
  } finally {
    await browser.close();
  }
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
