const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const S = require("./gen-screens.js");
const { SCENE_CSS = "" } = require("./store-scenes.js");
const { palette: P, panels, formats } = require("./store-design.js");

const ROOT = __dirname;
const GENERATED = path.join(ROOT, ".generated");
const logo = pathToFileURL(path.resolve(ROOT, "../../apps/mobile/assets/icon.png")).href;

function documentPage(title, css, body) {
  return `<!doctype html><html lang="fa"><head><meta charset="utf-8"><title>${title}</title><style>${S.CSS}\n${SCENE_CSS}\n${css}</style></head><body>${body}</body></html>`;
}

// The soft light echoes the two corners of BalanceCardGlass.
const backdrop = `radial-gradient(ellipse 74% 51% at -6% 38%, #c8ecde 0%, #e8f6f080 58%, transparent 100%),
  radial-gradient(ellipse 76% 54% at 110% 73%, #f6d2da 0%, #fae8ed9c 61%, transparent 100%),
  linear-gradient(#fdfdfc, #f4f6f5)`;
const wordmark = `<div class="brand-lockup" dir="rtl"><img src="${logo}" alt=""><span>کاتا.</span></div>`;

// Build 116, captured at three viewport sizes. Preserve the app's aspect
// ratio and replace only the emulator status bar and system gesture strip.
function capture(slug, format) {
  const group = format.kind === "phone" ? "phone" : format.id === "ipad" ? "ipad" : "tablet";
  const file = path.join(ROOT, "captures", "3.2.0", `${group}-${slug}.png`);
  const png = fs.readFileSync(file);
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const gesture = group === "ipad" || (group === "tablet" && slug !== "bill") ||
    (group === "phone" && slug === "backup");
  const status = 48;
  const bottom = gesture ? 56 : 0;
  const appHeight = height - status - bottom;
  return `${S.statusBar(false, slug === "backup")}<div class="capture" style="overflow:hidden;aspect-ratio:${width}/${appHeight}"><img alt="" src="${pathToFileURL(file).href}" style="display:block;width:100%;transform:translateY(-${100 * status / height}%)"></div>`;
}

