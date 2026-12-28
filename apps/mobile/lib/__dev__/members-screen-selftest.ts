// The Members list, run for real on a SQLite in memory (members-fixture.ts).
import assert from "node:assert/strict";
import type { MemberReadmission } from "../member-readmission";
import {
  ApiError,
  deferred,
  ME,
  membersFixture,
  OTHER_ACCOUNT,
  PEER,
  uuid,
  type MembersFixture,
} from "./members-fixture";

const FARID = uuid("c");
const farid: MemberReadmission = {
  invite_id: "return-invite",
  account_id: FARID,
  name: "Farid",
  role: "editor",
  device_id: "return-device",
  device_pubkey: "return-key",
  after_ms: 100,
};
const POLL = 30_000;
const lines = (f: MembersFixture) => f.text().join("\n");
const has = (f: MembersFixture, words: string) => lines(f).includes(words);
const messages = (f: MembersFixture) => f.toasts.map((toast) => toast.message);
const people = (f: MembersFixture) => f.store.peekMembers()?.people ?? [];
const person = (f: MembersFixture, id: string) => people(f).find((row) => row.id === id);
const order = (f: MembersFixture) =>
  f
    .nodes()
    .filter((node) => node.type === "Pressable" && node.props.accessibilityHint !== undefined)
    .map((node) => String(node.props.accessibilityLabel));
async function open(prepare?: (f: MembersFixture) => void, params?: Record<string, string>) {
  const f = membersFixture("list", { params });
  prepare?.(f);
  // As in the app: settings asks first, and the page comes a moment later.
  if (f.state.vault) void f.store.warmMembers(f.state.vault);
  for (let tick = 0; tick < 200; tick++) await Promise.resolve();
  await f.settle();
  return f;
}

async function firstFrame() {
  const f = membersFixture("list");
  // Settings has warmed the store before the page is opened.
  await f.store.warmMembers("v");
  assert.equal(f.count("listVaults"), 1);
  f.draw();
  assert.equal(
    f.nodes().some((node) => node.type === "ScreenLoading"),
    false,
    "no loading page after settings",
  );
  const first = f.text();
  assert.ok(first.includes("Jamil") && first.includes("Matin (You)"));
  assert.ok(first.includes("Clerk · only adds tallies"), first.join("\n"));
  assert.ok(first.includes("Owner · can do everything"));
  assert.ok(f.find("Add someone") && f.find("Make your own role"));
  await f.settle();
  assert.deepEqual(f.text(), first, "nothing moves after the first frame");
  assert.equal(f.count("listVaults"), 1, "and the server isn't asked twice in a moment");

  // Without the warm-up: the same header and edges, then the list.
  const cold = membersFixture("list");
  cold.draw();
  const loading = cold.nodes().find((node) => node.type === "ScreenLoading");
  assert.equal(loading?.props.title, "Members");
  assert.deepEqual(loading?.props.edges, ["top", "bottom"]);
  await cold.settle();
  assert.ok(has(cold, "Jamil"));

  // A cold start keeps what the server said last: names of own roles, invitations.
  const again = await open((g) => {
    g.state.sent = [
      {
        invite_id: uuid("9"),
        kind: "account",
        account_id: FARID,
        name: "Farid",
        role: "editor",
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        can_withdraw: true,
      },
    ];
  });
  assert.ok(has(again, "Invited as Editor. No answer yet."), lines(again));
  again.store.clearMembers();
  again.state.online = false;
  again.state.fail.listVaults = new TypeError("offline");
  assert.equal(await again.store.loadMembers(), "loaded");
  await again.focus(false);
  await again.focus(true);
  assert.ok(has(again, "Invited as Editor. No answer yet."), "remembered without the internet");
}

