// One person of a kaata, run for real on a SQLite in memory: who may do what,
// and what happens after each tap (members-fixture.ts).
import assert from "node:assert/strict";
import type { VaultRole } from "../events";
import type { CustomVaultRole } from "../vault-custom-role-policy";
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

const has = (f: MembersFixture, words: string) => f.text().join("\n").includes(words);
const off = (f: MembersFixture, label: string) => f.find(label)?.props.disabled === true;
/** A row by its name, also one that has nothing to press. */
const row = (f: MembersFixture, label: string) =>
  f
    .nodes()
    .some((node) =>
      String(node.props.accessibilityLabel ?? node.props.label ?? "").startsWith(label),
    );
const messages = (f: MembersFixture) => f.toasts.map((toast) => toast.message.replace(/[\u2066-\u2069]/g, ""));
const refused = (code: string, status = 403) => new ApiError(status, code);

async function open(
  prepare?: (f: MembersFixture) => void,
  id = PEER,
  options: { locale?: "en" | "fa" | "ps" } = {},
) {
  const f = membersFixture("person", { params: { accountId: id }, ...options });
  prepare?.(f);
  if (f.state.vault) void f.store.warmMembers(f.state.vault);
  for (let tick = 0; tick < 200; tick++) await Promise.resolve();
  await f.settle();
  return f;
}
const as = (role: VaultRole, person: VaultRole) => (f: MembersFixture) => {
  f.setSeat(ME, { role });
  f.setSeat(PEER, { role: person });
};
const restrict = (f: MembersFixture) =>
  f.sql.prepare("INSERT INTO app_meta VALUES (?, ?)").run(
    `vault_custom_role:v:${ME}`,
    JSON.stringify({ id: "r", name: "Shift lead", base_role: "manager", permissions: [] }),
  );

async function whoSeesWhat() {
  const roles: VaultRole[] = ["owner", "manager", "editor", "clerk", "viewer"];
  for (const mine of [...roles, "restricted"] as const)
    for (const theirs of roles) {
      const actor = mine === "restricted" ? "manager" : mine;
      const f = await open((g) => {
        as(actor, theirs)(g);
        // Somebody else owns it, so that a second owner is a second owner.
        if (actor !== "owner" && theirs !== "owner")
          g.mirror(uuid("e"), "owner", { name: "Boss" });
        if (mine === "restricted") restrict(g);
      });
      const at = `${mine} looking at ${theirs}`;
      const mayChange =
        mine === "owner" || (mine === "manager" && theirs !== "owner" && theirs !== "manager");
      assert.equal(!!f.find("Change"), mayChange, `${at}: role`);
      assert.equal(!!f.find("Take away access"), mayChange, `${at}: take away`);
      assert.ok(f.find("View profile"), `${at}: the profile can always be opened`);
      assert.equal(row(f, "Daybook"), mine === "owner" && theirs !== "owner", `${at}: daybook`);
      assert.equal(row(f, "Inventory"), mine === "owner" && theirs !== "owner", at);
      assert.equal(row(f, "Tallies and totals"), mine === "owner" && theirs !== "owner", at);
      const credit =
        (mine === "owner" || mine === "manager") && (theirs === "editor" || theirs === "clerk");
      assert.equal(row(f, "Going over a credit limit"), credit, `${at}: credit`);
      if (!mayChange) {
        const why =
          mine === "restricted"
            ? "The owner has switched off managing people for you."
            : mine === "manager"
              ? theirs === "manager"
                ? "Only the owner can change an admin."
                : "Only the owner can"
              : "Only the owner or an admin";
        assert.ok(has(f, why), `${at} says why:\n${f.text().join("\n")}`);
      }
      if (mine === "manager" && credit) assert.ok(has(f, "Only the owner chooses what people see."), at);
    }

  // The only owner: seen by an admin, and by themselves.
  let f = await open((g) => {
    g.setSeat(ME, { role: "manager" });
    g.setSeat(PEER, { role: "owner" });
  });
  assert.equal(f.find("Take away access"), undefined);

  f = await open((g) => {
    g.mirror("local:helper", "clerk", { name: "Omid" });
  }, "local:helper");
  assert.ok(has(f, "no Kaata account"), f.text().join("\n"));
  assert.equal(f.find("View profile"), undefined, "nobody to open without an account");
  assert.ok(f.find("Take away access"));
  assert.ok(off(f, "Daybook") && off(f, "Inventory") && off(f, "Tallies and totals"));
  assert.equal(off(f, "Going over a credit limit"), false);

  // Said yes on the server, not here yet: shown, nothing to press.
  const nadia = uuid("c");
  f = await open((g) => {
    g.state.server = [
      { account_id: ME, role: "owner", name: "Matin" },
      { account_id: nadia, role: "clerk", name: "Nadia" },
    ];
  }, nadia);
  assert.ok(has(f, "Nadia") && has(f, "Still arriving"));
  assert.equal(f.find("Take away access"), undefined);
  assert.equal(f.find("Change"), undefined);

  f = await open(undefined, uuid("d"));
  assert.ok(has(f, "This person is not in this kaata."));
  await f.press("Back");
  assert.equal(f.backs, 1);
}

