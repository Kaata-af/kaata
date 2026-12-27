// Leaving a kaata while changes on this phone aren't sent yet. The question,
// lib/vault-router.ts and lib/vault-leave-drain.ts are real, on a SQLite in
// memory. Only the phone, the session, the sender and the server are played.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { compileUI, deferred, jsx, nodes, uiHooks } from "./ui-fixture";

const ME = "account-me";
const OTHER = "account-other";
const quiet = { console: { ...console, warn() {} }, __DEV__: false };
const i18n = compileUI("../i18n", {
  "expo-localization": { getLocales: () => [{ languageCode: "en" }] },
  "./db": { getAppMeta: async () => null, setAppMeta: async () => {} },
}) as typeof import("../i18n");
const isolate = { bidiIsolate: (text: string) => `\u2068${text}\u2069` };
const words = compileUI("../leave-copy", {
  "./direction": isolate,
  "./i18n": i18n,
}) as typeof import("../leave-copy");
const members = compileUI("../members-copy", { "./direction": isolate, "./i18n": i18n });

type Options = { limited?: boolean; anchored?: boolean; role?: "owner" | "editor" };

function phone(options: Options = {}) {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`
    CREATE TABLE vaults (id TEXT PRIMARY KEY, vault_trust_anchor_pubkey TEXT);
    CREATE TABLE vault_members_mirror (vault_id TEXT, account_id TEXT, role TEXT, revoked_at INTEGER);
    CREATE TABLE event_log (event_id TEXT PRIMARY KEY, vault_id TEXT, target_id TEXT, event_type TEXT,
      actor_account_id TEXT, server_acked_at INTEGER, rejected_at INTEGER, tombstone_reason TEXT);
    CREATE TABLE tab_outbox (vault_id TEXT, tab_id TEXT, op TEXT, payload TEXT);
    CREATE TABLE book_transactions (vault_id TEXT, account_id TEXT, pending TEXT, sending TEXT);
    CREATE TABLE book_cashbook (vault_id TEXT, account_id TEXT, pending TEXT, sending TEXT);
    CREATE TABLE book_inventory (vault_id TEXT, account_id TEXT, pending TEXT, sending TEXT);`);
  if (!options.limited)
    for (const id of ["A", "B"])
      sql.prepare("INSERT INTO vaults VALUES (?, ?)").run(id, options.anchored ? "key" : null);
  sql
    .prepare("INSERT INTO vault_members_mirror VALUES ('A', ?, ?, NULL)")
    .run(ME, options.role ?? "editor");
  if (options.role !== "owner")
    sql.prepare("INSERT INTO vault_members_mirror VALUES ('A', ?, 'owner', NULL)").run(OTHER);

  const state = {
    /** The kaata on the page, and the one that is open. */
    page: "A",
    open: options.limited ? null : ("A" as string | null),
    session: ME as string | null,
    binding: 1,
    online: true,
    /** Whether what is sent arrives. */
    arrives: false,
    gate: null as ReturnType<typeof deferred<void>> | null,
    busy: [] as boolean[],
    /** Happens once, while the app looks up who I am. */
    meanwhile: null as (() => void) | null,
  };
  const meanwhile = () => {
    const happens = state.meanwhile;
    state.meanwhile = null;
    happens?.();
  };
  const calls: string[] = [];
  const said: string[] = [];
  const queued: string[] = [];
  const routes: string[] = [];
  const bounds: { ms: number; end: () => void }[] = [];
  let id = 0;
  const write = (count: number, vault = "A") => {
    while (count--)
      sql
        .prepare("INSERT INTO event_log VALUES (?, ?, ?, 'entry_created', ?, NULL, NULL, NULL)")
        .run(`event-${++id}`, vault, `tally-${id}`, ME);
  };
  const db = {
    getFirstAsync: async (statement: string, ...args: any[]) =>
      sql.prepare(statement).get(...args) ?? null,
    getAllAsync: async (statement: string, ...args: any[]) => sql.prepare(statement).all(...args),
  };
  const session = () => ({
    accountId: state.session,
    jwt: state.session && `token-${state.binding}`,
    bindingVersion: state.binding,
  });
  const auth = {
    captureCurrentSession: async () => {
      meanwhile();
      return session();
    },
    applyForUnchangedLocalSession: async (before: any, work: () => Promise<unknown>) => {
      if (before.bindingVersion !== state.binding) throw new Error("session_changed");
      return work();
    },
  };
  const dbTx = {
    getDb: async () => db,
    getActiveVaultIdSyncMaybe: () => state.open,
    getSessionAccountIdSync: () => state.session,
    setActiveVaultId: async (vault: string) => void (state.open = vault),
    clearActiveVaultId: async () => void (state.open = null),
  };
  const server = {
    ApiError: class extends Error {},
    leaveVault: async (vault: string, from: ReturnType<typeof session>) => {
      if (from.bindingVersion !== state.binding || !from.jwt) throw new Error("session_changed");
      if (!state.online) throw new TypeError("offline");
      calls.push(`left ${vault}`);
    },
    listVaults: async () => [],
  };
  const effective = {
    resolveAccountIdCandidates: async (account: string | null) => {
      meanwhile();
      return account ? [account] : [];
    },
  };
  const drain = compileUI(
    "../vault-leave-drain",
    {
      "./db-tx": dbTx,
      "./deletion-undo": { finalizeDeletionUndoForVault: async () => {} },
      "./transaction-sync": { syncTransactions: async (vault: string) => calls.push(`books ${vault}`) },
      "./sync/push": {
        pushEvents: async (vault: string) => {
          calls.push(`send ${vault}`);
          await state.gate?.promise;
          if (state.arrives && state.online && state.session && !options.limited)
            sql.prepare("UPDATE event_log SET server_acked_at=1 WHERE vault_id=?").run(vault);
        },
      },
    },
    {
      setTimeout: (end: () => void, ms: number) => bounds.push({ end, ms }),
      clearTimeout: () => {},
    },
  );
  const removed = async ({ targetVaultId }: { targetVaultId: string }) => {
    calls.push(`left ${targetVaultId} here`);
    return { event_id: "removed" };
  };
  const router = compileUI(
    "../vault-router",
    {
      "./auth": auth,
      "./db-tx": dbTx,
      "./effective-account": effective,
      "./event-log": { appendVaultMemberRemoved: removed },
      "./vault-api": server,
      "./ownership-transfer-readiness": {},
      "./vault-leave-drain": drain,
    },
    quiet,
  );
  let ui = uiHooks();
  let blur: (() => void) | void;
  const { useLeaveKaata } = compileUI(
    "../use-leave-kaata",
    {
      react: new Proxy({}, { get: (_, name) => (ui.react as any)[name] }),
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "expo-network": {
        useNetworkState: () => ({ isConnected: state.online, isInternetReachable: state.online }),
      },
      "expo-router": {
        useRouter: () => ({
          push: (to: string) => routes.push(to),
          replace: (to: string) => routes.push(to),
        }),
        useFocusEffect: (fn: () => () => void) =>
          ui.react.useEffect(() => {
            blur = fn();
            return () => blur?.();
          }, [fn]),
      },
      "../components/ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
      "../components/Toast": {
        useToast: () => ({ push: (text: string) => said.push(plain(text)) }),
        queuePendingToast: (text: string) => queued.push(plain(text)),
      },
      "./db": {
        listActiveVaults: async () => [{ id: "A" }, { id: "B" }],
        listRestorableVaults: async () => [],
      },
      "./db-tx": dbTx,
      "./effective-account": effective,
      "./i18n": i18n,
      "./leave-copy": words,
      "./leave-limited": compileUI("../leave-limited", {
        "./auth": auth,
        "./effective-account": effective,
        "./vault-api": server,
        "./vault-leave-drain": drain,
      }),
      "./members-copy": members,
      "./vault-router": router,
    },
    quiet,
  ) as typeof import("../use-leave-kaata");
  let hook: ReturnType<typeof useLeaveKaata>;
  const others: string[] = [];
  const draw = () => {
    // Of this page: another one has its own button.
    const { busy: button } = state;
    return ui.render(() => {
      hook = useLeaveKaata({
        vaultId: state.page,
        accountId: ME,
        role: options.role ?? "editor",
        limited: options.limited,
        onBusy: (busy) => button.push(busy),
        onDelete: () => others.push("delete"),
        onTransfer: () => others.push("transfer"),
      });
      return jsx("View", { children: hook.dialogs });
    });
  };
  draw();
  const settle = async () => {
    for (let i = 0; i < 300; i++) await Promise.resolve();
    draw();
  };
  const dialog = () =>
    nodes(ui.tree).find((node) => node.type === "ConfirmDialog" && node.props.visible)?.props;
  type Button = "onConfirm" | "onTertiary" | "onCancel";
  const press = async (button: Button) => {
    const open = dialog();
    assert.ok(open, "a question is open");
    open[button]();
    await settle();
  };
  return {
    sql,
    state,
    calls,
    said,
    queued,
    routes,
    bounds,
    others,
    write,
    draw,
    settle,
    dialog,
    press,
    /** The words of the open question, or null. */
    text: () => {
      const open = dialog();
      return open
        ? [open.title, open.description, open.confirmLabel, open.tertiaryLabel].map(
            (line) => line && plain(line),
          )
        : null;
    },
    unsent: () =>
      (
        sql
          .prepare("SELECT COUNT(*) AS n FROM event_log WHERE server_acked_at IS NULL")
          .get() as any
      ).n,
    ask: async () => {
      hook.ask();
      await settle();
    },
    /** Taps Leave and says yes to the first question. */
    async leave() {
      await this.ask();
      assert.equal(dialog()?.title, "Leave this Kaata?");
      await press("onConfirm");
    },
    signIn(account: string | null) {
      state.session = account;
      state.binding++;
      draw();
    },
    blur() {
      blur?.();
      draw();
    },
    /** Goes back and opens the same page again. */
    reopen() {
      ui.unmount();
      ui = uiHooks();
      state.busy = [];
      draw();
    },
    busy: () => state.busy.at(-1) ?? false,
  };
}
const plain = (text: string) => text.replace(/[\u2066-\u2069]/g, "");
const LEFT = "Left Kaata";
const three = [
  "3 changes haven't been sent yet",
  "They couldn't be sent just now. If you leave now, they will be lost.",
  "Send first, then leave",
  "Leave and lose 3 changes",
];