async function lateArrivals() {
  const f = await open((g) => {
    g.mirror(FARID, "editor", { name: "Farid" });
  });
  const before = f.text();
  assert.ok(before.indexOf("Farid") < before.indexOf("Jamil"), "from most to least");
  // Somebody new, and a new role, while the page is looked at.
  const zia = uuid("d");
  f.mirror(zia, "manager", { name: "Zia" });
  f.setSeat(PEER, { role: "manager" });
  f.ledger.emitLedgerApplied("v", "remote");
  await f.settle();
  for (const { ms } of [...f.timeouts.values()]) await f.after(ms);
  const after = f.text();
  assert.ok(
    after.indexOf("Farid") < after.indexOf("Jamil") && after.indexOf("Jamil") < after.indexOf("Zia"),
    `new people stand at the end until the page is opened again:\n${after.join("\n")}`,
  );
  // Somebody who starts to wait stands behind a pill, not on top of the list.
  f.state.returning = [{ ...farid, account_id: uuid("e"), name: "Nabil" }];
  await f.every(POLL);
  assert.equal(has(f, "Said yes to your new invitation."), false);
  const pill = f.nodes().find((node) => String(node.props.accessibilityLabel).includes("Nabil"));
  assert.ok(pill, `a pill names who is waiting:\n${lines(f)}`);
  pill.props.onPress();
  await f.settle();
  assert.ok(has(f, "Said yes to your new invitation."));
  await f.focus(false);
  await f.focus(true);
  const reopened = f.text();
  assert.ok(reopened.indexOf("Zia") < reopened.indexOf("Farid"), "opened again: sorted again");
}

async function returning() {
  const question = (f: MembersFixture) => f.dialog();
  let f = await open((g) => {
    g.state.returning = [farid];
  });
  assert.ok(has(f, "Said yes to your new invitation."));
  assert.equal(f.count("giveBack"), 0, "their yes only offers something to the owner");
  await f.press("Give access back");
  assert.match(question(f)!.props.title, /Farid/);
  assert.match(question(f)!.props.description, /Editor/);
  f.state.returning = [{ ...farid, after_ms: 200 }];
  await f.every(POLL);
  assert.ok(question(f), "a newer clock for the same grant keeps the question open");
  const old = question(f)!.props.onConfirm;
  await f.answer(false);
  old();
  await f.settle();
  assert.equal(f.count("giveBack"), 0, "an old button of a closed question does nothing");
  await f.press("Farid");
  const confirm = question(f)!.props.onConfirm;
  f.state.gates.giveBack = deferred();
  const gate = f.state.gates.giveBack;
  confirm();
  confirm();
  await f.settle();
  assert.equal(f.count("giveBack"), 1, "two taps in one frame give it back once");
  assert.equal(f.calls.giveBack[0][1].after_ms, 200);
  assert.ok(has(f, "Giving access back…"));
  assert.equal(f.find("Give access back")!.props.disabled, true);
  gate.resolve();
  await f.settle();
  assert.equal(has(f, "Said yes to your new invitation."), false);
  assert.equal(person(f, FARID)?.role, "editor");
  assert.ok(messages(f).some((message) => message.includes("Farid")));

  f = await open((g) => {
    g.state.returning = [farid];
  });
  await f.press("Give access back");
  f.state.returning = [{ ...farid, invite_id: "another-grant", role: "viewer" }];
  await f.every(POLL);
  assert.equal(question(f), undefined, "another grant is another question");

  for (const role of ["manager", "viewer"] as const) {
    f = await open((g) => {
      g.setSeat(ME, { role });
      g.state.returning = [farid];
    });
    await f.every(POLL);
    assert.equal(has(f, "Said yes to your new invitation."), false);
    assert.equal(f.count("readReturning"), 0, `${role} doesn't ask for what only an owner sees`);
  }

  for (const change of ["account", "kaata", "role", "focus"] as const) {
    f = await open((g) => {
      g.state.returning = [farid];
    });
    await f.press("Give access back");
    const wait = (f.state.gates.beforeGiveBack = deferred());
    await f.answer(true);
    if (change === "account") {
      await f.signIn(null);
      await f.signIn(ME);
    } else if (change === "kaata") f.state.vault = "other";
    else if (change === "role") f.setSeat(ME, { role: "manager" });
    else await f.focus(false);
    await f.redraw();
    wait.resolve();
    await f.settle();
    assert.equal(f.count("giveBack"), 0, `${change} changed first: nothing is sent`);
    assert.equal(messages(f).some((message) => message.includes("Farid")), false);
  }

  f = await open((g) => {
    g.state.returning = [farid];
    g.state.gates.readReturning = deferred();
  });
  const late = f.state.gates.readReturning;
  await f.signIn(null);
  late?.resolve();
  await f.settle();
  assert.equal(has(f, "Farid"), false, "a late list doesn't show after signing out");

  f = await open((g) => {
    g.state.returning = [farid];
  });
  await f.press("Give access back");
  let reply = (f.state.gates.giveBack = deferred());
  await f.answer(true);
  await f.signIn(null);
  reply.resolve();
  await f.settle();
  assert.deepEqual(messages(f), [], "an answer for the account before says nothing");

  f = await open((g) => {
    g.state.returning = [farid];
  });
  await f.press("Give access back");
  reply = f.state.gates.giveBack = deferred();
  f.state.fail.giveBack = new Error("no answer");
  await f.answer(true);
  await f.focus(false);
  reply.resolve();
  await f.settle();
  await f.focus(true);
  assert.equal(f.find("Give access back")?.props.disabled, false, "never busy for ever");

  f = await open((g) => {
    g.state.returning = [farid];
  });
  await f.app("background");
  const reads = f.count("readReturning");
  await f.every(POLL);
  assert.equal(f.count("readReturning"), reads, "never in the background");
  await f.app("active");
  assert.ok(f.count("readReturning") > reads);
  await f.press("Give access back");
  f.state.fail = { giveBack: new Error("no answer"), readReturning: new Error("offline") };
  await f.answer(true);
  assert.equal(f.count("giveBack"), 1);
  assert.equal(f.find("Give access back"), undefined, "nobody is offered again unchecked");
  assert.ok(messages(f).some((message) => message.includes("Couldn't confirm it")));
  f.state.fail = {};
  await f.press("Couldn't check who wants to come back");
  assert.ok(f.find("Give access back"), "the fresh list offers it again");
  assert.equal(f.count("giveBack"), 1, "and nothing was sent twice by itself");
}