async function profile() {
  let f = await open((g) => {
    g.state.server = [
      { account_id: ME, role: "owner", name: "Matin" },
      {
        account_id: PEER,
        role: "clerk",
        name: "Jamil",
        email: "jamil@shop.test",
        is_gold: true,
        picture_url: "https://pictures.test/j",
      },
    ];
  });
  assert.ok(has(f, "jamil@shop.test"));
  const avatar = f.nodes().find((node) => node.type === "PublicPersonAvatar");
  assert.match(JSON.stringify(avatar?.props), /pictures\.test/);
  await f.press("View profile");
  assert.deepEqual(f.routes, [
    { pathname: "/people/[accountId]", params: { accountId: PEER } },
  ]);
  // No public name, no picture, no email: the page and the way in are the same.
  f = await open((g) => {
    g.state.server = [
      { account_id: ME, role: "owner", name: "Matin" },
      { account_id: PEER, role: "clerk" },
    ];
  });
  assert.ok(has(f, "Name unavailable"), f.text().join("\n"));
  assert.ok(f.find("View profile") && f.find("Take away access"));

  // Myself: what I may do, and one way out.
  f = await open(undefined, ME);
  assert.ok(has(f, "Matin"));
  assert.equal(f.find("Take away access"), undefined);
  f = await open((g) => {
    g.setSeat(ME, { role: "clerk" });
    g.setSeat(PEER, { role: "owner" });
  }, ME);
  assert.ok(has(f, "Your access") && has(f, "You can\n") && has(f, "You can't\n"));
  await f.press("Leave this kaata");
  assert.ok(f.dialog());
  await f.answer(true);
  assert.deepEqual(f.calls.leave, [["v", ME]]);
  assert.equal(f.state.vault, "another", "the next kaata opens");
}

const roleNow = (f: MembersFixture) =>
  f.store.peekMembers()?.people.find((person) => person.id === PEER)?.role;
