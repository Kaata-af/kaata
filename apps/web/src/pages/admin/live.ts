import { focusManager, type Query, type QueryClient } from "@tanstack/react-query";

// Notifications only accelerate the existing HTTP queries. Counts and user
// data always come from the authenticated admin endpoints, never this socket.
export type AdminLiveState = "connecting" | "live" | "reconnecting" | "polling";

export interface AdminLiveSocket {
  onMessage(handler: (data: unknown) => void): void;
  onDisconnect(handler: () => void): void;
  send(data: string): void;
  close(): void;
}
export type TicketResponse = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
};
export type TicketRequest = {
  method: "POST";
  headers: { Authorization: string };
  signal: AbortSignal;
  cache: "no-store";
};
export type AdminLiveDependencies = {
  fetchTicket(url: string, request: TicketRequest): Promise<TicketResponse>;
  createSocket(url: string): AdminLiveSocket;
  setTimeout(callback: () => void, milliseconds: number): unknown;
  clearTimeout(timer: unknown): void;
  random(): number;
};
export type AdminLiveOptions = {
  backendUrl: string;
  token: string;
  // The topics that changed since the last refresh, or null for everything.
  invalidate(topics: ReadonlySet<string> | null): Promise<unknown>;
  refreshDelay?(topics: ReadonlySet<string> | null): number;
  onState(state: AdminLiveState): void;
  onUnauthorized(): void;
  dependencies?: Partial<AdminLiveDependencies>;
};

function isInsight(kind: unknown) {
  return kind === "revenue" || kind === "big-networks";
}

// What each topic of internal/admin/live.go can change. A report that is not
// listed here refreshes with every topic, so a new one is never left behind.
const TOPICS: Record<string, readonly string[]> = {
  stats: ["people", "links", "ledger"],
  activity: ["people"],
  "day-comparison": ["people"],
  // Only finished days, which a check-in cannot change any more.
  "day-projection": [],
  growth: ["people"],
  users: ["people", "ledger", "money"],
  directory: ["people", "ledger", "outreach"],
  "web-usage": ["people"],
  "feature-usage": ["ledger"],
  "product-usage": ["ledger", "customers", "money"],
  "big-networks": ["ledger", "people"],
  links: ["links", "people", "money"],
  // It compares finished hours, so reading it every minute is enough.
  landing: [],
  "link-clicks": ["links"],
  revenue: ["money"],
  "billing-index": ["money"],
  // Thirty days of use, read every five minutes. One more photo changes little.
  "gold-use": [],
  "web-pro": ["money"],
  today: ["people", "ledger", "money", "customers", "outreach", "promotions"],
  customer: ["people", "ledger", "money", "customers", "outreach"],
  "customer-messages": ["outreach"],
  outreach: ["people", "ledger", "outreach", "customers"],
  "account-ads": ["promotions"],
  "gold-sales-contact": ["money"],
  "sponsor-analytics": ["promotions"],
  "sponsor-placement": ["promotions"],
  "sponsor-proposals": ["promotions"],
};
export function concerns(kind: unknown, topics: ReadonlySet<string> | null) {
  const known = typeof kind === "string" && Object.hasOwn(TOPICS, kind) ? TOPICS[kind] : null;
  return !topics || !known || known.some((topic) => topics.has(topic));
}

export async function refreshAdminQueries(
  client: QueryClient,
  isActive: () => boolean,
  topics: ReadonlySet<string> | null = null,
) {
  if (!isActive()) return;
  // Match polling: don't keep re-reading reports in a background tab.
  // Mark them stale so React Query catches up when the tab becomes visible.
  const filters = { queryKey: ["admin"], type: "active" as const };
  const changed = ({ queryKey }: Query) => concerns(queryKey[1], topics);
  if (!focusManager.isFocused()) {
    await client.invalidateQueries({ ...filters, predicate: changed, refetchType: "none" });
    return;
  }
  // Overview also shows these aggregates. A burst of app check-ins refreshes
  // the activity chart every five seconds, but doesn't need to rescan every
  // membership and payment each time. Polling, midnight and edits bypass this.
  const now = Date.now();
  const predicate = (query: Query) =>
    changed(query) &&
    (!isInsight(query.queryKey[1]) ||
      query.state.status !== "success" ||
      query.state.isInvalidated ||
      now - query.state.dataUpdatedAt >= 30_000);
  const inFlight = new Set(
    client.getQueryCache().findAll({ ...filters, predicate, fetchStatus: "fetching" }),
  );
  await client.invalidateQueries({ ...filters, predicate }, { cancelRefetch: false });
  // Only a read started before the signal can return an older snapshot.
  // A pending comparison must not trigger a second read of Daily, or vice versa.
  if (isActive() && inFlight.size && focusManager.isFocused()) {
    await client.invalidateQueries(
      { ...filters, predicate: (query) => inFlight.has(query) && query.state.status === "success" },
      { cancelRefetch: false },
    );
  }
}

