import { useEffect, useRef } from "react";
import type { NavigateFunction } from "react-router-dom";

// Back closes whatever is on top: a menu, a dialog, a selection. Every open
// layer holds a level of its own above the page in the browser's history. The
// router keeps its state in the same entries and never notices the levels. A
// layer belongs to the page it was opened on, so one that waits under another
// page, such as Gold, is left alone until that page is gone.
export type BackLayer = {
  // How many presses of Back until this layer is gone.
  levels: () => number;
  // One press. A layer may step back inside itself, or stay while it saves.
  back: () => void;
};
type Entries = Pick<History, "state" | "pushState" | "replaceState" | "go">;

export function createBackStack(entries: Entries, wait: (run: () => void) => void) {
  const layers: { on: unknown; layer: BackLayer }[] = [];
  const settled: (() => void)[] = [];
  let queued = false;
  let travelling = false;
  let closing = false;

  const level = () => Number(entries.state?.level) || 0;
  const open = () => layers.filter(({ on }) => on === entries.state?.key);
  const wanted = () => open().reduce((sum, { layer }) => sum + layer.levels(), 0);

  // A menu that closes as a dialog opens hands its level over, so the history
  // only moves once the page has come to rest.
  function settle() {
    queued = false;
    if (travelling || closing) return;
    const from = level();
    const to = wanted();
    if (to < from) {
      travelling = true;
      entries.go(to - from);
      return;
    }
    for (let next = from + 1; next <= to; next++)
      entries.pushState({ ...entries.state, level: next }, "");
    if (!to) for (const run of settled.splice(0)) run();
  }
  function update() {
    if (queued) return;
    queued = true;
    wait(settle);
  }

  return {
    add(layer: BackLayer) {
      const item = { on: entries.state?.key, layer };
      layers.push(item);
      update();
      return () => {
        const at = layers.indexOf(item);
        if (at >= 0) layers.splice(at, 1);
        update();
      };
    },
    // A layer gained or lost a level without opening or closing.
    update,
    // The browser moved to another entry: our own doing, or someone pressed Back.
    async arrived() {
      if (travelling) {
        travelling = false;
        return update();
      }
      if (closing) return;
      closing = true;
      // Holding Back down can skip several entries at once.
      while (wanted() > level()) {
        const before = wanted();
        open().at(-1)!.layer.back();
        await new Promise<void>((done) => wait(done));
        if (wanted() >= before) break;
      }
      closing = false;
      // An entry whose layer is long gone is passed over.
      update();
    },
    // Run once nothing is left above the page, for a change of page.
    after(run: () => void) {
      if (!wanted() && !level() && !queued && !travelling && !closing) return run();
      settled.push(run);
      update();
    },
    // A page opened from a menu or a dialog takes the place of that layer.
    replaceLayer() {
      if (!level()) return false;
      const { level: _, ...state } = entries.state;
      entries.replaceState({ ...state, idx: (state.idx ?? 0) + 1 }, "");
      return true;
    },
  };
}

let shared: ReturnType<typeof createBackStack> | undefined;
export function backStack() {
  return (shared ??= createBackStack(window.history, (run) => window.setTimeout(run, 50)));
}

export function useBackLayer(open: boolean, onBack: () => void) {
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    if (open) return backStack().add({ levels: () => 1, back: () => back.current() });
  }, [open]);
}

/** The page that is already open was chosen again in the side list. */
export const PAGE_AGAIN = "kaata:page-again";

export function openPage(navigate: NavigateFunction, to: string) {
  navigate(to, { replace: backStack().replaceLayer() || to === window.location.pathname });
}
