/** A touch must start and finish on a settled list, with no change in between. */
export function createListRest(now = Date.now) {
  let until = 0;
  let held = false;
  let unsafe = false;
  return {
    layoutChanged() {
      until = now() + 450;
      if (held) unsafe = true;
    },
    held(down: boolean) {
      held = down;
      if (down) unsafe = now() < until;
    },
    canPress: () => !unsafe && now() >= until,
  };
}
export type ListRest = ReturnType<typeof createListRest>;
