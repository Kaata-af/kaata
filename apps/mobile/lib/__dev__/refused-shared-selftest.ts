// What the phone says about a kaata after something in a shared account was done, or
// refused by the server: through the app's own queue, sync and database. A
// cancellation that worked isn't refused, and a refused answer leaves nothing that has
// yet to arrive, so neither may keep Home amber for good. A refused tally does, and the
// words say whose it is.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { database, databaseErrors, lib, phone, signIn, startApp } from "./headless-phone";
import type { TabLink, WireEntry } from "../tabs/types";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-refused-"));
const tab = randomUUID();
const group = randomUUID();
const ms = Date.now() - 60_000;

const book = {
  rev: 0,
  closed: null as number | null,
  /** Since 2.3.0 an invitation shares every currency, which makes the account one of a group. */
  group: group as string | null,
  entries: [] as WireEntry[],
};
function put(by: "a" | "b", more: Partial<WireEntry> = {}): WireEntry {
  const entry: WireEntry = {
    id: randomUUID(),
    seq: book.entries.length + 1,
    rev: ++book.rev,
    created_by: by,
    direction: by === "a" ? "a_to_b" : "b_to_a",
    amount: "7700",
    kind: "entry",
    note: null,
    occurred_at_ms: ms,
    created_at_ms: ms,
    status: "pending",
    status_at_ms: null,
    dispute_reason: null,
    voids_entry_id: null,
    voided_by_entry_id: null,
    author_account_id: by === "a" ? ACCOUNT : OTHER,
    ...more,
  };
  book.entries.push(entry);
  return entry;
}
const refuse = (status: number, error_code: string) =>
  Response.json({ error: "x", error_code }, { status });
/** How the server answers each kind of write. Undefined: the answer got lost. */
const answers: Record<string, () => unknown> = {};
const asked: string[] = [];

phone.server = (method, url) => {
  if (url === "/v1/sync/capabilities") return { multi_currency: true, multi_currency_tabs: true };
  if (!url.startsWith(`/v1/tabs/${tab}`)) return undefined;
  if (method === "GET")
    return {
      tab: {
        id: tab,
        group_id: book.group,
        recording_mode: "review",
        currency: "AFN",
        rev: book.rev,
        created_at_ms: ms,
        closed_at_ms: book.closed,
        closed_by: book.closed ? "a" : null,
        you: "a",
        parties: {
          a: { label: "Shop", joined_at_ms: ms, linked_at_ms: ms, bound: true },
          b: { label: "Ahmad", joined_at_ms: ms, linked_at_ms: ms, bound: true },
        },
        balance: { a: "0", b: "0" },
        pending_for_you: 0,
        unjoined_invitation: false,
      },
      entries: book.entries,
      settlements: [],
      full: true,
    };
  const kind = url.split("/").at(-1)!;
  asked.push(kind);
  return answers[kind]?.();
};