const CONNECT_TIMEOUT = 12_000;
const HEARTBEAT_TIMEOUT = 75_000;
// Check-ins, visits and syncs may arrive many times per second.
const COALESCE_DELAY = 5_000;
const MAX_RETRY_DELAY = 30_000;
const FALLBACK_RETRY_DELAY = 60_000;

// A stream of visits should not download the entire directory every five
// seconds. Reuse recent expensive reads, always scheduling a trailing refresh
// even if no more changes arrive. Direct edits and midnight bypass this timer.
export function liveRefreshDelay(
  client: QueryClient,
  now = Date.now(),
  topics: ReadonlySet<string> | null = null,
) {
  const reports = client
    .getQueryCache()
    .findAll({ queryKey: ["admin"], type: "active" })
    .filter(({ queryKey }) => concerns(queryKey[1], topics));
  if (!reports.length) return topics ? 30_000 : COALESCE_DELAY;
  let delay = 30_000;
  for (const { queryKey, state } of reports) {
    const kind = queryKey[1];
    // As long as the server keeps its own answer (internal/admin/cache.go):
    // asking sooner brings the same one back.
    const reuse =
      kind === "users" || kind === "directory" || kind === "outreach" || kind === "product-usage" || isInsight(kind)
        ? 30_000
        : kind === "stats" || kind === "growth" || kind === "today"
          ? 15_000
          : 0;
    if (!reuse || state.status !== "success" || state.isInvalidated) return COALESCE_DELAY;
    delay = Math.min(delay, reuse - Math.max(0, now - state.dataUpdatedAt));
  }
  return Math.max(COALESCE_DELAY, delay);
}

function browserSocket(url: string): AdminLiveSocket {
  const socket = new WebSocket(url);
  return {
    onMessage(handler) {
      socket.onmessage = (event) => handler(event.data);
    },
    onDisconnect(handler) {
      socket.onclose = handler;
      socket.onerror = handler;
    },
    send(data) {
      socket.send(data);
    },
    close() {
      socket.onmessage = null;
      socket.onclose = null;
      socket.onerror = null;
      socket.close();
    },
  };
}

function endpoint(backendUrl: string, path: string): URL {
  const url = new URL(path, `${backendUrl.replace(/\/+$/, "")}/`);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Invalid backend URL");
  return url;
}

