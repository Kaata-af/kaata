import { notifyManager, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNowStrict } from "date-fns";
import { useEffect, useReducer } from "react";
import { useAdminToken } from "./api";
import { fmtDateTime } from "./dates";

// Observe the reports already on screen. Subscribing to a fixed stats query
// here would also poll and invalidate it on every unrelated admin page.
export function Freshness() {
  const cache = useQueryClient().getQueryCache();
  const token = useAdminToken();
  const [, refresh] = useReducer((tick: number) => tick + 1, 0);
  useEffect(() => {
    const unsubscribe = cache.subscribe(notifyManager.batchCalls(refresh));
    // The first page's observers may have subscribed before this effect.
    refresh();
    const timer = setInterval(refresh, 30_000);
    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  }, [cache]);

  let timestamp = 0;
  let generated = false;
  let reports = 0;
  let timezoneSince = "";
  let failed = false;
  let pending = false;
  for (const { queryKey, state } of cache.findAll({ queryKey: ["admin"], type: "active" })) {
    const owner = queryKey[1] === "feature-usage" ? queryKey[3] : queryKey[2];
    if (!token || owner !== token) continue;
    failed ||= state.status === "error";
    pending ||= state.status === "pending";
    const data = state.data;
    if (!data || typeof data !== "object") continue;
    // Growth and Web usage combine independently refreshed reports. A fresh
    // response from one endpoint must not make an older snapshot look current.
    const time =
      "generated_at" in data && typeof data.generated_at === "string"
        ? Date.parse(data.generated_at)
        : NaN;
    const updated = time > 0 ? time : state.dataUpdatedAt;
    if (!timestamp || updated < timestamp) {
      timestamp = updated;
      generated = time > 0;
    }
    reports++;
    if ("activity_timezone_since" in data && typeof data.activity_timezone_since === "string") {
      timezoneSince ||= data.activity_timezone_since;
    }
  }

  if (!timestamp && !failed && !pending) return null;
  return (
    <>
      <span
        className={`text-xs ${failed ? "text-amber-700" : "text-neutral-500"}`}
        title="Refreshes on live updates, every 60s, and at Kabul midnight"
      >
        {failed && "Refresh failed"}
        {failed && timestamp > 0 && " · "}
        {reports > 1 && "Oldest report · "}
        {timestamp > 0
          ? `${generated ? "Updated" : "Received"} ${formatDistanceToNowStrict(timestamp, { addSuffix: true })} · ${fmtDateTime(timestamp)} Kabul time (UTC+04:30)`
          : !failed && "Updating…"}
      </span>
      {timezoneSince && (
        <p className="mt-2 text-xs leading-5 text-neutral-400">
          Charts and cohorts before {timezoneSince} use UTC day boundaries.
        </p>
      )}
    </>
  );
}
