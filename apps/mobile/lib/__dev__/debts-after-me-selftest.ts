// "Debts after me" on the database a phone really has: what is in the list, the words
// in three languages, who sees it after another account signs in, who gets the list,
// and what a restart, a full phone and a backup keep.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { database, databaseErrors, keychain, lib, phone, signIn as signInHere, startApp } from "./headless-phone";
import { compileUI, jsx, nodes, uiHooks } from "./ui-fixture";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const [, , root, step] = process.argv;
const file = (name: string) => path.join(root, name);
const locales = ["fa", "ps", "en"] as const;

const offline = () => undefined;
const noVaults = (_method: string, url: string) => (url === "/v1/vaults" ? { vaults: [] } : undefined);
/** The page does this once. Until then nobody knows who holds the phone. */
const look = () => lib("auth").captureCurrentSession();
async function signIn(account: string, installId: string) {
  await signInHere(account, installId);
  await look();
}
const token = (account: string, install: string) => {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none" })}.${part({ account_id: account, install_id: install, exp: 4102444800 })}.x`;
};
const rows = (): Record<string, string> =>
  Object.fromEntries(
    (database.prepare("SELECT key,value FROM app_meta WHERE key GLOB 'debts_after_me:*' ORDER BY key").all() as any[])
      .map(({ key, value }) => [key, JSON.parse(value).name]),
  );
const row = (account: string | null, name: string) =>
  lib("db").setAppMeta(lib("debts-after-model").debtsAfterKey(account), JSON.stringify({ v: 1, name, words: `${name} words` }));
/** The app keeps going after these. The test asked for them. */
const forgive = (what: RegExp) => {
  const left = databaseErrors.filter((error) => !what.test(error));
  assert.ok(left.length < databaseErrors.length, `${what} happened`);
  databaseErrors.splice(0, databaseErrors.length, ...left);
};
/** Makes every write of a private row fail, as a full phone does. */
const full = (on: boolean) => {
  database.exec("DROP TRIGGER IF EXISTS full_insert; DROP TRIGGER IF EXISTS full_update;");
  if (on)
    for (const kind of ["insert", "update"])
      database.exec(
        `CREATE TRIGGER full_${kind} BEFORE ${kind} ON app_meta WHEN new.key LIKE 'debts_after_me:%'
         BEGIN SELECT RAISE(ABORT, 'full'); END`,
      );
  else databaseErrors.splice(0, databaseErrors.length, ...databaseErrors.filter((error) => !/^full\b/.test(error)));
};
/** A real sign-in, with the server's answer. */
async function emailSignIn(account: string) {
  const install = await lib("install-id").ensureInstallId();
  phone.server = (_method, url) =>
    url === "/v1/auth/email/signin"
      ? {
          session_jwt: token(account, install),
          account_id: account, default_vault_id: null, user: { email: `${account[0]}@example.com` },
        }
      : undefined;
  await lib("auth").emailSignIn(`${account[0]}@example.com`, "a-made-up-password", async () => "keep");
  phone.server = offline;
}

/** Prepares A's backup on a phone that has rows of its own. */
async function stage(name: string, mine: Record<string, string | null>) {
  const { installId } = await startApp(file(name));
  await signIn(A, installId);
  for (const [account, person] of Object.entries(mine)) await row(account || null, person ?? "");
  phone.server = noVaults;
  await lib("personal-backup-db").stagePersonalBackupRestore(
    new Uint8Array(fs.readFileSync(file("backup.db"))), await look(),
  );
}

/** Long enough for everything a press sets off here. */
const rest = () => new Promise((done) => setTimeout(done, 120));
const named = (own: Record<string, any> = {}) =>
  new Proxy(own, { get: (target, key) => (key in target ? target[key as string] : String(key)) });
/** A real page on the real store. Only its parts are names. */
async function screen(at: string, own: Record<string, any>, show = (page: any) => page.default({})) {
  const hooks = uiHooks(), native = require("react-native");
  const store = lib("debts-after-store");
  const boundary: Record<string, any> = {
    react: { ...hooks.react, useDeferredValue: (value: unknown) => value },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": named({
      StyleSheet: { create: (styles: unknown) => styles },
      useWindowDimensions: () => ({ fontScale: 1 }),
      Keyboard: { dismiss() {} },
      Platform: native.Platform, AppState: native.AppState, BackHandler: native.BackHandler,
    }),
    "expo-router": {
      useRouter: () => ({}),
      useFocusEffect: (effect: () => void) => hooks.react.useEffect(effect, [effect]),
    },
    direction: { ...lib("direction"), useIsRTL: () => false },
    "debts-after-store": {
      ...store,
      useDebtsAfter: () => ({ scope: store.debtsAfterScope(), value: store.currentDebtsAfter(), looked: true }),
    },
    "use-onboarding-keyboard-scroll": {
      useOnboardingKeyboardScroll: () => ({ scrollProps: {}, focusInput() {}, blurInput() {} }),
    },
    Toast: { useToast: () => ({ push() {} }) },
    MoneyPaper: named({ paperPalette: () => ({}) }),
    ...own,
  };
  const mocks = new Proxy({}, {
    has: () => true,
    get: (_target, key) => {
      const name = String(key), last = name.split("/").at(-1)!;
      return boundary[name] ?? boundary[last] ?? (name.includes("/lib/") ? lib(name.split("/lib/")[1]) : named());
    },
  });
  const page = compileUI(at, mocks);
  const whole = (node: any): any =>
    Array.isArray(node)
      ? node.map(whole)
      : !node || typeof node !== "object" || !node.props
        ? node
        : typeof node.type === "function"
          ? whole(node.type(node.props))
          : { ...node, props: { ...node.props, children: whole(node.props.children) } };
  hooks.render(() => whole(show(page)));
  await rest();
  hooks.render();
  const all = () => nodes(hooks.tree);
  const find = (id: string) => {
    const node = all().find((it) => it.props.testID === id);
    assert.ok(node, `${id} is on the page`);
    return node;
  };
  return {
    hooks,
    find,
    type(id: string, text: string) {
      find(id).props.onChangeText(text);
      hooks.render();
    },
    async press(which: (props: any) => unknown, part?: "main" | "other") {
      const node = all().find((it) => which(it.props));
      assert.ok(node, `a button for ${which}`);
      (part ? node.props[part] : node.props).onPress();
      await rest();
      hooks.render();
    },
  };
}