async function main() {
  const { installId } = await startApp(dir);
  await signIn(ACCOUNT, installId);
  require("expo-network").getNetworkStateAsync = async () => ({
    isConnected: true,
    isInternetReachable: true,
  });
  const db = lib("db") as typeof import("../db");
  const tx = lib("db-tx") as typeof import("../db-tx");
  const tabs = lib("tabs/db") as typeof import("../tabs/db");
  const link = lib("tabs/link") as typeof import("../tabs/link");
  const api = lib("tabs/api") as typeof import("../tabs/api");
  const status = lib("backup-status") as typeof import("../backup-status");
  const { tIn } = lib("i18n") as typeof import("../i18n");
  const { syncTab } = lib("tabs/sync") as typeof import("../tabs/sync");
  const { dismissNotSentTallies } = lib("tabs/not-sent") as typeof import("../tabs/not-sent");
  const { readCustomerDetails } =
    lib("customer-details") as typeof import("../customer-details");
  await db.createSelfProfile("Owner", "Shop", "+93700123456", "AFN", ["AFN"]);
  tx.setLocalSelfUserIdCache((await db.getLocalSelf())!.user_id);
  const vaultId = tx.getActiveVaultIdSync();
  const made = await db.createPerson("Ahmad", null, null);
  assert.ok(made.ok);
  const relationshipId = database
    .prepare("SELECT id FROM relationships WHERE user_b_id=?")
    .pluck()
    .get(made.id) as string;
  // The private book of this kaata has arrived in full.
  database.prepare("UPDATE event_log SET server_acked_at=?").run(ms);
  database
    .prepare("INSERT OR REPLACE INTO sync_state(vault_id,last_push_at,last_pull_at) VALUES (?,?,?)")
    .run(vaultId, ms, ms);
  database
    .prepare(
      `INSERT INTO tab_links(tab_id,vault_id,relationship_id,role,currency,recording_mode,
         recording_mode_known,other_joined_at,unjoined_invitation,linked_at,last_synced_at,rev,group_id)
       VALUES (?,?,?,'a','AFN','review',1,?,0,?,?,0,?)`,
    )
    .run(tab, vaultId, relationshipId, ms, ms, ms, group);
  const current = async () => (await tabs.getTabLink(tab, vaultId)) as TabLink;
  /** Until nothing waits any more: a second try starts without the pause. */
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await syncTab(tab, vaultId);
      if (!database.prepare("SELECT count(*) FROM tab_outbox").pluck().get()) return;
      database.exec("UPDATE tab_outbox SET next_at=NULL");
    }
    assert.fail("still waiting");
  };
  const refusals = () =>
    database.prepare("SELECT op,reason FROM tab_failed_ops ORDER BY rowid").raw().all();
  const forget = () => database.exec("DELETE FROM tab_failed_ops");
  const safety = async () => (await status.readKaataSafety(vaultId))?.kind;
  const why = async () => (await status.readBackupStatus()).vaults[0];
  /** What the customer's page lists as not sent. It opens with this account. */
  const onPage = async (open: string) => {
    const links = [(await tabs.getTabLink(open, vaultId)) as TabLink];
    const page = { scope: "page", vaultId, personId: made.id, accountId: ACCOUNT, entries: [], links };
    return [...(await readCustomerDetails(page)).notSent!.keys()];
  };

  // Not accepted by the other side yet, so counted apart.
  const pending = async () => (await db.getPerson(made.id, "AFN"))!.tab_pending_balance;
  let mine = put("a");
  await settle();
  assert.equal(await safety(), "cloud", "everything has arrived");

  // The answer to a cancellation is the two rows, without the account they are in.
  // Asking for its group there made the phone take every cancellation for a failure,
  // cancel again, hear that it is cancelled already, and call that a refusal.
  let answerArrives = true;
  answers.void = () => {
    if (mine.voided_by_entry_id) return refuse(409, "already_voided");
    const gone = put("a", {
      kind: "void", direction: "b_to_a", status: "accepted", voids_entry_id: mine.id,
    });
    mine.voided_by_entry_id = gone.id;
    mine.rev = gone.rev;
    return answerArrives ? Response.json({ voided: mine, void: gone }, { status: 201 }) : undefined;
  };
  await link.voidEntry(await current(), mine.id);
  await settle();
  assert.deepEqual(asked.splice(0), ["void"], "one cancellation is asked for once");
  assert.deepEqual(refusals(), []);
  assert.equal(await pending(), 0);
  assert.equal(await safety(), "cloud", "a cancellation that worked leaves nothing unsent");

  // Turning alerts on for such an account answers without it as well.
  answers.notifications = () => ({ enabled: true });
  const auth = await api.resolveTabAuth(await current());
  assert.equal(auth.groupId, group);
  assert.deepEqual(
    await api.registerTabNotifications(auth, tab, { install_id: installId, token: "", locale: "en" }),
    { enabled: true },
  );
  // An answer about the account itself still has to be about this one.
  answers.accept = () => ({ entry: mine, duplicate_hint: null });
  await assert.rejects(api.acceptTabEntry(auth, tab, mine.id), { status: 503 });
  delete answers.accept;
  asked.length = 0;

  // On a weak connection the answer itself can get lost. The next try is told that the
  // tally is cancelled already, which is what was asked for.
  book.group = null;
  database.prepare("UPDATE tab_links SET group_id=NULL").run();
  answerArrives = false;
  mine = put("a");
  await settle();
  assert.equal(await pending(), 7700);
  await link.voidEntry(await current(), mine.id);
  await settle();
  assert.deepEqual(asked.splice(0), ["void", "void"]);
  assert.deepEqual(refusals(), []);
  assert.equal(await pending(), 0, "it is cancelled on both sides");
  assert.equal(await safety(), "cloud", "a cancellation that was done leaves nothing unsent");

  // Unless a correction from another phone came first. That tally still counts, so its
  // cancellation wasn't done, but nothing is missing in the cloud either.
  mine = put("a");
  await settle();
  const old = mine;
  answers.void = () => refuse(409, "already_voided");
  await link.voidEntry(await current(), old.id);
  const newer = put("a", { amount: "9000", replaces_entry_id: old.id });
  const struck = put("a", {
    kind: "void", direction: "b_to_a", status: "accepted", voids_entry_id: old.id,
  });
  Object.assign(old, {
    voided_by_entry_id: struck.id, replaced_by_entry_id: newer.id, rev: struck.rev,
  });
  await settle();
  asked.length = 0;
  assert.deepEqual(refusals(), [["void", "already_voided"]]);
  assert.equal(await pending(), 9000);
  assert.equal(await safety(), "cloud");
  forget();

  // Phones that were told so before the fix keep that row. It says nothing any more.
  database
    .prepare(
      `INSERT INTO tab_failed_ops(id,tab_id,vault_id,op,payload,created_at,reason)
        VALUES (?,?,?,'void',?,?,'already_voided')`,
    )
    .run(randomUUID(), tab, vaultId, JSON.stringify({ entry_id: mine.id }), ms);
  assert.equal(await safety(), "cloud", "the line goes away with the update");
  assert.equal((await why()).why, undefined);

  // Answers that came too late, or that this role may not give. The pull that follows
  // shows what the server has, so the phone holds nothing more than that.
  const theirs = put("b");
  await settle();
  for (const [kind, act, code] of [
    ["accept", async () => link.acceptEntry(await current(), theirs.id), "review_final"],
    ["dispute", async () => link.disputeEntry(await current(), theirs.id, ""), "review_final"],
    ["label", async () => link.setMyLabel(await current(), "Shop 2"), "tab_closed"],
    ["close", async () => link.unlinkContact(await current()), "role_insufficient"],
  ] as const) {
    forget();
    answers[kind] = () => refuse(kind === "close" ? 403 : 409, code);
    await act();
    await settle();
    assert.deepEqual(refusals(), [[kind, code]]);
    assert.equal(await safety(), "cloud", `a refused ${kind} leaves nothing unsent`);
  }

  // A tally that the server refused is on this phone alone. That is said until it is
  // deleted from the list on the customer's page, and with the customer's name.
  forget();
  answers.entries = () => refuse(403, "role_insufficient");
  await assert.rejects(link.addTabEntry(made.id, "debt", 50, null), { code: "role_insufficient" });
  await settle();
  assert.deepEqual(refusals(), [["append", "role_insufficient"]]);
  assert.equal(await safety(), "waiting");
  const { why: reason, notSentTo, canSend } = await why();
  assert.deepEqual([reason, notSentTo, canSend], ["refused", "Ahmad", false]);
  const customer = { vaultId, relationshipId };
  const lost = database.prepare("SELECT id FROM tab_failed_ops").pluck().all();
  assert.deepEqual(await onPage(tab), lost, "and it is on that list");
  for (const locale of ["en", "fa", "ps"] as const)
    assert.ok(
      tIn(locale, "backups.why.refusedOf").includes(tIn(locale, "tab.notSent").split(" · ")[0]),
      `the words name the list as it is called there: ${locale}`,
    );
  // Also after that account was closed and the customer was invited again. The page has
  // the new account then, and the old one only if a tally had arrived in it.
  const again = randomUUID();
  database.prepare("UPDATE tab_links SET closed_at=? WHERE tab_id=?").run(ms, tab);
  database
    .prepare(
      `INSERT INTO tab_links(tab_id,vault_id,relationship_id,role,currency,recording_mode,
         recording_mode_known,other_joined_at,unjoined_invitation,linked_at,last_synced_at,rev)
       VALUES (?,?,?,'a','AFN','review',1,?,0,?,?,1)`,
    )
    .run(again, vaultId, relationshipId, ms + 1, ms + 1, ms + 1);
  assert.equal((await why()).notSentTo, "Ahmad");
  assert.deepEqual(await onPage(again), lost, "the page can show what Home counts");
  database.prepare("DELETE FROM tab_links WHERE tab_id=?").run(again);
  database.prepare("UPDATE tab_links SET closed_at=NULL WHERE tab_id=?").run(tab);

  assert.ok((await dismissNotSentTallies(customer)).ok);
  assert.deepEqual(await onPage(tab), []);
  assert.equal(await safety(), "cloud", "deleted from the list, the line is gone");

  // What the list doesn't show can't keep the line up either: nobody could clear it.
  const failed = (id: string, more: object = {}, code = "role_insufficient") =>
    database
      .prepare(
        `INSERT INTO tab_failed_ops(id,tab_id,vault_id,op,payload,created_at,reason)
          VALUES (?,?,?,'append',?,?,?)`,
      )
      .run(id, tab, vaultId, JSON.stringify({
        _local: { account_id: ACCOUNT }, direction: "a_to_b", amount: "5", note: null,
        occurred_at_ms: ms, ...more,
      }), ms, code);
  for (const [text, id, more, code] of [
    ["it arrived after all", theirs.id, {}, undefined],
    ["over the limit: the server keeps those itself", randomUUID(), {}, "credit_limit_exceeded"],
    ["another account's", randomUUID(), { _local: { account_id: OTHER } }, undefined],
  ] as const) {
    forget();
    failed(id, more, code);
    assert.equal(await safety(), "cloud", text);
  }
  forget();
  failed(randomUUID());
  assert.equal(await safety(), "waiting");
  database.prepare("UPDATE relationships SET archived_at=? WHERE id=?").run(ms, relationshipId);
  assert.equal(await safety(), "cloud", "a customer who was removed from the list");
  assert.deepEqual(databaseErrors, []);
  console.log("PASS refused in a shared account: only a tally that didn't arrive keeps the line up");
}

main()
  .then(() => 0)
  .catch((error) => {
    console.error(error, databaseErrors);
    return 1;
  })
  .then((code) => {
    // The app's own delayed work may still hold the file for a moment.
    setTimeout(() => {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
      process.exit(code);
    }, 300);
  });
