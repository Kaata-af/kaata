// What Home keeps: pages that were opened, the picture for the first frame, the objects
// of rows that didn't change, and the start screen until the first page is whole. Runs
// the real components in React's own renderer.
import assert from "node:assert/strict";
import * as React from "react";
import { keepSame, keepSameRows } from "../keep-same";
import { holdStartPicture, resetStartPicture, whenStartPictureReady } from "../start-picture";
import type { PersonWithBalance } from "../types";
import { installTinyDom, tinyNative } from "./tiny-dom";
import { compileUI, deferred } from "./ui-fixture";

const { root, box } = installTinyDom();
const h = React.createElement;
const real = {
  react: React,
  "react/jsx-runtime": require("react/jsx-runtime"),
};
const act = (work: () => unknown) => React.act(async () => void (await work()));
const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

async function keptTabs() {
  const { KeptTab } = compileUI("../../components/KeptTab", {
    ...real,
    "react-native": tinyNative,
  }) as typeof import("../../components/KeptTab");
  const log: string[] = [];
  let bump = () => {};
  function Page({ name }: { name: string }) {
    const [count, setCount] = React.useState(0);
    bump = () => setCount((n) => n + 1);
    log.push(`draw ${name}`);
    React.useEffect(() => {
      log.push(`start ${name}`);
      return () => void log.push(`stop ${name}`);
    }, [name]);
    return h("p", { "data-id": "page" }, `${name} ${count}`);
  }
  const show = (tab: string, scope = "a", name = "stock") =>
    act(() =>
      root.render(h(KeptTab, { key: scope, active: tab === "stock", children: h(Page, { name }) })),
    );

  await show("home");
  assert.deepEqual([log, box.all("page").length], [[], 0], "A page nobody opened costs nothing");
  await show("stock");
  await act(() => bump());
  const page = box.all("page")[0];
  assert.equal(page.textContent, "stock 1");
  log.length = 0;
  await show("home");
  assert.deepEqual(log, ["stop stock"], "Hidden: its effects stop, and it isn't drawn");
  assert.equal(page.shown, false);
  await show("home", "a", "stock of another day");
  await show("home");
  assert.deepEqual(log, ["stop stock"], "Home can change under it as often as it likes");
  await show("stock");
  assert.equal(box.all("page")[0], page, "The same page comes back, not a new one");
  assert.equal(page.textContent, "stock 1", "as it was left");
  assert.equal(page.shown, true);
  assert.ok(log.includes("start stock"), "and reads again under what is shown");
  // Another kaata or account: the key drops it.
  await show("home");
  log.length = 0;
  await show("home", "b");
  assert.equal(box.all("page").length, 0, "Nothing stays of another kaata, not even hidden");
  await show("stock", "b");
  assert.equal(box.all("page")[0].textContent, "stock 0");
  await act(() => root.render(null));
}

