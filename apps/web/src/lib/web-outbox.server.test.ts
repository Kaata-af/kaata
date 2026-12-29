// Holds the browser's offline work against the real server. It runs only with
// a throwaway server, which docs/offline.md explains how to start:
//
//   KAATA_TEST_SERVER=http://127.0.0.1:55494 KAATA_TEST_JWT=... \
//     VITE_BACKEND_URL=$KAATA_TEST_SERVER bun test ./src/lib/web-outbox.server.test.ts
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { withUnsentHawalas } from "../pages/workspace/hawala-journal-model";
import { correction, keptSizes, parseDrafts, savedDrafts } from "../pages/workspace/stock-draft";
import {
  hawalaInputOf,
  makeHawala,
  sizeFields,
  type HawalaDraft,
  type HawalaRecord,
  type Product,
  type StockLine,
} from "./mobile-domain";
import { fakeBrowser } from "./web-outbox.fixture";
import type { FeedRow } from "./web-feeds";
import type { RecordFeed } from "./web-records";
import type { Transaction } from "./web-transactions";

const server = process.env.KAATA_TEST_SERVER;
const secret = process.env.KAATA_TEST_JWT;
// account:install, one pair for each test
const accountPairs: string = process.env.KAATA_TEST_ACCOUNTS ?? "";
const accounts = accountPairs.split(",").map((row) => row.split(":"));
const run = server && secret ? test : test.skip;

let browser: ReturnType<typeof fakeBrowser>;
let auth: typeof import("./web-auth");
let client: typeof import("./web-ledger");
let outbox: typeof import("./web-outbox");
let transfers: typeof import("./web-transfer");
let saves: typeof import("./web-record-saves");
let records: typeof import("./web-records");
let feeds: typeof import("./web-feeds");
let sales: typeof import("./web-transactions");
let stock: typeof import("./web-inventory");
let cash: typeof import("./web-cashbook");
let sources: typeof import("./web-cash-sources");
let tabs: typeof import("./web-tabs");
let shared: typeof import("./web-shared-work");
type Ledger = import("./web-ledger").WebLedger;

before(async () => {
  browser = fakeBrowser();
  if (!server) return;
  browser.install();
  auth = await import("./web-auth");
  client = await import("./web-ledger");
  outbox = await import("./web-outbox");
  transfers = await import("./web-transfer");
  saves = await import("./web-record-saves");
  records = await import("./web-records");
  feeds = await import("./web-feeds");
  sales = await import("./web-transactions");
  stock = await import("./web-inventory");
  cash = await import("./web-cashbook");
  sources = await import("./web-cash-sources");
  tabs = await import("./web-tabs");
  shared = await import("./web-shared-work");
});
after(() => browser.restore());

async function token(accountID: string, installID: string) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const body = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({
    account_id: accountID,
    install_id: installID,
    provider: "google",
    provider_sub: `sub-${accountID}`,
    iss: "kaata-backend",
    sub: accountID,
    iat: now - 5,
    nbf: now - 5,
    exp: now + 3600,
  })}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return `${body}.${Buffer.from(signature).toString("base64url")}`;
}

async function signIn(accountID: string, installID: string) {
  browser.memory.set(
    "kaata_web_session_v2",
    JSON.stringify({
      session_jwt: await token(accountID, installID),
      account_id: accountID,
      default_vault_id: null,
      install_id: installID,
      user: { name: "Test", has_password: true },
    }),
  );
  const session = auth.getWebSession();
  if (!session) throw new Error("not signed in");
  browser.window.dispatchEvent(new Event(auth.WEB_SESSION_EVENT));
  return session;
}

/** What the server alone decides, or what the page never reads. */
function comparable(ledger: Ledger) {
  const {
    hlc_last: _hlc,
    server_seq: _seq,
    device_registered: _r,
    device_pubkey: _k,
    ...rest
  } = ledger;
  return JSON.parse(
    JSON.stringify(rest, (name, value) => (name === "deletion_history" ? undefined : value)),
  );
}

