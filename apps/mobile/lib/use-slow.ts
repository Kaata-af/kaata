// Whether something has been awaited long enough to show that it is coming. Most
// pages are there before anybody could read a placeholder, which would only flash.
import { useEffect, useState } from "react";

export function useSlow(waiting: boolean, after = 300): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return setSlow(false);
    const timer = setTimeout(() => setSlow(true), after);
    return () => clearTimeout(timer);
  }, [waiting, after]);
  return waiting && slow;
}