export function createAdminLive(options: AdminLiveOptions): { stop(): void } {
  const dependencies: AdminLiveDependencies = {
    fetchTicket: (url, request) => fetch(url, request),
    createSocket: browserSocket,
    setTimeout: (callback, milliseconds) => setTimeout(callback, milliseconds),
    clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    random: Math.random,
    ...options.dependencies,
  };
  let stopped = false;
  let generation = 0;
  let failures = 0;
  let state: AdminLiveState | undefined;
  let socket: AdminLiveSocket | undefined;
  let ticketAbort: AbortController | undefined;
  let connectTimer: unknown;
  let heartbeatTimer: unknown;
  let reconnectTimer: unknown;
  let refreshTimer: unknown;
  let refreshAt = 0;
  let refreshing = false;
  let dirty = false;
  let topics: Set<string> | null = new Set();

  function setState(next: AdminLiveState) {
    if (!stopped && state !== next) {
      state = next;
      options.onState(next);
    }
  }
  function clear(timer: unknown) {
    if (timer !== undefined) dependencies.clearTimeout(timer);
  }
  function closeTransport() {
    clear(connectTimer);
    connectTimer = undefined;
    clear(heartbeatTimer);
    heartbeatTimer = undefined;
    ticketAbort?.abort();
    ticketAbort = undefined;
    const previous = socket;
    socket = undefined;
    try {
      previous?.close();
    } catch {
      /* A failed socket is already unusable. */
    }
  }
  function current(attempt: number): boolean {
    return !stopped && attempt === generation;
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    generation++;
    closeTransport();
    clear(reconnectTimer);
    reconnectTimer = undefined;
    clear(refreshTimer);
    refreshTimer = undefined;
    dirty = false;
  }

  // A leading deadline coalesces a burst without postponing forever under a
  // steady stream. Events during a fetch schedule one trailing refresh.
  function requestRefresh(changed: unknown, now?: number) {
    if (stopped) return;
    // An older server does not say what changed, so everything did.
    if (Array.isArray(changed) && changed.every((topic) => typeof topic === "string")) {
      for (const topic of changed) topics?.add(topic);
    } else topics = null;
    dirty = true;
    if (refreshing) return;
    const delay = now ?? options.refreshDelay?.(topics) ?? COALESCE_DELAY;
    // Switching from Users to Activity or reconnecting can bring a pending
    // refresh forward. Subsequent messages never push the deadline back.
    const deadline = Date.now() + delay;
    if (refreshTimer !== undefined && deadline >= refreshAt) return;
    clear(refreshTimer);
    refreshAt = deadline;
    refreshTimer = dependencies.setTimeout(() => {
      void refresh();
    }, delay);
  }
  async function refresh() {
    refreshTimer = undefined;
    if (stopped || !dirty) return;
    dirty = false;
    refreshing = true;
    const changed = topics;
    topics = new Set();
    try {
      await options.invalidate(changed);
    } catch {
      /* HTTP queries own their error UI and polling retry. */
    } finally {
      refreshing = false;
      if (!stopped && dirty) requestRefresh([]);
    }
  }

  function retry(attempt: number, fallback = false) {
    if (!current(attempt)) return;
    generation++;
    closeTransport();
    clear(reconnectTimer);
    const jitter = Math.max(0, Math.min(1, dependencies.random()));
    const delay = fallback
      ? FALLBACK_RETRY_DELAY * (1 + jitter / 2)
      : Math.min(MAX_RETRY_DELAY, 1_000 * 2 ** Math.min(failures++, 5) * (0.75 + jitter / 2));
    setState(fallback ? "polling" : "reconnecting");
    reconnectTimer = dependencies.setTimeout(() => {
      reconnectTimer = undefined;
      void connect();
    }, delay);
  }
  function resetHeartbeat(attempt: number) {
    clear(heartbeatTimer);
    heartbeatTimer = dependencies.setTimeout(() => retry(attempt), HEARTBEAT_TIMEOUT);
  }

  async function connect() {
    if (stopped) return;
    const attempt = ++generation;
    ticketAbort = new AbortController();
    connectTimer = dependencies.setTimeout(() => retry(attempt), CONNECT_TIMEOUT);
    try {
      const response = await dependencies.fetchTicket(
        endpoint(options.backendUrl, "v1/admin/live-ticket").href,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${options.token}` },
          signal: ticketAbort.signal,
          cache: "no-store",
        },
      );
      if (!current(attempt)) return;
      if (response.status === 401) {
        stop();
        options.onUnauthorized();
        return;
      }
      if (response.status === 404) {
        retry(attempt, true);
        return;
      }
      if (!response.ok) {
        retry(attempt);
        return;
      }
      const body = await response.json();
      if (!current(attempt)) return;
      const ticket = body && typeof body === "object" && "ticket" in body ? body.ticket : undefined;
      // A ticket is opaque and short-lived. Never fall back to the admin key,
      // including if a malformed server response accidentally echoes it.
      if (
        typeof ticket !== "string" ||
        !ticket.trim() ||
        ticket.length > 4_096 ||
        ticket === options.token
      ) {
        retry(attempt);
        return;
      }
      const url = endpoint(options.backendUrl, "v1/admin/live");
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("ticket", ticket);
      const connection = dependencies.createSocket(url.href);
      socket = connection;
      let ready = false;
      connection.onDisconnect(() => retry(attempt));
      connection.onMessage((data) => {
        if (!current(attempt) || typeof data !== "string") return;
        let message: unknown;
        try {
          message = JSON.parse(data);
        } catch {
          return;
        }
        if (!message || typeof message !== "object" || !("t" in message)) return;
        if (message.t === "ready") {
          if (ready) return;
          ready = true;
          failures = 0;
          clear(connectTimer);
          connectTimer = undefined;
          resetHeartbeat(attempt);
          setState("live");
          // Initial mount already loads the selected report. Reconnects need
          // a catch-up read because updates may have been missed while offline.
          if (attempt > 1) requestRefresh(null, 0);
        } else if (ready && message.t === "invalidate") {
          resetHeartbeat(attempt);
          requestRefresh("topics" in message ? message.topics : null);
        } else if (message.t === "ping") {
          if (ready) resetHeartbeat(attempt);
          try {
            connection.send(JSON.stringify({ t: "pong" }));
          } catch {
            retry(attempt);
          }
        }
      });
    } catch {
      // Aborts caused by cleanup/timeouts belong to an obsolete generation.
      retry(attempt);
    }
  }

  if (options.token) {
    setState("connecting");
    void connect();
  } else {
    setState("polling");
  }
  return { stop };
}