async function crowdedHome() {
  let drawn: string[] = [];
  let frames = 0;
  const PersonRow = React.memo(function Row({ person }: { person: PersonWithBalance }) {
    drawn.push(person.id);
    return h("p", { "data-id": "row" }, `${person.name} ${person.balance}`);
  });
  const { CustomerRows } = compileUI("../../components/CustomerRows", {
    ...real,
    "react-native": {
      ...tinyNative,
      Platform: { OS: "android" },
      View: (props: any) => {
        if (props.testID?.startsWith("home-customer-row-")) frames++;
        return tinyNative.View(props);
      },
    },
    "../lib/colors": require("../colors"),
    "../lib/format": { formatRelative: (at: number, now: number) => `${now - at}` },
    "./PersonRow": { PersonRow },
  }) as typeof import("../../components/CustomerRows");
  const read = (change?: string) =>
    Array.from({ length: 2_000 }, (_, i) => ({
      id: `p${i}`,
      name: `Customer ${i}`,
      balance: change === `p${i}` ? 1 : i,
      currency: "AFN",
      last_entry_at: 1,
      currency_balances: [{ currency: "AFN", balance: change === `p${i}` ? 1 : i }],
    })) as unknown as PersonWithBalance[];
  const nothing = {};
  const press = () => {};
  const Home = ({ people }: { people: PersonWithBalance[] }) =>
    h(CustomerRows, {
      people,
      creditByPerson: nothing,
      sharedStatusByPerson: nothing,
      onPersonPress: press,
      retained: { scope: "book", people },
    });
  const rows = () => box.all("row").length;

  // Without act, to see what is on the screen between React's steps.
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = false;
  /** React is done when nothing was drawn for a while, however busy this computer is. */
  const quiet = async () => {
    for (let calm = 0, last = -1; calm < 5; calm = drawn.length === last ? calm + 1 : 0) {
      last = drawn.length;
      await wait(10);
    }
  };
  const first = read();
  const started = performance.now();
  root.render(h(Home, { people: first }));
  while (!drawn.length) await wait();
  const firstFrame = performance.now() - started;
  assert.ok(rows() > 0 && rows() < 200, `${rows()} rows stand between a touch and its answer`);
  assert.equal(new Set(drawn).size, drawn.length);
  while (drawn.length < 2_000) await wait();
  const everything = performance.now() - started;
  await quiet();
  assert.deepEqual([rows(), drawn.length], [2_000, 2_000], "Every row is drawn once on the way");
  assert.equal(frames, 2_000, "A step costs its own rows, not all that stand there already");

  // Coming back to Home reads the list again.
  const again = async (people: PersonWithBalance[]) => {
    drawn = [];
    frames = 0;
    root.render(h(Home, { people }));
    await quiet();
    return [drawn.length, frames];
  };
  const plain = await again(read());
  assert.deepEqual(plain, [2_000, 2_000], "Without keepSameRows every row would be new");
  const kept = keepSameRows(first, read());
  assert.equal(kept, first, "Nothing changed, so it is the same list");
  await again(first);
  assert.deepEqual(await again(kept), [0, 0]);
  const oneNew = await again(keepSameRows(first, read("p7")));
  assert.deepEqual(oneNew, [1, 1], "One new tally draws one row");
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  await act(() => root.render(null));

  const from = performance.now();
  for (let i = 0; i < 20; i++) keepSameRows(first, read("p7"));
  const compare = (performance.now() - from) / 20;
  console.log(
    `2,000 customers in React on this computer: first rows after ${firstFrame.toFixed(0)} ms, all after ${everything.toFixed(0)} ms; ` +
      `a return to Home draws 0 rows instead of 2,000, one new tally draws 1; comparing takes ${compare.toFixed(1)} ms with the making of the list`,
  );
}

function sameObjects() {
  const a = { id: "a", totals: { AFN: 1 }, tags: ["x"] };
  assert.equal(keepSame(a, structuredClone(a)), a);
  const changed = keepSame(a, { ...structuredClone(a), totals: { AFN: 2 } });
  assert.notEqual(changed, a);
  assert.equal(changed.tags, a.tags, "What didn't change inside is the old object");
  assert.deepEqual(changed, { id: "a", totals: { AFN: 2 }, tags: ["x"] });
  assert.notEqual(keepSame({ a: 1, b: 2 } as object, { a: 1 }), a);
  assert.deepEqual(
    keepSame({ a: 1, b: 2 } as object, { a: 1 }),
    { a: 1 },
    "A key that went is gone",
  );
  assert.deepEqual(keepSame({ a: undefined } as object, { b: undefined }), { b: undefined });
  assert.deepEqual(keepSame([1, 2, 3], [1, 2]), [1, 2]);
  const set = new Set(["a", "b"]);
  assert.equal(keepSame(set, new Set(["b", "a"])), set);
  assert.deepEqual([...keepSame(set, new Set(["a", "c"]))], ["a", "c"]);
  assert.equal(keepSame(null as object | null, a), a);
  assert.equal(keepSame(a as object | null, null), null);
  const date = new Date(1);
  assert.equal(keepSame<unknown>(new Date(1), date), date, "Only plain objects are compared");
  assert.ok(Number.isNaN(keepSame(Number.NaN, Number.NaN)));
  // By id, wherever a row stands now.
  const rows = [
    { id: "a", n: 1 },
    { id: "b", n: 2 },
    { id: "c", n: 3 },
  ];
  const next = keepSameRows(rows, [
    { id: "c", n: 3 },
    { id: "a", n: 1 },
    { id: "d", n: 4 },
  ]);
  assert.equal(next[0], rows[2]);
  assert.equal(next[1], rows[0]);
  assert.deepEqual(
    next.map((row) => row.id),
    ["c", "a", "d"],
  );
}

