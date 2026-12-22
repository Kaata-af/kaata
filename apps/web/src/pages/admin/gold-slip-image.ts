import {
  amountBand,
  decodeImage,
  drawWrappedText,
  loadSlipFonts,
  slipPNG,
} from "../../lib/slip-canvas";
import type { GoldSlip } from "./gold-slip";

const ink = "#171717";
const muted = "#606060";
const font = 'Inter, "Vazirmatn", Arial, sans-serif';
const mono = '"JetBrains Mono", monospace';

function paint(ctx: CanvasRenderingContext2D, slip: GoldSlip, logo: HTMLImageElement | null) {
  const rtl = slip.dir === "rtl";
  const start = rtl ? 1056 : 64;
  const end = rtl ? 64 : 1056;
  const step = rtl ? -1 : 1;
  const alignStart = rtl ? "right" : "left";
  const alignEnd = rtl ? "left" : "right";

  function text(
    value: string,
    x: number,
    baseline: number,
    size: number,
    weight: number,
    options: { width?: number; color?: string; end?: boolean; code?: boolean; ltr?: boolean } = {},
  ) {
    ctx.font = `${weight} ${size}px ${options.code ? mono : font}`;
    ctx.fillStyle = options.color ?? ink;
    ctx.direction = options.code || options.ltr ? "ltr" : slip.dir;
    ctx.textAlign = options.end ? alignEnd : alignStart;
    ctx.fillText(value, x, baseline, options.width ?? 992);
  }

  function rule(y: number, dashed = false) {
    ctx.strokeStyle = dashed ? "#bcbcbc" : "#e5e5e5";
    ctx.lineWidth = 2;
    ctx.setLineDash(dashed ? [10, 10] : []);
    ctx.beginPath();
    ctx.moveTo(64, y);
    ctx.lineTo(1056, y);
    ctx.stroke();
  }

  function wrapped(
    value: string,
    y: number,
    size: number,
    weight: number,
    code = false,
    email = false,
  ) {
    const width = code ? 610 : 992;
    const advance = Math.ceil(size * 1.38);
    ctx.font = `${weight} ${size}px ${code ? mono : font}`;
    const draw = (line: string) => {
      text(line, code ? end : start, y, size, weight, {
        width,
        code,
        end: code,
        ltr: email,
        color: email ? muted : ink,
      });
      y += advance;
    };
    drawWrappedText(ctx, value.trim(), width, draw);
    return y - advance;
  }

  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, 1120, 12);
  const logoX = rtl ? 980 : 64;
  if (logo) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(logoX, 62, 76, 76, 17);
    ctx.clip();
    ctx.drawImage(logo, logoX, 62, 76, 76);
    ctx.restore();
  }
  text("kaata.", start + (logo ? 95 * step : 0), 119, 58, 700, { ltr: true });

  ctx.font = `600 31px ${font}`;
  const badgeWidth = Math.ceil(ctx.measureText(slip.status).width) + 57;
  ctx.fillStyle = "#f1f1f1";
  ctx.beginPath();
  ctx.roundRect(rtl ? end : end - badgeWidth, 66, badgeWidth, 68, 34);
  ctx.fill();
  text(slip.status, end - step * 28, 111, 31, 600, { end: true });
  text(slip.title, start, 224, 52, 700);
  if (slip.number) text(slip.number, start, 278, 30, 500, { color: muted, code: true });
  const band = slip.number ? 326 : 274;
  amountBand(ctx, band, rtl);
  text(slip.totalLabel, start + step * 42, band + 59, 32, 500, { color: "#dddddd" });
  text(slip.total, start + step * 42, band + 151, 79, 700, { width: 900, color: "white" });

  text(slip.customerLabel, start, band + 275, 32, 500, { color: muted });
  let y = wrapped(slip.name.trim() || "—", band + 336, 44, 600);
  if (slip.email) y = wrapped(slip.email, y + 53, 32, 400, false, true);
  y += 51;
  for (const row of slip.details) {
    rule(y);
    y += 63;
    text(row.label, start, y, 32, 500, { color: muted, width: 362 });
    if (row.code) y = wrapped(row.value, y, 31, 500, true);
    else text(row.value, end, y, 35, 600, { width: 609, end: true });
    y += 41;
  }
  rule(y, true);
  text("kaata.af", start, y + 77, 32, 700, { ltr: true });
  text("hello@kaata.af", end, y + 77, 30, 500, { end: true, ltr: true, color: muted });
  return y + 135;
}

export async function renderGoldSlip(slip: GoldSlip) {
  const [logo] = await Promise.all([
    decodeImage("/logo.png?v=original").catch(() => null),
    loadSlipFonts(),
    document.fonts.load('500 30px "JetBrains Mono"', "KPRO-123"),
  ]);
  const name = `${slip.number || "kaata-gold"}-${slip.lang}`;
  return slipPNG(name, (ctx) => paint(ctx, slip, logo));
}
