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

const strip = '<div class="color-strip"><i></i><i></i><i></i></div>';
const wordmark = `<div class="brand-lockup" dir="rtl"><img src="${logo}" alt=""><span>کاتا.</span></div>`;

function page(panel, format, { freeForever = false } = {}) {
  const scale = format.width / 1080;
  const artHeight = format.height / scale;
  const compact = artHeight < 1700;
  const iphone = format.platform === "ios" && format.kind === "phone";
  const legacyIphone = format.id === "iphone-legacy";
  const tablet = format.kind === "tablet";
  const top = compact ? 350 : iphone ? 562 : 466;
  const deviceHeight = artHeight - top - 70;
  const bezel = tablet ? 15 : 11;
  const corner = tablet ? 35 : iphone ? 54 : 45;
  const k = (deviceHeight - bezel * 2) / format.dpHeight;
  const screenWidth = format.dpWidth * k;
  const deviceWidth = screenWidth + bezel * 2;
  const screen = S[panel.scene]({ platform: format.platform });
  const description = freeForever ? "دفتر حساب، همیشه رایگان" : panel.description;
  const css = `
html,body{width:${format.width}px;height:${format.height}px;overflow:hidden;background:${P.white};}
.store-art{position:relative;width:1080px;height:${artHeight}px;overflow:hidden;background:radial-gradient(1100px 950px at 50% 66%,#e4e5e4 0%,#f3f3f2 56%,#fbfbfa 100%);font-family:"Vaz",sans-serif;color:${P.ink};transform:scale(${scale});transform-origin:top left;-webkit-font-smoothing:antialiased;}
.campaign-top{position:absolute;top:${compact ? 37 : 48}px;left:72px;right:72px;display:flex;align-items:center;justify-content:center;direction:rtl;}
.brand-lockup{display:flex;align-items:center;gap:11px;font-size:34px;font-weight:800;white-space:nowrap;}
.brand-lockup img{width:46px;height:46px;border-radius:12px;}
.campaign-copy{position:absolute;top:${compact ? 113 : iphone ? 184 : 129}px;left:54px;right:54px;text-align:center;direction:rtl;}
.campaign-copy h1{font-size:${compact ? 58 : 72}px;line-height:1.5;font-weight:700;letter-spacing:0;}
.campaign-copy em{color:#464744;font-style:normal;}
.campaign-copy p{font-size:${compact ? 24 : 27}px;line-height:1.75;margin-top:${compact ? 12 : 20}px;color:${P.muted};}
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
.store-screen{position:relative;z-index:1;width:100%;height:100%;overflow:hidden;border-radius:${corner - bezel}px;background:#fff;font-family:"Vaz",sans-serif;color:${S.app.textEmphasis};--k:${k};--ib:${format.platform === "ios" ? 24 : 18}px;--sbar:calc(var(--k)*48px);}
.store-screen .sbar{height:var(--sbar);padding:calc(var(--k)*12px) calc(var(--k)*26px) 0;direction:ltr;}
.store-screen .sb-time{font-size:calc(var(--k)*13px);}
.store-screen .sb-right{transform:scale(${k / 1.6});transform-origin:right center;}
.phone .device-sensor{position:absolute;z-index:2;top:${bezel + k * 10}px;left:50%;transform:translateX(-50%);border-radius:100px;background:#0c0e10;}
.ios.phone .device-sensor{width:${k * 95}px;height:${k * 25}px;box-shadow:inset 0 1px 2px #4448;}
.ios.phone .device-sensor::after{content:"";position:absolute;top:50%;right:${k * 7}px;transform:translateY(-50%);width:${k * 8}px;height:${k * 8}px;border-radius:50%;background:radial-gradient(circle at 36% 33%,#40536a,#151a24 41%,#08090b 70%);}
.ios.face-id-notch .device-sensor{top:${bezel - 1}px;width:${k * 152}px;height:${k * 28}px;border-radius:0 0 ${k * 13}px ${k * 13}px;box-shadow:0 1px 1px #0003;}
.ios.face-id-notch .device-sensor::before{content:"";position:absolute;top:${k * 3}px;left:50%;transform:translateX(-50%);width:${k * 40}px;height:${k * 2}px;border-radius:2px;background:#37393c;}
.ios.face-id-notch .device-sensor::after{left:${k * 19}px;right:auto;width:${k * 8}px;height:${k * 8}px;}
.android.phone .device-sensor{width:${k * 8}px;height:${k * 8}px;background:radial-gradient(circle at 34% 32%,#465366,#17191d 45%,#0a0b0d 70%);}
.home-indicator{position:absolute;bottom:${k * 7}px;left:50%;transform:translateX(-50%);width:${k * 110}px;height:${k * 4}px;border-radius:20px;background:#171717;z-index:25;}
.store-screen .keypad{display:none;}
.store-screen .ob,.store-screen .ob-foot,.store-screen .ob-brand{max-width:calc(var(--k)*480px);margin-left:auto;margin-right:auto;}
`;
  return documentPage(
    panel.label,
    css,
    `<main class="store-art"><header class="campaign-top">${wordmark}</header><section class="campaign-copy"><h1>${panel.head}</h1><p${freeForever ? ' class="free-forever"' : ""}>${description}</p></section><div class="store-device ${format.platform} ${format.kind}${legacyIphone ? " face-id-notch" : ""}">${tablet ? "" : '<i class="device-key primary" aria-hidden="true"></i><i class="device-key volume" aria-hidden="true"></i><i class="device-key volume-low" aria-hidden="true"></i><i class="device-sensor" aria-hidden="true"></i>'}<div class="store-screen">${screen}<div class="home-indicator"></div></div></div></main>`,
  );
}

