// Taking customers off the list and bringing them back, with the app's own code on the
// database that a phone really has: the question, the three ways, Undo, the page
// "Removed from the list", and the first frame of the edit page. No internet.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PersonWithBalance } from "../types";
import { database, databaseErrors, lib, signIn, startApp } from "./headless-phone";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
// The phone book is not part of this phone.
const warn = console.warn;
console.warn = (...args) => void (/^.contacts-sync/.test(String(args[0])) || warn(...args));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-removal-"));
const plain = (text: string) => text.replace(/[\u200e\u200f\u061c\u2066-\u2069]/g, "");

type Message = {
  text: string;
  undo: { run: () => Promise<boolean> };
  restored?: string;
};

async function main() {
  const { installId } = await startApp(dir);
  await signIn(ACCOUNT, installId);
  const db = lib("db") as typeof import("../db");
  const tx = lib("db-tx") as typeof import("../db-tx");
  await db.createSelfProfile("Owner", "Shop", null, "AFN", ["AFN", "USD"]);
  tx.setLocalSelfUserIdCache((await db.getLocalSelf())!.user_id);
  const vaultId = tx.getActiveVaultIdSync();
  const scope = { vaultId, accountId: tx.getAccountIdSync() };

  // What it says is recorded, everything else is real.
  const said: Message[] = [];
  const real = lib("deletions");
  require.cache[require.resolve("../deletions")]!.exports = {
    ...real,
    sayDeleted: (message: Message) => said.push(message),
  };
  const removal = lib("quick-removal") as typeof import("../quick-removal");
  const choices = lib("list-choices") as typeof import("../list-choices");
  const edit = lib("edit-customer-first") as typeof import("../edit-customer-first");
  const removed = lib("removed-people") as typeof import("../removed-people");
  const api = lib("customer-removal") as typeof import("../customer-removal");
  const scopes = lib("home-scope") as typeof import("../home-scope");
  const take = async (
    people: PersonWithBalance[], confirm = false, current = () => true,
  ) => {
    const owner = scopes.customerScope()!;
    const first = await removal.removeReviewed(people, owner, { current });
    if (!first.prompt || !confirm) return first;
    return removal.removeReviewed(people, owner, { current, prompt: first.prompt });
  };
  const questionFor = async (people: PersonWithBalance[]) => {
    const prepared = await api.prepareRemoval(people.map(person => person.id));
    assert.ok(prepared.ok);
    return removal.reviewQuestion({ review: prepared.review, changed: false });
  };
  const { homePicture, rememberedHome, rememberHome } = lib("home-memory") as typeof import("../home-memory");
  const groups = lib("customer-groups") as typeof import("../customer-groups");
  const keep = lib("keep-settled-customers") as typeof import("../keep-settled-customers");

  const add = async (name: string, phone: string | null = null, note: string | null = null) => {
    const result = await db.createPerson(name, null, phone, undefined, { note });
    assert.ok(result.ok, JSON.stringify(result));
    return result.id;
  };
  const list = () => db.listAllPeopleForSearch(vaultId, "AFN", { allCurrencies: true });
  const people = async (...ids: string[]) => {
    const all = await list();
    return ids.map((id) => {
      const person = all.find((one) => one.id === id);
      assert.ok(person, `${id} is not on the list`);
      return person;
    });
  };
  const onList = async () => new Set((await list()).map((person) => person.id));
  const relationship = (id: string) =>
    database
      .prepare("SELECT id FROM relationships WHERE user_b_id=? AND archived_at IS NULL")
      .pluck()
      .get(id) as string;
  /** Everything about a customer that must be the same after Undo. */
  const record = (id: string) =>
    database
      .prepare(
        `SELECT u.display_name, u.phone_e164, r.id, r.note, r.group_ids, r.default_entry_currency,
           (SELECT count(*) FROM entries e WHERE e.relationship_id=r.id AND e.is_deleted=0) AS tallies
         FROM relationships r JOIN users u ON u.id=r.user_b_id
         WHERE r.user_b_id=? AND r.archived_at IS NULL`,
      )
      .all(id);

  const karim = await add("Karim", "+93700000001", "Pays on Fridays");
  await db.createEntry(karim, "debt", 5000, "rice");
  await db.createEntryDetailed(karim, "payment", 20.5, "", { currency: "USD" });
  const ali = await add("Ali");
  const omar = await add("Omar", "+93700000003");
  const nasir = await add("Nasir", null, "Brother of Omar");
  const shared = await add("Zahra", "+93700000005");
  await db.createEntry(shared, "debt", 40, "");
  const link = (person: string, joined: number | null) =>
    database
      .prepare(
        `INSERT INTO tab_links(tab_id,vault_id,relationship_id,role,currency,recording_mode,
           recording_mode_known,other_joined_at,unjoined_invitation,linked_at,last_synced_at,rev)
         VALUES (?,?,?,'a','AFN','notify_one_way',1,?,?,1,1,2)`,
      )
      .run(randomUUID(), vaultId, relationship(person), joined, joined ? 0 : 1);
  link(shared, 1);

  // The edit page knows everything before it is drawn.
  const group = (name: string) => groups.saveCustomerGroup(vaultId, null, name);
  const old = await group("Old");
  const mine = [await group("Family"), await group("Bazaar"), old];
  await groups.assignCustomerGroups(vaultId, karim, mine);
  await groups.archiveCustomerGroup(vaultId, old);
  const first = edit.readCustomerForEdit(vaultId, karim)!;
  assert.deepEqual(first, {
    scope: scopes.customerScope(),
    personId: karim,
    amounts: "unknown",
    relationshipId: relationship(karim),
    name: "Karim",
    phone: "+93700000001",
    number: null,
    note: "Pays on Fridays",
    defaultCurrency: null,
    currencies: first.currencies,
    kaataDefault: "AFN",
    groups: "Bazaar · Family",
    shared: false,
    person: null,
  });
  assert.deepEqual([...first.currencies!].sort(), ["AFN", "USD"]);
  assert.equal(edit.readCustomerForEdit(vaultId, shared)!.shared, true);
  assert.equal(edit.readCustomerForEdit(vaultId, "nobody"), null);
  assert.equal(edit.readCustomerForEdit(randomUUID(), karim), null, "Never from another kaata");

  // The line about a double name: by the database, and by the list when there is one.
  const twin = await add(" karim ");
  assert.equal(edit.findTwin(vaultId, karim, "Karim", null)?.id, twin);
  assert.equal(edit.findTwin(vaultId, twin, "karim", null)?.id, karim);
  assert.equal(edit.findTwin(vaultId, ali, "Ali", null), null);
  assert.equal(edit.findTwin(vaultId, ali, "Ali", "+93700000003")?.id, omar, "The same number");
  const arabic = await add("كريمي");
  const persian = await add("کریمی");
  const remember = async () =>
    rememberHome(scopes.customerScope()!, "AFN", {
      people: await list(),
      vaults: [{ id: vaultId, currencies: ["AFN", "USD"] }],
    } as never);
  await remember();
  assert.equal(edit.findTwin(vaultId, arabic, "كريمي", null)?.id, persian);
  assert.equal(edit.readCustomerForEdit(vaultId, karim)!.person?.id, karim);
  const remembered = scopes.customerScope()!;
  const oldPicture = homePicture.read()!;
  assert.equal(rememberedHome()?.amounts,"current");
  await db.createEntry(twin,"debt",111,"");
  assert.equal(rememberHome(remembered, "AFN", oldPicture), false);
  const names = rememberedHome();
  assert.ok(names?.amounts==="unknown");
  assert.deepEqual(names.people.find(row=>row.id===karim),{id:karim,name:"Karim"});
  assert.equal(edit.readCustomerForEdit(vaultId,karim)?.amounts,"unknown");
  assert.equal(homePicture.read(),null);
  homePicture.forget();

  // Nothing was written: no question, all in one step, and Undo brings back everything.
  const before = [record(ali), record(omar)];
  let result = await take(await people(ali, omar), false);
  assert.deepEqual(result, { gone: [ali, omar], left: [] });
  assert.equal(said.length, 1, "One message for both");
  assert.equal(plain(said[0].text), "2 customers are off your list");
  assert.ok(!(await onList()).has(ali) && !(await onList()).has(omar));
  assert.equal(edit.readCustomerForEdit(vaultId, ali), null);
  assert.equal(await said[0].undo.run(), true);
  assert.deepEqual([record(ali), record(omar)], before, "with number, note and groups");
  assert.match(plain(said[0].restored!), /Ali · Omar/);

  // A note counts as something: it asks, and nobody left in the meantime.
  const both = await people(ali, nasir);
  result = await take(both, false);
  assert.ok(result.prompt && !result.gone.length);
  assert.deepEqual(result.left, [ali, nasir]);
  assert.equal(said.length, 1);
  assert.ok((await onList()).has(ali), "Not even the empty one");

  // With tallies: one question that names every open amount.
  const [person] = await people(karim);
  assert.equal(removal.needsQuestion([person]), true);
  const question = await questionFor([person]);
  assert.equal(plain(question.title), "Remove Karim from your list?");
  assert.match(
    plain(question.description),
    /^To collect · 5,000 AFN\nTo pay · 20\.50 USD\n/,
  );
  assert.match(plain(question.description), /The tallies stay, and you can bring Karim back\.\nNumbers can be reused\. Only numbers still free will come back\.$/);
  result = await take([person], false);
  assert.ok(result.prompt && !result.gone.length, "Never without the question");
  assert.deepEqual(result.left, [karim]);
  assert.ok((await onList()).has(karim));
  const karimBefore = record(karim);
  result = await take([person], true);
  assert.deepEqual(result, { gone: [karim], left: [] });
  assert.equal(plain(said.at(-1)!.text), "Karim is off your list");

  // The page "Removed from the list": what is open, how many tallies, last removed first.
  const off = (await removed.readRemovedList(scopes.customerScope(vaultId)))!.people;
  const { archivedAt, ...line } = off[0];
  assert.equal(off.length, 1);
  assert.ok(Math.abs(Date.now() - archivedAt) < 60_000);
  assert.deepEqual(line, {
    id: karim,
    name: "Karim",
    entries: 2,
    open: [
      { currency: "AFN", balance: 5000 },
      { currency: "USD", balance: -20.5 },
    ],
  });
  assert.equal(removed.rememberedRemoved(vaultId)?.people, off, "The page opens with it");
  assert.equal(removed.rememberedRemoved(randomUUID()), null);
  const enabled = database.prepare("UPDATE vault_settings SET value=? WHERE vault_id=? AND key='enabled_currencies'");
  assert.ok(enabled.run(JSON.stringify(["AFN"]),vaultId).changes);
  assert.deepEqual((await removed.readRemovedList(scopes.customerScope(vaultId)))!.people,off,"USD stays visible even while disabled");
  enabled.run(JSON.stringify(["AFN","USD"]),vaultId);
  assert.equal(await said.at(-1)!.undo.run(), true);
  assert.equal(removed.rememberedRemoved(vaultId),null,"Undo invalidates Removed");
  assert.deepEqual(record(karim), karimBefore, "Undo: number, note, groups and every tally");
  assert.equal((await db.getPerson(karim, "AFN"))!.balance, 5000);
  assert.deepEqual((await removed.readRemovedList(scopes.customerScope(vaultId)))!.people, []);

  // Shared: hidden at once, nothing of the account is touched, and it comes back.
  const [zahra] = await people(shared);
  assert.equal(removal.isSharedCustomer(zahra), true);
  assert.equal(removal.needsQuestion([zahra]), false);
  let told = 0;
  const stop = choices.onListChoicesChanged(() => told++);
  result = await take([zahra], false);
  assert.deepEqual(result, { gone: [shared], left: [] });
  assert.equal(plain(said.at(-1)!.text), "Zahra is hidden from your list");
  assert.deepEqual([...(await choices.readListChoices(vaultId)).hidden], [shared]);
  assert.ok(told > 0, "The list hears of it");
  assert.equal(record(shared).length, 1, "Still a customer");
  assert.equal(await said.at(-1)!.undo.run(), true);
  assert.equal((await choices.readListChoices(vaultId)).hidden.size, 0);
  await take([zahra], false);
  assert.equal(await removal.showInList(vaultId, shared), true);
  assert.equal((await choices.readListChoices(vaultId)).hidden.size, 0);
  assert.equal(await removal.showInList(vaultId, "nobody"), false);

  // Settled customers who stay in the main list.
  await keep.setKeepSettledCustomer(vaultId, karim, true);
  assert.deepEqual([...(await choices.readListChoices(vaultId)).keep], [karim]);
  await keep.setKeepSettledCustomer(vaultId, karim, false);
  assert.equal((await choices.readListChoices(vaultId)).keep.size, 0);
  stop();

  // All three ways with one question and one Undo.
  const mixed = await people(karim, ali, shared);
  assert.equal(removal.needsQuestion(mixed), true);
  assert.match(plain((await questionFor(mixed)).description), /^Karim\nTo collect · /);
  assert.match(plain((await questionFor(mixed)).description), /Zahra/);
  const all = [karim, ali, shared].map(record);
  result = await take(mixed, true);
  assert.deepEqual([new Set(result.gone), result.left], [new Set([karim, ali, shared]), []]);
  assert.equal(plain(said.at(-1)!.text), "3 customers are off your list");
  assert.equal(await said.at(-1)!.undo.run(), true);
  assert.deepEqual([karim, ali, shared].map(record), all);
  assert.equal((await choices.readListChoices(vaultId)).hidden.size, 0);

  const prepare = async (...ids: string[]) => {
    const result = await api.prepareRemoval(ids);
    assert.ok(result.ok, JSON.stringify(result));
    return result.review;
  };
  const remove = async (...ids: string[]) => {
    const result = await api.confirmRemoval(await prepare(...ids));
    assert.ok(result.ok, JSON.stringify(result));
    return result.token;
  };
  const reviewed = await prepare(karim, twin, ali, shared, omar, nasir);
  assert.equal(reviewed.people.length, 6);
  assert.deepEqual(reviewed.people[0].relationships[0].open, line.open);
  const prompt = { review: reviewed, changed: false };
  assert.match(plain(removal.reviewQuestion(prompt).description), /111 AFN/);
  const emptyReview = await prepare(ali);
  assert.equal(emptyReview.needsConfirmation, false);
  await db.createEntry(twin, "debt", 777, "");
  const stale = removal.reviewQuestion(prompt);
  assert.doesNotMatch(plain(stale.description), /111 AFN/);
  assert.equal(stale.confirmLabel, "Retry");
  const refreshed = await removal.removeReviewed(reviewed.people, reviewed.scope, {
    prompt, current: () => true,
  });
  assert.deepEqual(refreshed.gone, []);
  assert.ok(refreshed.prompt?.changed);
  assert.match(plain(removal.reviewQuestion(refreshed.prompt).description), /888 AFN/);
  const retryEmpty = await removal.removeReviewed(emptyReview.people, emptyReview.scope, {
    prompt: { review: emptyReview, changed: false }, current: () => true,
  });
  assert.deepEqual(retryEmpty.gone, []);
  assert.ok(retryEmpty.prompt?.changed);
  const moved = await api.confirmRemoval(reviewed);
  assert.ok(!moved.ok && moved.reason === "changed", JSON.stringify(moved));
  assert.equal(moved.review.people[1].relationships[0].open[0].balance, 888);
  assert.deepEqual([karim, ali, shared].map(record), all);
  assert.ok(!(await choices.readListChoices(vaultId)).hidden.has(shared));
  link(twin, 1);
  const linked = await api.confirmRemoval(moved.review);
  assert.ok(!linked.ok && linked.reason === "changed" && linked.review.people[1].shared);
  assert.deepEqual([karim, ali, shared].map(record), all);
  await assert.rejects(db.archivePerson(twin, scope));
  assert.ok(relationship(twin));
  const hide = await remove(shared);
  const again = await remove(shared);
  assert.deepEqual(await api.undoRemoval(again), { status: "done" });
  assert.ok((await choices.readListChoices(vaultId)).hidden.has(shared));
  assert.deepEqual(await api.undoRemoval(hide), { status: "superseded" });
  assert.ok(await removal.showInList(vaultId, shared));

  const oldNumber = await remove(omar);
  await db.unarchivePerson(omar, vaultId);
  const edited = edit.readCustomerForEdit(vaultId, omar)!;
  assert.ok((await db.updatePerson(omar, {
    scope: edited.scope,
    relationshipId: edited.relationshipId,
    phone: { seen: null, value: "+93700000007" },
  })).ok);
  assert.deepEqual(await api.undoRemoval(oldNumber), { status: "superseded" });
  assert.equal(edit.readCustomerForEdit(vaultId, omar)!.phone, "+93700000007");

  const original = await remove(karim, ali);
  const removedList = (await removed.readRemovedList())!;
  assert.ok(scopes.canRestorePerson(removedList.scope, { resolved: true, canEditPerson: true }));
  assert.ok(!scopes.canRestorePerson(removedList.scope, { resolved: false, canEditPerson: true }));
  assert.ok(!scopes.canRestorePerson(removedList.scope, { resolved: true, canEditPerson: false }));
  const late = removed.readRemovedList();
  const newest = await removed.readRemovedList();
  assert.equal(await late, null);
  assert.ok(newest && !removed.currentRemovedList(removedList));
  const beforeRestore = removed.readRemovedList();
  const restored = await removed.restoreRemovedPerson(newest, karim);
  assert.equal(await beforeRestore, null, "A read begun before restore cannot republish it");
  assert.ok(restored.ok && !restored.list?.people.some((p) => p.id === karim));
  assert.ok(!removed.currentRemovedList(newest));
  assert.ok(!(await removed.restoreRemovedPerson(newest, karim)).ok);
  const contact = edit.readCustomerForEdit(vaultId, karim)!;
  assert.equal(contact.phone, "+93700000001");
  const changes = { scope: contact.scope, relationshipId: contact.relationshipId };
  assert.deepEqual(
    await db.updatePerson(karim, {
      ...changes,
      name: { seen: contact.name, value: "New name" },
      phone: { seen: contact.phone, value: "+93700000009" },
    }),
    { ok: true },
  );
  assert.deepEqual(
    await db.updatePerson(karim, { ...changes, note: { seen: contact.note, value: "New note" } }),
    { ok: true },
  );
  const conflict = await db.updatePerson(karim, {
    ...changes,
    name: { seen: contact.name, value: "Draft" },
    phone: { seen: contact.phone, value: "+93700000008" },
    note: { seen: "New note", value: "Discard" },
  });
  assert.ok(!conflict.ok && conflict.reason === "conflict", JSON.stringify(conflict));
  assert.deepEqual(conflict.conflicts, [
    { field: "name", seen: "Karim", current: "New name", proposed: "Draft" },
    { field: "phone", seen: "+93700000001", current: "+93700000009", proposed: "+93700000008" },
  ]);
  assert.equal(edit.readCustomerForEdit(vaultId, karim)?.note, "New note");
  const later = await remove(karim);
  assert.deepEqual(await api.undoRemoval(original), { status: "partly", names: ["Karim"] });
  assert.equal(record(karim).length, 0);
  assert.equal(record(ali).length, 1);
  assert.deepEqual(await api.undoRemoval(original), { status: "superseded" });
  assert.deepEqual(await api.undoRemoval(later), { status: "done" });
  const renamed = edit.readCustomerForEdit(vaultId, karim)!;
  assert.equal(renamed.phone, "+93700000009");
  assert.ok(
    (
      await db.updatePerson(karim, {
        ...changes,
        scope: renamed.scope,
        name: { seen: renamed.name, value: "Karim" },
        phone: { seen: renamed.phone, value: "+93700000001" },
        note: { seen: renamed.note, value: "Pays on Fridays" },
      })
    ).ok,
  );

  const privateNote = await remove(nasir);
  assert.equal((await removed.readRemovedList())?.people[0]?.entries, 0, "No phantom tally");
  await remember();
  const open = scopes.customerScope()!;
  const revoke = database.prepare(
    "UPDATE vault_members_mirror SET revoked_at=? WHERE vault_id=? AND account_id=?",
  );
  assert.ok(revoke.run(1, vaultId, scope.accountId).changes);
  const roles = lib("use-vault-role") as typeof import("../use-vault-role");
  roles.invalidateVaultRoleCache(vaultId);
  assert.equal(scopes.customerScope(), null);
  assert.equal(rememberedHome(), null);
  assert.equal(edit.readCustomerForEdit(vaultId, karim), null);
  assert.equal(await removed.readRemovedList(), null);
  assert.equal(removed.rememberedRemoved(vaultId), null);
  assert.deepEqual(await api.undoRemoval(privateNote), { status: "not_allowed" });
  revoke.run(null, vaultId, scope.accountId);
  roles.invalidateVaultRoleCache(vaultId);
  assert.ok(!scopes.belongsToOpenKaata(open));
  const afterGrant = (await removed.readRemovedList())!;
  assert.ok((await removed.restoreRemovedPerson(afterGrant, nasir)).ok);
  await remember();
  const resume = lib("credit-alert-observation").beginCreditAlertRestore();
  assert.equal(rememberedHome(), null);
  resume();
  assert.equal(rememberedHome(), null);
  assert.ok(scopes.customerScope());
  await remember();
  const startup = lib("start-picture") as typeof import("../start-picture");
  const release = startup.holdCustomerStartPicture(scopes.customerScope());
  let shown = false;
  startup.whenStartPictureReady(() => { shown = true; });
  assert.equal(shown, false);
  const previousAccess = tx.getLimitedState();
  tx.cacheLimitedState({
    books: [{ id: vaultId, owner: ACCOUNT, name: "Shop", currency: "AFN", active: true }],
    noMesh: [],
  });
  assert.equal(rememberedHome(), null);
  assert.equal(edit.readCustomerForEdit(vaultId, karim), null);
  assert.equal(await removed.readRemovedList(), null);
  assert.equal(shown, true, "A different Kaata cannot remain blocked by the previous load");
  release();
  tx.cacheLimitedState(previousAccess);
  tx.setActiveVaultIdCache(vaultId);
  assert.equal(rememberedHome(), null);
  const installation = scopes.customerScope();
  tx.setInstallIdCache(randomUUID());
  tx.setInstallIdCache(installId);
  assert.ok(!scopes.belongsToOpenKaata(installation));
  const oldBook = scopes.customerScope();
  tx.setActiveVaultIdCache(randomUUID());
  tx.setActiveVaultIdCache(vaultId);
  assert.ok(!scopes.belongsToOpenKaata(oldBook));

  // Another kaata or account in the middle: it stops, and an old Undo does nothing.
  let steps = 0;
  result = await take(await people(ali, karim), true, () => ++steps < 2);
  assert.deepEqual([result.gone, result.left], [[], [ali,karim]]);
  assert.deepEqual([record(karim),record(ali)],all.slice(0,2));
  await take(await people(karim,ali), true);
  const account = tx.getAccountIdSync();
  await db.setAppMeta("account_id", randomUUID());
  await tx.refreshAccountIdCache();
  for (const message of said.slice(-2)) assert.equal(await message.undo.run(), false);
  assert.deepEqual([record(ali), record(karim)], [[], []]);
  await db.setAppMeta("account_id", account!);
  await tx.refreshAccountIdCache();
  assert.equal(await said.at(-1)!.undo.run(), false);
  for(const id of [karim,ali])await db.unarchivePerson(id,vaultId,id===karim?"+93700000001":null);
  assert.deepEqual([record(karim), record(ali)], all.slice(0, 2));
  assert.deepEqual(databaseErrors, []);

  // An older signed archive can be the only event that released a number. There
  // need not be a local Undo token or an explicit phone-null event.
  const legacy = await add("Earlier customer", "+93700000081", "Earlier note");
  const { batchContext } = lib("empty-customer-batch") as typeof import("../empty-customer-batch");
  const ctx = await batchContext(scope);
  const { applyLocalEventsAtomically } = lib("projection") as typeof import("../projection");
  await applyLocalEventsAtomically([{
    ...ctx.event(legacy, relationship(legacy)),
    event_type: "person_archived",
    payload: {},
  }]);
  assert.ok((await removed.restoreRemovedPerson((await removed.readRemovedList())!, legacy)).ok);
  const earlier = edit.readCustomerForEdit(vaultId, legacy)!;
  assert.equal(earlier.phone, "+93700000081");
  assert.ok((await db.updatePerson(legacy, {
    scope: earlier.scope,
    relationshipId: earlier.relationshipId,
    phone: { seen: earlier.phone, value: null },
  })).ok);
  await remove(legacy);
  assert.ok((await removed.restoreRemovedPerson((await removed.readRemovedList())!, legacy)).ok);
  assert.equal(edit.readCustomerForEdit(vaultId, legacy)?.phone, null, "An intentional clear wins");

  const priorCustomer = await add("Old customer", "+93700000085", "Keep this note");
  await remove(priorCustomer);
  const successor = await add("New customer", "+93700000085");
  const back = await removed.restoreRemovedPerson((await removed.readRemovedList())!, priorCustomer);
  assert.ok(back.ok && back.phoneTaken);
  assert.equal(edit.readCustomerForEdit(vaultId, priorCustomer)?.phone, null);
  assert.equal(edit.readCustomerForEdit(vaultId, priorCustomer)?.note, "Keep this note");
  assert.equal(edit.readCustomerForEdit(vaultId, successor)?.phone, "+93700000085");

  // Closing an unused invitation changes Hide to Remove everywhere at once.
  const withdrawn = await add("Withdrawn");
  link(withdrawn, null);
  const sharedFlags = async () => [
    removal.isSharedCustomer((await people(withdrawn))[0]),
    edit.readCustomerForEdit(vaultId, withdrawn)!.shared,
    (await prepare(withdrawn)).people[0].shared,
  ];
  assert.deepEqual(await sharedFlags(), [true, true, true]);
  const [beforeWithdrawal] = await people(withdrawn);
  await take([beforeWithdrawal]);
  assert.ok((await choices.readListChoices(vaultId)).hidden.has(withdrawn));
  await assert.rejects(db.archivePerson(withdrawn, scope));
  database.prepare("UPDATE tab_links SET closed_at=5 WHERE relationship_id=?").run(relationship(withdrawn));
  assert.deepEqual(await sharedFlags(), [false, false, false]);
  assert.ok(!(await choices.readListChoices(vaultId)).hidden.has(withdrawn));
  const staleHide = await removal.removeReviewed([beforeWithdrawal], scopes.customerScope()!, {
    current: () => true, expectPrivate: false,
  });
  assert.deepEqual(staleHide.gone, []);
  assert.equal(staleHide.prompt, undefined, "A stale Hide must never offer to remove");
  const staleRetry = await removal.removeReviewed([beforeWithdrawal], scopes.customerScope()!, {
    current: () => true, expectPrivate: false, prompt: { review: await prepare(withdrawn), changed: true },
  });
  assert.deepEqual(staleRetry.gone, [], "Retry after an invitation change must not turn Hide into Remove");
  const prior = record(withdrawn);
  assert.deepEqual((await take(await people(withdrawn), true)).gone, [withdrawn]);
  assert.equal(edit.readCustomerForEdit(vaultId, withdrawn), null);
  assert.equal(await said.at(-1)!.undo.run(), true);
  assert.deepEqual(record(withdrawn), prior);
  await db.archivePerson(withdrawn, scope);
  assert.ok((await removed.restoreRemovedPerson((await removed.readRemovedList())!, withdrawn)).ok);
  assert.deepEqual(record(withdrawn), prior);
  link(withdrawn, 1);
  database.prepare("UPDATE tab_links SET closed_at=6 WHERE relationship_id=?").run(relationship(withdrawn));
  assert.deepEqual(await sharedFlags(), [true, true, true], "An earlier joined period still counts");
  await assert.rejects(db.archivePerson(withdrawn, scope));

  await crowded(db, vaultId, list, edit, removed);
}

