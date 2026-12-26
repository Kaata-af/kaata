import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

/** A browser for tests: storage, locks that tabs share, and a network that fails. */
export function fakeBrowser() {
  const memory = new Map<string, string>();
  const tab = new Map<string, string>();
  const storage = (values: Map<string, string>) => ({
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  });
  const window = Object.assign(new EventTarget(), {
    localStorage: storage(memory),
    sessionStorage: storage(tab),
  });

  const held = new Set<string>();
  const queues = new Map<string, Promise<unknown>>();
  const locks = {
    request(name: string, a: unknown, b?: unknown) {
      const work = (b ?? a) as (lock: object | null) => Promise<unknown>;
      if (b && (a as LockOptions).ifAvailable && held.has(name)) return work(null);
      const turn = (queues.get(name) ?? Promise.resolve())
        .catch(() => {})
        .then(async () => {
          held.add(name);
          try {
            return await work({});
          } finally {
            held.delete(name);
          }
        });
      queues.set(name, turn);
      return turn;
    },
  };

  /** `drop` and `lose` are the shares of requests and of answers that get lost. */
  const network = { online: true, drop: 0, lose: 0, fetch: globalThis.fetch };
  const values = {
    window,
    document: { hidden: false },
    navigator: {
      locks,
      get onLine() {
        return network.online;
      },
    },
    indexedDB: new IDBFactory(),
    IDBKeyRange,
    fetch: async (url: string, init?: RequestInit) => {
      if (!network.online || Math.random() < network.drop) throw new TypeError("no network");
      // Bun takes "304 Not Modified" for a redirect, which no browser does.
      const answer = await network.fetch(url, { ...init, redirect: "manual" });
      if (Math.random() < network.lose) throw new TypeError("lost answer");
      return answer;
    },
  };
  const before = Object.keys(values).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
  return {
    memory,
    network,
    window,
    install() {
      for (const [key, value] of Object.entries(values))
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    },
    forgetDatabases() {
      Object.assign(globalThis, { indexedDB: new IDBFactory() });
    },
    restore() {
      for (const [key, descriptor] of before)
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    },
  };
}