function featurePage() {
  // Play also shows this 1024x500 asset in narrower cards (including 16:9).
  // Keep the complete foreground inside 132px side insets; only the footer
  // reaches the edge, so the phone and RTL copy survive a centered crop.
  return documentPage(
    "کتابچهٔ حساب کاتا",
    `
html,body{width:1024px;height:500px;overflow:hidden;background:#fff;}
.feature{width:1024px;height:500px;position:relative;overflow:hidden;background:#fff;font-family:"Vaz",sans-serif;color:${P.ink};}
.feature-copy{position:absolute;right:132px;top:64px;width:436px;direction:rtl;}
.brand-lockup{display:flex;align-items:center;gap:10px;font-size:28px;font-weight:800;}.brand-lockup img{width:38px;height:38px;border-radius:10px;}
.feature h1{font-size:42px;line-height:1.55;margin-top:24px;font-weight:700;}.feature h1 em{color:${P.blue};font-style:normal;}
.feature p{font-size:18px;line-height:1.8;color:${P.muted};margin-top:18px;}
.feature-phone{position:absolute;left:132px;top:64px;width:224px;height:372px;padding:6px;border-radius:24px;background:#222;box-shadow:0 10px 20px #00000017;}
.feature-screen{position:relative;width:100%;height:100%;border-radius:19px;overflow:hidden;background:#fff;--k:.5394;--ib:14px;--sbar:26px;}
.feature-screen .sbar{height:26px;padding:7px 14px 0;}.feature-screen .sb-time{font-size:8px;}.feature-screen .sb-right{transform:scale(.345);transform-origin:right center;}
.color-strip{display:flex;position:absolute;bottom:0;left:0;right:0;height:10px;}.color-strip i{flex:1;background:${P.yellow};}.color-strip i:nth-child(2){background:${P.blue};}.color-strip i:nth-child(3){background:${P.red};}
`,
    `<main class="feature"><section class="feature-copy">${wordmark}<h1>کتابچهٔ حساب شما،<br><em>همیشه همراه شما.</em></h1><p>ثبت قرض‌ها، حساب مشتری‌ها و یادآوری‌ها<br>ساده، روشن و به زبان خودتان.</p></section><div class="feature-phone"><div class="feature-screen">${S.screenHome({ compact: true })}</div></div>${strip}</main>`,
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