async function nothingWaiting() {
  const p = phone();
  await p.ask();
  const yes = p.dialog()!.onConfirm;
  yes();
  yes();
  await p.settle();
  assert.deepEqual(p.calls, ["left A"], "two taps leave once, and nothing had to be sent");
  assert.deepEqual(p.queued, [LEFT]);
  assert.deepEqual([p.state.open, p.routes], ["B", ["/"]], "another kaata opens");
  assert.equal(p.busy(), true, "the button stays off until the page is gone");
  assert.equal(p.dialog(), undefined);

  // What can be sent is sent first, without a word.
  const q = phone();
  q.write(3);
  q.state.arrives = true;
  await q.leave();
  assert.deepEqual(q.calls, ["send A", "left A"]);
  assert.equal(q.unsent(), 0);
}

async function cancelled() {
  const p = phone();
  p.write(3);
  await p.leave();
  assert.deepEqual(p.text(), three);
  assert.equal(p.dialog()!.tertiaryDestructive, true, "the losing one is red");
  assert.ok(!p.dialog()!.destructive, "the one that stands out is not");
  assert.equal(p.busy(), false);
  const { onCancel, onTertiary } = p.dialog()!;
  onCancel();
  onTertiary(); // while it fades away
  await p.settle();
  assert.equal(p.dialog(), undefined);
  assert.deepEqual(p.calls, ["send A"], "still a member");
  assert.deepEqual([p.state.open, p.routes, p.said, p.queued], ["A", [], [], []]);
  assert.equal(p.unsent(), 3);
  await p.ask();
  assert.equal(p.dialog()?.title, "Leave this Kaata?", "and it can be asked again");
}