async function startScreen() {
  resetStartPicture();
  let shown = 0;
  whenStartPictureReady(() => shown++);
  assert.equal(shown, 1, "Nobody holds it: a sign-in page shows at once");
  assert.doesNotThrow(holdStartPicture());

  resetStartPicture();
  const home = holdStartPicture();
  const offer = holdStartPicture();
  whenStartPictureReady(() => shown++);
  home();
  assert.equal(shown, 1);
  home();
  assert.equal(shown, 1, "Letting go twice counts once");
  offer();
  assert.equal(shown, 2);

  resetStartPicture();
  holdStartPicture();
  whenStartPictureReady(() => shown++, 5);
  await wait(20);
  assert.equal(shown, 3, "A phone that needs too long shows the page anyway");

  resetStartPicture();
  const late = holdStartPicture();
  whenStartPictureReady(() => shown++, 5)();
  late();
  await wait(20);
  assert.equal(shown, 3, "A start that was stopped shows nothing any more");
}

function picture() {
  let vault = "a";
  let account: string | null = "me";
  let currency = "AFN";
  let limited = false;
  let epoch = 0;
  const scope = () => ({
    vaultId: vault,
    accountId: account,
    installId: "device",
    epoch,
    revision: 1,
    membership: "owner",
    canEditPerson: true,
  });
  const current = (owner: ReturnType<typeof scope>) =>
    !limited && owner.vaultId === vault && owner.accountId === account && owner.epoch === epoch;
  const { createHomeMemory } = compileUI("../home-memory", {
    "./currency": { getCurrentCurrencyCode: () => currency },
    "./home-scope": { belongsToOpenKaata: current, currentAmounts: current },
  }) as typeof import("../home-memory");
  const memory = createHomeMemory<string>();
  const seen = (what: string) => {
    memory.remember(scope(), currency, what);
    assert.equal(memory.read(), what);
  };
  assert.equal(memory.read(), null);
  seen("first");
  vault = "b";
  assert.equal(memory.read(), null, "Never in another kaata");
  vault = "a";
  account = "other";
  assert.equal(memory.read(), null, "never for another account");
  account = "me";
  currency = "USD";
  assert.equal(memory.read(), null, "never with another currency");
  currency = "AFN";
  limited = true;
  assert.equal(memory.read(), null, "and never while the kaata is limited");
  memory.remember(scope(), currency, "limited");
  limited = false;
  assert.equal(memory.read(), "first");
  memory.remember({ ...scope(), vaultId: "b" }, currency, "late answer of the other kaata");
  assert.equal(memory.read(), "first");
  epoch++;
  assert.equal(memory.read(), null, "A sign-out clears it");
  seen("again");
  epoch++;
  assert.equal(memory.read(), null, "So does a change of what may be seen");
}

/** What expo-router does: the page starts its work when it is looked at. */
function focus() {
  const pages = new Set<(run: boolean) => void>();
  return {
    useFocusEffect(effect: () => void | (() => void)) {
      const [run, setRun] = React.useState(true);
      React.useEffect(() => {
        pages.add(setRun);
        return () => void pages.delete(setRun);
      }, []);
      React.useEffect(() => (run ? effect() : undefined), [run, effect]);
    },
    set: (run: boolean) => act(() => pages.forEach((page) => page(run))),
  };
}