function page(panel, format, { freeForever = false } = {}) {
  const scale = format.width / 1080;
  const artHeight = format.height / scale;
  const compact = artHeight < 1700;
  const iphone = format.platform === "ios" && format.kind === "phone";
  const legacyIphone = format.id === "iphone-legacy";
  const tablet = format.kind === "tablet";
  const top = compact ? 235 : iphone ? 367 : 304;
  const deviceHeight = artHeight - top - (compact ? 56 : iphone ? 100 : 72);
  const bezel = tablet ? 15 : 14;
  const corner = tablet ? 38 : iphone ? 96 : 70;
  const k = (deviceHeight - bezel * 2) / format.dpHeight;
  const screenWidth = format.dpWidth * k;
  const deviceWidth = screenWidth + bezel * 2;
  const screen = capture(panel.slug, format);
  const captionSize = compact ? 34 : panel.slug === "backup" ? 38 : iphone ? 44 : 42;
  const description = freeForever ? "دفتر حساب، همیشه رایگان" : panel.description;
  const css = `
html,body{width:${format.width}px;height:${format.height}px;overflow:hidden;background:${P.white};}
.store-art{position:relative;width:1080px;height:${artHeight}px;overflow:hidden;background:${backdrop};font-family:"Vaz",sans-serif;color:${P.ink};transform:scale(${scale});transform-origin:top left;-webkit-font-smoothing:antialiased;}
.campaign-copy{position:absolute;top:0;left:44px;right:44px;height:${top}px;display:flex;flex-direction:column;justify-content:center;align-items:center;direction:rtl;text-align:center;padding-top:${compact ? 2 : 10}px;}
.campaign-copy h1{font-size:${compact ? 68 : iphone ? 94 : 88}px;line-height:1.4;font-weight:800;}
.campaign-copy p{font-size:${captionSize}px;text-wrap:balance;line-height:1.65;margin-top:6px;color:${P.muted};font-weight:500;}
.campaign-copy p.free-forever{font-weight:700;color:${P.ink};}
.store-device{position:absolute;top:${top}px;left:50%;transform:translateX(-50%);width:${deviceWidth}px;height:${deviceHeight}px;padding:${bezel}px;border-radius:${corner}px;background:linear-gradient(105deg,#4a4946 0%,#adaba4 12%,#777872 27%,#aaa9a2 42%,#64645f 65%,#343432 93%);box-shadow:0 2px 3px #14151442,0 16px 29px -13px #14151446,0 35px 74px -29px #14151454,inset 0 0 0 1px #191a19ad,inset 1px 2px 2px #fff8;}
.store-device.android{background:linear-gradient(108deg,#35393b 0%,#989c9e 11%,#64696b 27%,#878b8e 47%,#46494b 74%,#25282a 95%);}
.store-device::before{content:"";position:absolute;inset:4px;border-radius:${corner - 4}px;background:#101112;box-shadow:0 0 0 1px #272827,inset 0 1px 1px #fff2;}
.store-device::after{content:"";position:absolute;z-index:3;inset:1px;pointer-events:none;border-radius:${corner - 1}px;box-shadow:inset 0 1px 1px #ffffff65,inset 0 -1px 2px #090a0a80;}
.device-key{position:absolute;display:block;width:4px;border-radius:2px;background:linear-gradient(90deg,#454744,#9b9c96 47%,#595b56 78%,#3b3c39);box-shadow:0 0 0 1px #3d424759,0 2px 2px #14151427;}
.device-key.primary{right:-3px;top:23%;height:7%;}
.device-key.volume,.device-key.volume-low{left:-3px;top:17%;height:4%;}
.device-key.volume-low{top:22%;}
.store-device.android .device-key.primary{top:31%;height:5%;}
.store-device.android .device-key.volume{left:auto;right:-3px;top:19%;height:10%;}
.store-device.android .device-key.volume-low{display:none;}
.store-screen{position:relative;z-index:1;width:100%;height:100%;overflow:hidden;border-radius:${corner - bezel}px;background:#fff;font-family:"Vaz",sans-serif;color:${S.app.textEmphasis};--k:${k};--ib:${format.platform === "ios" ? 24 : 18}px;--sbar:calc(var(--k)*${tablet ? 34 : 37}px);}
.store-screen .sbar{height:var(--sbar);padding:calc(var(--k)*6px) calc(var(--k)*26px) 0;direction:ltr;}
.store-screen .sb-time{font-size:calc(var(--k)*13px);}
.store-screen .sb-right{transform:scale(${k / 1.6});transform-origin:right center;}
.phone .device-sensor{position:absolute;z-index:2;top:${bezel + k * 10}px;left:50%;transform:translateX(-50%);border-radius:100px;background:#0c0e10;}
.ios.phone .device-sensor{width:${k * 95}px;height:${k * 25}px;box-shadow:inset 0 1px 2px #4448;}
.ios.phone .device-sensor::after{content:"";position:absolute;top:50%;right:${k * 7}px;transform:translateY(-50%);width:${k * 8}px;height:${k * 8}px;border-radius:50%;background:radial-gradient(circle at 36% 33%,#40536a,#151a24 41%,#08090b 70%);}
.ios.face-id-notch .device-sensor{top:${bezel - 1}px;width:${k * 152}px;height:${k * 28}px;border-radius:0 0 ${k * 13}px ${k * 13}px;box-shadow:0 1px 1px #0003;}
.ios.face-id-notch .device-sensor::before{content:"";position:absolute;top:${k * 3}px;left:50%;transform:translateX(-50%);width:${k * 40}px;height:${k * 2}px;border-radius:2px;background:#37393c;}
.ios.face-id-notch .device-sensor::after{left:${k * 19}px;right:auto;width:${k * 8}px;height:${k * 8}px;}
.android.phone .device-sensor{width:${k * 8}px;height:${k * 8}px;background:radial-gradient(circle at 34% 32%,#465366,#17191d 45%,#0a0b0d 70%);}
.home-indicator{position:absolute;bottom:${k * 4}px;left:50%;transform:translateX(-50%);width:${k * 110}px;height:${k * 4}px;border-radius:20px;background:#171717;z-index:25;}
.store-screen .keypad{display:none;}
.store-screen .ob,.store-screen .ob-foot,.store-screen .ob-brand{max-width:calc(var(--k)*480px);margin-left:auto;margin-right:auto;}
`;
  return documentPage(
    panel.head,
    css,
    `<main class="store-art"><section class="campaign-copy"><h1>${panel.head}</h1><p${freeForever ? ' class="free-forever"' : ""}>${description}</p></section><div class="store-device ${format.platform} ${format.kind}${legacyIphone ? " face-id-notch" : ""}">${tablet ? "" : '<i class="device-key primary" aria-hidden="true"></i><i class="device-key volume" aria-hidden="true"></i><i class="device-key volume-low" aria-hidden="true"></i><i class="device-sensor" aria-hidden="true"></i>'}<div class="store-screen">${screen}<div class="home-indicator"></div></div></div></main>`,
  );
}