async function confirmed() {
  const p = phone();
  p.write(3);
  await p.leave();
  const { onTertiary } = p.dialog()!;
  onTertiary();
  onTertiary();
  await p.settle();
  assert.deepEqual(p.calls, ["send A", "left A"]);
  assert.deepEqual([p.state.open, p.queued], ["B", [LEFT]]);

  // One change has its own words.
  const one = phone();
  one.write(1);
  await one.leave();
  assert.deepEqual(one.text(), [
    "1 change hasn't been sent yet",
    "It couldn't be sent just now. If you leave now, it will be lost.",
    "Send first, then leave",
    "Leave and lose 1 change",
  ]);
  // The safe one sends first, and only then leaves.
  one.state.arrives = true;
  await one.press("onConfirm");
  assert.equal(one.unsent(), 0);
  assert.deepEqual(one.calls, ["send A", "send A", "left A"]);
}

async function grows() {
  const p = phone();
  p.write(3);
  await p.leave();
  p.write(2);
  await p.press("onTertiary");
  assert.deepEqual(p.text(), [
    "Now 5 changes haven't been sent yet",
    three[1],
    three[2],
    "Leave and lose 5 changes",
  ]);
  assert.deepEqual(p.calls, ["send A", "send A"], "tried once more, and not left");
  await p.press("onTertiary");
  assert.deepEqual(p.calls, ["send A", "send A", "left A"]);

  // Fewer than were agreed to needs no second question.
  const q = phone();
  q.write(3);
  await q.leave();
  q.sql.exec("UPDATE event_log SET server_acked_at=1 WHERE event_id='event-1'");
  await q.press("onTertiary");
  assert.deepEqual(q.calls, ["send A", "left A"]);
}