async function arriving() {
  const seen = (id: string, role: "viewer" | "owner" = "viewer") => ({
    account_id: id,
    role,
    name: "Nadia",
    is_gold: true,
  });
  const words = "Said yes. Still arriving on this phone.";
  const mine = { account_id: ME, role: "owner" as const, name: "Matin" };
  let f = await open((g) => {
    g.state.server = [mine];
  });
  assert.equal(person(f, PEER), undefined, "A manager removed this person on another phone");
  assert.equal(people(f).length, 1, "Only the owner remains");
  assert.equal(f.store.listedMemberCount("v"), 1);
  assert.equal(f.store.listedMemberCount("other"), null);
  assert.equal(typeof (await f.store.confirmedGone("v"))[PEER], "number");
  assert.deepEqual(await f.store.confirmedGone("other"), {});
  f.state.session = OTHER_ACCOUNT;
  assert.deepEqual(await f.store.confirmedGone("v"), {}, "another session cannot reuse these omissions");
  f.state.session = ME;
  const offline = await open((g) => {
    g.state.server = [mine];
    g.mirror("local:offline", "viewer", { name: "Local" });
  });
  offline.store.clearMembers();
  const before = offline.count("listVaults");
  const gone = await offline.store.confirmedGone("v");
  assert.equal(typeof gone[PEER], "number", "the count uses saved omissions before Members opens");
  assert.equal(offline.store.peekMembers(), null, "the count never opens the full roster");
  assert.equal(offline.count("listVaults"), before);
  assert.deepEqual(await offline.store.confirmedGone("other"), {});
  offline.state.stored = OTHER_ACCOUNT;
  assert.deepEqual(await offline.store.confirmedGone("v"), {}, "a different stored account cannot use omissions");
  offline.state.stored = ME;
  const pending = offline.store.confirmedGone("v");
  offline.state.session = OTHER_ACCOUNT;
  assert.deepEqual(await pending, {}, "discard an old account's late answer");
  offline.state.session = ME;
  offline.setSeat(ME, { role: "manager" });
  assert.deepEqual(await offline.store.confirmedGone("v"), {}, "a former owner cannot use omissions");
  offline.setSeat(ME, { role: "owner" });
  await offline.store.loadMembers();
  assert.ok(person(offline, "local:offline"), "A local person need not be listed");
  assert.equal(person(offline, PEER), undefined, "Restarting offline keeps the removal");
  offline.setSeat(PEER, { accepted_at: 123456789 });
  await offline.store.loadMembers();
  assert.ok(person(offline, PEER), "A new signed admission supersedes the old omission");
  const asked = f.count("listVaults");
  f.state.server = [mine, seen(FARID)];
  await f.every(POLL);
  assert.equal(f.count("listVaults"), asked + 1, "one question every half minute");
  assert.ok(has(f, words));
  assert.equal(person(f, FARID)?.gold, true);
  await f.app("background");
  await f.every(POLL);
  assert.equal(f.count("listVaults"), asked + 1);
  await f.app("active");
  assert.equal(f.count("listVaults"), asked + 2);
  f.state.fail.listVaults = new TypeError("offline");
  await f.every(POLL);
  assert.ok(has(f, words), "offline keeps what was seen in this sign-in");
  f.mirror(FARID, "viewer", { name: "Nadia" });
  f.ledger.emitLedgerApplied("v", "remote");
  await f.settle();
  for (const { ms } of [...f.timeouts.values()]) await f.after(ms);
  assert.equal(has(f, words), false);
  assert.equal(people(f).filter((row) => row.id === FARID).length, 1);
  assert.equal(person(f, FARID)?.gold, true);

  for (const owners of [1, 2]) {
    f = await open((g) => {
      g.setSeat(ME, { role: "viewer" });
      for (let i = 0; i < owners; i++) g.mirror(`local:owner-${i}`, "owner", { name: "Host" });
      g.state.server = [{ account_id: FARID, role: "owner", name: "Host" }];
    });
    const shown = people(f).filter((row) => row.role === "owner");
    assert.equal(shown.length, owners === 1 ? 1 : 3, "one owner on each side is one person");
    assert.ok(shown.some((row) => row.id === "local:owner-0"), "and keeps the signed id");
  }

  for (const gone of [FARID, ME]) {
    f = await open((g) => {
      g.state.server = [mine, seen(FARID)];
    });
    assert.ok(has(f, words));
    if (gone === ME) f.setSeat(ME, { revoked_at: 9 });
    else f.mirror(FARID, "viewer", { name: "Nadia", revoked: 9 });
    f.ledger.emitLedgerApplied("v", "remote");
    await f.settle();
    assert.equal(has(f, words), false, "gone at once, before the list is read again");
    await f.every(POLL);
    assert.equal(has(f, words), false, "an old server list doesn't bring anybody back");
  }

  f = await open((g) => {
    g.state.server = [mine, seen(FARID)];
    g.state.gates.listVaults = deferred();
  });
  const late = f.state.gates.listVaults;
  await f.signIn(null);
  f.state.server = [mine];
  await f.signIn(ME);
  late?.resolve();
  await f.settle();
  assert.equal(has(f, words), false, "signed out in between: the old answer is dropped");
  f = await open((g) => {
    g.state.server = [mine, seen(FARID)];
  });
  await f.signIn(null);
  assert.equal(has(f, words), false, "the server's list is only for who is signed in");
  assert.ok(has(f, "Jamil"), "the people on this phone stay");
}

