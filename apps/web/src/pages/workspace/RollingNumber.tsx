import { useLayoutEffect, useRef, type CSSProperties } from "react";
import "./RollingNumber.css";

const GLIDE: KeyframeAnimationOptions = {
  duration: 620,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
};

// A number whose digits turn like the wheels of a counter. Each wheel is known
// by its place from the decimal point, so units roll into units whatever the
// length. When the length changes, every wheel glides to where it now stands.
export function RollingNumber({ value }: { value: string }) {
  const number = useRef<HTMLSpanElement>(null);
  const stood = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const element = number.current!;
    const wheels = element.querySelectorAll<HTMLElement>("[data-place]");
    const stands = new Map<string, number>();
    for (const wheel of wheels)
      stands.set(wheel.dataset.place!, element.offsetLeft + wheel.offsetLeft);
    const before = stood.current;
    stood.current = stands;
    if (!before.size || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // The units are always there. A new wheel comes along with them.
    const along = (before.get("0") ?? 0) - (stands.get("0") ?? 0);
    for (const wheel of wheels) {
      const place = wheel.dataset.place!;
      const from = before.get(place);
      const shift = from === undefined ? along : from - stands.get(place)!;
      if (Math.abs(shift) > 1)
        wheel.animate([{ transform: `translateX(${shift}px)` }, { transform: "none" }], GLIDE);
      if (from === undefined) wheel.animate([{ opacity: 0 }, { opacity: 1 }], 280);
    }
  }, [value]);

  const sign = /^[+−]/.test(value) ? value[0] : "";
  const [whole, fraction = ""] = value.slice(sign.length).split(".");
  const marks = Array.from(whole, (mark, index) => ({ mark, place: whole.length - 1 - index }));
  // The sign stays in front, however long the number gets.
  if (sign) marks.unshift({ mark: sign, place: 99 });
  if (fraction) marks.push({ mark: ".", place: -1 });
  Array.from(fraction).forEach((mark, index) => marks.push({ mark, place: -2 - index }));
  return (
    <span className="roll" ref={number}>
      <span className="sr-only">{value}</span>
      <span className="roll-wheels" aria-hidden="true">
        {marks.map(({ mark, place }, index) => {
          const digit = /^\d$/.test(mark);
          return (
            <i
              key={place}
              data-place={place}
              data-mark={digit ? undefined : mark}
              style={{ "--digit": digit ? mark : undefined, "--turn": index } as CSSProperties}
            />
          );
        })}
      </span>
    </span>
  );
}