async function rights() {
  let role = "editor";
  let custom: string[] | null = null;
  let hold: ReturnType<typeof deferred<void>> | null = null;
  let account: string | null = "me";
  const accountChanged = new Set<() => void>();
  let reads = 0;
  const page = focus();
  const app = new Set<(state: string) => void>();
  const rolesModule = compileUI("../use-vault-role", {
    react: React,
    "react-native": {
      AppState: {
        currentState: "active",
        addEventListener: (_name: string, listener: (state: string) => void) => {
          app.add(listener);
          return { remove: () => app.delete(listener) };
        },
      },
    },
    "expo-router": page,
    "./db-tx": {
      getAccountIdSync: () => account,
      onAccountIdentityChanged: (listener: () => void) => {
        accountChanged.add(listener);
        return () => accountChanged.delete(listener);
      },
      getDb: async () => ({
        getAllAsync: async () => {
          reads++;
          await hold?.promise;
          return [{ account_id: "me", role, revoked_at: null }];
        },
      }),
    },
    "./effective-account": { resolveAccountIdCandidates: async (id: string | null) => [id ?? "me"] },
    "./keep-same": require("../keep-same"),
    "./ledger-events": { useLedgerRefresh() {} },
    "./projection/role-gate": { invalidateRoleGateCache() {} },
    "./tally-note-policy": {},
    "./vault-roles": require("../vault-roles"),
    "./vault-custom-role-policy": {
      readCachedCustomRole: async () => custom,
      customRoleAllowsAction: (list: string[] | null, action: string) =>
        !list || list.includes(action),
    },
  }) as typeof import("../use-vault-role");
  type Caps = ReturnType<typeof rolesModule.useActiveVaultWriteCaps>;
  const seen: Caps[] = [];
  const last = () => seen.at(-1)!;
  function Page() {
    const caps = rolesModule.useActiveVaultWriteCaps("v");
    seen.push(caps);
    return null;
  }
  const open = () => act(() => root.render(h(Page)));
  await open();
  assert.equal(seen[0].resolved, false, "The first page after a start waits for the answer");
  assert.deepEqual([last().resolved, last().role, last().canAddPerson], [true, "editor", true]);

  // Every page after that knows it, on its first frame and when somebody comes back.
  await act(() => root.render(null));
  seen.length = 0;
  hold = deferred();
  await open();
  assert.ok(seen.every((caps) => caps.resolved && caps.role === "editor"));
  await act(() => hold!.resolve());
  hold = deferred();
  await page.set(false);
  await page.set(true);
  await act(() => app.forEach((tell) => (tell("background"), tell("active"))));
  assert.ok(
    seen.every((caps) => caps.resolved && caps.canAddPerson),
    "No button comes and goes",
  );
  const drawn = seen.length;
  const asked = reads;
  await act(() => hold!.resolve());
  assert.ok(asked > 1, "It was read again all the same");
  assert.equal(seen.length, drawn, "and the same answer draws nothing");

  // A right that was taken away is gone at once, not after the read.
  role = "viewer";
  hold = deferred();
  await act(() => rolesModule.invalidateVaultRoleCache("v"));
  assert.equal(last().resolved, false);
  await page.set(false);
  await page.set(true);
  assert.equal(last().resolved, false, "Coming back doesn't bring the old right back");
  await act(() => hold!.resolve());
  assert.deepEqual([last().resolved, last().role, last().canAddPerson], [true, "viewer", false]);
  // A role with its own list of rights is known only together with that list.
  role = "editor";
  custom = ["entry.create"];
  hold = null;
  await act(() => rolesModule.invalidateVaultRoleCache());
  assert.deepEqual([last().canCreate, last().canAddPerson], [true, false]);
  await act(() => root.render(null));
  seen.length = 0;
  await open();
  assert.ok(seen.every((caps) => caps.resolved && !caps.canAddPerson));

  // Signed out while the page is open. Nothing else happens, and the owner of the
  // phone may still add a customer: the button said only "Search" until a restart.
  custom = null;
  await act(() => rolesModule.invalidateVaultRoleCache());
  assert.equal(last().canAddPerson, true);
  await act(() => {
    account = null;
    accountChanged.forEach((tell) => tell());
  });
  await open(); // Home draws again, because whose customers it shows was read again.
  assert.deepEqual([last().resolved, last().canAddPerson], [true, true]);
  // Another account on the same phone never sees them.
  await act(() => root.render(null));
  seen.length = 0;
  account = "other";
  custom = null;
  hold = deferred();
  await open();
  assert.equal(seen[0].resolved, false);
  await act(() => hold!.resolve());
  await act(() => root.render(null));
}

