declare module "gifenc" {
  type Palette = number[][];
  export function quantize(
    pixels: Uint8ClampedArray,
    colors: number,
    options: { format: "rgb444" },
  ): Palette;
  export function applyPalette(
    pixels: Uint8ClampedArray,
    palette: Palette,
    format: "rgb444",
  ): Uint8Array;
  export function GIFEncoder(): {
    writeFrame(
      indices: Uint8Array,
      width: number,
      height: number,
      options: { palette: Palette; delay: number; repeat: number },
    ): void;
    bytesView(): Uint8Array;
    bytes(): Uint8Array<ArrayBuffer>;
    finish(): void;
    reset(): void;
  };
}