async function mixedChanges() {
  for (const limited of [false, true]) {
    const p = phone({ limited });
    p.sql.exec(`
      INSERT INTO event_log VALUES ('note', 'A', 'tally', 'tally_note_added', 'account-me', NULL, NULL, NULL);
      INSERT INTO book_transactions VALUES ('A', 'account-me', 'bill', NULL);
      INSERT INTO book_cashbook VALUES ('A', 'account-me', 'count', NULL);
      INSERT INTO book_inventory VALUES ('B', 'account-me', 'other book', NULL);
      INSERT INTO book_inventory VALUES ('A', 'account-other', 'other owner', NULL);`);
    await p.leave();
    assert.deepEqual(p.text(), three);
    p.sql.exec("INSERT INTO book_inventory VALUES ('A', 'account-me', NULL, 'stock')");
    await p.press("onTertiary");
    assert.equal(p.text()?.[3], "Leave and lose 4 changes");
    await p.press("onCancel");
    assert.deepEqual(p.calls, ["send A", "books A", "send A", "books A"]);
  }
}

async function working() {
  const p = phone();
  p.write(3);
  p.state.gate = deferred<void>();
  await p.leave();
  assert.equal(p.busy(), true, "the button shows that it works");
  assert.equal(p.dialog(), undefined);
  await p.ask();
  assert.equal(p.dialog(), undefined, "and a second tap does nothing");
  assert.deepEqual(p.calls, ["send A"]);
  // The sending never ends, the waiting does.
  assert.ok(p.bounds.length === 1 && p.bounds[0].ms <= 5000);
  p.bounds[0].end();
  await p.settle();
  assert.deepEqual(p.text(), three);
  assert.equal(p.busy(), false);

  // The same page opened again meanwhile works on the same leaving.
  const q = phone();
  q.write(3);
  q.state.gate = deferred<void>();
  await q.leave();
  q.reopen();
  assert.equal(q.busy(), true, "its button works too");
  await q.ask();
  assert.equal(q.dialog(), undefined);
  q.state.gate.resolve();
  await q.settle();
  assert.equal(q.busy(), false);
  assert.deepEqual(q.said, ["You didn't leave the kaata. 3 changes haven't been sent yet."]);
  await q.leave();
  assert.deepEqual(q.text(), three, "and then it can be left from there");
}

async function offline() {
  const p = phone();
  p.write(3);
  p.state.online = false;
  p.draw();
  await p.leave();
  assert.deepEqual(p.text(), [
    three[0],
    "You're offline, so they can't be sent. If you leave now, they will be lost. Connect to the internet and try again.",
    "Retry",
    three[3],
  ]);
  await p.press("onConfirm");
  assert.equal(p.text()?.[2], "Retry", "still offline: the same answer");
  p.state.online = p.state.arrives = true;
  p.draw();
  await p.press("onConfirm");
  assert.equal(p.calls.at(-1), "left A");
  assert.equal(p.unsent(), 0);
  assert.deepEqual(p.queued, [LEFT]);

  // Without internet it is only left on this phone, and that is what is said.
  for (const anchored of [false, true]) {
    const q = phone({ anchored });
    q.write(3);
    q.state.online = false;
    q.draw();
    await q.leave();
    await q.press("onTertiary");
    assert.equal(q.calls.at(-1), "left A here");
    assert.deepEqual(q.queued, [
      "You left the kaata. The others see it when this phone is online.",
    ]);
  }
}

async function signedOut() {
  const p = phone();
  p.write(3);
  p.signIn(null);
  await p.leave();
  assert.deepEqual(p.text(), [
    three[0],
    "You're signed out, so they can't be sent. If you leave now, they will be lost. Sign in first.",
    "Sign in",
    three[3],
  ]);
  await p.press("onConfirm");
  assert.deepEqual([p.routes, p.calls], [["/sign-in"], ["send A"]]);
  // Nobody hears of it before the next sign-in, and that is what is said.
  await p.leave();
  await p.press("onTertiary");
  assert.equal(p.calls.at(-1), "left A here");
  assert.deepEqual(p.queued, ["You left the kaata. The others see it when you sign in again."]);
}

