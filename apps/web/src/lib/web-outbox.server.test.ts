// Holds the browser's offline work against the real server. It runs only with
// a throwaway server, which docs/offline.md explains how to start:
//
//   KAATA_TEST_SERVER=http://127.0.0.1:55494 KAATA_TEST_JWT=... \
//     VITE_BACKEND_URL=$KAATA_TEST_SERVER bun test ./src/lib/web-outbox.server.test.ts
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { withUnsentHawalas } from "../pages/workspace/hawala-journal-model";
import { hawalaInputOf, makeHawala, type HawalaDraft, type HawalaRecord } from "./mobile-domain";
import { fakeBrowser } from "./web-outbox.fixture";

const server = process.env.KAATA_TEST_SERVER;
const secret = process.env.KAATA_TEST_JWT;
// account:install, one pair for each test
const accounts = (process.env.KAATA_TEST_ACCOUNTS ?? "").split(",").map((row) => row.split(":"));
const run = server && secret ? test : test.skip;

let browser: ReturnType<typeof fakeBrowser>;
let auth: typeof import("./web-auth");
let client: typeof import("./web-ledger");
let outbox: typeof import("./web-outbox");
let transfers: typeof import("./web-transfer");
type Ledger = import("./web-ledger").WebLedger;

before(async () => {
  browser = fakeBrowser();
  if (!server) return;
  browser.install();
  auth = await import("./web-auth");
  client = await import("./web-ledger");
  outbox = await import("./web-outbox");
  transfers = await import("./web-transfer");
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
  return JSON.parse(JSON.stringify(rest));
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
      if (action === "person") await client.createWebPerson(now, { name: `P${step}` });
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
      } else if (action === "archive") await client.archiveWebPerson(now, person!);
      else if (action === "restore") {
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
