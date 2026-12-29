// What a customer's page reads about its tallies, on the app's real database: what
// hangs on each one, which buttons stand under it, and what a refusal or a deletion
// that still waits looks like. The page itself is in selftest:person-detail.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { database, databaseErrors, lib, phone, signIn, startApp } from "./headless-phone";
import type { TabLink } from "../tabs/types";
import type { Entry } from "../types";

const account = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";

async function customerFactsTests(folder: string) {
  const { installId } = await startApp(folder);
  await signIn(account, installId);
  const db = lib("db") as typeof import("../db");
  const tx = lib("db-tx") as typeof import("../db-tx");
  const tabs = lib("tabs/db") as typeof import("../tabs/db");
  const { readCustomerDetails, rightsOf } =
    lib("customer-details") as typeof import("../customer-details");
  const { customerAccounts } = lib("customer-accounts") as typeof import("../customer-accounts");
  const { recordView, notSentView, canUndoDelete } =
    lib("record-view") as typeof import("../record-view");
  await db.createSelfProfile("Owner", "Shop", "+93700123456", "AFN", ["AFN"], "inventory");
  tx.setLocalSelfUserIdCache((await db.getLocalSelf())!.user_id);
  const vaultId = tx.getActiveVaultIdSync();
  const session = await lib("auth").captureCurrentSession();
  const person = async (name: string) => {
    const made = await db.createPerson(name, null, null);
    assert.ok(made.ok);
    return made.id;
  };
  let previous: Awaited<ReturnType<typeof readCustomerDetails>> | null = null;
  /** Reads the customer as app/person/[id].tsx does. */
  const open = async (id: string) => {
    const entries = await db.listEntries(id, "AFN", { allCurrencies: true });
    const tab = await tabs.getLatestTabLinkForPerson(id, "AFN");
    const financialTab = await tabs.getFinancialTabLinkForPerson(id, "AFN");
    const failed = tab ? await tabs.listFailedTabEntries(tab.relationship_id, { currency: "AFN" }) : [];
    const details = await readCustomerDetails({
      scope: id,
      vaultId,
      personId: id,
      accountId: account,
      entries,
      links: tab ? [tab] : [],
      previous,
    });
    previous = details;
    const row = (await db.getPerson(id, "AFN", { allCurrencies: true }))!;
    const { access } = details;
    const stand = customerAccounts({
      name: row.name,
      owner: details.owner,
      access,
      periods: [
        {
          currency: "AFN",
          person: row,
          boundaries: await db.listSettlementBoundaries(id, "AFN"),
          tab,
          financialTab: financialTab === undefined ? tab : financialTab,
          sourceLinks: [],
          priorPeriods: [],
          sharedSettlementsByTab: new Map(
            tab ? [[tab.tab_id, await tabs.listTabSettlements(tab.tab_id)]] : [],
          ),
        },
      ],
      enabled: ["AFN"],
      signedOut: false,
      currency: "AFN",
    });
    const facts = (entryId: string) => details.facts.get(entryId)!;
    const entry = (entryId: string) => entries.find((one) => one.id === entryId)!;
    const view = (entryId: string) => {
      const one = entry(entryId);
      assert.ok(one, `${entryId} is on the page`);
      const at = stand(one);
      return recordView(one, facts(entryId), rightsOf(details), at.settled, at.account);
    };
    const buttons = (entryId: string) => {
      const { start, end } = view(entryId);
      return [start?.action ?? null, end?.action ?? null];
    };
    return { entries, entry, tab, failed, details, facts, view, buttons, stand, balance: row.balance };
  };

  // ─── Private tallies ───────────────────────────────────────────────────────
  const karim = await person("Karim");
  const farid = await person("Farid");
  const plain = await db.createEntry(karim, "debt", 12.34, "sugar");
  const photo = await db.createEntry(karim, "debt", 5, "receipt");
  database
    .prepare(
      `INSERT INTO tally_media_outbox(id,vault_id,account_id,install_id,entry_id,scope,kind,content_type,data)
        VALUES(?,?,?,?,?,'private','image','image/jpeg',?)`,
    )
    .run(randomUUID(), vaultId, account, installId, photo, Buffer.from("receipt"));
  database
    .prepare(`INSERT INTO tally_media_outbox(id,vault_id,account_id,install_id,entry_id,scope,kind,content_type,data)
      VALUES(?,?,?,?,?,'private','voice','audio/mp4',?)`)
    .run(randomUUID(), vaultId, other, installId, plain, Buffer.from("other account"));
  assert.equal((await open(karim)).facts(plain).photos, 0, "do not mark another account's voice note");
  database.prepare("DELETE FROM tally_media_outbox WHERE account_id=?").run(other);
  const { entry_id: cash } = await db.createEntryDetailed(karim, "debt", 3, "cash", { cash: true });

  // A product, sold on a tally.
  const membership = { checkout_ready: false, checkout_hosts: [], pending_order_id: null, plans: [] };
  phone.server = (_method, url) =>
    url === "/v1/web-pro"
      ? {
          ...membership,
          status: "active",
          subscription_expires_at: new Date(Date.now() + 600_000).toISOString(),
        }
      : undefined;
  await lib("pro").refreshPro(session);
  const inventory = lib("inventory-store") as typeof import("../inventory-store");
  const rice = await inventory.saveInventory(session, vaultId, {
    kind: "product",
    name: "Rice",
    sku: "",
    unit: "bag",
    category: "",
    currency: "AFN",
    price_minor: 375,
    cost_minor: 250,
    opening_milli: 10000,
    low_milli: 0,
    archived: false,
  });
  const { entry_id: stocked } = await db.createEntryDetailed(karim, "debt", 7.5, "two bags", {
    inventory: { stock: [{ product_id: rice, qty_milli: 2000, unit_minor: 375 }] },
  });

  let page = await open(karim);
  assert.equal(page.details.facts.size, 4, "every tally of the page has its facts");
  // A rejected repeat is explained on its own opened row only, in both currencies.
  const repeatId = "fedcba98-7654-8321-8876-123456789abc";
  const repeat = { ...page.entry(plain), id: repeatId };
  const accepted = { currency: "AFN", amountAfn: 12.34, type: "debt", note: null, occurredAtMs: 1 };
  await db.setAppMeta(
    `recurring_tally_conflict:${vaultId}:${repeatId}:${installId}:${account}`,
    JSON.stringify({
      status: "superseded",
      reason: "recurring_conflict",
      entryId: repeatId,
      accepted,
      attempted: { ...accepted, amountAfn: 6.78, currency: "USD" },
    }),
  );
  const { readCustomerFacts } = lib("entry-facts") as typeof import("../entry-facts");
  const { facts } = await readCustomerFacts({
    vaultId,
    personId: karim,
    accountId: account,
    entries: [repeat, page.entry(plain)],
    links: [],
  });
  const at = page.stand(repeat);
  const opened = recordView(
    repeat,
    facts.get(repeatId)!,
    rightsOf(page.details),
    at.settled,
    at.account,
  );
  assert.deepEqual(opened.reasons[0], {
    key: "tallyFirst",
    values: {
      accepted: { money: { minor: 1234, currency: "AFN" } },
      attempted: { money: { minor: 678, currency: "USD" } },
    },
  });
  assert.equal(facts.get(plain)?.recurringConflict, undefined);
  assert.deepEqual(
    [plain, photo, cash, stocked].map((id) => page.facts(id).photos),
    [0, 1, 0, 0],
    "the number of photos is known with the list",
  );
  assert.deepEqual([page.facts(plain).cash, page.facts(cash).cash], [false, true]);
  assert.deepEqual(page.facts(stocked).stock, [{ name: "Rice", unit: "bag", qty_milli: 2000 }]);
  for (const id of [plain, photo, cash, stocked])
    assert.deepEqual(page.buttons(id), ["edit", "delete"]);
  const undo = (id: string) =>
    canUndoDelete(page.entry(id), page.facts(id), { currencyOff: false });
  assert.deepEqual([plain, photo, cash, stocked].map(undo), [true, false, false, false]);
  // The question only offers Undo where the data layer gives it, and never misses it.
  const corrections = lib("entry-corrections") as typeof import("../entry-corrections");
  for (const id of [plain, photo, cash, stocked]) {
    const can = await corrections.getEntryCorrectionCapabilities(id);
    assert.equal(can.deleteWithUndo.ok, undo(id), "the page and the data layer agree about Undo");
  }
  const again = await open(karim);
  for (const id of [plain, photo, cash, stocked])
    assert.equal(again.facts(id), page.facts(id), "read once more, an unchanged row stays the same");

  // A transfer knows the other customer, and whether it can be undone.
  const draft = {
    fromId: karim,
    toId: farid,
    fromCurrency: "AFN",
    toCurrency: "AFN",
    fromAmount: 2,
    toAmount: 2,
    occurredAtMs: Date.now(),
    locale: "en",
    note: "",
  } as const;
  const transfer = await lib("transfers").createTransfer(session, vaultId, draft);
  page = await open(karim);
  const leg = page.entries.find((entry) => entry.transfer_id === transfer.transferId)!;
  assert.deepEqual(page.facts(leg.id).peer, {
    personId: farid,
    name: "Farid",
    minor: 200,
    currency: "AFN",
    same: false,
  });
  // It has to reach the account first. The row says so instead of a button that fails.
  assert.deepEqual(page.buttons(leg.id), ["openPerson", null]);
  assert.deepEqual(page.view(leg.id).reasons.map(({ key }) => key), ["undoLater"]);
  database.prepare("UPDATE event_log SET server_acked_at=?").run(Date.now());
  page = await open(karim);
  assert.equal(page.buttons(leg.id)[1], "undoTransfer");
  const undone = await corrections.undoTransfer(transfer.transferId);
  assert.ok(undone.ok);
  page = await open(karim);
  assert.equal(page.facts(leg.id).undo?.step, "going", "nothing says undone while it waits");
  assert.notEqual(page.buttons(leg.id)[1], "undoTransfer", "it can't be undone twice");

  // From a hawala or a bill: its number, for the button that opens it.
  const { readEntryFacts } = lib("entry-facts") as typeof import("../entry-facts");
  database
    .prepare("INSERT INTO hawala_journal(vault_id,id,revision,record) VALUES (?,'h1',1,?)")
    .run(vaultId, JSON.stringify({ number: 12 }));
  const sources = await readEntryFacts({
    vaultId,
    personId: karim,
    entries: [
      { ...page.entry(photo), hawala_id: "h1" } as Entry,
      { ...page.entry(cash), bill_balance: 1 } as Entry,
    ],
    links: [],
    accountId: account,
  });
  assert.deepEqual(sources.get(photo)!.source, { kind: "hawala", id: "h1", number: "12" });
  assert.deepEqual(sources.get(cash)!.source, { kind: "bill", id: null, number: null });

  // Moved to another customer without internet: gone here, said there.
  const moved = await corrections.moveEntryToPerson(plain, farid);
  assert.ok(moved.ok);
  page = await open(farid);
  assert.deepEqual(
    [page.facts(moved.entryId).move?.state, page.facts(moved.entryId).move?.name],
    ["later", "Farid"],
  );
  page = await open(karim);
  assert.equal(page.entry(plain), undefined);

  // ─── A shared account without approval ─────────────────────────────────────
  const nabi = await person("Nabi");
  const relationship = database
    .prepare("SELECT id FROM relationships WHERE user_b_id=?")
    .pluck()
    .get(nabi) as string;
  const tab = randomUUID();
  const ms = Date.now() - 60_000;
  database
    .prepare(
      `INSERT INTO tab_links(tab_id,vault_id,relationship_id,role,currency,recording_mode,
         recording_mode_known,other_joined_at,unjoined_invitation,linked_at,last_synced_at,rev)
       VALUES (?,?,?,'a','AFN','notify',1,?,0,?,?,3)`,
    )
    .run(tab, vaultId, relationship, ms, ms, ms);
  const share = (seq: number, by: "a" | "b", minor: number) => {
    const id = randomUUID();
    database
      .prepare(
        `INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,
           kind,occurred_at,created_at,status,author_account_id) VALUES (?,?,?,?,?,'a_to_b',?,'entry',?,?,'recorded',?)`,
      )
      .run(id, tab, seq, seq, by, minor, ms + seq, ms + seq, by === "a" ? account : other);
    return id;
  };
  const mine = share(1, "a", 50000);
  const theirs = share(2, "b", 700);
  page = await open(nabi);
  assert.equal(page.balance, 507);
  assert.deepEqual(page.buttons(mine), ["edit", "delete"]);
  assert.deepEqual(page.buttons(theirs), ["recordCorrection", null], "never the other side's");
  assert.equal(page.facts(mine).photos, null, "nobody has told this phone how many there are");

  // Deleted without internet. It counts until the account has it, and can come back.
  phone.server = () => undefined;
  const { deleteSharedTally } = lib("shared-deletion") as typeof import("../shared-deletion");
  const link = () => tabs.getTabLinkForPerson(nabi, "AFN") as Promise<TabLink>;
  assert.equal(await deleteSharedTally(await link(), page.entry(mine)), "waiting");
  page = await open(nabi);
  assert.equal(page.balance, 507, "it still counts");
  assert.equal(page.view(mine).pill, "sending");
  assert.deepEqual(page.view(mine).reasons.map(({ key }) => key), ["whyDeleting"]);
  assert.deepEqual(page.buttons(mine), ["undo", null]);
  const shared = lib("tabs/link") as typeof import("../tabs/link");
  const waiting = page.entry(mine).tab!.direct_change!;
  assert.deepEqual(await shared.withdrawDirectChange(await link(), mine, waiting.request_id), {
    ok: true,
  });
  page = await open(nabi);
  assert.deepEqual(page.buttons(mine), ["edit", "delete"], "taken back, as if nothing was asked");

  // The account did not take a deletion: said on the tally, until it is closed.
  const refuse = (op: string, id: string, payload: object, reason: string) =>
    database
      .prepare(
        `INSERT INTO tab_failed_ops(id,tab_id,vault_id,op,payload,created_at,reason)
          VALUES (?,?,?,?,?,?,?)`,
      )
      .run(id, tab, vaultId, op, JSON.stringify(payload), Date.now(), reason);
  const request = randomUUID();
  const proposal = {
    entry_id: mine,
    account_id: account,
    role: "a",
    request_id: request,
    expected_rev: 1,
    direct: "remove",
    replacement: null,
  };
  refuse("proposal", request, proposal, "credit_limit_exceeded");
  refuse("proposal", randomUUID(), { ...proposal, entry_id: theirs, account_id: other }, "forbidden");
  page = await open(nabi);
  assert.equal(page.facts(mine).refused, "credit_limit_exceeded");
  assert.equal(page.facts(mine).refusedDirect, "remove");
  assert.equal(page.facts(theirs).refused, null, "never what another account tried");
  const refusal = page.view(mine);
  assert.deepEqual(refusal.reasons.map(({ key }) => key), ["deleteNotSent", "overLimit"]);
  assert.deepEqual(refusal.close, { action: "close", target: request });
  assert.deepEqual(page.buttons(mine), ["edit", "delete"], "and it can be tried again");
  await tabs.dismissFailedCorrection(await link(), refusal.close!.target!);
  page = await open(nabi);
  assert.equal(page.facts(mine).refused, null);
  assert.equal(page.view(mine).close ?? null, null, "closed once, it stays closed");

  // Never sent: only mine, and only while they are on that list.
  const append = {
    _local: { account_id: account },
    direction: "a_to_b",
    amount: "4.10",
    note: "tea",
    occurred_at_ms: ms,
  };
  const [lost, foreign] = [randomUUID(), randomUUID()];
  refuse("append", lost, append, "role_insufficient");
  refuse("append", foreign, { ...append, _local: { account_id: other } }, "role_insufficient");
  page = await open(nabi);
  assert.deepEqual([...page.details.notSent!], [[lost, "role_insufficient"]]);
  assert.equal(page.balance, 507, "it never counted");
  const refused = page.failed.find((entry: Entry) => entry.id === lost)!;
  const notSent = notSentView(
    page.details.notSent!.get(lost)!,
    rightsOf(page.details),
    page.stand(refused).account,
  );
  assert.deepEqual([notSent.start?.action, notSent.end?.action], ["recordAgain", "delete"]);
  const { dismissNotSentTallies } = lib("tabs/not-sent") as typeof import("../tabs/not-sent");
  assert.ok((await dismissNotSentTallies({ vaultId, relationshipId: relationship }, lost)).ok);
  page = await open(nabi);
  assert.deepEqual([...page.details.notSent!], []);

  // Settled: the tally is read and explained, and the way that works is offered.
  database
    .prepare(
      `INSERT INTO tab_settlements(id,tab_id,rev,through_seq,settled_at_ms,created_by,actor_name,
          semantics_version) VALUES (?,?,4,1,?,'a','Owner','1')`,
    )
    .run(randomUUID(), tab, Date.now());
  page = await open(nabi);
  assert.deepEqual(page.buttons(mine), ["recordCorrection", null]);
  assert.deepEqual(page.view(mine).reasons.map(({ key }) => key), ["whySettled"]);
  assert.deepEqual(databaseErrors, []);
}

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-facts-"));
customerFactsTests(folder)
  // The app's own delayed work, such as another try to send, may still touch the file.
  .then(() => new Promise((done) => setTimeout(done, 500)))
  .then(() => assert.deepEqual(databaseErrors, []))
  .then(
    () => 0,
    (error) => {
      console.error(error, databaseErrors);
      return 1;
    },
  )
  .then((code) => {
    if (database?.open) database.close();
    fs.rmSync(folder, { recursive: true, force: true });
    if (!code)
      console.log(
        "PASS customer facts: real database, private, shared, waiting, refused, not sent and settled tallies",
      );
    process.exit(code);
  });
