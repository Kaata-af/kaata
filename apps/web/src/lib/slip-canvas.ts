export function drawing(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  return ctx;
}

export async function decodeImage(src: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  if (!image.naturalWidth || !image.naturalHeight) throw new Error("Empty image");
  return image;
}

export function loadSlipFonts() {
  return Promise.all(
    [400, 500, 600, 700].flatMap((w) => [
      document.fonts.load(w + ' 40px "Vazirmatn"', "حواله ۱۲۳"),
      document.fonts.load(w + ' 40px "Inter"', "123"),
    ]),
  );
}

export function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  width: number,
  draw: (line: string) => void,
) {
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
}

// Both slips use the same 1120px paper and inset amount panel.
export function amountBand(ctx: CanvasRenderingContext2D, y: number, rtl: boolean) {
  ctx.save();
  if (!rtl) {
    ctx.translate(1120, 0);
    ctx.scale(-1, 1);
  }
  ctx.fillStyle = "#191919";
  ctx.beginPath();
  ctx.roundRect(64, y, 992, 193, 26);
  ctx.fill();
  ctx.clip();
  // Fine overlapping arcs distinguish the amount band even in grayscale.
  ctx.strokeStyle = "#373737";
  ctx.lineWidth = 1.3;
  for (let i = 0; i < 24; i++) {
    ctx.beginPath();
    ctx.ellipse(304 + i * 4, y + 235, 247 + i * 4, 151 + i * 3, -0.65, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

// Measure first so long names and references expand the image without clipping.
export async function slipPNG(name: string, paint: (ctx: CanvasRenderingContext2D) => number) {
  const height = paint(drawing(1, 1));
  const scale = Math.min(1, 4096 / height);
  const ctx = drawing(Math.ceil(1120 * scale), Math.ceil(height * scale));
  ctx.scale(scale, scale);
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 1120, height);
  paint(ctx);
  const blob = await new Promise<Blob>((resolve, reject) =>
    ctx.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG unavailable"))), "image/png"),
  );
  return new File([blob], name + ".png", { type: "image/png" });
}
