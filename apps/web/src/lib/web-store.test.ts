import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { IDBDatabase as Database, IDBFactory as Factory } from "fake-indexeddb";
import { getWebSession, clearWebSession } from "./web-auth";
import { fakeBrowser } from "./web-outbox.fixture";
import * as store from "./web-store";
import { workName, legacyName, workVersion } from "./web-store-migration";

const browser = fakeBrowser();
const account = crypto.randomUUID();
const old = legacyName(account);
const current = workName(account);

function signIn(account_id: string = account) {
  const claims = { account_id, install_id: crypto.randomUUID(), exp: Date.now() / 1000 + 600 };
  browser.memory.set(
    "kaata_web_session_v2",
    JSON.stringify({
      ...claims,
      session_jwt: `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`,
      default_vault_id: null,
      user: { has_password: false },
    }),
  );
  return getWebSession()!;
}

beforeEach(() => {
  browser.install();
  browser.forgetDatabases();
  browser.network.online = false;
  browser.memory.clear();
  signIn();
});
afterEach(async () => {
  store.closeWebStore();
  clearWebSession();
  // Finish any offline sign-out retry before removing the fake window.
  browser.network.fetch = async () => new Response(null, { status: 204 });
  browser.network.online = true;
  browser.window.dispatchEvent(new Event("online"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  browser.restore();
});

const record = (id: string) => ({ id, state: "waiting", op: { action: "entry-create" } });
async function legacy(version = 1, ids = ["first", "second"], pages = 0) {
  const request = indexedDB.open(old, version);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore("copies", { keyPath: "key" }).add({ key: "ledger", revision: 1 });
    const rows = db.createObjectStore("rows", { keyPath: ["vault", "feed", "key"] });
    for (let key = 0; key < pages; key++) rows.add({ vault: "a", feed: "cash", key });
    const outbox = db.createObjectStore("outbox", { keyPath: "n", autoIncrement: true });
    for (const id of ids) outbox.add(record(id));
  };
  (await store.stored(request)).close();
}

const read = (client: typeof store = store) =>
  client.inWebStore(getWebSession()!, "outbox", "readonly", (open) =>
    store.stored<{ id: string; n: number }[]>(open("outbox").getAll()),
  );
async function contents(name: string) {
  const db = await store.stored(indexedDB.open(name));
  try {
    return (
      await store.stored<{ id: string }[]>(db.transaction("outbox").objectStore("outbox").getAll())
    ).map((row) => row.id);
  } finally {
    db.close();
  }
}

test("two tabs adopt a v2 queue once, including paged offline copies", async () => {
  await legacy(2, ["first", "second"], 270);
  const other: typeof store = await import(`./web-store.ts?tab=${crypto.randomUUID()}`);
  try {
    const [one, two] = await Promise.all([read(), read(other)]);
    assert.deepEqual(one, two);
    assert.deepEqual(
      one.map((row) => row.id),
      ["first", "second"],
    );
    await store.inWebStore(getWebSession()!, ["rows", "copies"], "readonly", async (open) => {
      assert.equal(await store.stored(open("rows").count()), 270);
      assert.equal(await store.stored(open("copies").count()), 1);
    });
    for (const version of [1, 2]) await assert.rejects(store.stored(indexedDB.open(old, version)));
    await assert.rejects(store.leaveWeb(1), { count: 2 });
    await store.leaveWeb(2);
    assert.deepEqual(await indexedDB.databases(), []);
  } finally {
    other.closeWebStore();
  }
});

for (const cut of ["before", "after"]) {
  test(`interruption ${cut} committing the imported rows retries exactly once`, async () => {
    await legacy();
    const open = Factory.prototype.open;
    const transaction = Database.prototype.transaction;
    let source: IDBTransaction | undefined;
    let interrupted = false;
    Factory.prototype.open = function (name, version) {
      const request = open.call(this, name, version);
      if (name === old)
        request.addEventListener("upgradeneeded", () => {
          source = request.transaction!;
        });
      return request;
    };
    Database.prototype.transaction = function (...args) {
      const write = transaction.apply(this, args);
      if (
        this.name === current &&
        write.objectStoreNames.contains("imports") &&
        write.mode === "readwrite"
      ) {
        if (cut === "before")
          write.objectStore("imports").count().onsuccess = () => {
            interrupted = true;
            write.abort();
          };
        else
          write.addEventListener("complete", () => {
            interrupted = true;
            source!.abort();
          });
      }
      return write;
    };
    try {
      await assert.rejects(read());
    } finally {
      Factory.prototype.open = open;
      Database.prototype.transaction = transaction;
    }
    assert.ok(interrupted);
    assert.deepEqual(await contents(old), ["first", "second"]);
    assert.deepEqual(await contents(current), cut === "before" ? [] : ["first", "second"]);
    assert.deepEqual(
      (await read()).map((row) => row.id),
      ["first", "second"],
    );
    await assert.rejects(store.stored(indexedDB.open(old, 1)));
  });
}

test("legacy sign-out can only delete the fence, and a recreated queue is adopted on the next open", async () => {
  await legacy();
  const original = await read();
  // v1 swallows VersionError, signs out, then deletes by the only name it knows.
  await assert.rejects(store.stored(indexedDB.open(old, 1)));
  clearWebSession();
  await store.stored(indexedDB.deleteDatabase(old));
  await assert.rejects(store.stored(indexedDB.open(old, 1)));
  const other = signIn(crypto.randomUUID());
  await store.dropOtherWebStores(other.account_id);
  assert.deepEqual(await read(), []);
  signIn();
  assert.deepEqual(await read(), original);
  await store.inWebStore(getWebSession()!, ["outbox", "copies"], "readwrite", (open) => {
    open("outbox").delete(original[0].n);
    open("outbox").add(record("new"));
    open("copies").put({ key: "ledger", revision: 2 });
  });
  store.closeWebStore();
  await store.stored(indexedDB.deleteDatabase(old));
  await legacy(1, ["first", "late"]);
  assert.deepEqual(
    (await read()).map((row) => row.id),
    ["second", "new", "late"],
  );
  const copy = await store.inWebStore(getWebSession()!, "copies", "readonly", (open) =>
    store.stored(open("copies").get("ledger")),
  );
  assert.equal(copy.revision, 2);
  await assert.rejects(store.leaveWeb(2), { count: 3 });
  await store.leaveWeb(3);
  assert.ok(!(await indexedDB.databases()).some((db) => db.name === old || db.name === current));
});

test("an older build cannot count or erase the next website's queue", async () => {
  await legacy();
  await read();
  const next = await store.stored(indexedDB.open(current, workVersion + 1));
  next.close();
  await assert.rejects(store.leaveWeb(99), { code: "close_other_tab" });
  assert.equal(getWebSession()?.account_id, account);
  await store.dropOtherWebStores(signIn(crypto.randomUUID()).account_id);
  assert.deepEqual(await contents(current), ["first", "second"]);
});

test("blocked or missing IndexedDB never authorizes deletion", async () => {
  await legacy();
  await read();
  store.closeWebStore();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "indexedDB")!;
  for (const fake of [
    { value: undefined },
    {
      get() {
        throw new DOMException("disabled", "SecurityError");
      },
    },
    {
      value: {
        open() {
          throw new DOMException("disabled", "SecurityError");
        },
      },
    },
  ]) {
    try {
      Object.defineProperty(globalThis, "indexedDB", { configurable: true, ...fake });
      await assert.rejects(read());
      await store.leaveWeb();
      assert.equal(getWebSession(), null);
    } finally {
      Object.defineProperty(globalThis, "indexedDB", descriptor);
    }
    signIn();
    assert.deepEqual(await contents(current), ["first", "second"]);
  }
});
