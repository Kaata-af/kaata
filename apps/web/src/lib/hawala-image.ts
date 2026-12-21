import { hawalaSlip, type HawalaInput, type HawalaSettings } from "./mobile-domain";

function drawing(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  return ctx;
}

async function decodeImage(src: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  if (!image.naturalWidth || !image.naturalHeight) throw new Error("Empty image");
  return image;
}

// Re-encode locally to strip file metadata. Raster inputs only. A transparent
// logo stays transparent unless it needs the smaller JPEG representation.
export async function compressHawalaLogo(file: File) {
  if (!["image/jpeg", "image/png"].includes(file.type) || !file.size || file.size > 12 * 1024 ** 2)
    throw new Error("Invalid logo");
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const signature = file.type === "image/png" ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
  if (!signature.every((n, i) => header[i] === n)) throw new Error("Invalid logo");
  const url = URL.createObjectURL(file);
  try {
    const image = await decodeImage(url);
    for (const limit of [400, 280]) {
      const scale = Math.min(1, limit / Math.max(image.naturalWidth, image.naturalHeight));
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const ctx = drawing(width, height);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image, 0, 0, width, height);
      const png = ctx.canvas.toDataURL("image/png");
      if (png.length <= 180000) return png;
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, width, height);
      const jpg = ctx.canvas.toDataURL("image/jpeg", 0.88);
      if (jpg.length <= 180000) return jpg;
    }
    throw new Error("Logo too large");
  } finally {
    URL.revokeObjectURL(url);
  }
}

type Slip = ReturnType<typeof hawalaSlip>;
const W = 1120,
  L = 64,
  R = W - L;
const ink = "#171717",
  muted = "#575757",
  line = "#dedede";
const arabic = '"Vazirmatn", Tahoma, sans-serif';
const latin = '"Inter", Arial, sans-serif';

