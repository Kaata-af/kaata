import { useLayoutEffect, useRef, type ReactNode } from "react";
import "./ActionDock.css";

// The bar at the bottom of a page. On a phone it holds the page's buttons, and
// selecting slides them out as the selection slides in. Wide screens keep
// their buttons in the page, so there the bar only comes up for a selection.
export function ActionDock({
  selecting,
  rest,
  children,
}: {
  selecting: boolean;
  rest?: ReactNode;
  children: ReactNode;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const size = useRef<HTMLDivElement>(null);
  // What was selected stays in view while the bar slides away.
  const last = useRef(children);
  if (selecting) last.current = children;
  useLayoutEffect(() => {
    const page = document.documentElement;
    const fit = () => {
      if (!bar.current || !size.current) return;
      const height = `${size.current.offsetHeight}px`;
      bar.current.style.height = height;
      page.style.setProperty("--dock-height", height);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(size.current!);
    return () => {
      observer.disconnect();
      page.style.removeProperty("--dock-height");
    };
  }, []);
  // The button that was pressed has slid away, so focus moves on with the bar.
  const wasSelecting = useRef(selecting);
  useLayoutEffect(() => {
    if (wasSelecting.current === selecting) return;
    wasSelecting.current = selecting;
    const focused = document.activeElement;
    if (focused && focused !== document.body && !size.current?.contains(focused)) return;
    size.current
      ?.querySelector<HTMLElement>(".dock-face:not([inert]) [data-dock-focus]")
      ?.focus({ preventScroll: true });
  }, [selecting]);
  return (
    <div className="dock" data-selecting={selecting || undefined} data-rest={!!rest || undefined}>
      <div className="dock-bar" ref={bar}>
        <div className="dock-size" ref={size}>
          {rest && (
            <div className="dock-face dock-rest" inert={selecting}>
              {rest}
            </div>
          )}
          <div className="dock-face dock-pick" inert={!selecting}>
            {selecting ? children : last.current}
          </div>
        </div>
      </div>
    </div>
  );
}