async function settle(rounds = 60) {
  for (let i = 0; i < rounds; i++) {
    await outbox.sendOutbox();
    if (!outbox.outboxItems().some((item) => ["waiting", "uncertain"].includes(item.state))) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const left = outbox.outboxItems().filter((item) => item.state !== "sent");
  const held = left.map((item) => outbox.heldReason(item));
  throw new Error(`still unsent: ${JSON.stringify({ held, left })} ${outbox.outboxProblem()}`);
}

function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

const withoutItem = (ledger: Ledger, id: string) =>
  outbox.projectOutbox(
    ledger,
    outbox.outboxItems().filter((item) => item.id !== id),
  ).ledger;
const show = (ledger: Ledger) => outbox.projectOutbox(ledger, outbox.outboxItems()).ledger;

/** Some in the account, some in cash, some with a commission, and all in pairs. */
function randomHawala(ledger: Ledger, next: () => number, id: string = crypto.randomUUID()) {
  const accounts = ledger.people.filter((row) => row.archived_at == null && !row.read_only);
  const party = (name: string) => {
    const index = Math.floor(next() * accounts.length * 2);
    const [account] = index < accounts.length ? accounts.splice(index, 1) : [];
    return account
      ? {
          name: account.name,
          phone: account.phone_e164 ?? "",
          relationship_id: account.relationship_id,
          settlement: next() < 0.7 ? ("ledger" as const) : ("cash" as const),
        }
      : { name, phone: "", settlement: "cash" as const };
  };
  const draft: HawalaDraft = {
    id,
    calendar: "shamsi",
    direction: next() < 0.5 ? "sent" : "received",
    // Few numbers, so that some are used twice.
    number: String(100 + Math.floor(next() * 40)),
    currency: next() < 0.7 ? "AFN" : "USD",
    occurred_at_ms: Date.now() - Math.floor(next() * 5) * 86_400_000,
    origin: "Kabul",
    destination: "Herat",
    district: "",
    amount: String(Math.ceil(next() * 40) * 25),
    commission: next() < 0.5 ? "5" : "",
    deductCommission: next() < 0.5,
    sender: party("Walk-in"),
    recipient: party("Other walk-in"),
  };
  return makeHawala(draft, ["AFN", "USD"]);
}

async function randomWork(ledger: Ledger, next: () => number, steps: number) {
  const pick = <T>(rows: readonly T[]) => rows[Math.floor(next() * rows.length)] as T | undefined;
  for (let step = 0; step < steps; step++) {
    const now = show(ledger);
    const active = now.people.filter((row) => row.archived_at == null);
    const person = pick(active);
    const entry = pick(now.entries.filter((row) => !row.read_only && !row.is_deleted));
    const input = () => ({
      type: next() < 0.5 ? ("debt" as const) : ("payment" as const),
      amount: String(Math.ceil(next() * 40) * 25 + (next() < 0.3 ? 0.5 : 0)),
      currency: next() < 0.7 ? "AFN" : "USD",
      note: next() < 0.5 ? null : `note ${step}`,
      occurred_at_ms: Date.now() - Math.floor(next() * 5) * 86_400_000,
    });
    const choice = next();
    const action =
      !person || choice < 0.12
        ? "person"
        : choice < 0.26
          ? "hawala"
          : choice < 0.5
            ? "entry"
            : choice < 0.6
              ? "edit"
              : choice < 0.63
                ? "transfer"
                : choice < 0.67
                  ? "delete"
                  : choice < 0.72
                    ? "rename"
                    : choice < 0.77
                      ? "note"
                      : choice < 0.81
                        ? "group"
                        : choice < 0.86
                          ? "assign"
                          : choice < 0.93
                            ? "close"
                            : choice < 0.96
                              ? "archive"
                              : "restore";
    try {
      if (action === "person")
        await client.createWebPerson(now, {
          name: `P${step}`,
          phone_e164: next() < 0.5 ? null : `+9370${Math.floor(next() * 8e6) + 1e6}`,
        });
      else if (action === "entry") await client.createWebEntry(now, person!, input());
      else if (action === "hawala") {
        const unsent = pick(
          outbox
            .outboxItems()
            .filter(({ op, state }) => op.action === "hawala" && state === "waiting"),
        );
        // A third of them replace one that is not sent yet.
        const old =
          next() < 0.33 && unsent?.op.action === "hawala" ? unsent.op.input.id : undefined;
        const replaces = old && unsent?.id;
        const book = replaces ? withoutItem(ledger, replaces) : now;
        const input = randomHawala(book, next, old);
        await client.createWebHawala(now, input, undefined, undefined, replaces);
      } else if (action === "edit" && entry) await client.updateWebEntry(now, entry, input());
      else if (action === "delete" && entry) await client.deleteWebEntry(now, entry);
      else if (action === "transfer") {
        const other = pick(active.filter((row) => row !== person));
        const { amount, currency, occurred_at_ms } = input();
        if (!other) continue;
        await client.createWebTransfer(
          now,
          transfers.reviewWebTransfer(now, {
            fromId: person!.relationship_id,
            toId: other.relationship_id,
            fromCurrency: currency,
            toCurrency: currency,
            fromAmount: Number(amount),
            toAmount: Number(amount),
            note: "",
            locale: "en",
            occurredAtMs: occurred_at_ms,
          }),
        );
      } else if (action === "rename")
        await client.updateWebPerson(now, person!, {
          name: `${person!.name}x`,
          phone_e164: `+9370${String(1000000 + step)}`,
        });
      else if (action === "note") await client.updateWebPersonNote(now, person!, `n${step}`);
      else if (action === "group") {
        const group = pick(now.customer_groups ?? []);
        if (group && next() < 0.4) await client.archiveWebCustomerGroup(now, group);
        else await client.saveWebCustomerGroup(now, group ?? null, `G${step}`);
      } else if (action === "assign")
        await client.updateWebPersonGroups(
          now,
          person!,
          (now.customer_groups ?? []).filter(() => next() < 0.5).map((group) => group.id),
        );
      else if (action === "close") {
        // Bring one currency to zero, then settle it.
        const total = now.entries
          .filter((row) => row.relationship_id === person!.relationship_id && !row.is_deleted)
          .filter((row) => row.currency === "AFN")
          .reduce((sum, row) => sum + Number(row.amount_afn) * (row.type === "debt" ? 1 : -1), 0);
        if (total)
          await client.createWebEntry(now, person!, {
            ...input(),
            type: total > 0 ? "payment" : "debt",
            amount: String(Math.abs(total)),
            currency: "AFN",
          });
        await client.settleWebPerson(show(ledger), person!, "AFN");
      } else if (action === "archive") {
        await client.archiveWebPerson(now, person!);
        // Undo, as the button does it: with the page from before.
        if (next() < 0.4) {
          await client.undoWebArchive(now, [person!]);
          const back = show(ledger).people.find(
            (row) => row.relationship_id === person!.relationship_id,
          );
          if (back?.archived_at != null) throw new Error("The undo did nothing.");
        }
      } else if (action === "restore") {
        const gone = pick(now.people.filter((row) => row.archived_at != null));
        if (gone) await client.restoreWebPerson(now, gone);
      }
    } catch (error) {
      // The rules refuse some random work at once, as the form would.
      if (!(error instanceof client.WebLedgerError)) throw error;
    }
  }
}

async function openBook([accountID, installID]: string[]) {
  const session = await signIn(accountID, installID);
  const vault = await client.createWebVault({
    name: "Offline",
    currency: "AFN",
    enabled_currencies: ["AFN", "USD"],
  });
  outbox.enableOutbox(true);
  const stop = outbox.startOutbox(session);
  return { session, vault, stop };
}

for (const [index, seed] of [11, 222, 3333, 44444].entries())
  run(
    `work done offline ends in the ledger that was on the screen (${seed})`,
    { timeout: 120_000 },
    async () => {
      browser.forgetDatabases();
      const { network } = browser;
      Object.assign(network, { online: true, lose: 0, drop: 0 });
      const { session, vault, stop } = await openBook(accounts[index]);
      const next = random(seed);
      let ledger = await client.getWebLedger(vault);
      let journal: HawalaRecord[] = [];
      const hawalas = () =>
        withUnsentHawalas(journal, outbox.outboxItems(), vault)
          .map(hawalaInputOf)
          .sort((a, b) => a.id.localeCompare(b.id));
      for (let round = 0; round < 3; round++) {
        network.online = false;
        await randomWork(ledger, next, 25);
        const shownBefore = show(ledger);
        const journalBefore = hawalas();
        network.online = true;
        // The worst connection: a third of the answers are lost, and a fifth
        // of the requests never arrive.
        Object.assign(network, { lose: 0.33, drop: 0.2 });
        await settle(400);
        Object.assign(network, { lose: 0, drop: 0 });
        const refused = outbox.outboxItems().filter((item) => item.state === "refused");
        assert.deepEqual(
          refused.map((item) => [item.op.action, item.reason]),
          [],
        );

        const shownAfter = show(ledger);
        const sent = outbox.sentOutboxItems(vault);
        const real = await client.getWebLedger(vault);
        // The page before and after the download, down to the last field.
        assert.deepEqual(comparable(shownAfter), comparable(real));
        // Sending later moves clocks, and nothing else.
        const still = (value: Ledger) =>
          JSON.parse(
            JSON.stringify(comparable(value), (key, item) =>
              [
                "recorded_at_ms",
                "updated_at",
                "archived_at",
                "settled_at",
                "settled_through",
                "note_hlc",
              ].includes(key) && item
                ? "set"
                : key === "current_event_id" || key === "note_event_id"
                  ? undefined
                  : item,
            ),
          );
        const created = new Set(ledger.people.map((row) => row.relationship_id));
        const people = (value: Ledger) => ({
          ...value,
          people: value.people.map((row) =>
            created.has(row.relationship_id) ? row : { ...row, created_at: 0 },
          ),
        });
        assert.deepEqual(still(people(shownBefore)), still(people(real)));

        // Every hawala arrived once, as it was on the screen all the time.
        assert.deepEqual(hawalas(), journalBefore);
        const { rows } = await client.readWebHawalas(vault, 0);
        assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
        journal = rows.reverse();
        await outbox.dropOutboxItems(session, sent);
        assert.deepEqual(outbox.outboxItems(), []);
        assert.deepEqual(hawalas(), journalBefore);
        ledger = real;
      }
      stop();
    },
  );

// ---- Sales, stock and the cash book -----------------------------------------

type Shop = {
  sales: import("./web-feeds").FeedRows<"sales">;
  stock: import("./web-feeds").FeedRows<"stock">;
  cash: import("./web-feeds").FeedRows<"cash">;
  sources: import("./mobile-domain").CashSource[];
};

async function readShop(vaultID: string): Promise<Shop> {
  const place = {
    session: auth.getWebSession()!,
    vaultID,
    owner: true,
    signal: new AbortController().signal,
  };
  const [sold, stocked, counted] = await Promise.all([
    feeds.readFeed("sales", place, 0),
    feeds.readFeed("stock", place, 0),
    feeds.readFeed("cash", place, 0),
  ]);
  return {
    sales: feeds.mergeFeed("sales", new Map(), sold.rows),
    stock: feeds.mergeFeed("stock", new Map(), stocked.rows),
    cash: feeds.mergeFeed("cash", new Map(), counted.rows),
    sources: counted.about.sources,
  };
}

const shownRows = <Feed extends RecordFeed>(shop: Shop, feed: Feed, vaultID: string) =>
  records.withUnsentRecords(
    feed,
    shop[feed] as import("./web-feeds").FeedRows<Feed>,
    outbox.outboxItems(),
    vaultID,
  );

/** Newly synced movements get their time on the server. Unchanged ones keep it. */
function checkMovementTimes(previous: Shop, saved: Shop) {
  for (const feed of ["stock", "sales"] as const) {
    for (const [key, row] of saved[feed]) {
      if (row.kind === "product" || (feed === "sales" && !saved.sales.get(key)?.stock?.length))
        continue;
      assert.ok(Number.isSafeInteger(row.recorded_at_us) && row.recorded_at_us! > 0);
      const old = previous[feed].get(key);
      if (old?.mutation_id === row.mutation_id)
        assert.equal(row.recorded_at_us, old.recorded_at_us);
    }
  }
}

/** Compare the shop data, independent of metadata assigned during sync. */
function shownShop(shop: Shop, ledger: Ledger) {
  const seen = (name: string, value: unknown) =>
    name === "revision" ||
    name === "recorded_at_us" ||
    name === "unit_cost_minor" ||
    (name === "stock" && !(value as unknown[]).length)
      ? undefined
      : value;
  const rows = (feed: RecordFeed) =>
    [...shownRows(shop, feed, ledger.vault_id)]
      .map(([key, row]) => [
        key,
        // The server itself turns the products of a tally around with the tally.
        JSON.parse(
          JSON.stringify(row.kind === "private" ? { ...row, mutation_id: "" } : row, seen),
        ),
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return {
    sales: rows("sales"),
    stock: rows("stock"),
    cash: rows("cash"),
    sources: sources
      .withUnsentTallies(shop.sources, show(ledger), outbox.outboxItems())
      .map((row) => ({ ...row }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
}

const eggSizes = () => [
  { id: crypto.randomUUID(), name: "piece", factor: 1, price_minor: 1100 },
  { id: crypto.randomUUID(), name: "tray", factor: 30 },
  { id: crypto.randomUUID(), name: "carton", factor: 180 },
];
/** What the form of something saved sends when nobody touches its products. */
const untouched = (lines: readonly StockLine[]) => parseDrafts(savedDrafts(lines))!;

async function randomShopWork(shop: Shop, ledger: Ledger, next: () => number, steps: number) {
  const pick = <T>(rows: readonly T[]) => rows[Math.floor(next() * rows.length)] as T | undefined;
  const day = () =>
    new Date(Date.now() - Math.floor(next() * 5) * 86_400_000).toISOString().slice(0, 10);
  const done = new Set<string>();
  for (let step = 0; step < steps; step++) {
    const now = show(ledger);
    const place = {
      session: auth.getWebSession()!,
      ledger: now,
      signal: new AbortController().signal,
    };
    const list = <Feed extends RecordFeed>(feed: Feed) =>
      [...shownRows(shop, feed, ledger.vault_id).values()] as FeedRow<Feed>[];
    const products = list("stock").flatMap((row) => (row.kind === "product" ? [row] : []));
    const usable = products.filter((row) => !row.archived);
    const live = list("sales").filter((row) => !row.deleted);
    const people = now.people.filter((row) => row.archived_at == null);
    const person = pick(people);
    const currency = next() < 0.7 ? "AFN" : "USD";
    const lines = () => {
      const product = pick(usable);
      if (!product || next() >= 0.6) return [];
      const line = (size?: string) => ({
        product_id: product.id,
        qty_milli: 1000 * Math.ceil(next() * 3),
        unit_minor: 5000,
        ...sizeFields(product, size),
      });
      const [small, middle] = product.sizes ?? [];
      // Sometimes two sizes of one product, as a phone can write them.
      return next() < 0.3 && small ? [line(small.id), line(middle.id)] : [line(middle?.id)];
    };
    const sale = (values: object = {}) => ({
      kind: "sale" as Transaction["kind"],
      amount_minor: 100 * Math.ceil(next() * 900),
      currency,
      date: day(),
      category: next() < 0.5 ? "" : `C${step}`,
      note: next() < 0.5 ? "" : `note ${step}`,
      payment_method: next() < 0.8 ? ("cash" as const) : ("bank" as const),
      ...values,
    });
    const tally = (type: "debt" | "payment") => ({
      type,
      amount: String(Math.ceil(next() * 40) * 25),
      currency,
      note: null,
      occurred_at_ms: Date.now() - Math.floor(next() * 5) * 86_400_000,
    });
    const link = (type: "debt" | "payment", taken = lines()) => ({
      kind: "private" as const,
      stock: taken,
      direction: type === "debt" ? ("out" as const) : ("in" as const),
      date: day(),
      voided: false,
    });
    const actions: Record<string, () => Promise<unknown> | undefined> = {
      person: () => client.createWebPerson(now, { name: `P${step}` }),
      sale: () => {
        const kind = pick(["sale", "income", "purchase", "expense"] as const)!;
        const moves = kind === "sale" || kind === "purchase" ? { stock: lines() } : {};
        return saves.saveSales(place, [sales.transactionChange(null, sale({ kind, ...moves }))]);
      },
      credit: () => {
        if (!person) return;
        const amount = 100 * (2 + Math.ceil(next() * 900));
        const paid = next() < 0.5 ? 0 : 100;
        const change = sales.transactionChange(
          null,
          sale({
            amount_minor: amount,
            bill: {
              number: String(step),
              customer: person.name,
              customer_id: person.user_id,
              relationship_id: person.relationship_id,
              entry_id: crypto.randomUUID(),
              paid_minor: paid,
              discount_minor: 0,
              items: [{ name: "Rice", qty_milli: 1000, unit_minor: amount }],
            },
          }),
        );
        return saves.saveSales(place, [change]);
      },
      checkout: () => {
        const checkout_id = crypto.randomUUID();
        const { date, note, payment_method } = sale();
        const [one, two] = usable;
        if (!two) return;
        const part = (code: string, product: typeof one) => {
          const { id, name } = product;
          const item = {
            product_id: id,
            qty_milli: 1000,
            unit_minor: 5000,
            ...sizeFields(product),
          };
          return sales.transactionChange(
            null,
            sale({
              currency: code,
              amount_minor: 5000,
              ...{ category: "", date, note, payment_method },
              bill: {
                number: String(step),
                customer: "",
                checkout_id,
                checkout_size: 2,
                paid_minor: 5000,
                discount_minor: 0,
                items: [{ name, ...item }],
              },
              stock: [item],
            }),
          );
        };
        return saves.saveSales(place, [part("AFN", one), part("USD", two)]);
      },
      "edit sale": () => {
        const row = pick(live);
        if (!row) return;
        const { kind, stock: moved } = row;
        // A bill fixes what was sold, and only its note can change.
        const values = row.bill
          ? { ...row, note: `note ${step}` }
          : next() < 0.5
            ? sale({ kind, currency: row.currency })
            : sale({ kind, ...(moved ? { stock: untouched(moved) } : {}) });
        return saves.saveSales(place, [sales.transactionChange(row, values)], row);
      },
      "delete sale": () => {
        const row = pick(live);
        return row && saves.saveSales(place, [sales.transactionChange(row, null)], row);
      },
      product: () => {
        const old = next() < 0.4 ? pick(products) : undefined;
        const sized = old ? !!old.sizes : step === 1 || next() < 0.5;
        const change = stock.inventoryChange(
          {
            kind: "product",
            name: `Rice ${step}`,
            sku: next() < 0.5 ? "" : `S${step}-${Math.floor(next() * 1e9)}`,
            unit: sized ? "carton" : "kg",
            category: "",
            currency: old?.currency ?? currency,
            price_minor: 5000,
            cost_minor: 4000,
            opening_milli: old?.opening_milli ?? 100_000,
            low_milli: 0,
            archived: old ? next() < 0.3 : false,
            ...(old ? keptSizes(old as Product, old.currency) : sized && { sizes: eggSizes() }),
          },
          old?.id ?? crypto.randomUUID(),
          old?.revision ?? 0,
        );
        return saves.saveStock(place, change, old);
      },
      adjustment: () => {
        const product = pick(usable);
        if (!product) return;
        const change = stock.inventoryChange(
          correction(product as Product, next() < 0.5 ? 2000 : -1000, day(), "Counted"),
          crypto.randomUUID(),
          0,
        );
        return saves.saveStock(place, change, null, product.name);
      },
      tally: () => {
        if (!person) return;
        const type = next() < 0.5 ? "debt" : "payment";
        const inventory = { ...link(type), base_revision: 0 };
        const input = { ...tally(type), ...(inventory.stock.length ? { inventory } : {}) };
        return client.createWebEntry(now, person, input);
      },
      "edit tally": () => {
        const entry = pick(
          now.entries.filter((row) => !row.is_deleted && !row.read_only && !row.bill_balance),
        );
        if (!entry) return;
        const type = next() < 0.5 ? "debt" : "payment";
        const old = list("stock").find((row) => row.kind === "private" && row.id === entry.id);
        const inventory =
          old && next() < 0.5
            ? {
                ...link(
                  type,
                  next() < 0.5 ? lines() : untouched((old as { stock: StockLine[] }).stock),
                ),
                base_revision: old.revision,
                base_mutation: old.mutation_id,
              }
            : undefined;
        return client.updateWebEntry(now, entry, { ...tally(type), inventory });
      },
      "delete tally": () => {
        const entry = pick(
          now.entries.filter((row) => !row.is_deleted && !row.read_only && !row.bill_balance),
        );
        return entry && client.deleteWebEntry(now, entry);
      },
      mark: () => {
        const source = pick(sources.withUnsentTallies(shop.sources, now, outbox.outboxItems()));
        if (!source) return;
        const old = list("cash").find((row) => row.kind === "private" && row.id === source.id);
        const { direction, currency: code, amount_minor, occurred_at_ms } = source;
        const change = cash.cashChange(
          {
            kind: "private",
            direction,
            currency: code,
            amount_minor,
            occurred_at_ms,
            cash: next() < 0.5,
          },
          source.id,
          old?.revision,
        );
        return saves.saveCash(place, change, old);
      },
      day: () => {
        const id = `${currency}-${day()}`;
        const old = list("cash").find((row) => row.kind === "day" && row.id === id);
        const count = 100 * Math.floor(next() * 500);
        const change = cash.cashChange(
          { kind: "day", opening_minor: next() < 0.5 ? null : count, counted_minor: count },
          id,
          old?.revision,
        );
        return saves.saveCash(place, change, old);
      },
      exchange: () => {
        const before = list("cash").flatMap((row) => (row.kind === "exchange" ? [row] : []));
        const old = next() < 0.6 ? pick(before.filter((row) => !row.voided)) : undefined;
        if (old && next() < 0.5) {
          const undone = cash.cashChange({ ...old, voided: true }, old.id, old.revision);
          return saves.saveCash(place, undone, old);
        }
        const change = cash.cashChange(
          {
            kind: "exchange",
            date: day(),
            from_currency: "AFN",
            to_currency: "USD",
            from_minor: 700_000,
            to_minor: 100 * Math.ceil(next() * 200),
            note: "",
            voided: false,
          },
          old?.id,
          old?.revision,
        );
        return saves.saveCash(place, change, old);
      },
    };
    const name = step < 2 ? ["person", "product"][step] : pick(Object.keys(actions))!;
    try {
      const work = actions[name]();
      if (!work) continue;
      await work;
      done.add(name);
    } catch (error) {
      if (!(error instanceof client.WebLedgerError)) throw error;
    }
  }
  return done;
}

const kindsOfWork = new Set<string>();
for (const [index, seed] of [5, 66, 7777, 8888].entries())
  run(
    `a shop that worked offline ends as it was on the screen (${seed})`,
    { timeout: 120_000 },
    async () => {
      browser.forgetDatabases();
      const { network } = browser;
      Object.assign(network, { online: true, lose: 0, drop: 0 });
      const { session, vault, stop } = await openBook(accounts[index + 4]);
      const next = random(seed);
      let ledger = await client.getWebLedger(vault);
      let shop = await readShop(vault);
      for (let round = 0; round < 3; round++) {
        network.online = false;
        const done = await randomShopWork(shop, ledger, next, 45);
        for (const name of done) kindsOfWork.add(name);
        const before = shownShop(shop, ledger);
        network.online = true;
        Object.assign(network, { lose: 0.33, drop: 0.2 });
        await settle(600);
        Object.assign(network, { lose: 0, drop: 0 });
        assert.deepEqual(
          outbox
            .outboxItems()
            .filter((item) => item.state === "refused")
            .map((item) => JSON.stringify([item.reason, item.op])),
          [],
        );
        const after = shownShop(shop, ledger);
        const shownAfter = show(ledger);
        const sent = outbox.sentOutboxItems(vault);
        ledger = await client.getWebLedger(vault);
        const saved = await readShop(vault);
        checkMovementTimes(shop, saved);
        shop = saved;
        await outbox.dropOutboxItems(session, sent);
        assert.deepEqual(outbox.outboxItems(), []);
        const real = shownShop(shop, ledger);
        assert.deepEqual(after, real);
        assert.deepEqual(before, real);
        assert.deepEqual(comparable(shownAfter), comparable(ledger));
      }
      if (index === 3) assert.equal(kindsOfWork.size, 14, [...kindsOfWork].join());
      stop();
    },
  );

run("a credit sale whose answer got lost is there once after a new sign-in", async () => {
  browser.forgetDatabases();
  const { network } = browser;
  Object.assign(network, { online: true, lose: 0, drop: 0 });
  // One account, as it signs in three times.
  const [first, ...later] = accounts.slice(16, 19);
  const { vault, stop } = await openBook(first);
  await client.createWebPerson(await client.getWebLedger(vault), { name: "Karim" });
  let leave = stop;
  const { fetch } = network;
  for (const [index, arrives] of [true, false].entries()) {
    await settle();
    const ledger = await client.getWebLedger(vault);
    const [person] = ledger.people;
    network.fetch = (async (url: string, init?: RequestInit) => {
      const bill = init?.method === "PUT" && url.endsWith("/bill");
      if (bill && !arrives) throw new TypeError("lost request");
      const answer = await fetch(url, init);
      if (bill) throw new TypeError("lost answer");
      return answer;
    }) as typeof fetch;
    const change = sales.transactionChange(null, {
      kind: "sale",
      amount_minor: 50000,
      currency: "AFN",
      date: "2026-12-26",
      category: "",
      note: "",
      payment_method: "cash",
      bill: {
        number: String(index + 1),
        customer: person.name,
        customer_id: person.user_id,
        relationship_id: person.relationship_id,
        entry_id: crypto.randomUUID(),
        paid_minor: 20000,
        discount_minor: 0,
        items: [{ name: "Rice", qty_milli: 1000, unit_minor: 50000, unit_cost_minor: 45678 }],
      },
    });
    const signal = new AbortController().signal;
    await saves.saveSales({ session: auth.getWebSession()!, ledger, signal }, [change]);
    assert.equal(outbox.outboxItems().at(-1)?.state, "uncertain");
    leave();
    network.fetch = fetch;
    leave = outbox.startOutbox(await signIn(later[index][0], later[index][1]));
    while (!outbox.outboxItems().length) await new Promise((resolve) => setTimeout(resolve, 5));
    await settle();
    assert.equal(outbox.outboxItems().at(-1)?.state, "sent");
    const { entries } = await client.getWebLedger(vault);
    const bills = entries.filter((row) => row.bill_balance);
    const { sales: recorded } = await readShop(vault);
    assert.deepEqual([bills.length, recorded.size], [index + 1, index + 1]);
    // Both a missed request and a missed reply keep the private cost with the sale.
    // Only the unpaid amount belongs in the customer ledger.
    assert.equal(recorded.get(change.id)?.bill?.items[0].unit_cost_minor, 45678);
    assert.doesNotMatch(JSON.stringify(bills), /unit_cost_minor/);
  }
  leave();
});

// ---- Shared accounts --------------------------------------------------------

type Side = import("./web-tabs").WebTabRole;

/** The person on the other side, who is online all the time. */
async function otherSide([accountID, installID]: string[], tabID: string, side: Side) {
  const jwt = await token(accountID, installID);
  const ask = async (path: string, body?: object) => {
    const answer = await browser.network.fetch(`${server}/v1/tabs/${tabID}${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${jwt}`,
        "Content-Type": "application/json",
        "X-Kaata-Party": side,
        ...tabs.WEB_TAB_HEADERS,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.ok(answer.ok, `${path} ${answer.status} ${await answer.clone().text()}`);
    return answer.json();
  };
  return async (next: () => number, steps: number) => {
    for (let step = 0; step < steps; step++) {
      const { tab, entries } = tabs.parseWebTabResponse(await ask("?after_rev=0"));
      const open = entries.filter((row) => row.status === "pending" && !row.voided_by_entry_id);
      const theirs = open.find((row) => row.created_by !== side && row.kind === "entry");
      const own = open.find((row) => row.created_by === side && row.kind === "entry");
      const choice = next();
      if (theirs && choice < 0.4)
        await ask(`/entries/${theirs.id}/${choice < 0.3 ? "accept" : "dispute"}`, {
          expected_rev: theirs.rev,
        });
      else if (own && choice < 0.5) await ask(`/entries/${own.id}/void`, {});
      else if (tab.recording_mode !== "notify_one_way")
        await ask("/entries", {
          id: crypto.randomUUID(),
          direction: next() < 0.5 ? "a_to_b" : "b_to_a",
          amount: String(Math.ceil(next() * 40) * 25),
          note: null,
          occurred_at_ms: Date.now() - Math.floor(next() * 5) * 86_400_000,
        });
    }
  };
}

/** Two shops, and one account that both of them write. This browser is `side`. */
async function shareAccount(
  pairs: Record<Side, string[]>,
  side: Side,
  mode: import("./web-tabs").WebTabRecordingMode,
) {
  outbox.enableOutbox(false);
  const signal = new AbortController().signal;
  const shop = async ([accountID, installID]: string[]) => {
    const session = await signIn(accountID, installID);
    const vault = await client.createWebVault({
      name: "Shared",
      currency: "AFN",
      enabled_currencies: ["AFN", "USD"],
    });
    await client.createWebPerson(await client.getWebLedger(vault), { name: "Karim" });
    const ledger = await client.getWebLedger(vault);
    return { session, vault, ledger, person: ledger.people[0] };
  };
  const a = await shop(pairs.a);
  const draft = tabs.newWebTabGroupDraft("Mine", mode);
  const created = await tabs.createWebTabGroup(a.ledger, a.person, draft, signal);
  const invite = created.invite_url!.split("/").at(-1)!;
  // A browser has one account at a time, and forgets the key of the one before.
  const key = browser.memory.get(SIGNING_KEY)!;
  const b = await shop(pairs.b);
  const invitation = await tabs.previewWebSharedInvitation(invite, signal);
  await tabs.joinWebSharedInvitation(invitation, invite, b.ledger, b.person, "Theirs", signal);
  if (side === "b") return b;
  const session = await signIn(pairs.a[0], pairs.a[1]);
  browser.memory.set(SIGNING_KEY, key);
  return { ...a, session };
}

type Periods = import("./web-tabs").WebTabResponse[];
const answersTo = new Set<string>();
const SIGNING_KEY = "kaata_web_signing_v1";

async function randomSharedWork(ledger: Ledger, known: Periods, next: () => number, steps: number) {
  const pick = <T>(rows: readonly T[]) => rows[Math.floor(next() * rows.length)] as T | undefined;
  for (let step = 0; step < steps; step++) {
    const now = show(ledger);
    const person = now.people.find((row) => row.shared)!;
    const { tab, entries } = pick(shared.withUnsentShared(known, outbox.outboxItems(), "T"))!;
    const save = (change: import("./web-tabs").WebTabChange) => {
      answersTo.add(change.kind);
      const signal = new AbortController().signal;
      return shared.saveShared({ ledger: now, person, tab, keep: true, signal }, change);
    };
    const rows = entries.filter((row) => row.kind === "entry" && !row.voided_by_entry_id);
    const mine = (row: (typeof rows)[number]) => row.created_by === tab.you;
    const theirs = pick(rows.filter((row) => !mine(row) && row.status === "pending"));
    const own = pick(
      rows.filter((row) => mine(row) && ["pending", "recorded"].includes(row.status)),
    );
    const about = ({ id, rev, direction, amount, status }: (typeof rows)[number]) => ({
      ...{ id, rev, direction, amount, status },
    });
    const choice = next();
    if (theirs && choice < 0.2) await save({ kind: "accept", entry: about(theirs) });
    else if (theirs && choice < 0.35)
      await save({ kind: "dispute", entry: about(theirs), reason: "Not mine " });
    else if (own && choice < 0.5) await save({ kind: "void", entry: about(own) });
    else if (choice < 0.6) await client.createWebPerson(now, { name: `P${step}` });
    else
      await save({
        kind: "append",
        entry: {
          id: crypto.randomUUID(),
          direction: next() < 0.5 ? "a_to_b" : "b_to_a",
          amount: String(Math.ceil(next() * 40) * 25 + (next() < 0.3 ? 0.5 : 0)),
          note: next() < 0.5 ? null : `note ${step}`,
          occurred_at_ms: Date.now() - Math.floor(next() * 5) * 86_400_000,
        },
      });
  }
}

/** The history as a person sees it. The server alone knows numbers and clocks. */
const historyOf = (periods: Periods) =>
  periods.map(({ entries }) =>
    entries
      .filter((row) => row.kind !== "void")
      .map((row) => ({
        id: row.id,
        by: row.created_by,
        author: row.author_name,
        direction: row.direction,
        amount: Number(row.amount),
        note: row.note,
        date: row.occurred_at_ms,
        status: row.status,
        reason: row.dispute_reason,
        cancelled: row.voided_by_entry_id != null,
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
  );
const withoutRevisions = (ledger: Ledger) =>
  JSON.parse(
    JSON.stringify(comparable(ledger), (key, value) =>
      key === "rev" ? undefined : ["created_at", "updated_at"].includes(key) ? "set" : value,
    ),
  );

for (const [index, [mode, side]] of (
  [
    ["review", "a"],
    ["review", "b"],
    ["notify", "b"],
    ["notify_one_way", "a"],
  ] as const
).entries())
  run(
    `a shared account kept offline ends as it was on the screen (${mode}, ${side})`,
    { timeout: 120_000 },
    async () => {
      browser.forgetDatabases();
      const { network } = browser;
      Object.assign(network, { online: true, lose: 0, drop: 0 });
      const [a, b] = accounts.slice(8 + index * 2);
      const { vault, session } = await shareAccount({ a, b }, side, mode);
      outbox.enableOutbox(true);
      const stop = outbox.startOutbox(session);
      const next = random(97 + index);
      const load = async () => {
        const ledger = await client.getWebLedger(vault);
        const person = ledger.people.find((row) => row.shared)!;
        return { ledger, known: await tabs.loadWebSharedTabs(ledger, person) };
      };
      let { ledger, known } = await load();
      const { id } = known[0].tab;
      const partner = await (side === "a" ? otherSide(b, id, "b") : otherSide(a, id, "a"));
      for (let round = 0; round < 3; round++) {
        await partner(next, 8);
        ({ ledger, known } = await load());
        const shop = await readShop(vault);
        network.online = false;
        await randomSharedWork(ledger, known, next, 25);
        const page = () => ({
          history: historyOf(shared.withUnsentShared(known, outbox.outboxItems(), "T")),
          ledger: withoutRevisions(show(ledger)),
          sources: shownShop(shop, ledger).sources,
        });
        const before = page();
        network.online = true;
        Object.assign(network, { lose: 0.33, drop: 0.2 });
        await settle(400);
        Object.assign(network, { lose: 0, drop: 0 });
        const refused = outbox.outboxItems().filter((item) => item.state === "refused");
        assert.deepEqual(
          refused.map((item) => [item.reason, item.op]),
          [],
        );
        const after = page();
        const items = outbox.sentOutboxItems(vault);
        ({ ledger, known } = await load());
        const real = {
          history: historyOf(known),
          ledger: withoutRevisions(ledger),
          sources: shownShop(await readShop(vault), ledger).sources,
        };
        assert.deepEqual(after, real);
        assert.deepEqual(before, real);
        // The answers are still in the browser, and must not count twice.
        assert.deepEqual(page().history, real.history);
        assert.deepEqual(page().ledger, real.ledger);
        await outbox.dropOutboxItems(session, items);
        assert.deepEqual(outbox.outboxItems(), []);
      }
      if (index === 3)
        assert.deepEqual([...answersTo].sort(), ["accept", "append", "dispute", "void"]);
      stop();
    },
  );