// Measure and paint using identical font metrics. Names, addresses and long
// references wrap instead of being clipped or hidden behind an ellipsis.
function paint(ctx: CanvasRenderingContext2D, s: Slip, logo: HTMLImageElement | null) {
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, W, ctx.canvas.height);
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, W, 12);
  function rule(y: number, dashed = false) {
    ctx.setLineDash(dashed ? [11, 11] : []);
    ctx.strokeStyle = dashed ? "#aaa" : line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(L, y);
    ctx.lineTo(R, y);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  function type(
    text: string,
    x: number,
    y: number,
    width: number,
    size: number,
    weight = 400,
    color = ink,
    left = false,
    numeric = false,
    singleLine = false,
  ) {
    if (!text) return y;
    ctx.font = weight + " " + size + "px " + (numeric ? latin : arabic);
    ctx.fillStyle = color;
    ctx.direction = numeric ? "ltr" : "rtl";
    ctx.textAlign = left ? "left" : "right";
    ctx.textBaseline = "alphabetic";
    const draw = (value: string) => {
      ctx.fillText(value, x, y + size, width);
      y += Math.ceil(size * 1.44);
    };
    if (singleLine) {
      draw(text);
      return y;
    }
    let current = "";
    for (const word of text.split(/\s+/u)) {
      const next = current ? current + " " + word : word;
      if (ctx.measureText(next).width <= width) {
        current = next;
        continue;
      }
      if (current) draw(current);
      current = "";
      for (const char of word) {
        if (current && ctx.measureText(current + char).width > width && !/\p{M}/u.test(char)) {
          draw(current);
          current = "";
        }
        current += char;
      }
    }
    if (current) draw(current);
    return y;
  }
  const header = 60;
  const brandX = logo ? R - 132 : R;
  if (logo) {
    const scale = 110 / Math.max(logo.naturalWidth, logo.naturalHeight);
    const w = logo.naturalWidth * scale,
      h = logo.naturalHeight * scale;
    ctx.drawImage(logo, R - 55 - w / 2, header + 55 - h / 2, w, h);
  }
  let brand = type(s.company || s.title, brandX, header, brandX - L - 398, 48, 700);
  if (s.company) brand = type(s.title, brandX, brand, brandX - L - 398, 34, 500, muted);
  let id = type("نمبر حواله", L, header, 355, 31, 500, muted, true);
  id = type(
    s.number,
    L,
    id,
    356,
    s.number.length > 9 ? 40 : 56,
    700,
    ink,
    true,
    /^[\dA-Za-z./_-]+$/.test(s.number),
  );
  let y = Math.max(brand, id, header + 110) + 28;
  rule(y);
  const date = type(s.date, L, y + 22, 520, 32, 500, ink, true);
  const origin = type(s.origin ? "از " + s.origin : "تاریخ حواله", R, y + 22, 435, 32, 500, muted);
  y = Math.max(date, origin) + 24;
  const band = y;
  const size = s.displayAmount.length > 12 ? 65 : 88;
  ctx.save();
  ctx.fillStyle = "#191919";
  ctx.beginPath();
  ctx.roundRect(L, y, W - 2 * L, 193, 26);
  ctx.fill();
  ctx.clip();
  // Fine overlapping arcs distinguish the amount band even in grayscale.
  ctx.strokeStyle = "#373737";
  ctx.lineWidth = 1.3;
  for (let i = 0; i < 24; i++) {
    ctx.beginPath();
    ctx.ellipse(L + 240 + i * 4, y + 235, 247 + i * 4, 151 + i * 3, -0.65, 0, Math.PI * 2);
    ctx.stroke();
  }
  type("مبلغ حواله", R - 40, y + 18, 570, 31, 500, "#d5d5d5");
  // Keep the entire amount visible even at the upper transaction limit.
  type(
    s.displayAmount,
    R - 40,
    y + (size === 88 ? 57 : 69),
    633,
    size,
    700,
    "white",
    false,
    true,
    true,
  );
  type(s.currency, L + 42, y + 30, 200, 46, 700, "white", true, true);
  type(
    s.currencyName,
    L + 42,
    y + 98,
    258,
    s.currencyName.length > 12 ? 24 : 32,
    500,
    "#eee",
    true,
    false,
    true,
  );
  ctx.restore();
  y = band + 229;
  function party(label: string, p: Slip["sender"]) {
    const width = p.phone ? 551 : R - L;
    let end = type(label, R, y, width, 31, 500, muted);
    end = type(p.name, R, end + 3, width, 47, 700);
    if (p.father) end = type("نام پدر · " + p.father, R, end + 2, width, 34, 500, muted);
    if (p.phone) {
      const contact = type("شماره تماس", L, y, 406, 30, 500, muted, true);
      end = Math.max(end, type(p.phone, L, contact + 10, 406, 36, 600, ink, true, true));
    }
    y = end + 30;
    rule(y);
    y += 30;
  }
  party("از طرف", s.sender);
  party("برای", s.recipient);
  let place = type("ولایت", R, y, 464, 31, 500, muted);
  place = type(s.destination, R, place + 4, s.district ? 466 : R - L, 41, 700);
  if (s.district) {
    const district = type("ولسوالی", R - 510, y, 480, 31, 500, muted);
    place = Math.max(place, type(s.district, R - 510, district + 4, 480, 41, 700));
  }
  y = place + 25;
  if (s.address) {
    y = type("آدرس تحویل", R, y, R - L, 31, 500, muted);
    y = type(s.address, R, y + 3, R - L, 38, 500) + 22;
  }
  rule(y + 8, true);
  y += 43;
  if (s.phones) {
    const phoneLabel = type("تماس", R, y, 140, 30, 500, muted);
    y =
      Math.max(
        phoneLabel,
        type(s.phones, R - 165, y, R - L - 165, 31, 600, ink, false, !/\p{L}/u.test(s.phones)),
      ) + 12;
  }
  if (s.office) y = type("آدرس دفتر · " + s.office, R, y, R - L, 32, 500) + 14;
  if (s.note) y = type(s.note, R, y, R - L, 31, 400, muted) + 14;
  if (s.note || s.office || s.phones) {
    rule(y + 5);
    y += 28;
  }
  const end = type("kaata.af", L, y, 320, 27, 700, muted, true, true);
  return Math.ceil(Math.max(end, type("رسید حواله", R, y, 520, 28, 500, muted)) + 36);
}

export async function renderHawalaImage(row: HawalaInput, settings: HawalaSettings): Promise<File> {
  const slip = hawalaSlip(row, settings);
  const [logo] = await Promise.all([
    slip.logo ? decodeImage(slip.logo) : null,
    ...[400, 500, 600, 700].flatMap((w) => [
      document.fonts.load(w + ' 40px "Vazirmatn"', "حواله ۱۲۳"),
      document.fonts.load(w + ' 40px "Inter"', "123"),
    ]),
  ]);
  const height = paint(drawing(1, 1), slip, logo);
  const scale = Math.min(1, 4096 / height);
  const ctx = drawing(Math.ceil(W * scale), Math.ceil(height * scale));
  ctx.scale(scale, scale);
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, W, height);
  paint(ctx, slip, logo);
  const blob = await new Promise<Blob>((resolve, reject) =>
    ctx.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG unavailable"))), "image/png"),
  );
  const number = slip.number.replace(/[^\p{L}\p{N}._-]/gu, "-");
  return new File([blob], "hawala-" + number + ".png", { type: "image/png" });
}

export function downloadHawalaImage(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// Call from the click handler with the already prepared file. Many browsers
// drop transient activation while a canvas or font is loading.
export async function shareHawalaImage(file: File): Promise<"shared" | "downloaded" | "cancelled"> {
  const files = [file];
  try {
    if (navigator.share && navigator.canShare?.({ files })) {
      await navigator.share({ files });
      return "shared";
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return "cancelled";
  }
  downloadHawalaImage(file);
  return "downloaded";
}