/** 2,000 customers with a tally each: what the first frames ask of the database. */
async function crowded(
  db: typeof import("../db"),
  vaultId: string,
  list: () => Promise<PersonWithBalance[]>,
  edit: typeof import("../edit-customer-first"),
  removed: typeof import("../removed-people"),
) {
  const { id } = (await db.createPerson("Sample", null, null)) as { id: string };
  await db.createEntry(id, "debt", 10, "");
  const copy = (table: string, where: string, change: Record<string, string>) => {
    const columns = database.prepare(`SELECT name FROM pragma_table_info('${table}')`).pluck();
    const names = columns.all() as string[];
    database.exec(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<2000)
       INSERT INTO ${table}(${names.join()})
       SELECT ${names.map((name) => change[name] ?? `s.${name}`).join()} FROM n, ${table} s WHERE ${where}`,
    );
  };
  const rel = database.prepare("SELECT id FROM relationships WHERE user_b_id=?").pluck().get(id);
  copy("users", `s.id='${id}'`, { id: "'u'||i", display_name: "'Customer '||i" });
  copy("relationships", `s.id='${rel}'`, { id: "'r'||i", user_b_id: "'u'||i" });
  copy("entries", `s.relationship_id='${rel}'`, { id: "'e'||i", relationship_id: "'r'||i" });
  const people = await list();
  assert.ok(people.length > 2_000, `${people.length} customers`);
  const time = async (work: () => unknown) => {
    await work();
    const from = performance.now();
    for (let i = 0; i < 5; i++) await work();
    return `${((performance.now() - from) / 5).toFixed(1)} ms`;
  };
  const memory = lib("home-memory") as typeof import("../home-memory");
  const scopes = lib("home-scope") as typeof import("../home-scope");
  const scope = scopes.customerScope()!;
  assert.ok(memory.rememberHome(scope, "AFN", { people } as never));
  const held = memory.rememberedHome();
  assert.ok(held?.amounts === "current" && held.picture.people === people);
  const start = performance.now();
  for (let i = 0; i < 1000; i++) assert.equal(memory.homePicture.read()?.people, people);
  console.log(
    "1,000 scoped returns to Home without copying 2,000 rows:",
    (performance.now() - start).toFixed(2),
    "ms",
  );
  memory.homePicture.forget();
  // Measure SQL and scope checks separately on each of the same ten reads.
  // Independent list timings vary with concurrent work on the host.
  const raw: number[] = [], scoped: number[] = [], overhead: number[] = [];
  for (let i = 0; i < 10; i++) {
    const from = performance.now();
    const before = scopes.customerScope()!;
    const reading = performance.now();
    const rows = await list();
    const ready = performance.now();
    assert.ok(memory.rememberHome(before, "AFN", { people: rows } as never));
    const done = performance.now();
    raw.push(ready - reading);
    scoped.push(done - from);
    overhead.push(reading - from + done - ready);
    memory.homePicture.forget();
  }
  const median = (samples: number[]) => {
    samples.sort((a, b) => a - b);
    return ((samples[4] + samples[5]) / 2).toFixed(3);
  };
  console.log("Median scope capture and publication overhead", median(overhead), "ms");
  assert.equal(edit.readCustomerForEdit(vaultId, "u1500")!.name, "Customer 1500");
  console.log(
    `${people.length} customers on this computer: median Home read ${median(raw)} ms, scoped ${median(scoped)} ms, ` +
      `first frame of the edit page ${await time(() => edit.readCustomerForEdit(vaultId, "u1500"))}, ` +
      `double name without a list ${await time(() => edit.findTwin(vaultId, "u1500", "Customer 1500", null))}`,
  );
  const remove = (where: string) =>
    database.exec(`UPDATE relationships SET archived_at=1 WHERE id LIKE 'r%' AND ${where}`);
  remove("length(id)=3");
  const few = await time(() => removed.readRemovedList(scopes.customerScope(vaultId)));
  assert.equal(((await removed.readRemovedList(scopes.customerScope(vaultId)))!.people).length, 90);
  remove("1");
  console.log(
    `The removed page: 90 customers ${few}, 2,000 customers ${await time(() => removed.readRemovedList(scopes.customerScope(vaultId)))}`,
  );
}

main()
  .then(() => {
    console.log(
      "PASS customers off the list on a real phone database: empties, tallies, shared, mixed, Undo, the removed page and the edit page's first frame",
    );
  })
  .catch((error) => {
    console.error(error);
    if (databaseErrors.length) console.error(databaseErrors);
    process.exitCode = 1;
  })
  .finally(() => {
    database?.close();
    fs.rmSync(dir, { recursive: true, force: true });
    // A sweep of the event log may still be waiting for its turn.
    process.exit();
  });