async function roles() {
  let f = await open((g) => {
    g.state.delivers = false;
  });
  await f.press("Change");
  const choices = f.nodes().filter((node) => node.props.accessibilityRole === "radio");
  assert.deepEqual(
    choices.map((node) => node.props.accessibilityLabel),
    ["Viewer", "Clerk", "Editor", "Admin"],
  );
  // Two taps in one frame are one change.
  const editor = f.find("Editor")!.props.onPress;
  editor();
  editor();
  await f.settle();
  assert.deepEqual(f.calls.signRole, [[{ targetVaultId: "v", accountId: PEER, role: "editor" }]]);
  assert.equal(roleNow(f), "editor");
  assert.equal(f.nodes().some((node) => node.props.accessibilityRole === "radio"), false);
  assert.match(messages(f)[0], /Editor/);
  f.toasts[0].action!.run();
  await f.settle();
  assert.equal(roleNow(f), "clerk", "Undo sends the old role");
  assert.equal(f.count("signRole"), 2);

  // Admin asks first, everything else doesn't.
  f = await open();
  await f.press("Change");
  await f.press("Admin");
  assert.ok(f.dialog());
  await f.answer(false);
  assert.equal(f.count("signRole"), 0);
  await f.press("Admin");
  await f.answer(true);
  assert.equal(roleNow(f), "manager");

  // Offline an owner signs it; the page says that it hasn't arrived.
  f = await open((g) => {
    g.state.online = false;
    g.state.fail.listVaults = new TypeError("offline");
  });
  await f.press("Change");
  await f.press("Viewer");
  assert.equal(roleNow(f), "viewer");
  assert.ok(has(f, "gets this when you are online"), f.text().join("\n"));

  // The own role ends with the old role, also when that hasn't arrived yet.
  const cashier: CustomVaultRole = {
    id: "cashier",
    name: "Cashier",
    base_role: "clerk",
    permissions: ["entry.create"],
  };
  f = await open((g) => {
    g.state.ownRoles = [cashier];
    g.state.assigned = { [PEER]: "cashier" };
  });
  assert.ok(has(f, "Cashier"));
  f.state.delivers = false;
  for (const role of ["Editor", "Clerk"]) {
    await f.press("Change");
    await f.press(role);
  }
  assert.equal(roleNow(f), "clerk");
  assert.equal(has(f, "Cashier"), false, f.text().join("\n"));

  // The server says no afterwards: the old role is back, and the owner hears it.
  f = await open((g) => {
    g.state.rejects = true;
  });
  await f.press("Change");
  await f.press("Editor");
  assert.equal(roleNow(f), "clerk", "never shown as saved when it isn't");
  assert.equal(messages(f).at(-1), "Not saved for Jamil: Role");

  // An admin asks the server first, and never makes admins.
  f = await open((g) => {
    as("manager", "clerk")(g);
    g.mirror(uuid("e"), "owner", { name: "Boss" });
  });
  await f.press("Change");
  const admin = f.nodes().find((node) => node.props.accessibilityLabel === "Admin");
  assert.deepEqual([admin?.props.disabled, admin?.props.onPress], [true, undefined]);
  assert.ok(has(f, "Only the owner can choose an admin."));
  f.state.fail.serverRole = refused("owner_only");
  await f.press("Editor");
  assert.equal(roleNow(f), "clerk", "refused: the role stays");
  assert.equal(f.count("signRole"), 0);
  f.state.fail = {};
  await f.press("Change");
  await f.press("Editor");
  assert.equal(roleNow(f), "editor");
  assert.deepEqual(f.calls.serverRole.at(-1), ["v", PEER, "editor"]);

  // Lowering another owner asks once and has no quick way back.
  f = await open((g) => g.setSeat(PEER, { role: "owner" }));
  await f.press("Change");
  await f.press("Editor");
  assert.equal(f.dialog()!.props.destructive, true);
  await f.answer(true);
  assert.equal(roleNow(f), "editor");
  assert.equal(f.toasts.at(-1)?.action, undefined);
}

