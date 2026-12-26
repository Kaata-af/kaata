import { useEffect, useRef } from "react";
import { useDark } from "../../lib/appearance";

const CELL = 12;
const TRAIL = 900;

// The same squares light up for the same currency every time.
export function squares(name: string, columns: number, rows: number) {
  let seed =
    Array.from(name).reduce((sum, letter) => sum * 31 + letter.charCodeAt(0), 7) % 2147483647;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  return Array.from({ length: columns * rows }, (_, index) => {
    const along = (index % columns) / columns;
    return {
      glow: 0.25 + random() * 0.75,
      // A few stay lit near the far edge, away from the words.
      rest: random() < Math.max(0, along - 0.58) * 0.62 ? 0.3 + random() * 0.5 : 0,
    };
  });
}

// Light that runs across the squares of the graph paper when the figures on it
// change, and leaves a few of them lit.
export function PaperWave({ name }: { name: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawn = useRef("");
  const dark = useDark();
  useEffect(() => {
    const element = canvas.current;
    const card = element?.parentElement;
    const paint = element?.getContext("2d");
    if (!element || !card || !paint) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let started = drawn.current === name || still ? -Infinity : performance.now();
    drawn.current = name;
    let cells: ReturnType<typeof squares> = [];
    let columns = 0;
    function draw(now: number) {
      const { direction } = getComputedStyle(card!);
      const front = ((now - started) / TRAIL) * (columns + 8);
      paint!.clearRect(0, 0, element!.width, element!.height);
      cells.forEach(({ glow, rest }, index) => {
        const column = index % columns;
        const passed = front - column;
        const light = Math.max(
          passed > 0 ? glow * Math.exp(-passed / 4) : 0,
          rest * Math.min(1, Math.max(0, passed / 6)),
        );
        if (light < 0.02) return;
        paint!.globalAlpha = light;
        paint!.fillRect(
          (direction === "rtl" ? columns - 1 - column : column) * CELL,
          Math.floor(index / columns) * CELL,
          CELL - 1,
          CELL - 1,
        );
      });
      if (now - started < TRAIL * 2) frame = requestAnimationFrame(draw);
    }
    function fit() {
      const { offsetWidth: width, offsetHeight: height } = element!;
      if (!width || !height) return;
      const scale = window.devicePixelRatio || 1;
      element!.width = width * scale;
      element!.height = height * scale;
      paint!.scale(scale, scale);
      paint!.fillStyle = getComputedStyle(card!).getPropertyValue("--paper-light") || "#ddd";
      columns = Math.ceil(width / CELL);
      cells = squares(name, columns, Math.ceil(height / CELL));
      cancelAnimationFrame(frame);
      draw(performance.now());
    }
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      started = -Infinity;
    };
    // The squares are painted in the card's own shade, light or dark.
  }, [name, dark]);
  return <canvas ref={canvas} className="paper-wave" aria-hidden="true" />;
}