async function states() {
  let f = await open((g) => g.removeFromMirror(PEER));
  assert.ok(has(f, "Only you use this kaata"));
  assert.ok(has(f, "They need the Kaata app and their own account."));
  assert.equal(has(f, "In this kaata"), false);
  assert.equal(f.find("Make your own role"), undefined);
  await f.press("Add someone");
  assert.deepEqual(f.routes, ["/vault/invite"]);

  f = await open((g) => {
    g.removeFromMirror(PEER);
    g.state.returning = [farid];
  });
  assert.equal(has(f, "Only you use this kaata"), false, "somebody waiting is not nobody");
  assert.ok(has(f, "Matin (You)"));

  // Alone, and the question who wants to come back fails: the page stays as it
  // is and gets one row at its end. Offline there is nothing to try again.
  const retry = "Couldn't check who wants to come back";
  for (const online of [true, false]) {
    f = await open((g) => {
      g.removeFromMirror(PEER);
      g.state.online = online;
      g.state.fail.readReturning = new TypeError("offline");
    });
    assert.ok(has(f, "Only you use this kaata"), lines(f));
    assert.equal(!!f.find(retry), online);
  }
  f = await open((g) => {
    g.state.fail.readReturning = new TypeError("offline");
  });
  assert.equal(has(f, "Waiting"), false, "nothing on top of the people");
  assert.ok(f.text().indexOf(retry) > f.text().indexOf("Make your own role"));
  const gate = (f.state.gates.readReturning = deferred());
  await f.press(retry);
  assert.equal(f.find(retry)!.props.disabled, true, "a tap is answered at once");
  f.state.fail = {};
  gate.resolve();
  await f.settle();
  assert.equal(f.find(retry), undefined);
  // Alone, and somebody says yes while the page is looked at: only the pill.
  f = await open((g) => g.removeFromMirror(PEER));
  f.state.returning = [farid];
  await f.every(POLL);
  assert.ok(has(f, "Only you use this kaata"), lines(f));
  assert.ok(f.nodes().some((node) => String(node.props.accessibilityLabel).includes("Farid")));

  // Two taps open one page, and a tap after coming back works at once.
  f = await open();
  const twice = f.find("Jamil")!.props.onPress;
  twice();
  twice();
  assert.equal(f.routes.length, 1);
  await f.focus(false);
  await f.focus(true);
  await f.press("Add someone");
  assert.equal(f.routes.length, 2);

  for (const role of ["editor", "clerk", "viewer"] as const) {
    f = await open((g) => g.setSeat(ME, { role }));
    assert.equal(f.find("Add someone"), undefined);
    assert.equal(f.find("Make your own role"), undefined);
    assert.ok(has(f, "Only the owner or an admin can add people."));
    await f.press("Jamil");
    assert.deepEqual(f.routes, [
      { pathname: "/vault/member/[accountId]", params: { accountId: PEER } },
    ]);
  }

  f = await open((g) => g.setSeat(ME, { role: "manager" }));
  assert.ok(f.find("Add someone"));
  assert.equal(f.find("Make your own role"), undefined);
  f = await open((g) => {
    g.setSeat(ME, { role: "manager" });
    g.sql.prepare("INSERT INTO app_meta VALUES (?, ?)").run(
      `vault_custom_role:v:${ME}`,
      JSON.stringify({ id: "r", name: "Shift lead", base_role: "manager", permissions: [] }),
    );
  });
  assert.equal(f.find("Add someone"), undefined, lines(f));
  assert.ok(has(f, "The owner has switched off managing people for you."));

  // Offline and signed out: the same people, and the button stays.
  for (const how of ["offline", "signed out"] as const) {
    f = await open((g) => {
      if (how === "offline") {
        g.state.online = false;
        g.state.fail.listVaults = new TypeError("offline");
      } else g.state.session = null;
    });
    assert.ok(has(f, "Jamil") && has(f, "Matin (You)"), how);
    assert.equal(f.find("Add someone")?.props.disabled, false);
    assert.deepEqual(messages(f), [], "no complaint about the internet");
    assert.equal(!!f.find("Make your own role"), how === "offline");
  }
  await f.pull();
  assert.equal(f.count("readInvites"), 1);

  f = await open((g) => {
    g.state.fail.readInvites = new Error("offline");
    g.state.fail.listVaults = new Error("offline");
  });
  await f.pull();
  assert.equal(messages(f).length, 1, "a pull that failed says so once");

  f = await open((g) => {
    g.state.vault = null;
  });
  assert.equal(f.backs, 1);
  assert.equal(messages(f).length, 1);

  f = await open((g) => {
    g.state.fail.readPeople = new Error("broken read");
  });
  assert.ok(has(f, "Couldn't open the member list."));
  f.state.fail = {};
  await f.press("Retry");
  assert.ok(has(f, "Jamil"));

  // A person whose access is taken away, while the message is still here.
  f = await open((g) => {
    g.state.online = false;
    g.setSeat(PEER, { revoked_at: 5 });
    g.event("vault_member_removed", PEER);
  });
  assert.ok(has(f, "Loses access when this phone is online."));
  f.sql.exec("UPDATE event_log SET server_acked_at = 1");
  await f.every(POLL);
  assert.equal(has(f, "Loses access when this phone is online."), false);

  // Signed out, the internet alone changes nothing.
  f = await open((g) => {
    g.state.session = null;
    g.mirror(FARID, "editor", { name: "Farid", revoked: 5 });
    g.event("vault_member_removed", FARID);
    g.event("vault_member_role_changed", PEER);
  });
  assert.ok(has(f, "Loses access when you sign in."), lines(f));
  assert.ok(has(f, "their phone gets this when you sign in"), lines(f));

  // The green dot, never on me.
  f = await open((g) => {
    for (const id of [ME, PEER])
      g.sql.prepare("INSERT INTO vault_device_registry VALUES ('v', ?, ?, NULL)").run(id, `d-${id}`);
  });
  await f.every(15_000);
  assert.equal(person(f, PEER)?.online, true);
  assert.equal(person(f, ME)?.online, false);

  const dari = membersFixture("list", { locale: "fa" });
  await dari.settle();
  assert.ok(dari.text().includes("۲"), dari.text().join("\n"));
  assert.ok(dari.find("افزودن یک نفر"));
}