function words() {
  const { debtsAfterCopy } = lib("debts-after-copy");
  const { getCurrencyNameForLocale } = lib("currency-catalog");
  const text = lib("debts-after-text");
  const model = lib("debts-after-model");
  const keys = Object.keys(debtsAfterCopy.en);
  const holes = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();
  for (const locale of locales) {
    assert.deepEqual(Object.keys(debtsAfterCopy[locale]), keys, locale);
    for (const key of keys) {
      const value = debtsAfterCopy[locale][key];
      assert.equal(value, value.trim());
      assert.deepEqual(holes(value), holes(debtsAfterCopy.en[key]), `${locale} ${key}`);
      assert.doesNotMatch(value, /[—–·]| {2}|\.\.\.|\p{Extended_Pictographic}/u, `${locale} ${key}`);
      if (locale !== "en") assert.doesNotMatch(value, /[,;?0-9۰-۹]/, `${locale} ${key}`);
      if (locale === "fa") assert.doesNotMatch(value, /[يك]/, `a letter from Arabic: ${key}`);
    }
  }

  const debt = (name: string, minor: number, more = {}) => ({
    vaultId: "k1", vaultName: "دکان نمونه", personId: name, name, phone: null,
    currency: "AFN", amount: minor / 100, minor, ...more,
  });
  const letter = (locale: string, debts: any[], more = {}) => ({
    locale, to: { name: "احمد", phone: "+93700000001" }, from: "Karim", date: "10 جدی 1405",
    debts, waiting: false, words: "", ...more,
  });
  const plain = (value: string) => value.replace(/[\u200e\u200f\u2066-\u2069]/g, "").replace(/\u00a0/g, " ");

  const three = [
    debt("Ahmad Shah", 1_250_000_000_000_00, { phone: "+93700000002" }),
    debt("نادر", 50050),
    debt("نادر", 10000, { currency: "USD" }),
    debt("کریم", 700, { currency: "PKR", vaultId: "k2", vaultName: "Demo Shop" }),
  ];
  for (const locale of locales) {
    const c = debtsAfterCopy[locale];
    const message = text.debtsAfterMessage(letter(locale, three, { words: "حرف اول\nحرف دوم" }));
    const seen = plain(message);
    for (const part of [c.please, c.notWill, "1,250,000,000,000", "+93700000002", "500.50", "حرف اول\nحرف دوم",
      "Demo Shop:", "دکان نمونه:", "10 جدی 1405", getCurrencyNameForLocale("USD", locale)])
      assert.ok(seen.includes(part), `${locale}: ${part}\n${seen}`);
    assert.equal(seen.trim().split("\n").at(-1), "Karim");
    assert.ok(seen.indexOf("حرف دوم") < seen.indexOf(c.notWill), "the owner's words come first");
    // A line break in a name of the book is a space. In the owner's words it stays.
    const broken = letter(locale, [debt("Ahmad\nShah", 100), debt("A", 1, { vaultId: "k2", vaultName: "Demo\r\nShop" })], { words: "a\nb" });
    const lines = plain(text.debtsAfterMessage(broken)).split("\n");
    assert.ok(lines.some((row) => row.startsWith("Ahmad Shah: 1 ")) && lines.includes("Demo Shop:") && lines.includes("a"));
    const paper = text.debtsAfterHtml(broken, new Map(), { fontCss: "", margin: "0" });
    assert.ok(paper.includes("<bdi>Ahmad Shah</bdi>") && paper.includes("<bdi>Demo Shop</bdi>") && paper.includes("a\nb"));
    // One total for each currency, and never one for all.
    assert.equal(seen.split(c.total.split("{")[0]).length - 1, 3);
    if (locale !== "en") {
      // The first strong letter of a line decides its side on the phone, so every line
      // of ours begins with a mark, and a Latin name in it is isolated.
      const lines = message.split("\n").filter((line: string) => line && !line.startsWith("حرف"));
      for (const line of lines) assert.ok(line.startsWith("\u200f"), JSON.stringify(line));
      assert.ok(message.includes("\u2066Ahmad Shah\u2069"));
      assert.ok(message.includes("\u2066+93700000002\u2069"));
    }
    // Between a name and a number stands a word, or a colon.
    const line = seen.split("\n").find((row) => row.includes("Ahmad Shah"))!;
    assert.match(line, /^Ahmad Shah(،|,) \D+ ?\+93700000002: 1,250/);

    const sixty = Array.from({ length: 60 }, (_, i) => debt(`Ahmad ${i}`, 6000 - i));
    const long = plain(text.debtsAfterMessage(letter(locale, sixty)));
    assert.equal(long.split("\n").filter((row) => /^Ahmad \d/.test(row)).length, 30);
    assert.ok(long.includes(plain(c.rest).replace("{n}", "30")), "the rest is named");
    assert.ok(long.includes("3,582.30"), "the total still has all sixty");

    // The number stands before its word in every language: only the number is isolated,
    // and the word after it reads in the direction of the line.
    for (const [minor, code, number] of [[475000, "AFN", "4,750"], [120000, "USD", "1,200"], [50000, "AUM", "500"]] as const) {
      const one = text.debtsAfterMessage(letter(locale, [debt("حمید", minor, { currency: code })]));
      const unit = plain(text.moneyName(code, locale)).split(" ")[0];
      const amount = new RegExp(`\u2066${number}\u2069\u00a0\u2066?${unit}`, "g");
      assert.equal(one.match(amount)?.length, 2, `${locale} ${code}: in its line and in the total`);
      if (locale !== "en") assert.doesNotMatch(one, /\u2066[^\u2069]*[\u0600-\u06ff][^\u2069]*\u2069/, "no Dari word runs from the left");
    }

    const none = plain(text.debtsAfterMessage(letter(locale, [])));
    assert.ok(none.includes(c.mineNone.replace("{date}", "10 جدی 1405")) && !none.includes(c.missing));
    // While something is missing nobody can say "I owe nobody", and there is no total at
    // all. That it is missing stands above the first debt, and the date always.
    const nobody = c.mineNone.split("{date}")[1].trim();
    for (const debts of [[], three]) {
      const open = letter(locale, debts, { waiting: true });
      const message = plain(text.debtsAfterMessage(open));
      const page = text.debtsAfterHtml(open, new Map(), { fontCss: "", margin: "0" });
      for (const seen of [message, page]) {
        assert.ok(seen.includes(c.missing) && !seen.includes(nobody));
        assert.ok(seen.includes("10 جدی 1405"), "the date");
        assert.ok(!seen.includes(c.total.split("{")[0]) && !seen.includes(`<div>${c.totals}: `), "no total");
        if (debts.length) assert.ok(seen.indexOf(c.missing) < seen.indexOf("Ahmad Shah"));
      }
    }

    const html = text.debtsAfterHtml(
      letter(locale, [debt("<b>Ahmad</b>", 100), ...sixty], { words: "<script>" }),
      new Map(), { fontCss: "", margin: "0" },
    );
    assert.ok(!html.includes("<script>") && html.includes("&lt;b&gt;Ahmad&lt;/b&gt;"));
    assert.equal(html.split("<tr>").length - 1, 62, "the page has every debt");
    for (const part of [c.signature, c.notWill, c.please, "Karim", "احمد"]) assert.ok(html.includes(part));
  }

  // The chat of the person, or WhatsApp's own question who it is for.
  assert.match(text.debtsAfterLink("+93700000001", "a b&c"), /^whatsapp:\/\/send\?phone=93700000001&text=a%20b%26c$/);
  assert.match(text.debtsAfterLink("", "a"), /^whatsapp:\/\/send\?text=a$/);

  // Whether the list changed: by who and how much, not by a new spelling or order.
  const mark = model.debtsFingerprint(three);
  assert.match(mark, /^[0-9a-f]{64}$/);
  assert.equal(mark, model.debtsFingerprint([...three].reverse().map((d) => ({ ...d, name: "x" }))));
  assert.notEqual(mark, model.debtsFingerprint(three.slice(1)));

  // Another person has not received anything. The same one with a corrected name has.
  const sent = { name: "احمد", phone: "+93700000001", words: "w", sentAt: 5, sentList: mark };
  assert.equal(model.withPerson(sent, "احمد شاه", "+93700000001").sentAt, 5);
  assert.equal(model.withPerson(sent, "احمد", "+93700000009").sentAt, 0);
  assert.deepEqual(model.withPerson(sent, " ", "+93700000001"), model.NOBODY);
  // A name that nobody can see is no name.
  for (const name of ["\u200b", " \u200c\u2060 ", "\u3164", "\u00ad\ufe0f", "\t\n", "\u{e0100}", "\u034f\u115f\u1160\u17b4\u17b5\u180b\u180f\uffa0\u{e0fff}"]) {
    assert.equal(model.isDebtsAfterName(name), false, JSON.stringify(name));
    assert.equal(model.cleanDebtsAfter({ ...sent, name }).name, "");
  }
  for (const name of ["احمد", "می\u200cوند", "A", "احمد 2", "葛\u{e0100}"]) assert.ok(model.isDebtsAfterName(name));
}