async function access() {
  let f = await open();
  // The switch moves at once, and one tap is one write.
  const gate = (f.state.gates.saveDaybook = deferred());
  const daybook = f.find("Daybook")!.props;
  daybook.onPress();
  daybook.onPress();
  await f.settle();
  assert.equal(f.find("Daybook")!.props.accessibilityState.checked, true);
  assert.ok(has(f, "Saving…"));
  gate.resolve();
  await f.settle();
  assert.deepEqual(
    f.calls.saveDaybook.map((call) => call.slice(0, 3)),
    [["v", PEER, true]],
  );
  assert.ok(has(f, "Saved"));
  await f.after(2_000);
  assert.equal(has(f, "Saved"), false);

  // Refused: it goes back and says so in its own place.
  f.state.fail.saveDaybook = new TypeError("offline");
  await f.press("Daybook");
  assert.equal(f.find("Daybook")!.props.accessibilityState.checked, true);
  assert.ok(has(f, "Not saved"), f.text().join("\n"));

  // The same value that another phone has saved writes nothing.
  f = await open();
  f.state.access[PEER] = { daybook: true };
  await f.press("Daybook");
  assert.equal(f.count("saveDaybook"), 0);
  assert.equal(f.find("Daybook")!.props.accessibilityState.checked, true);

  // Inventory: a clerk can't get "manage"; an editor can.
  for (const [role, labels] of [
    ["clerk", 3],
    ["editor", 4],
  ] as const) {
    f = await open((g) => g.setSeat(PEER, { role }));
    assert.ok(has(f, "Not chosen yet"));
    await f.press("Inventory");
    const choices = f.nodes().filter((node) => node.props.accessibilityRole === "radio");
    assert.equal(choices.length, labels, role);
    choices[labels - 1].props.onPress();
    await f.settle();
    assert.equal(f.calls.saveInventory[0][2], role === "clerk" ? "use" : "manage");
  }
  // Without the Daybook nobody can sell, whatever Inventory allows.
  for (const [daybook, inventory, said] of [
    [false, "use", true],
    [false, "manage", true],
    [true, "manage", false],
    [false, "view", false],
  ] as const) {
    f = await open((g) => {
      g.setSeat(PEER, { role: "editor" });
      g.state.access[PEER] = { daybook, inventory };
    });
    assert.equal(has(f, "To sell, they also need the Daybook."), said, `${daybook} ${inventory}`);
  }

  // Left while it saves: the owner still hears that it wasn't.
  f = await open();
  const wait = (f.state.gates.saveDaybook = deferred());
  f.state.fail.saveDaybook = new TypeError("offline");
  await f.press("Daybook");
  await f.focus(false);
  wait.resolve();
  await f.settle();
  assert.match(messages(f).join(), /Jamil/);
  // After another account signs in, nothing at all is said.
  f = await open();
  const late = (f.state.gates.saveDaybook = deferred());
  f.state.fail.saveDaybook = new TypeError("offline");
  await f.press("Daybook");
  await f.signIn(OTHER_ACCOUNT);
  late.resolve();
  await f.settle();
  assert.deepEqual(messages(f), []);
  assert.equal(f.backs > 0, true, "and the page about the other kaata closes");

  // Credit: read again before it is written; somebody without a server seat.
  f = await open((g) => as("manager", "clerk")(g));
  await f.press("Going over a credit limit");
  const reads = f.count("readCredit");
  await f.press("Never");
  assert.ok(f.count("readCredit") > reads);
  assert.deepEqual(f.calls.saveCredit[0].slice(0, 3), ["v", PEER, "enforce"]);
  assert.ok(has(f, "Never"));
  f = await open();
  f.state.fail.saveCredit = { reason: "member_cloud_enrollment_required" };
  await f.press("Going over a credit limit");
  await f.press("Never");
  assert.ok(has(f, "sign in"), f.text().join("\n"));

  // Offline and signed out: everything readable, nothing to press, one reason.
  f = await open((g) => {
    g.state.access[PEER] = { daybook: true, inventory: "view" };
  });
  f.state.online = false;
  f.state.fail.listVaults = new TypeError("offline");
  await f.redraw();
  assert.ok(off(f, "Daybook") && off(f, "Inventory") && off(f, "Tallies"));
  assert.ok(has(f, "You're offline."), f.text().join("\n"));
  assert.equal(f.find("Daybook")!.props.accessibilityState.checked, true);
  assert.ok(f.find("Change") && f.find("Take away access"), "an owner's signature works offline");
  f = await open((g) => {
    g.state.session = null;
  });
  assert.ok(f.find("Sign in"), f.text().join("\n"));
  assert.ok(off(f, "Daybook"));
  assert.ok(f.find("Take away access"));
}