async function choosingOwner() {
  let f = await open(undefined, { action: "transfer" });
  assert.ok(has(f, "Choose the new owner"));
  assert.equal(f.find("Add someone"), undefined);
  assert.equal(has(f, "Matin (You)"), false);
  await f.press("Jamil");
  assert.match(f.dialog()!.props.title.replace(/[\u2066-\u2069]/g, ""), /Jamil/);
  await f.answer(true);
  assert.equal(f.find("Jamil")!.props.disabled, true, "everything waits meanwhile");
  await f.after(300);
  assert.deepEqual(f.calls.transfer, [[{ vault: "v", to: PEER, from: ME, demote: "editor" }]]);
  assert.equal(f.backs, 1);
  assert.equal(f.queued.length, 1);

  f = await open((g) => g.removeFromMirror(PEER), { action: "transfer" });
  assert.ok(has(f, "Nobody else is in this kaata yet."));
  f = await open((g) => g.setSeat(ME, { role: "editor" }), { action: "transfer" });
  assert.ok(has(f, "In this kaata"), "somebody else gets the ordinary list");
}

const email = (f: MembersFixture) => person(f, PEER)?.email;
const reload = async (f: MembersFixture) => {
  for (const { ms } of [...f.timeouts.values()]) await f.after(ms);
};
async function emails() {
  let f = await open();
  assert.equal(email(f), "jamil@example.test");
  const reads = f.count("readPeople");
  f.ledger.emitLedgerApplied("other", "remote");
  await f.settle();
  assert.equal(f.timeouts.size, 0, "another kaata reads nothing here");
  f.ledger.emitLedgerApplied("v", "remote");
  await f.settle();
  assert.equal(email(f), "jamil@example.test", "an ordinary tally changes nobody's email");
  assert.equal(f.count("readAuthority"), 1);
  await reload(f);
  assert.ok(f.count("readPeople") > reads);
  assert.equal(email(f), "jamil@example.test");

  // Removed while an older read is still under way.
  const oldRead = (f.state.gates.readPeople = deferred());
  await f.every(POLL);
  f.setSeat(PEER, { revoked_at: 9 });
  f.ledger.emitLedgerApplied("v", "remote");
  await f.settle();
  assert.ok(!email(f), "the email goes before the list is read again");
  oldRead.resolve();
  await f.settle();
  assert.ok(!email(f), "an older read doesn't bring it back");
  await reload(f);
  assert.equal(person(f, PEER), undefined);

  f = await open();
  f.setSeat(ME, { accepted_at: null });
  f.ledger.emitLedgerApplied("v", "remote");
  await f.settle();
  assert.equal(email(f), null, "who isn't in the kaata sees no emails");
  assert.equal(person(f, PEER)?.name, "Jamil", "names don't jump");
  await reload(f);
  assert.equal(email(f), null);

  // An older check must not undo a newer one.
  f = await open();
  f.setSeat(ME, { accepted_at: null });
  const oldCheck = (f.state.gates.readAuthority = deferred());
  f.ledger.emitLedgerApplied("v", "remote");
  await f.settle();
  f.setSeat(ME, { accepted_at: 1 });
  f.ledger.emitLedgerApplied("v", "remote");
  await f.settle();
  oldCheck.resolve();
  await f.settle();
  assert.equal(email(f), "jamil@example.test");

  // Refused by the server is different from offline.
  f = await open();
  f.state.fail.listVaults = new TypeError("offline");
  await f.every(POLL);
  assert.equal(email(f), "jamil@example.test");
  f.state.fail.listVaults = new ApiError(403);
  await f.every(POLL);
  assert.equal(email(f), null);

  f = await open((g) => {
    g.state.server = [
      { account_id: ME, role: "owner", name: "Matin" },
      { account_id: PEER, role: "clerk", name: "Jamil", email: "x1@privaterelay.appleid.com" },
    ];
  });
  assert.ok(email(f) && !email(f)!.includes("privaterelay"), "an Apple relay address is nobody");
}

