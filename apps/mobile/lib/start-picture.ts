// The first picture after a cold start. The app's own start screen stays until the
// page under it can be drawn whole, so nobody sees grey blocks, then a header, then
// a list, then the tab bar. Only for the first page after a start: once the start
// screen is gone, nothing here does anything.

/** A phone that needs longer than this shows the page while it still loads. */
const LONGEST_WAIT_MS = 5_000;

let shown = false;
const holders = new Set<symbol>();
const scoped = new Set<() => void>();
const waiting = new Set<() => void>();

function check() {
  if (holders.size) return;
  for (const go of [...waiting]) go();
}

/** The first page calls this while it is created. The answer says: it can be shown. */
export function holdStartPicture(): () => void {
  if (shown) return () => {};
  const holder = Symbol("start");
  holders.add(holder);
  return () => {
    if (holders.delete(holder)) check();
  };
}

/** A start screen for a previous customer list must never hold up the next kaata. */
export function holdCustomerStartPicture(scope: import("./home-scope").CustomerScope | null) {
  const { belongsToOpenKaata, onCustomerScopeChanged } =
    require("./home-scope") as typeof import("./home-scope");
  if (shown || !belongsToOpenKaata(scope)) return () => {};
  const release = holdStartPicture();
  const stop = onCustomerScopeChanged(() => {
    if (!belongsToOpenKaata(scope)) finish();
  });
  function finish() {
    scoped.delete(finish);
    stop();
    release();
  }
  scoped.add(finish);
  return finish;
}

/** Runs `show` as soon as nobody holds the start screen any more, once. */
export function whenStartPictureReady(show: () => void, longest = LONGEST_WAIT_MS): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    waiting.delete(go);
  };
  const go = () => {
    stop();
    shown = true;
    holders.clear();
    for (const finish of scoped) finish();
    show();
  };
  if (shown || !holders.size) {
    go();
    return () => {};
  }
  waiting.add(go);
  timer = setTimeout(go, longest);
  return stop;
}

/** Only for tests. */
export function resetStartPicture(): void {
  shown = false;
  holders.clear();
  waiting.clear();
  for (const finish of scoped) finish();
}