async function hiding() {
  let f = await open();
  await f.press("Tallies and totals");
  await f.press("Other people's tallies");
  assert.ok(f.dialog(), "the first thing that is hidden asks once");
  await f.answer(true);
  assert.equal(f.count("saveOwnRole"), 1);
  const made = f.state.ownRoles[0];
  assert.deepEqual(made.visibility, {
    own_entries_only: true,
    hide_totals: true,
    hide_members: false,
  });
  assert.equal(made.base_role, "clerk");
  assert.equal(f.state.assigned[PEER], made.id);
  assert.ok(has(f, "Sees only their own tallies"), f.text().join("\n"));
  assert.ok(off(f, "Daybook") && off(f, "Inventory"), "closed for whom something is hidden");
  // Showing them again never brings back the totals by itself.
  await f.press("Other people's tallies");
  assert.equal(f.dialog(), undefined);
  assert.deepEqual(f.state.ownRoles.at(-1)!.visibility, {
    own_entries_only: false,
    hide_totals: true,
    hide_members: false,
  });
  await f.press("Balances and totals");
  assert.equal(f.state.assigned[PEER], undefined, "nothing hidden: their ordinary role again");
  const roleCount = f.state.ownRoles.length;
  // The same wish uses the same role. None is ever edited.
  await f.press("Balances and totals");
  await f.answer(true);
  assert.equal(f.state.ownRoles.length, roleCount);
  assert.equal(f.calls.saveOwnRole.every((call) => call[2] === undefined), true);

  // If the last step fails, nothing has changed.
  f = await open();
  f.state.fail.assign = new TypeError("offline");
  await f.press("Tallies and totals");
  await f.press("Balances and totals");
  await f.answer(true);
  assert.deepEqual(f.state.assigned, {});
  assert.ok(has(f, "Not saved"));
  assert.ok(has(f, "Sees everything"));

  // A role made by hand is opened there, not changed here.
  const cashier: CustomVaultRole = {
    id: "cashier",
    name: "Cashier",
    base_role: "clerk",
    permissions: ["entry.create"],
    visibility: { own_entries_only: true, hide_totals: true, hide_members: true },
  };
  f = await open((g) => {
    g.state.ownRoles = [cashier];
    g.state.assigned = { [PEER]: "cashier" };
  });
  assert.ok(has(f, "Cashier"));
  await f.press("Tallies and totals");
  await f.press("Edit role");
  assert.deepEqual(f.routes, [
    { pathname: "/vault/custom-roles", params: { vaultId: "v", roleId: "cashier" } },
  ]);
  // The ordinary role again, from the role choices.
  await f.press("Change");
  await f.press("Clerk");
  assert.equal(f.state.assigned[PEER], undefined);
  await f.press("Change");
  await f.press("Cashier");
  assert.equal(f.state.assigned[PEER], "cashier");
}

async function takingAway() {
  let f = await open();
  await f.press("Take away access");
  assert.match(f.dialog()!.props.title, /Jamil/);
  assert.equal(f.dialog()!.props.destructive, true);
  await f.answer(false);
  assert.equal(f.count("signRemoved"), 0);
  await f.press("Take away access");
  const yes = f.dialog()!.props.onConfirm;
  yes();
  yes();
  await f.settle();
  assert.equal(f.count("signRemoved"), 1);
  assert.equal(f.backs, 1);
  assert.match(f.queued[0], /Jamil/);
  assert.equal(f.dialog(), undefined, "one question, never a second");
  assert.ok(has(f, "Jamil"), "the page keeps them while it closes");

  f = await open((g) => {
    g.state.online = false;
    g.state.fail.listVaults = new TypeError("offline");
  });
  await f.press("Take away access");
  await f.answer(true);
  assert.match(f.queued[0], /Saved on this phone/);

  f = await open((g) => {
    g.state.session = null;
  });
  await f.press("Take away access");
  await f.answer(true);
  assert.match(f.queued[0], /when you sign in/);

  // Refused: they are still in, on this page too.
  f = await open((g) => {
    g.state.rejects = true;
  });
  await f.press("Take away access");
  await f.answer(true);
  assert.equal(f.backs, 0);
  assert.equal(roleNow(f), "clerk");
  assert.match(messages(f)[0], /may still have access/);
  assert.equal(off(f, "Take away access"), false, "and it can be tried again");

  // A second owner on the way out is not suddenly the last one.
  f = await open((g) => g.setSeat(PEER, { role: "owner" }));
  f.state.gates.sync = deferred();
  await f.press("Take away access");
  await f.answer(true);
  await f.redraw();
  assert.equal(has(f, "Every kaata needs an owner."), false, f.text().join("\n"));
  assert.equal(off(f, "Take away access"), true);

  // The phone waits a moment for the server, never for ever.
  f = await open();
  f.state.gates.sync = deferred();
  await f.press("Take away access");
  await f.answer(true);
  assert.equal(f.backs, 0);
  await f.after(2_500);
  assert.equal(f.backs, 1);
  assert.match(f.queued[0], /Saved on this phone/);

  f = await open((g) => {
    as("manager", "editor")(g);
    g.mirror(uuid("e"), "owner", { name: "Boss" });
  });
  f.state.fail.revoke = refused("owner_only");
  await f.press("Take away access");
  await f.answer(true);
  assert.equal(f.backs, 0);
  assert.equal(roleNow(f), "editor", "refused by the server: still in");
  assert.equal(messages(f).length, 1);
  f.state.fail = {};
  await f.press("Take away access");
  await f.answer(true);
  assert.equal(f.backs, 1);
  assert.equal(f.count("signRemoved"), 0, "an admin has nothing to sign");

  // Removed by somebody else while this page is open.
  f = await open();
  f.setSeat(PEER, { revoked_at: 9 });
  f.ledger.emitLedgerApplied("v", "remote");
  await f.settle();
  for (const { ms } of [...f.timeouts.values()]) await f.after(ms);
  assert.equal(f.find("Take away access"), undefined);
  assert.ok(has(f, "Jamil"), "the page says who is gone");
}