async function backupOffer() {
  const page = focus();
  let offered = deferred<boolean>();
  let fails = false;
  let account = "me";
  const toasts: string[] = [];
  resetStartPicture();
  let shown = 0;
  const { HomePersonalBackupOffer } = compileUI("../../components/HomePersonalBackupOffer", {
    ...real,
    "expo-router": page,
    "../lib/db-tx": { getAccountIdSync: () => account },
    "../lib/i18n": { t: (key: string) => key },
    "../lib/start-picture": require("../start-picture"),
    "../lib/use-vault-role": { readVaultRole: async () => "owner" },
    "../lib/personal-cloud-backup": {
      shouldOfferPersonalCloudBackup: () => offered.promise,
      dismissPersonalCloudBackupOffer: async () => {
        if (fails) throw new Error("disk");
      },
    },
    "./PersonalBackupSetup": {
      PersonalBackupSetup: ({ onDismiss }: any) =>
        h(tinyNative.Pressable, { testID: "offer", onPress: onDismiss }),
    },
    "./Toast": { useToast: () => ({ push: (text: string) => toasts.push(text) }) },
  }) as typeof import("../../components/HomePersonalBackupOffer");
  const vaults: { id: string }[] = [];
  const show = (accountId: string | null = "me") =>
    act(() =>
      root.render(
        h(HomePersonalBackupOffer, {
          accountId,
          activeVaultId: "v",
          ownsActiveVault: true,
          vaults,
          visible: true,
        }),
      ),
    );
  const offers = () => box.all("offer").length;
  const press = () => act(() => box.one("offer").props.onPress());
  await show();
  whenStartPictureReady(() => shown++, 10_000);
  assert.deepEqual([shown, offers()], [0, 0], "The start screen stays until this is known");
  await act(() => offered.resolve(true));
  assert.deepEqual([shown, offers()], [1, 1], "Then the page appears with the offer in its place");
  // Leaving and coming back: it stands there while it is asked again.
  offered = deferred();
  await page.set(false);
  assert.equal(offers(), 1);
  await page.set(true);
  assert.equal(offers(), 1, "The list under it doesn't move");
  await act(() => offered.resolve(false));
  assert.equal(offers(), 0, "and leaves when it isn't needed any more");
  offered = deferred();
  await page.set(false);
  await page.set(true);
  await act(() => offered.resolve(true));
  account = "other";
  await show();
  assert.equal(offers(), 0, "Never under another account");
  account = "me";
  await show();
  fails = true;
  await press();
  assert.deepEqual([offers(), toasts], [1, ["entry.saveFailed"]], "Not saved: it says so");
  fails = false;
  await press();
  assert.equal(offers(), 0);
  await page.set(false);
  await page.set(true);
  assert.equal(offers(), 0, "Closed is closed");
  await act(() => root.render(null));
}

async function main() {
  sameObjects();
  picture();
  await startScreen();
  await keptTabs();
  await rights();
  await backupOffer();
  await crowdedHome();
  await act(() => root.unmount());
  console.log(
    "PASS what Home keeps: pages of the tab bar, rows that didn't change, rights, the backup offer, the picture for the first frame and the start screen",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