const steps: Record<string, () => Promise<void>> = {
  async words() {
    words();
  },

  async list() {
    const { installId } = await startApp(file("list"));
    await signIn(A, installId);
    const db = lib("db"), tx = lib("db-tx");
    const { readMyDebts, readDebtsSince } = lib("debts-after-list");
    await db.createSelfProfile("Owner", "Shop", "+93700123456", "AFN", ["AFN", "USD"], "inventory");
    tx.setLocalSelfUserIdCache((await db.getLocalSelf()).user_id);
    const vault = tx.getActiveVaultIdSync();
    assert.deepEqual(await readMyDebts(), { debts: [], waiting: false });

    const add = async (name: string, rows: [string, number, string?][]) => {
      const { id } = await db.createPerson(name, null, null);
      for (const [type, amount, currency] of rows)
        await db.createEntryDetailed(id, type, amount, "", currency ? { currency } : {});
      return id;
    };
    await add("Small", [["payment", 10.5]]);
    await add("Dollars", [["payment", 25, "USD"], ["debt", 4, "AFN"]]);
    const big = await add("Ahmad", [["payment", 9_000_000_000], ["debt", 1000]]);
    await add("Owes me", [["debt", 700]]);
    await add("Even", [["payment", 5], ["debt", 5]]);
    const { debts } = await readMyDebts();
    assert.deepEqual(debts.map((d: any) => [d.name, d.minor]), [["Ahmad", 8_999_999_000_00], ["Small", 1050], ["Dollars", 2500]]);

    // The same sum as Home, kaata by kaata.
    const home = lib("multi-currency-view").currencyBalances(
      await db.listAllPeopleForSearch(vault, "AFN", { allCurrencies: true }), "AFN",
    );
    assert.deepEqual(
      lib("debts-after-model").debtTotals(debts).map((t: any) => [t.currency, t.minor / 100]),
      home.filter((row: any) => row.pay).map((row: any) => [row.currency, row.pay]),
    );

    // Since when: from the tally that turned the account, not from the first one.
    const turned = await add("Turned", [["payment", 3], ["debt", 9], ["payment", 20]]);
    const at = (amount: number, time: number) =>
      database.prepare("UPDATE entries SET created_at=? WHERE amount_afn=? AND relationship_id=(SELECT id FROM relationships WHERE user_b_id=?)").run(time, amount, turned);
    at(3, 1000); at(9, 2000); at(20, 3000);
    const now = (await readMyDebts()).debts;
    const since = await readDebtsSince(now);
    assert.equal(since.get(now.find((d: any) => d.personId === turned)), 3000);
    assert.ok(since.has(now.find((d: any) => d.personId === big)));

    // In a kaata where I am only a member, the debts belong to its owner.
    const seat = (who: string, role: string) =>
      database.prepare(
        `INSERT OR REPLACE INTO vault_members_mirror(vault_id,account_id,role,accepted_at) VALUES(?,?,?,1)`,
      ).run(vault, who, role);
    database.prepare("DELETE FROM vault_members_mirror").run();
    assert.equal((await readMyDebts()).debts.length, 4, "nobody's seat is saved: it is mine");
    seat(OTHER, "owner");
    assert.deepEqual((await readMyDebts()).debts, []);
    seat(A, "manager");
    assert.deepEqual((await readMyDebts()).debts, []);
    seat(A, "owner");
    assert.equal((await readMyDebts()).debts.length, 4);
    // A deleted kaata is out of the book.
    database.prepare("UPDATE vaults SET archived_at=1 WHERE id=?").run(vault);
    assert.deepEqual((await readMyDebts()).debts, []);
  },

  /** The most important proof: for each kaata the page adds up to "I owe" on Home, read
   * the way app/index.tsx reads it, after everything that can happen to a tally. */
  async home() {
    const { installId } = await startApp(file("home"));
    await signIn(A, installId);
    const db = lib("db"), tx = lib("db-tx"), corrections = lib("entry-corrections");
    const view = lib("multi-currency-view"), currency = lib("currency"), scopes = lib("home-scope");
    const { currencyLine } = lib("currency-lines"), { formatMinorAmount } = lib("money");
    const { readMyDebts, readDebtsSince } = lib("debts-after-list");
    const { debtTotals } = lib("debts-after-model");
    await db.createSelfProfile("Owner", "First", "+93700123456", "AFN", ["AFN", "USD"], "inventory");
    tx.setLocalSelfUserIdCache((await db.getLocalSelf()).user_id);
    const first = tx.getActiveVaultIdSync();
    const run = (sql: string, ...args: unknown[]) => database.prepare(sql).run(...args);
    const key = tx.getAppMetaSync("mesh_device_ed25519_pubkey");
    /** As app/vault/new.tsx makes one. */
    const kaata = async (name: string, code: string) => {
      const id = randomUUID(), now = Date.now();
      await lib("vault-initial-currencies").createVaultWithCurrencies(
        { vaultId: id, currency: code, enabledCurrencies: [code], expectedSignerPubkey: key, accountId: A },
        async (at: any) => {
          await at.runAsync(
            `INSERT INTO vaults(id,name,currency,created_at,updated_at,is_default,account_id,
               vault_epoch,hlc_logical,hlc_wall_ms,vault_trust_anchor_pubkey) VALUES (?,?,?,?,?,0,?,0,0,0,?)`,
            id, name, code, now, now, A, key,
          );
          await at.runAsync("INSERT INTO shop_profile(vault_id,shop_name,created_at,updated_at) VALUES (?,?,?,?)", id, name, now, now);
          await at.runAsync("INSERT INTO vault_members_mirror(vault_id,account_id,role,accepted_at) VALUES (?,?,'owner',?)", id, A, now);
        },
      );
      return id;
    };
    /** Opening a kaata brings its currency with it. */
    const open = async (vault: string) => {
      await tx.setActiveVaultId(vault);
      await currency.applyVaultCurrency(vault);
    };
    const second = await kaata("Second", "IRR");
    const theirs = await kaata("Theirs", "AFN");
    const deleted = await kaata("Deleted", "AFN");
    const arriving = await kaata("Arriving", "AFN");

    const add = async (name: string, rows: [string, number, string?][] = []) => {
      const { id } = await db.createPerson(name, null, null);
      const tallies: string[] = [];
      for (const [type, amount, code] of rows)
        tallies.push((await db.createEntryDetailed(id, type, amount, "", code ? { currency: code } : {})).entry_id);
      return { id, tallies };
    };
    const relationship = (id: string) =>
      database.prepare("SELECT id FROM relationships WHERE user_b_id=? AND archived_at IS NULL").pluck().get(id) as string;

    /** "I owe" on Home for the kaata that is open, by the steps of its load(). */
    const home = async (vault: string) => {
      await open(vault);
      const scope = scopes.customerScope();
      assert.ok(scope, "Home may show this kaata");
      const code = currency.getCurrentCurrencyCode();
      const people = await db.listAllPeopleForSearch(vault, code, { allCurrencies: true });
      const lines = view.currencyBalances(people, code).map(currencyLine);
      return Object.fromEntries(
        lines
          .filter((line: any) => line.pay || line.pending)
          .map((line: any) => [line.currency, line.pending ? "…" : formatMinorAmount(Number(line.pay))]),
      );
    };
    /** The same from the page, one kaata of it. */
    const page = (list: any, vault: string) =>
      Object.fromEntries(
        debtTotals(list.debts.filter((debt: any) => debt.vaultId === vault)).map((total: any) => [
          total.currency,
          formatMinorAmount(total.minor),
        ]),
      );
    const equal = async (expected: Record<string, Record<string, string>>, why: string) => {
      const list = await readMyDebts();
      for (const vault of [first, second]) {
        const here = await home(vault);
        assert.deepEqual(page(list, vault), here, `${why}: the page and Home`);
        assert.deepEqual(here, expected[vault === first ? "first" : "second"], `${why}: counted by hand`);
      }
      assert.ok(list.debts.every((debt: any) => [first, second].includes(debt.vaultId)), why);
      assert.equal(list.waiting, false, why);
      return list;
    };

    await open(first);
    await add("Small", [["payment", 10.55]]);
    const both = await add("Two currencies", [["payment", 25.1, "USD"], ["debt", 4]]);
    const big = await add("Billions", [["payment", 9_000_000_000], ["payment", 8_500_000_000.99], ["debt", 1000]]);
    await add("Owes me", [["debt", 700], ["debt", 3, "USD"]]);
    await add("Even", [["payment", 5], ["debt", 5]]);
    await open(second);
    await add("Rial and Toman", [["payment", 500_000, "IRR"], ["payment", 7_000, "IRT"], ["debt", 50_000, "IRR"]]);
    await add("Goldsmith", [["payment", 1500.25, "AUM"], ["payment", 2.5, "XAU"], ["debt", 0.5, "XAU"], ["payment", 40, "AGM"]]);
    await add("Gold for me", [["debt", 90, "AUM"]]);
    const metal = { IRR: "450,000", IRT: "7,000", AUM: "1,500.25", XAU: "2", AGM: "40" };
    await equal({ first: { AFN: "17,499,999,011.54", USD: "25.10" }, second: metal }, "several currencies");

    // Changed, deleted, brought back and moved.
    await open(first);
    const wrong = await add("Wrong person", [["payment", 60], ["payment", 40]]);
    const right = await add("Right person", [["debt", 15]]);
    await db.updateEntry(wrong.tallies[0], 61, "");
    const undo = await corrections.deleteEntryWithUndo(wrong.tallies[1]);
    assert.ok(undo.ok);
    // 17,499,999,011.54 + 61
    let list = await equal({ first: { AFN: "17,499,999,072.54", USD: "25.10" }, second: metal }, "changed and deleted");
    await open(first);
    const moved = await corrections.moveEntryToPerson(wrong.tallies[0], right.id);
    assert.ok(moved.ok, JSON.stringify(moved));
    // 61 went to somebody who owed 15, so 46 is left.
    list = await equal({ first: { AFN: "17,499,999,057.54", USD: "25.10" }, second: metal }, "moved");
    const at = (id: string) => list.debts.filter((debt: any) => debt.personId === id).map((debt: any) => debt.minor);
    assert.deepEqual([at(wrong.id), at(right.id)], [[], [4600]]);
    assert.deepEqual([at(both.id), at(big.id)], [[2510], [1749999900099]]);

    // Settled, and hidden from the list. Settled and owed again.
    await open(first);
    const settled = await add("Settled", [["payment", 80], ["debt", 80]]);
    const again = await add("Owed again", [["payment", 30], ["debt", 30]]);
    for (const { id } of [settled, again])
      await lib("event-log").appendEntrySettled({ relationshipId: relationship(id), currency: "AFN" });
    await db.setAppMeta(lib("customer-list").hiddenSettledCustomersKey(A, first), JSON.stringify([settled.id, again.id]));
    await db.createEntryDetailed(again.id, "payment", 9, "", {});
    list = await equal({ first: { AFN: "17,499,999,066.54", USD: "25.10" }, second: metal }, "settled and hidden");
    assert.deepEqual([at(settled.id), at(again.id)], [[], [900]]);
    assert.ok((await readDebtsSince(list.debts)).size === list.debts.length, "since when is known for all of them");

    // Removed from the list: Home stops counting them, and so does the page.
    await open(first);
    const removed = await add("Removed", [["payment", 1000]]);
    await equal({ first: { AFN: "17,500,000,066.54", USD: "25.10" }, second: metal }, "before the removal");
    await open(first);
    await db.archivePerson(removed.id);
    list = await equal({ first: { AFN: "17,499,999,066.54", USD: "25.10" }, second: metal }, "removed from the list");
    assert.deepEqual(at(removed.id), []);

    // Shared accounts, through the app's own sync: what was carried over is counted once,
    // a tally that was refused or taken back not at all.
    await open(first);
    const ms = Date.now() - 60_000;
    const books = new Map<string, { closed: number | null; entries: any[] }>();
    const put = (tab: string, by: "a" | "b", direction: string, amount: string, more: object = {}) => {
      const { entries } = books.get(tab)!;
      const entry: any = {
        id: randomUUID(), seq: entries.length + 1, rev: entries.length + 1, created_by: by, direction, amount,
        kind: "entry", note: null, occurred_at_ms: ms + entries.length, created_at_ms: ms + entries.length,
        status: "accepted", status_at_ms: ms, dispute_reason: null, voids_entry_id: null, voided_by_entry_id: null,
        author_account_id: by === "a" ? A : B, ...more,
      };
      entries.push(entry);
      return entry;
    };
    phone.server = (method, url) => {
      if (url === "/v1/sync/capabilities") return { multi_currency: true, multi_currency_tabs: true };
      const tab = url.split("/")[3], book = books.get(tab);
      if (method !== "GET" || !book) return undefined;
      const party = { joined_at_ms: ms, linked_at_ms: ms, bound: true };
      return {
        tab: {
          id: tab, group_id: null, recording_mode: "review", currency: "AFN", rev: book.entries.length,
          created_at_ms: ms, closed_at_ms: book.closed, closed_by: book.closed ? "a" : null, you: "a",
          parties: { a: { label: "Shop", ...party }, b: { label: "Other", ...party } },
          balance: { a: "0", b: "0" }, pending_for_you: 0, unjoined_invitation: false,
        },
        entries: book.entries, settlements: [], full: true,
      };
    };
    const share = (person: string, synced: number | null) => {
      const tab = randomUUID();
      books.set(tab, { closed: null, entries: [] });
      run(
        `INSERT INTO tab_links(tab_id,vault_id,relationship_id,role,currency,recording_mode,recording_mode_known,
           other_joined_at,unjoined_invitation,linked_at,last_synced_at,rev) VALUES (?,?,?,'a','AFN','review',1,?,0,?,?,0)`,
        tab, first, relationship(person), ms, Date.now(), synced,
      );
      return tab;
    };
    const { syncTab } = lib("tabs/sync");
    require("expo-network").getNetworkStateAsync = async () => ({ isConnected: true, isInternetReachable: true });
    const shared = await add("Shared", [["payment", 120]]);
    const one = share(shared.id, ms);
    put(one, "a", "b_to_a", "120", { kind: "opening" });
    put(one, "b", "b_to_a", "300");
    put(one, "a", "a_to_b", "50");
    put(one, "b", "b_to_a", "77", { status: "disputed", dispute_reason: "wrong" });
    const back = put(one, "b", "b_to_a", "88");
    back.voided_by_entry_id = put(one, "b", "a_to_b", "88", { kind: "void", voids_entry_id: back.id }).id;
    const closed = await add("Closed", [["payment", 2]]);
    const two = share(closed.id, ms);
    put(two, "a", "b_to_a", "2", { kind: "opening" });
    put(two, "b", "b_to_a", "11");
    books.get(two)!.closed = ms + 5;
    await syncTab(one, first);
    await syncTab(two, first);
    // 120 + 300 - 50 = 370, and 2 + 11 = 13.
    list = await equal({ first: { AFN: "17,499,999,449.54", USD: "25.10" }, second: metal }, "shared accounts");
    assert.deepEqual([at(shared.id), at(closed.id)], [[37000], [1300]]);
    // One that waits for an answer: whatever Home counts, the page counts.
    put(one, "b", "b_to_a", "40", { status: "pending", status_at_ms: null });
    await syncTab(one, first);
    list = await readMyDebts();
    assert.deepEqual(page(list, first), await home(first), "a tally that waits for an answer");

    // A shared account that never arrived: Home shows "…", and the page gives no total.
    await open(first);
    const late = await add("Not here yet", [["payment", 70]]);
    share(late.id, null);
    list = await readMyDebts();
    assert.deepEqual(await home(first), { AFN: "…", USD: "25.10" });
    assert.equal(list.waiting, true);
    assert.ok(!list.debts.some((debt: any) => debt.personId === late.id));
    run("UPDATE tab_links SET last_synced_at=? WHERE last_synced_at IS NULL", ms);
    assert.equal((await readMyDebts()).waiting, false);

    // Kaatas that aren't mine: I am a member, and Home shows their "I owe" to me too.
    await open(theirs);
    await add("Their supplier", [["payment", 555]]);
    run("UPDATE vault_members_mirror SET role='manager' WHERE vault_id=? AND account_id=?", theirs, A);
    run("INSERT INTO vault_members_mirror(vault_id,account_id,role,accepted_at) VALUES (?,?,'owner',1)", theirs, B);
    lib("use-vault-role").invalidateVaultRoleCache(theirs);
    assert.deepEqual(await home(theirs), { AFN: "555" });
    assert.deepEqual(page(await readMyDebts(), theirs), {}, "the debts of a kaata belong to its owner");

    // Deleted, by its owner. It can be brought back, and then it counts again.
    await open(deleted);
    await add("Old supplier", [["payment", 5]]);
    assert.deepEqual(page(await readMyDebts(), deleted), { AFN: "5" });
    run("UPDATE vaults SET archived_at=? WHERE id=?", Date.now(), deleted);
    assert.deepEqual(page(await readMyDebts(), deleted), {});
    assert.equal((await readMyDebts()).waiting, false, "a deleted kaata is not missing");

    // Still arriving from the cloud. No list of kaatas has it, so the page must say so.
    await open(arriving);
    await add("Supplier there", [["payment", 6]]);
    assert.deepEqual(page(await readMyDebts(), arriving), { AFN: "6" });
    const mark = (name: string, value: string | null) =>
      value === null ? run("DELETE FROM app_meta WHERE key=?", name) : run("INSERT OR REPLACE INTO app_meta(key,value) VALUES (?,?)", name, value);
    mark(`vault_restore:${arriving}`, "downloading");
    list = await readMyDebts();
    assert.deepEqual(page(list, arriving), {});
    assert.equal(list.waiting, true, "a kaata that is still arriving is named as missing");
    mark(`vault_restore:${arriving}`, null);
    assert.equal((await readMyDebts()).waiting, false);
    mark(`vault_restore:${theirs}`, "downloading");
    assert.equal((await readMyDebts()).waiting, false, "somebody else's kaata is not missed");
    mark(`vault_restore:${theirs}`, null);
    for (const [name, value, waiting] of [
      [`vault_recovery_pending:${A}`, randomUUID(), true],
      [`vault_recovery_pending:${A}`, "", false],
      [`vault_recovery_pending:${A}`, `${first},${theirs}`, true],
      [`vault_recovery_pending:${A}`, `${theirs},${deleted}`, false],
      [`vault_recovery_pending:${B}`, randomUUID(), false],
      [`restore_skipped_for_account_${A}`, "1", true],
      [`restore_skipped_for_account_${A}`, "", false],
    ] as const) {
      mark(name, value);
      assert.equal((await readMyDebts()).waiting, waiting, `${name}=${value}`);
      mark(name, null);
    }

    // The phone has not confirmed a kaata yet: a currency change that waits for an answer,
    // was sent without a reply or was put on hold, and a restored backup before its first pull.
    const install = tx.getInstallIdSync(), id = randomUUID();
    const before = await readMyDebts();
    for (const [name, value, waiting] of [
      [`rial_review:${first}:${A}:${install}:${id}`, "{}", true],
      [`rial_review:${first}:${A}:${install}:${id}`, "not readable", true],
      [`rial_review:${first}:${A}:${install}:${id}`, '{"answered":true}', false],
      [`rial_review:${theirs}:${A}:${install}:${id}`, "{}", false],
      [`rial_attempt:${A}:${install}:${second}`, "never read", true],
      [`rial_attempt:${B}:${install}:${second}`, "never read", false],
      [`rial_attempt:${A}:${install}:${theirs}`, "never read", false],
      [`rial_hold:${second}`, "7:IRR", true],
      [`rial_hold:${theirs}`, "7:IRR", false],
      [`portable_pull:${first}`, "1", false],
    ] as const) {
      mark(name, value);
      const now = await readMyDebts();
      assert.equal(now.waiting, waiting, `${name}=${value}`);
      assert.deepEqual(now.debts, before.debts, "and no draft is added to a balance");
      mark(name, null);
    }
    run("UPDATE vaults SET registered_with_server_at=1 WHERE id=?", first);
    assert.equal((await readMyDebts()).waiting, false);
    mark(`portable_pull:${first}`, "1");
    assert.equal((await readMyDebts()).waiting, true, "only a kaata the server knows waits for its first pull");
    mark(`portable_pull:${first}`, null);
  },

  /** Whose row it is, on one phone with several accounts. */
  async accounts() {
    await startApp(file("phone"));
    const s = lib("debts-after-store"), m = lib("debts-after-model"), tx = lib("db-tx");
    const set = (change: any) => s.saveDebtsAfter(s.debtsAfterScope(), change);
    const name = () => s.currentDebtsAfter().name;
    const local = m.debtsAfterKey(null), ofA = m.debtsAfterKey(A);

    // Nobody signed in, no internet.
    phone.server = offline;
    assert.equal(s.debtsAfterScope(), null, "nobody, until the session was read");
    await look();
    await set((now: any) => m.withPerson(now, " احمد ", "+93700000001"));
    await set((now: any) => ({ ...now, words: "Papers in the shop\r\n" }));
    assert.deepEqual(JSON.parse(tx.getAppMetaSync(local)), {
      v: 1, name: "احمد", phone: "+93700000001", words: "Papers in the shop", sentAt: 0, sentList: "",
    });

    // The first sign-in takes it along, all or nothing.
    for (const key of ["account_id", ofA]) {
      database.exec(`CREATE TRIGGER cut BEFORE INSERT ON app_meta WHEN new.key='${key}' BEGIN SELECT RAISE(ABORT,'cut'); END`);
      await emailSignIn(A);
      assert.deepEqual([tx.getAppMetaSync("account_id"), rows()], [null, { [local]: "احمد" }], key);
      // A has a session, but the phone could not note it. The next one to sign in would
      // take along whatever A writes now, so the page stays closed.
      assert.deepEqual([s.debtsAfterScope(), s.currentDebtsAfter()], [null, m.NOBODY], key);
      database.exec("DROP TRIGGER cut");
      forgive(/^cut/);
    }
    // The old row cannot be deleted. Nobody sees it any more.
    database.exec(`CREATE TRIGGER cut BEFORE DELETE ON app_meta WHEN old.key='${local}' BEGIN SELECT RAISE(ABORT,'cut'); END`);
    let told = 0;
    const stop = tx.onAccountIdentityChanged(() => told++);
    await emailSignIn(A);
    stop();
    database.exec("DROP TRIGGER cut");
    forgive(/^cut/);
    assert.ok(told > 0);
    assert.deepEqual([name(), s.currentDebtsAfter().words], ["احمد", "Papers in the shop"]);
    assert.deepEqual(rows(), { [ofA]: "احمد", [local]: "احمد" });

    // Signed out: nobody, and no other row can be written. The next account gets nothing.
    const none = async (last: string) => {
      assert.deepEqual([s.debtsAfterScope(), s.currentDebtsAfter()], [null, m.NOBODY]);
      for (const scope of [ofA, local, m.debtsAfterKey(B)])
        if (scope !== last)
          await assert.rejects(s.saveDebtsAfter(scope, (now: any) => m.withPerson(now, "x", "")), s.DebtsAfterChanged);
    };
    await lib("auth").signOut();
    await none(ofA);
    // What A typed right before still reaches the row of A.
    await s.saveDebtsAfter(ofA, (now: any) => ({ ...now, words: "Papers at home" }));
    assert.equal(s.currentDebtsAfter().words, "");
    await emailSignIn(B);
    assert.deepEqual([s.debtsAfterScope(), name()], [m.debtsAfterKey(B), ""]);
    await assert.rejects(s.saveDebtsAfter(ofA, (now: any) => ({ ...now, words: "x" })), s.DebtsAfterChanged);
    await set((now: any) => m.withPerson(now, "B's person", ""));
    await lib("auth").signOut();
    await none(m.debtsAfterKey(B));
    await emailSignIn(A);
    assert.equal(s.currentDebtsAfter().words, "Papers at home");
    database.prepare("DELETE FROM app_meta WHERE key=?").run(local);

    // Removed is removed. Another person starts without the date of the last list.
    await s.removeDebtsAfter(s.debtsAfterScope());
    assert.deepEqual(s.currentDebtsAfter(), m.NOBODY);
    await set((now: any) => m.withPerson(now, "Ahmad", "+93700000001"));
    assert.deepEqual(rows(), { [ofA]: "Ahmad", [m.debtsAfterKey(B)]: "B's person" });
    // The account is not readable: not the same as a phone that never had one.
    const alone = compileUI("../debts-after-store", new Proxy({}, {
      has: () => true,
      get: (_target, key) =>
        key === "react" ? {} : key === "./db-tx" ? { ...tx, getFirstRowSync: () => null } : lib(String(key).slice(2)),
    }));
    assert.equal(alone.debtsAfterScope(), null);
  },

  /** The same phone after a restart, when the session does not belong to its account. */
  async sessions() {
    const own = JSON.parse(fs.readFileSync(path.join(root, "phone", "keychain.json"), "utf8"));
    const jwt = "kaata.session.jwt";
    phone.dir = file("phone");
    keychain.write(jwt, token(B, "x"));
    const { installId } = await startApp(file("phone"));
    const s = lib("debts-after-store"), m = lib("debts-after-model");
    const page = async () => {
      const { hooks } = await screen("../../app/debts-after-me", {});
      const seen = JSON.stringify(hooks.tree);
      hooks.unmount();
      return seen;
    };
    assert.equal(s.debtsAfterScope(), null, "nobody, until the session was read");
    for (const [why, session] of [
      ["the token of B, after a switch that was cut short", token(B, installId)],
      ["no token, after a sign-out that could not be noted, or in a copy of the phone", null],
      ["the token of another installation", token(A, B)],
      ["a token nobody can read", "x.y.z"],
    ] as const) {
      keychain.write(jwt, session);
      await look();
      assert.deepEqual([s.debtsAfterScope(), s.currentDebtsAfter()], [null, m.NOBODY], why);
      const seen = await page();
      assert.ok(seen.includes(lib("i18n").t("common.signInToContinue")), why);
      for (const secret of ["Ahmad", "DebtsAfterForm", "ActionPair", "debts-after-words"])
        assert.ok(!seen.includes(secret), `${why}: ${secret}`);
    }
    keychain.write(jwt, own[jwt]);
    await look();
    assert.equal(s.currentDebtsAfter().name, "Ahmad", "and there again for its owner, without internet");
    assert.ok((await page()).includes("Ahmad"));
  },

  /** Somebody signs in while a guest's write waits: before its turn, and right before the write. */
  async waits() {
    const { installId } = await startApp(file("waits"));
    const s = lib("debts-after-store"), m = lib("debts-after-model");
    await look();
    const scope = s.debtsAfterScope();
    const write = () => s.saveDebtsAfter(scope, (now: any) => m.withPerson(now, "Guest", ""));
    let open!: () => void;
    const turn = lib("projection").applyEventMutex.runExclusive(() => new Promise<void>((done) => (open = done)));
    const late = write();
    await signIn(A, installId);
    open();
    await turn;
    await assert.rejects(late, s.DebtsAfterChanged);

    database.prepare("DELETE FROM app_meta WHERE key='account_id'").run();
    const db = await lib("db-tx").getDb(), run = db.runAsync;
    db.runAsync = (sql: string, ...args: any[]) => {
      db.runAsync = run;
      assert.match(sql, /INSERT INTO app_meta/);
      database.prepare("INSERT INTO app_meta(key,value) VALUES('account_id',?)").run(A);
      return run(sql, ...args);
    };
    await assert.rejects(write(), s.DebtsAfterChanged);
    assert.deepEqual(rows(), {});
  },

  /** The page itself: who gets the list, and with which words. */
  async page() {
    const { installId } = await startApp(file("page"));
    await signIn(A, installId);
    const s = lib("debts-after-store"), m = lib("debts-after-model"), db = lib("db");
    await db.createSelfProfile("Owner", "Shop", "+93700123456", "AFN", ["AFN"], "inventory");
    lib("db-tx").setLocalSelfUserIdCache((await db.getLocalSelf()).user_id);
    const { id } = await db.createPerson("Karim", null, null);
    await db.createEntry(id, "payment", 5, "");
    const set = (change: any) => s.saveDebtsAfter(s.debtsAfterScope(), change);
    await set((now: any) => ({ ...m.withPerson(now, "Ahmad", "+93700000001"), words: "old words" }));

    const vault = lib("db-tx").getActiveVaultIdSync();
    let dropped = 0, reads = 0, at = 0, broken = false;
    let during: (() => unknown) | null = null;
    /** At the first or the second time that Send or PDF reads everything. */
    const on = (read: number, what: () => unknown) => {
      [reads, at, during] = [0, read, what];
    };
    const list = lib("debts-after-list");
    const opened: string[] = [], toasts: string[] = [], printed: string[] = [];
    require("react-native").Linking = { openURL: async (url: string) => void opened.push(decodeURIComponent(url)) };
    for (const [name, own] of [
      ["export/pdf", { vazirmatnCss: async () => "", renderHtmlPdf: async (html: string) => (printed.push(html), { delete: () => dropped++ }) }],
      ["export/data", { saveExportFile: async ({ assertCurrent }: any) => (assertCurrent(), { via: "downloads", name: "x.pdf" }) }],
      ["debts-after-list", {
        readMyDebts: async () => {
          if (during && ++reads === at) await during();
          return list.readMyDebts();
        },
      }],
    ] as const) {
      const real = lib(name);
      require.cache[require.resolve(`../${name}`)]!.exports = { ...real, ...own };
    }
    const { hooks, press, type, find } = await screen("../../app/debts-after-me", {
      "../lib/debts-after-list": {
        readMyDebts: async () => {
          if (broken) throw new Error("not readable");
          return list.readMyDebts();
        },
      },
      "../components/Toast": { useToast: () => ({ push: (text: string) => toasts.push(text) }) },
    });
    const { en } = lib("debts-after-copy").debtsAfterCopy;
    const send = () => press((props) => props.main, "main");
    const save = () => press((props) => props.other && props.main, "other");
    /** What left the phone: messages, and pages that were drawn and not thrown away. */
    const out = () => [opened.length, printed.length - dropped];

    // Typed a moment ago, and it goes along.
    type("debts-after-words", "new words");
    await send();
    assert.equal(opened.length, 1);
    assert.ok(opened[0].startsWith("whatsapp://send?phone=93700000001&") && opened[0].includes("new words"));
    assert.ok(s.currentDebtsAfter().sentAt > 0);

    // While it works nothing can be typed, also before the page has painted the lock.
    on(1, () => {
      hooks.render();
      assert.equal(find("debts-after-words").props.editable, false);
      assert.equal(nodes(hooks.tree).find((node) => node.props.label === en.change)!.props.disabled, true);
      type("debts-after-words", "typed at the tap");
    });
    await send();
    assert.deepEqual(opened.map((url) => url.includes("new words")), [true, true]);
    assert.deepEqual([find("debts-after-words").props.value, s.currentDebtsAfter().words], ["new words", "new words"]);
    assert.equal(find("debts-after-words").props.editable, true);

    // Another person, or nobody, by the time it would open: nothing opens, for nobody.
    const person = async () => {
      await set((now: any) => ({ ...m.withPerson(now, "Ahmad", "+93700000001"), words: "new words" }));
      hooks.render();
    };
    const seat = (role: string) =>
      database.prepare("INSERT OR REPLACE INTO vault_members_mirror(vault_id,account_id,role,accepted_at) VALUES(?,?,?,1)").run(vault, A, role);
    for (const go of [send, save])
      for (const read of [1, 2]) {
        for (const change of [
          (now: any) => m.withPerson(now, "Nadir", "+93700000009"),
          (now: any) => m.withPerson(now, "Ahmad", "+93700000008"),
          () => m.NOBODY,
        ]) {
          await person();
          on(read, () => set(change));
          await go();
          assert.deepEqual([out(), toasts], [[2, 0], []], `${change} ${read}`);
        }
        // Signed out, or somebody else's session.
        await person();
        const jwt = keychain.read()["kaata.session.jwt"];
        on(read, async () => {
          keychain.write("kaata.session.jwt", token(B, installId));
          await look();
        });
        await go();
        assert.deepEqual([out(), toasts], [[2, 0], []], `another session ${read}`);
        keychain.write("kaata.session.jwt", jwt);
        await look();
        hooks.render();
      }
    // Other words, a new tally or a lost seat between the two reads.
    for (const go of [send, save]) {
      for (const [change, undo] of [
        [() => set((now: any) => ({ ...now, words: "other words" })), async () => {}],
        [() => db.createEntry(id, "payment", 1, ""), async () => {}],
        [() => seat("manager"), () => seat("owner")],
      ] as const) {
        await person();
        on(2, change);
        await go();
        assert.deepEqual([out(), toasts], [[2, 0], []], String(change));
        await undo();
      }
    }
    // The second read fails. The page shows that, instead of numbers that may be old.
    const shown = (text: string) => nodes(hooks.tree).some((node) => node.props?.children === text);
    for (const go of [send, save])
      for (const what of ["list", "row"]) {
        await person();
        const handle = await lib("db-tx").getDb(), first = handle.getFirstAsync;
        on(2, () => {
          if (what === "list") throw new Error("not readable");
          handle.getFirstAsync = (sql: string, ...args: any[]) =>
            args[0] === s.debtsAfterScope() ? Promise.reject(new Error("not readable")) : first(sql, ...args);
        });
        toasts.length = 0;
        await go();
        handle.getFirstAsync = first;
        assert.deepEqual([out(), toasts.length], [[2, 0], 1], what);
      }
    broken = true;
    lib("ledger-events").emitLedgerApplied(vault, "remote", "a test");
    await new Promise((done) => setTimeout(done, 600));
    hooks.render();
    assert.ok(shown(en.failed) && !shown("Karim"));
    broken = false;
    await press((props) => props.label === lib("i18n").t("common.retry"));
    assert.ok(shown("Karim"));
    // A seat that changes is read again without a new tally.
    seat("manager");
    lib("use-vault-role").invalidateVaultRoleCache(vault);
    await new Promise((done) => setTimeout(done, 600));
    hooks.render();
    assert.ok(shown(en.none) && !shown("Karim"));
    seat("owner");
    lib("use-vault-role").invalidateVaultRoleCache(vault);
    await new Promise((done) => setTimeout(done, 600));
    hooks.render();
    assert.ok(shown("Karim"));
    [opened.length, printed.length, toasts.length, dropped, during] = [1, 0, 0, 0, null];

    // The phone is full: neither goes out with the older words, and nothing typed is lost.
    await set((now: any) => ({ ...m.withPerson(now, "Ahmad", "+93700000001"), words: "new words" }));
    hooks.render();
    full(true);
    type("debts-after-words", "newest words");
    for (const go of [send, save]) await go();
    assert.deepEqual([opened.length, printed.length, toasts.length], [1, 0, 2]);
    assert.equal(s.currentDebtsAfter().words, "new words");
    full(false);
    await save();
    assert.equal(s.currentDebtsAfter().words, "newest words");
    assert.ok(printed.length === 1 && printed[0].includes("newest words"));

    // Leaving tries once more.
    full(true);
    type("debts-after-words", "last words");
    await find("debts-after-words").props.onBlur();
    await rest();
    assert.equal(toasts.filter((text) => text === lib("i18n").t("entry.saveFailed")).length, 3);
    full(false);
    hooks.unmount();
    await rest();
    assert.equal(s.currentDebtsAfter().words, "last words");

    // The session ends while the last words wait for their turn, and the page closes.
    const again = await screen("../../app/debts-after-me", {});
    let done!: () => void;
    const turn = lib("projection").applyEventMutex.runExclusive(() => new Promise<void>((end) => (done = end)));
    again.type("debts-after-words", "very last words");
    await new Promise((wait) => setTimeout(wait, 300));
    const jwt = keychain.read()["kaata.session.jwt"];
    keychain.write("kaata.session.jwt", null);
    await look();
    again.hooks.unmount();
    done();
    await turn;
    await rest();
    assert.equal(s.currentDebtsAfter().words, "", "nobody sees them meanwhile");
    keychain.write("kaata.session.jwt", jwt);
    await look();
    assert.equal(s.currentDebtsAfter().words, "very last words", "and their owner finds them");

    // One write after the other, and the last words win.
    const written: string[] = [];
    let running = 0;
    const draft = s.draftOf(async (words: string) => {
      assert.equal(++running, 1);
      await rest();
      running--;
      written.push(words);
    });
    await draft.keep();
    draft.set("a");
    const first = draft.keep();
    await new Promise((done) => setTimeout(done, 20));
    draft.set("b");
    await Promise.all([first, draft.keep()]);
    assert.deepEqual([written, draft.open], [["a", "b"], false]);

    // Something is missing: the page has no total, and says so above the list.
    const seen = async (waiting: boolean) => {
      const page = await screen("../../app/debts-after-me", {
        "../lib/debts-after-list": { ...list, readMyDebts: async () => ({ ...(await list.readMyDebts()), waiting }) },
      });
      const all = nodes(page.hooks.tree);
      page.hooks.unmount();
      const at = (text: string) => all.findIndex((node) => node.props?.children === text);
      return { totals: all.filter((node) => node.type === "MoneyFigure").length, note: at(en.waiting), debt: at("Karim") };
    };
    assert.equal((await seen(false)).totals, 1);
    const open = await seen(true);
    assert.ok(open.totals === 0 && open.note > 0 && open.note < open.debt);
  },

  /** The form: a name that can be seen, and the country that stands in it. */
  async form() {
    await startApp(file("form"));
    const saved: string[][] = [];
    const contacts = [
      { id: "1", name: "Without a country", phone: "0301 0000001" },
      { id: "2", name: "With one", phone: "+971500000002" },
      { id: "3", name: "With a hint", phone: "0700000003", countryCode: "AF" },
      { id: "4", name: "No number", phone: null },
    ];
    lib("phone").setCurrentDefaultCountryCode("PK");
    const props = {
      initial: { name: "", phone: "" }, otherLabel: "Later", onOther() {}, focusInput() {}, blurInput() {},
      onSave: async (...value: string[]) => void saved.push(value),
    };
    const open = () =>
      screen("../../components/DebtsAfterForm", {
        "../lib/use-device-contacts": { useDeviceContacts: () => ({ access: { granted: true, contacts }, requestAccess() {} }) },
        "../lib/search": { searchContacts: () => contacts },
      }, (exports) => exports.DebtsAfterForm(props));
    const { type, find, press, hooks } = await open();
    const save = () => press((props) => props.label === "Save");
    for (const name of ["", " ", "\u200b", "\u200c\u2060"]) {
      type("debts-after-name", name);
      await save();
      assert.ok(find("debts-after-name").props.error, JSON.stringify(name));
    }
    type("debts-after-name", "Ahmad");
    type("debts-after-phone", "+000000000");
    await save();
    assert.equal(find("debts-after-phone").props.error, lib("i18n").t("personAdd.phone.invalid"));
    assert.deepEqual(saved, []);
    hooks.unmount();
    for (const [name, number] of [
      ["Without a country", "+923010000001"], ["With one", "+971500000002"],
      ["With a hint", "+93700000003"], ["No number", ""],
    ]) {
      const form = await open();
      await form.press((props) => props.icon === "people-outline");
      await form.press((props) => props.icon === "person-outline" && props.label === name);
      await form.press((props) => props.label === "Save");
      assert.deepEqual(saved.at(-1), [name, number]);
      form.hooks.unmount();
    }
  },

  /** The question in the setup: only a first person, and Back is Later. */
  async setup() {
    const { installId } = await startApp(file("setup"));
    const s = lib("debts-after-store"), m = lib("debts-after-model");
    const routes: any[] = [];
    let back = () => false;
    require("react-native").BackHandler = {
      addEventListener: (_name: string, handler: () => boolean) => ((back = handler), { remove() {} }),
    };
    const open = () =>
      screen("../../app/onboarding/debts", {
        "expo-router": {
          useRouter: () => ({ replace: (to: any) => routes.push(to.pathname) }),
          useLocalSearchParams: () => ({ name: "Shop" }),
        },
      });
    const form = (page: any) => nodes(page.hooks.tree).find((node) => node.type === "DebtsAfterForm")!.props;
    // Without an account it is asked too.
    await look();
    let page = await open();
    assert.deepEqual([routes, !!form(page)], [[], true]);
    page.hooks.unmount();
    await signIn(A, installId);
    page = await open();
    assert.equal(back(), true);
    assert.deepEqual([routes, s.currentDebtsAfter().name], [["/onboarding/success"], ""]);
    page = await open();
    await form(page).onSave("Ahmad", "");
    assert.deepEqual([routes.length, s.currentDebtsAfter().name], [2, "Ahmad"]);
    // Named meanwhile: that person and the words stay.
    await s.removeDebtsAfter(s.debtsAfterScope());
    page = await open();
    await s.saveDebtsAfter(s.debtsAfterScope(), (now: any) => ({ ...m.withPerson(now, "Nadir", ""), words: "w" }));
    await form(page).onSave("Another", "+93700000009");
    assert.deepEqual([s.currentDebtsAfter().name, s.currentDebtsAfter().words], ["Nadir", "w"]);
    routes.length = 0;
    await open();
    assert.deepEqual(routes, ["/onboarding/success"], "somebody is named, so it is not asked");
    await s.removeDebtsAfter(s.debtsAfterScope());
    keychain.write("kaata.session.jwt", null);
    await look();
    await open();
    assert.equal(routes.length, 2, "not certain whose phone it is, so it is not asked");
  },

  /** What a backup carries: nothing of it, from nobody. */
  async backup() {
    phone.server = offline;
    await startApp(file("phone"));
    const s = lib("debts-after-store");
    await look();
    assert.equal(s.currentDebtsAfter().name, "Ahmad", "written without internet, and there after a restart");
    for (const [account, name] of [[A, "Zmaray"], [B, "Tooryalai"], [null, "Baryalai"]] as const) await row(account, name);
    const db = lib("db");
    await db.createSelfProfile("Owner", "Shop", "+93700123456", "AFN", ["AFN"], "inventory");
    lib("db-tx").setLocalSelfUserIdCache((await db.getLocalSelf()).user_id);
    const { id } = await db.createPerson("Karim", null, null);
    await db.createEntry(id, "payment", 5, "");
    const copy = await lib("personal-backup-db").createPersonalBackupSnapshot(true, {
      requireData: true, localOnly: true, expectedSession: await look(),
    });
    fs.writeFileSync(file("backup.db"), copy.file.bytesSync());
    // The database, and every readable table that goes to Drive and into the ZIP beside it.
    const files = [fs.readFileSync(file("backup.db")), ...Object.values(copy.readableTables).map((table: any) => Buffer.from(table))];
    assert.ok(files.length > 1 && files.every((bytes) => bytes.length) && files.some((bytes) => bytes.includes("Karim")));
    for (const secret of ["Zmaray", "Tooryalai", "Baryalai", "debts_after_me"])
      assert.ok(files.every((bytes) => !bytes.includes(secret)), `${secret} stays here`);
    copy.dispose();
    assert.equal(Object.keys(rows()).length, 3);
  },

  async restore() {
    // A person who was deleted here stays deleted.
    await stage("restoring", { [A]: null, [B]: "B's person", "": "Local" });
  },
  async restored() {
    phone.server = noVaults;
    assert.equal((await startApp(file("restoring"))).restored, true);
    const s = lib("debts-after-store"), m = lib("debts-after-model");
    await look();
    assert.deepEqual(rows(), { [m.debtsAfterKey(A)]: "", [m.debtsAfterKey(B)]: "B's person", [m.debtsAfterKey(null)]: "Local" });
    assert.equal(s.currentDebtsAfter().name, "");
    assert.equal(database.prepare("SELECT COUNT(*) FROM users WHERE display_name='Karim'").pluck().get(), 1);
    await lib("db").resetAllLocalData();
    await lib("db-tx").getDb();
    assert.deepEqual(rows(), {}, "wiping the phone wipes it");
  },

  /** The person is deleted after the restore was prepared. */
  async restoreLate() {
    await stage("late", { [A]: "Ahmad" });
    const s = lib("debts-after-store");
    await s.removeDebtsAfter(s.debtsAfterScope());
  },
  async restoredLate() {
    phone.server = noVaults;
    await assert.rejects(startApp(file("late")), (error: any) => error.code === "sessionChanged");
    assert.equal((await startApp(file("late"))).restored, false, "the next start is an ordinary one");
    await look();
    assert.deepEqual(rows(), { [lib("debts-after-model").debtsAfterKey(A)]: "" });
  },
};

if (step) {
  const warn = console.warn;
  console.warn = (...args) => /^\[/.test(String(args[0])) || warn(...args);
  steps[step]()
    .then(() => {
      assert.deepEqual(databaseErrors, []);
      process.exit(0);
    })
    .catch((error) => {
      console.error(error, databaseErrors);
      process.exit(1);
    });
} else {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-debts-"));
  try {
    for (const name of Object.keys(steps)) {
      const { status } = spawnSync(process.execPath, [...process.execArgv, __filename, folder, name], {
        stdio: "inherit",
      });
      assert.equal(status, 0, `It failed at "${name}"`);
    }
    console.log("Debts after me selftest passed");
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}
