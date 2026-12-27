import type { OutboxItem } from "./web-outbox";

// Keep the name stable for later schema upgrades. Older builds only know the
// legacy name and can delete it even when their versioned open failed.
export const workName = (account: string) => `kaata-work:${account}`;
export const legacyName = (account: string) => `kaata-${account}`;
export const workVersion = 1;
export const fenceVersion = 3; // exclude both the shipped v1 and the in-place v2

export function createWorkStores(db: IDBDatabase) {
  db.createObjectStore("copies", { keyPath: "key" });
  db.createObjectStore("outbox", { keyPath: "n", autoIncrement: true });
  db.createObjectStore("rows", { keyPath: ["vault", "feed", "key"] });
  db.createObjectStore("imports");
}

// Preserve the exact signatures and order of a partially delivered v1 batch.
function append(outbox: IDBObjectStore, { n: _, ...row }: OutboxItem) {
  const op = row.op;
  if (op.action !== "entries-delete" || op.entries.length < 2) {
    outbox.add(row);
    return;
  }
  op.entries.forEach((entry, i) => {
    const event = row.events?.find((event) => event.target_id === entry.id);
    const provided = event?.event_id ?? row.provides[i];
    outbox.add({
      ...row,
      id: i === 0 ? row.id : crypto.randomUUID(),
      deletion_group: row.id,
      deletion_count: op.entries.length,
      result: entry.id,
      op: { ...op, entries: [entry] },
      events: event && [event],
      provides: provided ? [provided] : [],
      about: { names: row.about.names, amounts: [] },
      deferred: true,
    });
  });
}

// Never commit a version that shuts the old client out while it still owns
// the only copy. Its sign-out would interpret VersionError as an empty queue.
// The exclusive versionchange transaction admits no concurrent legacy writer.
// Keep one small request in flight until the separate strict write commits,
// then remove the source stores in this same upgrade or roll the upgrade back.
export function handOff(source: IDBTransaction, destination: IDBDatabase) {
  if (!source.objectStoreNames.contains("outbox")) return;
  const queue = source.objectStore("outbox");
  const commit = (write: IDBTransaction, next: () => void) => {
    let state: "pending" | "failed" | "done" = "pending";
    write.onabort = () => {
      state = "failed";
    };
    write.oncomplete = () => {
      state = "done";
    };
    const check = () => {
      if (state === "failed") source.abort();
      else if (state === "done") next();
      else queue.count(0).onsuccess = check;
    };
    check();
  };

  const moveQueue = () => {
    const read = queue.getAll();
    read.onsuccess = () => {
      const write = destination.transaction(["outbox", "imports"], "readwrite", {
        durability: "strict",
      });
      const imports = write.objectStore("imports");
      const outbox = write.objectStore("outbox");
      // Receipt and rows commit together. A crash after commit but before the
      // fence commits must not regenerate split IDs or restore consumed work.
      for (const row of read.result as OutboxItem[]) {
        const seen = imports.get(row.id);
        seen.onsuccess = () => {
          if (seen.result) return;
          append(outbox, row);
          imports.add(true, row.id);
        };
      }
      commit(write, () => {
        for (const name of Array.from(source.objectStoreNames)) source.db.deleteObjectStore(name);
      });
    };
  };

  // Cache pages are replaceable. Copy in bounded chunks before making the
  // queue visible. Never overwrite newer data when an old tab recreates v1.
  const copy = (name: "copies" | "rows", after?: IDBValidKey) => {
    const page = source
      .objectStore(name)
      .getAll(after === undefined ? null : IDBKeyRange.lowerBound(after, true), 256);
    page.onsuccess = () => {
      const batch = page.result;
      if (!batch.length) {
        if (name === "copies") copy("rows");
        else moveQueue();
        return;
      }
      const write = destination.transaction(name, "readwrite");
      const store = write.objectStore(name);
      for (const row of batch) {
        const key = name === "copies" ? row.key : [row.vault, row.feed, row.key];
        const present = store.count(key);
        present.onsuccess = () => {
          if (!present.result) store.add(row);
        };
      }
      const last = batch[batch.length - 1];
      commit(write, () =>
        copy(name, name === "copies" ? last.key : [last.vault, last.feed, last.key]),
      );
    };
  };
  copy("copies");
}
