// Which lines of a list are open, and the scrolling that belongs to it: after a tap
// the list moves just as far as the buttons of that line need, and a press that
// begins while the list moves does nothing.
import { useMemo, useRef, useState } from "react";
import type {
  FlatList,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ViewInstance,
} from "react-native";
import { getReducedMotion } from "./reduced-motion";

type Scroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
type Handlers = { onScrollBeginDrag?: Scroll; onScrollEndDrag?: Scroll };

/** Space between the last button and what lies over the list. */
const MARGIN = 12;
const NONE: ReadonlySet<string> = new Set();

export function useOpenedLines<Item>({
  scope,
  bottomInset = 0,
  handlers,
}: {
  /** Another day or another product is another list: nothing in it is open. */
  scope: string;
  /** What covers the end of the list: the tab bar and the buttons above it. */
  bottomInset?: number;
  /** The list's own handlers. They run too. */
  handlers?: Handlers;
}) {
  const [state, setState] = useState<{ scope: string; ids: ReadonlySet<string> }>({
    scope,
    ids: NONE,
  });
  const opened = state.scope === scope ? state.ids : NONE;
  const list = useRef<FlatList<Item> | null>(null);
  const moving = useRef(false);
  const waiting = useRef<string | null>(null);
  const inset = useRef(bottomInset);
  inset.current = bottomInset;
  const own = useRef(handlers);
  own.current = handlers;

  const scroll = useMemo(
    () => ({
      onScrollBeginDrag: (event: Parameters<Scroll>[0]) => {
        moving.current = true;
        own.current?.onScrollBeginDrag?.(event);
      },
      onScrollEndDrag: (event: Parameters<Scroll>[0]) => {
        moving.current = false;
        own.current?.onScrollEndDrag?.(event);
      },
      onMomentumScrollBegin: () => {
        moving.current = true;
      },
      onMomentumScrollEnd: () => {
        moving.current = false;
      },
      // The line that asks is on the screen, so its place is always known.
      onScrollToIndexFailed: () => {},
    }),
    [],
  );

  return {
    list,
    scroll,
    opened,
    isScrolling: () => moving.current,
    toggle(id: string) {
      // This press reached the line, so nothing moves any more.
      moving.current = false;
      const ids = new Set(opened);
      if (!ids.delete(id)) ids.add(id);
      waiting.current = ids.has(id) ? id : null;
      setState({ scope, ids });
    },
    /** For BookLine's `onShown`. Only the line that was just opened moves the list. */
    shown(id: string, index: number, line: ViewInstance) {
      if (waiting.current !== id) return;
      waiting.current = null;
      const view = list.current;
      const frame = view?.getNativeScrollRef?.() as unknown as ViewInstance | null | undefined;
      if (!view || !frame?.measureInWindow || !line.measureInWindow) return;
      line.measureInWindow((_x, top, _width, height) => {
        frame.measureInWindow((_left, listTop, _listWidth, listHeight) => {
          const room = listHeight - inset.current;
          if (height <= 0 || room <= 0 || top + height + MARGIN <= listTop + room) return;
          // A line taller than the screen shows its beginning, never only its end.
          const tall = height + MARGIN > room;
          view.scrollToIndex({
            index,
            viewPosition: tall ? 0 : 1,
            viewOffset: tall ? 0 : -(inset.current + MARGIN),
            animated: !getReducedMotion(),
          });
        });
      });
    },
  };
}