const farid = uuid("c");
const invitation = (more: Record<string, unknown> = {}) => ({
  invite_id: uuid("9"),
  kind: "account",
  account_id: farid,
  name: "Farid",
  role: "editor",
  expires_at: new Date(Date.now() + 86_400_000).toISOString(),
  can_withdraw: true,
  ...more,
});
async function invited() {
  const invite = (more?: Record<string, unknown>) => (f: MembersFixture) => {
    f.state.sent = [invitation(more)];
  };
  let f = await open(invite(), farid);
  assert.ok(has(f, "Farid") && f.find("View profile"));
  await f.press("Take back invitation");
  assert.match(f.dialog()!.props.title, /Farid/);
  await f.answer(false);
  assert.equal(f.count("withdraw"), 0);
  await f.press("Take back invitation");
  await f.answer(true);
  assert.deepEqual(f.calls.withdraw, [["v", uuid("9")]]);
  assert.equal(f.backs, 1);
  assert.deepEqual(f.queued, ["Invitation taken back"]);
  assert.ok(has(f, "Farid"), "nothing blinks while the page closes");
  assert.deepEqual(f.store.peekMembers()?.invited, []);

  f = await open(invite(), farid);
  const change = f.find("Change")!.props.onPress;
  change();
  change();
  assert.deepEqual(f.routes, [
    { pathname: "/vault/invite", params: { profileAccountId: farid, from: "member" } },
  ]);

  for (const [status, code, words] of [
    [404, "", "This isn't possible yet."],
    [409, "invite_already_accepted", "has already said yes"],
    [403, "owner_only", "Only the owner can take back this invitation."],
    [500, "", "The invitation wasn't taken back."],
  ] as const) {
    f = await open(invite(), farid);
    f.state.fail.withdraw = new ApiError(status, code);
    await f.press("Take back invitation");
    await f.answer(true);
    assert.ok(has(f, words), `${code}: ${f.text().join("\n")}`);
    assert.equal(f.backs, 0);
    assert.ok(f.find("Take back invitation"), "the invitation stays on the page");
  }
  f = await open(invite(), farid);
  f.state.fail.withdraw = new ApiError(404, "invite_ended");
  await f.press("Take back invitation");
  await f.answer(true);
  assert.equal(f.backs, 1);
  assert.deepEqual(f.queued, ["This invitation is no longer open."]);

  // One the server says I can't end, and one for people who may not add anybody.
  f = await open(invite({ can_withdraw: false }), farid);
  assert.equal(f.find("Take back invitation"), undefined);
  assert.ok(has(f, "Only the owner can take back this invitation."));
  f = await open((g) => {
    invite()(g);
    g.setSeat(ME, { role: "editor" });
  }, farid);
  assert.equal(has(f, "Farid"), false);

  f = await open(invite({ kind: "link", invite_id: "link_9" }), "link_9");
  await f.press("Switch off this link");
  await f.answer(true);
  assert.deepEqual(f.queued, ["The link is switched off"]);
}

