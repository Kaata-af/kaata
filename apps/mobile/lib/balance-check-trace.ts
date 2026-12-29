import { File, Paths } from "expo-file-system";

// Keep just the latest visit in the local cache so a restart needn't erase
// the evidence. All times are relative. No account, input or ledger data.
const file = () => new File(Paths.cache, "balance-check-timing.json");
const interval = 250;
let latest: object | undefined;

export function startBalanceCheckTrace() {
  const token = (latest = {});
  const opened = performance.now();
  let lastTick = opened;
  let request: number | null = null;
  let close: number | null = null;
  let end: number | null = null;
  let delay = 0;

  function record(phase: "open" | "request" | "close" | "finish" | "tick") {
    if (latest !== token || end != null) return;
    const now = performance.now();
    const elapsed = Math.round(now - opened);
    const previous = delay;
    // Also sample on exit in case the close callback beat an overdue timer.
    delay = Math.max(delay, Math.round(now - lastTick - interval));
    lastTick = now;
    if (phase === "tick" && (delay === previous || delay < interval)) return;
    if (phase === "request") request ??= elapsed;
    if (phase === "close") close ??= elapsed;
    if (phase === "finish") end = elapsed;
    try {
      file().writeSync(JSON.stringify([request, close, end, delay]));
    } catch {
      // Diagnostics must never prevent closing.
    }
  }

  record("open");
  const timer = setInterval(() => record("tick"), interval);
  return {
    request: () => record("request"),
    close: () => record("close"),
    finish() {
      clearInterval(timer);
      record("finish");
    },
  };
}

export function balanceCheckReport(): string | null {
  try {
    const data = JSON.parse(file().textSync());
    if (!Array.isArray(data) || data.length !== 4 ||
        !data.every((v) => v === null || (Number.isSafeInteger(v) && v >= 0))) return null;
    const [request, close, end, delay] = data.map((v) => v ?? "-");
    return `Compare balances (ms from open): request ${request}, onClose ${close}, unmount ${end}, longest JS delay ${delay}`;
  } catch {
    return null;
  }
}
