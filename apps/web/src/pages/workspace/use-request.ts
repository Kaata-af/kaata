import { useEffect, useRef, useState } from "react";
import { WebApiError } from "../../lib/web-auth";

/** One request of a form at a time, and what to say when it does not go through.
 * A code that was wrong is forgotten, so the next one can be typed at once. */
export function useRequest(say: (cause: unknown) => string, forgetCode?: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  async function run(task: () => Promise<void>, sayNow = say): Promise<boolean> {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await task();
      return true;
    } catch (cause) {
      if (cause instanceof WebApiError && cause.code.includes("invalid_code")) forgetCode?.();
      setError(sayNow(cause));
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

/** The seconds that are left until `time`. */
export function useSecondsUntil(time: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => {
      const at = Date.now();
      setNow(at);
      if (at >= time) clearInterval(timer);
    };
    const timer = setInterval(tick, 1000);
    tick();
    return () => clearInterval(timer);
  }, [time]);
  return Math.max(0, Math.ceil((time - now) / 1000));
}