function featurePage() {
  // Keep the copy and the balance summary inside Play's center crop.
  return documentPage(
    "دفتر حساب کاتا",
    `
html,body{width:1024px;height:500px;overflow:hidden;background:#fff;}
.feature{width:1024px;height:500px;position:relative;overflow:hidden;background:${backdrop};font-family:"Vaz",sans-serif;color:${P.ink};}
.feature-copy{position:absolute;right:120px;top:116px;width:400px;direction:rtl;}
.brand-lockup{display:flex;align-items:center;gap:14px;font-size:37px;font-weight:800;}
.brand-lockup img{width:54px;height:54px;border-radius:14px;}
.feature h1{font-size:51px;line-height:1.6;margin-top:30px;font-weight:800;}
.feature p{font-size:25px;line-height:1.7;color:${P.muted};margin-top:10px;font-weight:500;}
.feature-phone{position:absolute;left:117px;top:88px;width:371px;height:790px;padding:7px;border-radius:38px;background:#141515;box-shadow:0 0 0 2px #666,0 16px 55px #162a2030,inset 0 0 0 1px #fff8;}
.feature-screen{position:relative;width:100%;height:100%;border-radius:31px;overflow:hidden;background:#fff;--k:.9084;--ib:18px;--sbar:44px;}
.feature-screen .sbar{height:44px;padding:8px 22px 0;}
.feature-screen .sb-time{font-size:12px;}
.feature-screen .sb-right{transform:scale(.568);transform-origin:right center;}
.feature-screen::after{content:"";position:absolute;top:17px;left:50%;width:8px;height:8px;background:#121212;border-radius:50%;}
`,
    `<main class="feature"><section class="feature-copy">${wordmark}<h1>دفتر حساب شما</h1><p>طلب و بدهی مشتریان دکان را<br>حتی بدون انترنت ثبت کنید.</p></section><div class="feature-phone"><div class="feature-screen store-screen">${capture("home", formats[0])}</div></div></main>`,
  );
}

function generate(options = {}) {
  fs.mkdirSync(GENERATED, { recursive: true });
  const selected = options.only ? formats.filter((f) => options.only.includes(f.id)) : formats;
  const selectedPanels = options.freeForever ? panels.slice(0, 1) : panels;
  const manifest = [];
  for (const format of selected) {
    for (const [i, panel] of selectedPanels.entries()) {
      const name = `${String(i + 1).padStart(2, "0")}-${panel.slug}`;
      const source = path.join(GENERATED, options.freeForever ? "free-forever" : "", format.id);
      const html = path.join(source, `${name}.html`);
      const output = options.freeForever ? source : path.join(ROOT, format.folder);
      const png = path.join(output, `${name}.png`);
      fs.mkdirSync(path.dirname(html), { recursive: true });
      fs.mkdirSync(path.dirname(png), { recursive: true });
      fs.writeFileSync(html, page(panel, format, options), "utf8");
      manifest.push({
        html,
        png,
        width: format.width,
        height: format.height,
        kind: format.kind,
        platform: format.id,
        slug: panel.slug,
      });
    }
  }
  if (!options.only && !options.freeForever) {
    const html = path.join(GENERATED, "feature-graphic.html");
    fs.writeFileSync(html, featurePage(), "utf8");
    manifest.push({
      html,
      png: path.join(ROOT, "feature-graphic.png"),
      width: 1024,
      height: 500,
      kind: "feature",
      platform: "play",
      slug: "feature-graphic",
    });
  }
  const name = options.freeForever ? "free-forever-manifest.json" : "manifest.json";
  fs.writeFileSync(path.join(GENERATED, name), JSON.stringify(manifest, null, 2));
  return manifest;
}

module.exports = { generate, page, featurePage };
if (require.main === module) console.log(`Prepared ${generate().length} Persian store assets.`);
