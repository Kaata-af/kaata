import { GIFEncoder, quantize, applyPalette } from "gifenc";

export type FrameRequest = {
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  colors: number;
  delay: number;
  last: boolean;
};
export type FrameResult = "next" | "too-large" | Uint8Array<ArrayBuffer>;

// Leave room for the server to sanitize and re-encode within 2 MiB.
const MAX_BYTES = 1_900_000;
const gif = GIFEncoder();

self.onmessage = ({ data }: MessageEvent<FrameRequest>) => {
  const { pixels, width, height, colors, delay, last } = data;
  const palette = quantize(pixels, colors, { format: "rgb444" });
  const indices = applyPalette(pixels, palette, "rgb444");
  gif.writeFrame(indices, width, height, { palette, delay, repeat: 0 });
  if (gif.bytesView().length >= MAX_BYTES) {
    gif.reset();
    self.postMessage("too-large");
  } else if (last) {
    gif.finish();
    const bytes = gif.bytes();
    self.postMessage(bytes, { transfer: [bytes.buffer] });
  } else {
    self.postMessage("next");
  }
};