async function anotherAccount() {
  const told = "Another account is signed in now. You didn't leave the kaata.";
  // While it is being sent
  for (const arrives of [false, true]) {
    const p = phone();
    p.write(3);
    p.state.arrives = arrives;
    p.state.gate = deferred<void>();
    await p.leave();
    p.signIn(OTHER);
    p.state.gate.resolve();
    await p.settle();
    assert.equal(p.dialog(), undefined, "nobody is asked about somebody else's changes");
    assert.deepEqual([p.said, p.queued, p.routes, p.state.open], [[told], [], [], "A"]);
    assert.deepEqual(p.calls, ["send A"]);
    assert.equal(p.busy(), false);
  }
  // While the question is open, both the first and the second one
  const q = phone();
  q.write(3);
  await q.leave();
  q.signIn(OTHER);
  await q.press("onTertiary");
  assert.deepEqual([q.said, q.calls], [[told], ["send A"]]);
  const r = phone();
  await r.ask();
  r.signIn(OTHER);
  await r.press("onConfirm");
  assert.deepEqual([r.said, r.calls], [[told], []]);
  // In the moment between the question and the leaving
  for (const options of [{}, { anchored: true }, { role: "owner" }, { limited: true }] as Options[]) {
    const s = phone(options);
    s.sql.exec("INSERT INTO vault_members_mirror VALUES ('A', 'account-third', 'owner', NULL)");
    await s.ask();
    s.state.meanwhile = () => s.signIn(OTHER);
    await s.press("onConfirm");
    assert.deepEqual([s.said, s.calls, s.busy()], [[told], [], false]);

    const pending = phone(options);
    pending.sql.exec("INSERT INTO vault_members_mirror VALUES ('A', 'account-third', 'owner', NULL)");
    pending.write(1);
    await pending.leave();
    pending.state.meanwhile = () => pending.signIn(OTHER);
    await pending.press("onTertiary");
    assert.deepEqual([pending.said, pending.calls], [[told], ["send A"]]);
  }
}

async function anotherKaata() {
  // Not sent, and somebody is already in another kaata: no question about A there.
  const p = phone();
  p.write(3);
  p.state.gate = deferred<void>();
  await p.leave();
  p.state.open = p.state.page = "B";
  p.draw();
  p.state.gate.resolve();
  await p.settle();
  assert.equal(p.dialog(), undefined);
  assert.deepEqual(p.said, ["You didn't leave the kaata. 3 changes haven't been sent yet."]);
  assert.deepEqual([p.calls, p.routes, p.state.open], [["send A"], [], "B"]);

  // Sent: A is left, and B stays where it is.
  const q = phone();
  q.write(3);
  q.state.arrives = true;
  q.state.gate = deferred<void>();
  await q.leave();
  q.state.open = q.state.page = "B";
  q.draw();
  q.state.gate.resolve();
  await q.settle();
  assert.deepEqual(q.calls, ["send A", "left A"]);
  assert.deepEqual([q.said, q.queued, q.routes, q.state.open], [[LEFT], [], [], "B"]);
  assert.equal(q.busy(), false);

  // The answer to a question about A never counts for B.
  const r = phone();
  r.write(3);
  await r.leave();
  r.state.open = r.state.page = "B";
  r.draw();
  await r.press("onTertiary");
  assert.deepEqual([r.calls, r.said], [["send A"], ["Failed to leave"]]);
}

async function anotherPage() {
  const p = phone();
  p.write(1);
  p.state.gate = deferred<void>();
  await p.leave();
  p.blur();
  p.state.gate.resolve();
  await p.settle();
  assert.equal(p.dialog(), undefined, "no window above another page");
  assert.deepEqual(p.said, ["You didn't leave the kaata. 1 change hasn't been sent yet."]);
  const q = phone();
  await q.ask();
  q.blur();
  assert.equal(q.dialog(), undefined, "an open question goes with its page");
}