async function ownership() {
  const ask = async (f: MembersFixture) => {
    await f.press("Change");
    await f.press("Make Jamil the owner");
    assert.ok(f.dialog());
    return f.dialog()!.props.onConfirm as () => void;
  };
  let f = await open();
  let yes = await ask(f);
  yes();
  yes();
  assert.equal([...f.timeouts.values()].some(({ ms }) => ms === 300), false);
  await f.settle();
  assert.equal(f.count("transfer"), 0, "the question is gone before anything starts");
  assert.equal(off(f, "Change"), true);
  assert.equal(off(f, "Take away access"), true);
  assert.ok(has(f, "Saving…"), "and it can be seen that something happens");
  const reads = f.count("readPeople");
  await f.after(300);
  assert.deepEqual(f.calls.transfer, [[{ vault: "v", to: PEER, from: ME, demote: "editor" }]]);
  assert.equal(f.backs, 1);
  assert.equal(f.queued.length, 1);
  assert.deepEqual(messages(f), []);
  assert.equal(f.count("readPeople"), reads, "a finished transfer waits for no other read");

  f = await open((g) => {
    g.state.session = null;
  });
  (await ask(f))();
  await f.settle();
  await f.after(300);
  assert.equal(f.count("transfer"), 1, "signed out: the account this phone knows");
  assert.equal(f.backs, 1);

  for (const phase of ["before", "during"] as const)
    for (const stale of ["account", "kaata", "session", "focus"] as const)
      for (const throws of [false, true]) {
        f = await open();
        const gate = phase === "during" ? (f.state.gates.transfer = deferred()) : null;
        if (throws) f.state.fail.transfer = new Error("no answer");
        (await ask(f))();
        await f.settle();
        if (gate) await f.after(300);
        if (stale === "account") await f.signIn(OTHER_ACCOUNT);
        if (stale === "kaata") f.state.vault = "other";
        if (stale === "session") f.state.binding++;
        if (stale === "focus") {
          await f.focus(false);
          await f.focus(true);
        }
        if (gate) gate.resolve();
        else await f.after(300);
        await f.settle();
        const at = `${stale} ${phase}`;
        assert.equal(f.count("transfer"), phase === "before" ? 0 : 1, at);
        const backsOwn = stale === "account" ? f.backs : 0;
        assert.equal(f.backs, backsOwn, at);
        assert.deepEqual(messages(f), [], at);
        assert.deepEqual(f.queued, [], at);
      }

  for (const [kind, words] of [
    ["not_member", "Jamil"],
    ["sync_required", ""],
    ["other", ""],
  ] as const) {
    f = await open();
    f.transfer.result = { ok: false, error: { kind } };
    yes = await ask(f);
    yes();
    await f.settle();
    await f.after(300);
    assert.equal(messages(f).length, 1, kind);
    assert.ok(messages(f)[0].includes(words));
    assert.equal(f.backs, 0);
    assert.equal(off(f, "Change"), false, "and everything can be used again");
  }

  f = await open();
  const gate = (f.state.gates.transfer = deferred());
  (await ask(f))();
  await f.settle();
  await f.after(300);
  f.unmount();
  gate.resolve();
  await f.settle();
  assert.equal(f.lateWrites, 0);
  assert.equal(f.backs, 0);
}

