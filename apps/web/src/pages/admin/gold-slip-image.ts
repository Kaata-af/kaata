import { decodeImage, drawWrappedText, loadSlipFonts, slipPNG } from "../../lib/slip-canvas";
import { SLIP_TONES, type GoldSlip } from "./gold-slip";

const ink = "#171717";
const muted = "#525252";
const font = 'Inter, "Vazirmatn", Arial, sans-serif';
const mono = '"JetBrains Mono", monospace';

// People open this picture in WhatsApp on a phone, at about a third of its
// size. Nothing they need is smaller than 38 px, which is 13 px there.
function paint(ctx: CanvasRenderingContext2D, slip: GoldSlip, logo: HTMLImageElement | null) {
  const tone = SLIP_TONES[slip.tone];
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

  function rule(y: number) {
    ctx.strokeStyle = "#ececec";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
  }

  function panel(x: number, y: number, width: number, height: number, radius: number) {
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
    ctx.fill();
  }

  // Long names and references take more lines instead of being cut off.
  // Returns the baseline of the last one.
  function wrapped(
    value: string,
    x: number,
    y: number,
    size: number,
    weight: number,
    options: { width: number; color?: string; align?: CanvasTextAlign; code?: boolean; ltr?: boolean },
  ) {
    const advance = Math.ceil(size * 1.4);
    ctx.font = `${weight} ${size}px ${options.code ? mono : font}`;
    drawWrappedText(ctx, value, options.width, (line) => {
      text(line, x, y, size, weight, options);
      y += advance;
    });
    return y - advance;
  }

  function row({ label, value, code, ltr }: GoldSlip["details"][number], y: number, inset = 0) {
    text(label, start + step * inset, y, 38, 400, { color: muted, width: code ? 370 : 440 });
    return wrapped(value, end - step * inset, y, code ? 34 : 42, code ? 500 : 600, {
      width: (code ? 610 : 540) - inset,
      align: alignEnd,
      code,
      ltr,
    });
  }

  // Keep the English brand on the left and the localized status on the right.
  if (logo) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(left, 60, 72, 72, 16);
    ctx.clip();
    ctx.drawImage(logo, left, 60, 72, 72);
    ctx.restore();
  }
  text("kaata.", left + (logo ? 90 : 0), 114, 54, 700, { ltr: true, align: "left" });

  ctx.font = `600 38px ${font}`;
  const badge = Math.ceil(ctx.measureText(slip.status).width) + 98;
  ctx.fillStyle = tone.surface;
  ctx.strokeStyle = tone.border;
  ctx.lineWidth = 2;
  panel(right - badge, 58, badge, 76, 38);
  ctx.stroke();
  // The dot stands where reading starts, the word after it.
  const dot = rtl ? right - 42 : right - badge + 42;
  ctx.fillStyle = tone.mark;
  panel(dot - 10, 86, 20, 20, 10);
  text(slip.status, dot + step * 26, 110, 38, 600, { color: tone.text });

  text(slip.title, start, 236, 60, 700);
  let y = wrapped(slip.name.trim() || "—", start, 306, 44, 500, { width: 992 });
  if (slip.email)
    y = wrapped(slip.email, start, y + 54, 34, 400, { width: 992, color: muted, ltr: true });

  y += 48;
  ctx.fillStyle = tone.surface;
  ctx.strokeStyle = tone.border;
  panel(left, y, right - left, 246, 30);
  ctx.stroke();
  text(slip.totalLabel, start + step * 42, y + 72, 40, 500, { color: tone.text, width: 900 });
  text(slip.total, start + step * 42, y + 194, 108, 700, { width: 900 });
  y += 246 + 80;

  slip.details.forEach((detail, i) => {
    if (i) {
      rule(y);
      y += 66;
    }
    y = row(detail, y) + 38;
  });

  if (slip.pay) {
    const { title, methods, rows } = slip.pay;
    const top = y + 8;
    // The gray sheet goes below its words, so they are measured first.
    const draw = () => {
      let at = top + 70;
      text(title, start + step * 42, at, 42, 600);
      at = wrapped(methods, start + step * 42, at + 62, 38, 400, { width: 908, color: muted });
      at += 12;
      for (const detail of rows) at = row(detail, at + 66, 42);
      return at + 48;
    };
    y = draw();
    ctx.fillStyle = "#f7f7f7";
    panel(left, top, right - left, y - top, 30);
    draw();
    y += 14;
  }

  y += 28;
  rule(y);
  if (slip.number) {
    y += 60;
    text(slip.numberLabel, start, y, 32, 400, { color: muted, width: 380 });
    text(slip.number, end, y, 30, 500, { color: muted, code: true, align: alignEnd, width: 600 });
  }
  text("kaata.af", start, y + 62, 32, 700, { ltr: true });
  text("hello@kaata.af", end, y + 62, 32, 400, { align: alignEnd, ltr: true, color: muted });
  return y + 116;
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