async function limited() {
  const p = phone({ limited: true });
  await p.leave();
  assert.deepEqual([p.calls, p.queued, p.routes], [["left A"], [LEFT], ["/"]]);
  const q = phone({ limited: true });
  q.write(3);
  await q.leave();
  assert.deepEqual(q.text(), three);
  await q.press("onCancel");
  assert.deepEqual(q.calls, ["send A"]);
  await q.leave();
  await q.press("onTertiary");
  assert.deepEqual(q.calls, ["send A", "send A", "left A"]);
  // Only the server can do it, so without internet it says what to do.
  const r = phone({ limited: true });
  r.state.online = false;
  r.draw();
  await r.leave();
  assert.deepEqual([r.said, r.calls, r.routes], [["Connect to the internet to leave."], [], []]);
  assert.equal(r.busy(), false);
  // Nobody is asked to give up changes for a leaving that can't happen.
  r.write(3);
  await r.leave();
  assert.equal(r.dialog(), undefined);
  assert.deepEqual([r.said.length, r.calls], [2, []]);
}

async function lastOwner() {
  const p = phone({ role: "owner" });
  p.write(3);
  await p.leave();
  assert.equal(p.dialog()?.title, "You're the only owner");
  assert.deepEqual(p.calls, [], "nothing was sent or left");
  await p.press("onTertiary");
  assert.deepEqual([p.others, p.dialog()], [["transfer"], undefined]);

  const stale = phone({ role: "owner" });
  await stale.leave();
  stale.state.open = stale.state.page = "B";
  stale.draw();
  await stale.press("onConfirm");
  assert.deepEqual(stale.others, [], "the last-owner answer cannot delete another kaata");
}

function copy() {
  const { leaveCopy, leaveText } = words;
  const keys = Object.keys(leaveCopy.en) as (keyof typeof leaveCopy.en)[];
  const lines = (text: string | { one: string; many: string }) =>
    typeof text === "string" ? [text] : [text.one, text.many];
  for (const locale of ["en", "fa", "ps"] as const) {
    i18n.setLocale(locale);
    assert.deepEqual(Object.keys(leaveCopy[locale]), keys, locale);
    for (const key of keys) {
      const counted = lines(leaveCopy.en[key]).some((line) => line.includes("{count}"));
      for (const line of lines(leaveCopy[locale][key])) {
        assert.equal(line, line.trim());
        assert.doesNotMatch(line, /[—–۰-۹٠-٩]| {2}|\.\.\./, `${locale}, ${key}`);
        // The words of lib/__dev__/words-selftest.ts.
        assert.doesNotMatch(line, /\bentr(y|ies)\b|اینترنت|تیلفون|انټرنټ|کاته/i);
        if (locale !== "en")
          assert.doesNotMatch(line.replace("{count}", ""), /[A-Za-z,;?]/, `${locale}, ${key}`);
        if (locale === "fa") assert.doesNotMatch(line, /[يك]/, key);
      }
      for (const count of [1, 12]) {
        const text = plain(leaveText(key, count));
        if (counted) assert.match(text, { en: /change/, fa: /تغییر/, ps: /بدلون/ }[locale]);
        assert.doesNotMatch(text, /[{}]/);
        assert.equal(/\d/.test(text), counted, `${locale}, ${key}: the number is there`);
      }
    }
  }
  i18n.setLocale("en");
}

/** Whoever leaves a kaata somewhere else would skip the question. */
function onePlace() {
  const root = path.resolve(__dirname, "../..");
  const found: string[] = [];
  const walk = (folder: string) => {
    for (const item of readdirSync(path.join(root, folder), { withFileTypes: true })) {
      const file = `${folder}/${item.name}`;
      if (item.isDirectory()) {
        if (item.name !== "__dev__") walk(file);
      } else if (
        /\.tsx?$/.test(item.name) &&
        /\b(leaveVault|leaveVaultRouted|leaveLimitedKaata)\b/.test(
          readFileSync(path.join(root, file), "utf8"),
        )
      )
        found.push(file);
    }
  };
  ["app", "components", "lib"].forEach(walk);
  assert.deepEqual(
    found
      .filter(
        (file) =>
          !["lib/vault-api.ts", "lib/vault-router.ts", "lib/leave-limited.ts"].includes(file),
      )
      // A comment there names it.
      .filter((file) => !["lib/use-vault-role.ts", "lib/projection/role-gate.ts"].includes(file)),
    ["lib/use-leave-kaata.tsx"],
  );
}

void (async () => {
  await nothingWaiting();
  await cancelled();
  await confirmed();
  await grows();
  await mixedChanges();
  await working();
  await offline();
  await signedOut();
  await anotherAccount();
  await anotherKaata();
  await anotherPage();
  await limited();
  await lastOwner();
  copy();
  onePlace();
  console.log("leave-kaata: all passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
