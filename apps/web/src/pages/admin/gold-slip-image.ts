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
  const left = 64;
  const right = 1056;
  const start = rtl ? right : left;
  const end = rtl ? left : right;
  const step = rtl ? -1 : 1;
  const alignStart = rtl ? "right" : "left";
  const alignEnd = rtl ? "left" : "right";

  function text(
    value: string,
    x: number,
    baseline: number,
    size: number,
    weight: number,
    options: {
      width?: number;
      color?: string;
      align?: CanvasTextAlign;
      code?: boolean;
      ltr?: boolean;
    } = {},
  ) {
    ctx.font = `${weight} ${size}px ${options.code ? mono : font}`;
    ctx.fillStyle = options.color ?? ink;
    ctx.direction = options.code || options.ltr ? "ltr" : slip.dir;
    ctx.textAlign = options.align ?? alignStart;
    ctx.fillText(value, x, baseline, options.width ?? 992);
  }

  function rule(y: number, dashed = false) {
    ctx.strokeStyle = dashed ? "#bcbcbc" : "#e5e5e5";
    ctx.lineWidth = 2;
    ctx.setLineDash(dashed ? [10, 10] : []);
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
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
        align: code ? alignEnd : alignStart,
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
  // Keep the English brand on the left and the localized status on the right.
  if (logo) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(left, 62, 76, 76, 17);
    ctx.clip();
    ctx.drawImage(logo, left, 62, 76, 76);
    ctx.restore();
  }
  text("kaata.", left + (logo ? 95 : 0), 119, 58, 700, { ltr: true, align: "left" });

  ctx.font = `600 31px ${font}`;
  const badgeWidth = Math.ceil(ctx.measureText(slip.status).width) + 57;
  ctx.fillStyle = "#f1f1f1";
  ctx.beginPath();
  ctx.roundRect(right - badgeWidth, 66, badgeWidth, 68, 34);
  ctx.fill();
  text(slip.status, right - 28, 111, 31, 600, { align: "right" });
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
    else text(row.value, end, y, 35, 600, { width: 609, align: alignEnd });
    y += 41;
  }
  if (slip.transfer) {
    y += 8;
    ctx.fillStyle = "#f5f5f5";
    ctx.beginPath();
    ctx.roundRect(left, y, right - left, 166, 22);
    ctx.fill();
    const inset = start + step * 34;
    text(slip.transfer.methods, inset, y + 56, 32, 500, { color: muted, width: 920 });
    text(slip.transfer.name, inset, y + 121, 39, 600, { ltr: true, width: 496 });
    text(slip.transfer.phone, end - step * 34, y + 121, 40, 600, {
      ltr: true,
      width: 398,
      align: alignEnd,
    });
    y += 206;
  }
  rule(y, true);
  text("kaata.af", start, y + 77, 32, 700, { ltr: true });
  text("hello@kaata.af", end, y + 77, 30, 500, { align: alignEnd, ltr: true, color: muted });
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