async function scope() {
  // Coming back keeps the list and reads behind it.
  let f = await open();
  await f.focus(false);
  f.state.focused = true;
  f.state.epoch++;
  f.draw();
  assert.ok(has(f, "Jamil"), "the list stays while it is read again");
  await f.settle();

  // Another account: nothing of the one before.
  f = await open((g) => g.mirror(OTHER_ACCOUNT, "viewer", { name: "Zaman" }));
  await f.signIn(OTHER_ACCOUNT);
  assert.ok(has(f, "Zaman (You)") || person(f, OTHER_ACCOUNT)?.self, lines(f));
  assert.equal(f.find("Add someone"), undefined, "their own role counts at once");

  // Another kaata: only its people.
  f = await open((g) => {
    g.mirror(ME, "owner", { vault: "w", name: "Matin" });
    g.mirror(FARID, "editor", { vault: "w", name: "Farid" });
  });
  f.state.vault = "w";
  await f.focus(false);
  await f.focus(true);
  assert.ok(has(f, "Farid") && !has(f, "Jamil"));

  f = await open();
  f.setSeat(ME, { accepted_at: null });
  const check = (f.state.gates.readAuthority = deferred());
  f.ledger.emitLedgerApplied("v", "remote");
  await f.settle();
  f.unmount();
  check.resolve();
  await f.settle();
  assert.equal(f.lateWrites, 0);
  assert.equal(f.appListeners.size, 0);
  assert.equal(f.timeouts.size, 0);
  assert.equal(f.intervals.size, 0);
}

export async function runMembersScreenSelftest() {
  await firstFrame();
  await lateArrivals();
  console.log("PASS members list: first frame, nothing pushed, sorted again on return");
  await returning();
  console.log("PASS giving access back: one question, one request, stale guards, checked again");
  await arriving();
  console.log("PASS people still arriving: no action, offline, one person once, revocation");
  await states();
  console.log("PASS members list states: alone, every role, offline, signed out, failures, Dari");
  await choosingOwner();
  console.log("PASS choosing the new owner");
  await emails();
  await scope();
  console.log("PASS members list: emails only for who may see them, accounts, kaatas, clean-up");
}

if (require.main === module)
  void runMembersScreenSelftest().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