async function ownRolePage() {
  const cashier: CustomVaultRole = {
    id: "cashier",
    name: "Cashier",
    base_role: "clerk",
    permissions: ["entry.create", "person.add"],
  };
  const page = async (params: Record<string, string>) => {
    const f = membersFixture("roles", { params: { vaultId: "v", ...params } });
    f.state.ownRoles = [cashier];
    f.state.assigned = { [PEER]: "cashier" };
    await f.settle();
    return f;
  };
  const back = (f: MembersFixture) =>
    f.nodes().find((node) => node.type === "ScreenHeader")!.props.onBack();
  const field = (f: MembersFixture) => f.nodes().find((node) => node.type === "TextInput");
  // From the list: every role. Giving one is on the person's page now.
  let f = await page({});
  assert.ok(row(f, "Cashier"));
  assert.equal(row(f, "Jamil"), false);
  await f.press("Cashier");
  assert.equal(field(f)?.props.value, "Cashier");
  assert.equal(off(f, "Delete role"), true, "somebody has it");
  back(f);
  await f.settle();
  assert.equal(f.backs, 0, "back to the roles");
  assert.ok(row(f, "Cashier"));
  // From a person: that one role, or a new one made from theirs, and back.
  f = await page({ roleId: "cashier" });
  assert.equal(field(f)?.props.value, "Cashier");
  back(f);
  assert.equal(f.backs, 1);
  f = await page({ baseRole: "viewer" });
  field(f)!.props.onChangeText("Accountant");
  await f.settle();
  await f.press("Save");
  assert.equal(f.calls.saveOwnRole[0][1].base_role, "viewer");
  assert.equal(f.calls.saveOwnRole[0][1].name, "Accountant");
  assert.equal(f.backs, 1);
  assert.equal(f.queued.length, 1);
}

async function leavingLimited() {
  const page = async (disabled = false) => {
    const f = membersFixture("leaveLimited", { props: { vaultId: "v", disabled, isRTL: false } });
    await f.settle();
    return f;
  };
  let f = await page();
  await f.press("Leave this kaata");
  await f.answer(false);
  assert.equal(f.count("leaveServer"), 0);
  await f.press("Leave this kaata");
  const yes = f.dialog()!.props.onConfirm;
  yes();
  yes();
  await f.settle();
  assert.deepEqual(
    f.calls.leaveServer.map(([vault, session]) => [vault, session.accountId]),
    [["v", ME]],
  );
  assert.deepEqual(f.routes, ["/"]);
  assert.equal(f.queued.length, 1);
  f = await page();
  f.state.fail.leaveServer = new TypeError("offline");
  await f.press("Leave this kaata");
  await f.answer(true);
  assert.deepEqual(f.routes, []);
  assert.equal(messages(f).length, 1);
  assert.equal(off(f, "Leave this kaata"), false, "and it can be tried again");
  f.state.online = false;
  await f.redraw();
  assert.ok(off(f, "Leave this kaata") && has(f, "Connect to the internet to leave."));
  assert.equal(off(await page(true), "Leave this kaata"), true, "while something is saved");
}

async function frames() {
  const f = membersFixture("person", { params: { accountId: PEER } });
  await f.store.warmMembers("v");
  f.draw();
  const first = f.text();
  assert.ok(first.includes("Jamil") && first.includes("Clerk"), first.join("\n"));
  assert.ok(f.find("Take away access"), "everything is there on the first frame");
  await f.settle();
  assert.deepEqual(f.text(), first, "and nothing moves after it");
  f.unmount();
  assert.equal(f.timeouts.size + f.intervals.size + f.appListeners.size, 0);

  for (const locale of ["fa", "ps"] as const) {
    const page = await open(undefined, PEER, { locale });
    const latin = page
      .text()
      .filter((line) => /[A-Za-z]{3}/.test(line) && !/Jamil|jamil@/.test(line));
    assert.deepEqual(latin, [], `${locale}: nothing is left in English`);
  }
}

async function main() {
  await frames();
  console.log("PASS a person's page: first frame, nothing moves, Dari and Pashto");
  await whoSeesWhat();
  console.log("PASS who sees which action, for every role, and why not");
  await profile();
  console.log("PASS profile: with and without a public one, and my own page");
  await roles();
  console.log("PASS role: one change, Undo, admin asks, refused, offline");
  await access();
  console.log("PASS access rows: at once, goes back, one write, offline, signed out, left");
  await hiding();
  console.log("PASS tallies and totals: own roles made, found again, never edited");
  await takingAway();
  console.log("PASS taking access away: one question, delivered or not, refused");
  await invited();
  console.log("PASS invited: taken back, ended, accepted, refused, older server, link");
  await ownRolePage();
  await leavingLimited();
  console.log("PASS own roles from a person's page, and leaving for a limited member");
  await ownership();
  console.log("PASS ownership: once, after the question, stale guards, refusals");
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
