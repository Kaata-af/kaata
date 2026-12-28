// SQLite regression tests for the bill and transaction screens. Only the network,
// native controls and navigation are simulated. Run after the isolated UI tests.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { database, databaseErrors, lib, signIn, startApp } from "./headless-phone";
import { compileUI, uiHooks, nodes, jsx, deferred } from "./ui-fixture";
import { barIn, linesIn, recordBar } from "./bill-fixture";
import { editWords, plain } from "./edit-words-fixture";
import type { BookTransaction } from "../transaction-model";
import type { BillReplacementNote } from "../bill-replacement";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";

// ── server with the rules of bill_replacement.go / book_transactions.go ──
class Server {
  rev = 0;
  rows = new Map<string, any>();
  refusals = new Map<string, any>();
  claims: any[] = [];
  online = true;
  refuseNext: null | ((id: string, body: any) => Response | undefined) = null;
  permissions = ["entry.create", "entry.amend", "entry.delete"];
  answer(status: number, body: any) {
    return Response.json(body, { status });
  }
  put(id: string, tx: any): any {
    const { base_revision, replacement, ...fields } = tx;
    const cur = this.rows.get(id);
    if (cur?.mutation_id === fields.mutation_id) return cur;
    const known = this.refusals.get(fields.mutation_id);
    if (known) return this.answer(409, known);
    if (base_revision !== (cur?.revision ?? 0) || cur?.deleted)
      return this.answer(409, { error: "x", error_code: "transaction_conflict" });
    let link;
    if (replacement) {
      const refuse = (body: any) => {
        this.refusals.set(fields.mutation_id, body);
        return this.answer(409, body);
      };
      const live = this.claims.find((c) => c.source === replacement.source_id && !c.released);
      if (live)
        return refuse({
          error: "x",
          error_code: "bill_replacement_conflict",
          replacement_id: live.id,
        });
      const old = this.rows.get(replacement.source_id);
      if (
        !old ||
        old.deleted ||
        old.revision !== replacement.source_revision ||
        old.mutation_id !== replacement.source_mutation_id
      )
        return refuse({ error: "x", error_code: "bill_replacement_source_changed" });
      const earlier = this.claims.find(
        (c) => c.id === replacement.source_id && !c.released && !this.rows.get(c.source)?.deleted,
      );
      if (earlier)
        return refuse({
          error: "x",
          error_code: "bill_replacement_source_alive",
          source_id: earlier.source,
        });
      this.claims.push({ source: replacement.source_id, id });
      link = {
        id: replacement.source_id,
        revision: replacement.source_revision,
        mutation_id: replacement.source_mutation_id,
      };
    }
    const row = {
      ...fields,
      id,
      revision: ++this.rev,
      deleted: !!fields.deleted,
      ...((link ?? cur?.replaces_bill) && { replaces_bill: link ?? cur.replaces_bill }),
    };
    if (row.deleted) for (const c of this.claims) if (c.id === id) c.released = true;
    this.rows.set(id, row);
    return row;
  }
  handle = (method: string, url: URL, init: any) => {
    if (!this.online) return undefined;
    const p = url.pathname;
    let m;
    if (method === "GET" && /\/transactions$/.test(p)) {
      const after = Number(url.searchParams.get("after"));
      return {
        can_access_transactions: true,
        supports_bill_replacements: true,
        supports_bill_links: true,
        supports_bill_details: true,
        supports_cashbook: true,
        supports_stock_costs: true,
        can_read_inventory: true,
        has_more: false,
        permissions: this.permissions,
        transactions: [...this.rows.values()]
          .filter((r) => r.revision > after)
          .sort((a, b) => a.revision - b.revision),
      };
    }
    if (method === "PUT" && (m = p.match(/\/transactions\/([^/]+)(\/bill)?$/))) {
      const body = JSON.parse(init.body);
      const tx = m[2] ? body.transaction : body;
      const refused = this.refuseNext?.(m[1], tx);
      if (refused) return refused;
      return this.put(m[1], tx);
    }
    return undefined;
  };
}
const server = new Server();
(globalThis as any).fetch = async (input: any, init: any = {}) => {
  const body = await server.handle(init.method ?? "GET", new URL(String(input)), init);
  if (body === undefined) throw new TypeError("Network request failed");
  return body instanceof Response ? body : Response.json(body);
};

const routes: any[] = [];
const said: any[] = [];
const spoken: string[] = [];
const world = {
  focused: true,
  params: {} as Record<string, string>,
  media: { busy: false, drafts: [] as any[], savedCount: 0 },
};
const names = (only: Record<string, any> = {}) =>
  new Proxy(only, {
    get: (o, k: string) => (k in o ? o[k] : typeof k === "string" ? k : undefined),
  });

// Compile each screen once. Each render still has the page's own hook slots,
// while a newly opened bill sees the same cached book as it does on a phone.
let rendering: ReturnType<typeof uiHooks>;
let fresh = false;
const modules = new Map<string, any>();
function component(file: string) {
  if (!modules.has(file)) modules.set(file, compileUI(file, mocks()));
  return modules.get(file);
}
function mocks() {
  const locale = "en";
  const react = new Proxy(
    {
      useSyncExternalStore: (_s: any, get: any) => get(),
    } as Record<string, any>,
    {
      get(target, name: string) {
        if (name in target) return target[name];
        const hook = name === "useLayoutEffect" ? "useEffect" : name;
        return (...args: any[]) => (rendering.react as Record<string, any>)[hook](...args);
      },
    },
  );
  const base: Record<string, any> = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native": names({
      AccessibilityInfo: { announceForAccessibility: (t: string) => spoken.push(t) },
      AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
      Platform: { OS: "android" },
      StyleSheet: { create: (s: any) => s, hairlineWidth: 1 },
      Keyboard: { dismiss() {} },
      useWindowDimensions: () => ({ width: 390, height: 800, fontScale: 1 }),
    }),
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "expo-router": {
      router: { push: (p: any) => routes.push(["app.push", p]) },
      useLocalSearchParams: () => world.params,
      useIsFocused: () => world.focused,
      useFocusEffect: (fn: any) =>
        react.useEffect(() => (world.focused ? fn() : undefined), [fn, world.focused]),
      useRouter: () => ({
        canGoBack: () => true,
        back: () => routes.push(["back"]),
        replace: (p: any) => routes.push(["replace", p]),
        push: (p: any) => routes.push(["push", p]),
      }),
    },
    "../lib/direction": {
      ltrIsolate: String,
      bidiIsolate: String,
      useIsRTL: () => false,
      textDir: () => ({}),
      rowDir: () => ({}),
    },
    "../lib/calendar": { useCalendar: () => "gregorian" },
    "../lib/pro": { usePro: () => ({ active: false, account: ACCOUNT }), hasGold: () => false },
    "./pro": { usePro: () => ({ active: false, account: ACCOUNT }) },
    "../lib/deletions": {
      sayDeleted: (m: any) => said.push(m),
      bringBack: async () => true,
      useDeletion: () => "final",
    },
    "../lib/exchange-rates-store": { useRates: () => ({ rates: null }) },
    "../lib/ledger-events": { useLedgerRefresh: () => {} },
    "./ledger-events": { useLedgerRefresh: () => {} },
    "../lib/inventory": {
      useInventory: () => ({ vaultId: null, ready: false, canUse: false, products: [] }),
    },
    "../lib/primary-theme": { usePrimary: () => ({ color: "blue", fill: {} }) },
    "../lib/bill-receipt": { outputBill: async () => {} },
    "../lib/edit-text": editWords(locale),
    "../components/RecordActions": recordBar(locale),
    "./RecordActions": recordBar(locale),
    "../components/BillAttachments": {
      BillAttachmentList: "BillAttachmentList",
      useBillFiles: () => ({ count: 0 }),
    },
    "./BillAttachments": {
      BillAttachments: "BillAttachments",
      useBillAttachments: () => world.media,
    },
    "../components/NewBillButton": {
      NewBillButton: "NewBillButton",
      NEW_BILL_CLEARANCE: 64,
      FloatingAddButton: "FloatingAddButton",
      FLOATING_ADD_CLEARANCE: 1,
    },
    "./FormField": { FormField: "Field", LTR_INPUT: {} },
    "./PageSheet": {
      SheetScrollView: "ScrollView",
      SheetFlatList: "FlatList",
      SheetKeyboardAvoidingView: "KAV",
    },
    "./SheetBackdrop": { useSheetMotionPreference: () => true },
    "./use-book-sync-status": {
      useBookSyncReconnect: () => {},
      useBookSyncStatus: () => {
        const [f, set] = react.useState(false);
        return { offline: !server.online, syncFailed: f, syncWarning: f, setSyncFailed: set };
      },
    },
  };
  return new Proxy(base, {
    has: () => true,
    get: (o, name: string) => {
      if (name in o) return o[name];
      if (name === "../lib/transactions") {
        const transactions = component("../transactions");
        return (o[name] = {
          ...transactions,
          useTransactions: (...args: any[]) => {
            const book = transactions.useTransactions(...args);
            fresh = book.fresh;
            return book;
          },
        });
      }
      if (name === "./useFieldProblem") return component("../../components/useFieldProblem");
      if (name.startsWith("../lib/")) return lib(name.slice(7));
      if (name.startsWith("../components/") || /^\.\/([A-Z]|inventory\/)/.test(name)) return names();
      if (name.startsWith("./")) return lib(name.slice(2));
      throw new Error("mock " + name);
    },
  });
}
function expand(node: any): any {
  if (Array.isArray(node)) return node.map(expand);
  if (!node?.props) return node;
  if (typeof node.type === "function") return expand(node.type(node.props));
  return jsx(node.type, { ...node.props, children: expand(node.props.children) });
}
async function until(draw: () => void, ready: () => boolean, label: string | (() => string)) {
  const start = Date.now();
  do {
    draw();
    if (ready()) return;
    await new Promise((done) => setTimeout(done, 15));
  } while (Date.now() - start < 60_000);
  assert.fail("Timed out waiting for " + (typeof label === "string" ? label : label()));
}

async function openPage(file: "bill-book" | "transactions", params: Record<string, string> = {}) {
  world.params = params;
  const hooks = uiHooks();
  const screen = component("../../app/" + file);
  const own = params;
  let editor: any = null;
  const draw = () => {
    const r = hooks.render(() => {
      rendering = hooks;
      world.params = own;
      return expand(screen.default());
    });
    if (editor && !nodes(hooks.tree).some((n: any) => n.type === editor.name)) {
      editor.hooks.unmount();
      editor = null;
    }
    return r;
  };
  const page = {
    hooks,
    draw,
    get: (label: string) =>
      nodes(hooks.tree).find(
        (n: any) => n.type === label || n.props.label === label || n.props.testID === label,
      )?.props,
    lines: () => linesIn(hooks.tree),
    bar: () => barIn(hooks.tree, "bill-bar"),
    question: (): string | null => {
      const q = page.get("RecordQuestion")?.question;
      return q
        ? plain(
            editWords("en").questionText(q).title +
              " | " +
              editWords("en").questionText(q).description,
          )
        : null;
    },
    /** The real form on top of the page. */
    editor(name = "BillEditor") {
      if (!page.get(name)) {
        editor?.hooks.unmount();
        editor = null;
        return null;
      }
      if (editor) {
        return editor;
      }
      const h = uiHooks();
      const mod = component("../../components/" + name);
      let last = page.get(name);
      let gone = false;
      const render = () => {
        if (gone) return h.tree;
        rendering = h;
        return h.render(() => expand(mod[name]((last = page.get(name) ?? last))));
      };
      editor = {
        hooks: {
          get tree() {
            return h.tree;
          },
          unmount: () => {
            gone = true;
            h.unmount();
          },
        },
        name,
        render,
        find: (label: string) => {
          const all = nodes(h.tree);
          return [
            ...all,
            ...all
              .filter((n: any) => n.type === "Field")
              .flatMap((n: any) => nodes(n.props.trailing)),
          ].find((n: any) => [n.type, n.props.label, n.props.accessibilityLabel].includes(label))
            ?.props;
        },
        lines: () => linesIn(h.tree),
        bar: (id: string) => barIn(h.tree, id),
      };
      render();
      return editor;
    },
    close() {
      editor?.hooks.unmount();
      hooks.unmount();
    },
  };
  draw();
  await until(
    draw,
    () => fresh && !!page.get(file === "transactions" || !params.id ? "FlatList" : "RecordActions"),
    () => "page ready " + JSON.stringify([params, page.lines(), page.bar().words]),
  );
  return page;
}

async function shop(dir: string) {
  const { installId } = await startApp(dir);
  await signIn(ACCOUNT, installId);
  const d = lib("db"),
    tx = lib("db-tx");
  await d.createSelfProfile("Owner", "Shop", "+93700123456", "AFN", ["AFN", "USD"], "business");
  tx.setLocalSelfUserIdCache((await d.getLocalSelf()).user_id);
  const vault = tx.getActiveVaultIdSync();
  const person = async (n: string) => (await d.createPerson(n, null, null)).id as string;
  const session = () => lib("auth").captureCurrentSession();
  const bill = (
    number: string,
    amount: number,
    paid: number,
    customer?: { id: string; name: string },
    note = "",
  ) => ({
    kind: "sale",
    date: "2026-02-10",
    currency: "AFN",
    category: "",
    note,
    amount_minor: amount,
    payment_method: "cash",
    bill: {
      number,
      customer: customer?.name ?? "",
      ...(customer && { customer_id: customer.id }),
      items: [{ name: "Rice", qty_milli: 1000, unit_minor: amount }],
      discount_minor: 0,
      paid_minor: paid,
    },
  });
  const write = async (input: any, original?: any) =>
    lib("transaction-store").writeTransaction(await session(), vault, input, original);
  const sync = () => lib("transaction-sync").syncTransactions(vault);
  const rows = async (): Promise<BookTransaction[]> =>
    (await lib("transaction-store").readTransactions(await session(), vault)).rows;
  const notes = async (): Promise<BillReplacementNote[]> =>
    (await lib("bill-replacement").listBillReplacementNotes(await session(), vault)).value;
  const totals = async () => {
    const people = await d.listAllPeople(vault, "AFN");
    const all = await rows();
    const t = lib("transaction-view").transactionTotals(all, "AFN");
    const { day } = await lib("cash-book-store").readCashBook(
      await session(),
      vault,
      "AFN",
      "2026-02-10",
    );
    // These screen fixtures sell loose items, all in AFN on one day. Check each
    // customer's unpaid portion separately, including the settled customer's payment.
    let income = 0n, spent = 0n, paid = 0n;
    const debts = new Map<string, number>();
    for (const draft of all) {
      const row = lib("transaction-view").postedSale(draft) as BookTransaction | null;
      if (!row || row.deleted) continue;
      assert.equal(row.stock?.length ?? 0, 0);
      if (row.kind === "expense") {
        spent += BigInt(row.amount_minor);
        continue;
      }
      income += BigInt(row.amount_minor);
      paid += BigInt(row.bill?.paid_minor ?? row.amount_minor);
      if (row.bill?.customer_id) {
        const name = row.bill.customer;
        debts.set(name, (debts.get(name) ?? 0) + row.amount_minor - row.bill.paid_minor);
      }
    }
    assert.deepEqual([t.income, t.expenses, day.income, day.spent], [income, spent, paid, spent]);
    for (const p of people) {
      assert.equal(p.balance * 100, (debts.get(p.name) ?? 0) - (p.name === "Settled" ? 150000 : 0), p.name);
      debts.delete(p.name);
    }
    assert.ok([...debts.values()].every((amount) => !amount), "Every debtor is listed");
    return {
      people: Object.fromEntries(people.map((p: any) => [p.name, p.balance])),
      income: Number(t.income) / 100,
      cash: String(day.expected),
    };
  };
  return { vault, person, session, bill, write, sync, rows, notes, totals, installId };
}

type Shop = Awaited<ReturnType<typeof shop>>;
type Page = Awaited<ReturnType<typeof openPage>>;
type Person = { id: string; name: string };
const c = () => lib("bill-book-copy").billBookCopy.en;
const openBill = (id: string) => openPage("bill-book", { id });
const noticeProps = (page: Page) =>
  nodes(page.get("FlatList")?.ListHeaderComponent)
    .filter((n) => typeof n.type === "function" && n.props.text)
    .map((n) => n.props);
async function notices(number: string) {
  const list = await openPage("bill-book");
  const messages = noticeProps(list)
    .map((n) => plain(n.text))
    .filter((t) => t.includes(number));
  list.close();
  return messages;
}
function partner(id: string, amount?: number) {
  const old = server.rows.get(id);
  const changes =
    amount === undefined
      ? { deleted: true }
      : {
          note: "corrected",
          amount_minor: amount,
          bill: {
            ...old.bill,
            paid_minor: old.bill.paid_minor + amount - old.amount_minor,
            items: [{ name: "Rice", qty_milli: 1000, unit_minor: amount }],
          },
        };
  server.put(id, { ...old, base_revision: old.revision, mutation_id: randomUUID(), ...changes });
}
async function edit(page: Page) {
  page.bar().start!.onPress();
  page.draw();
  const form = page.editor();
  assert.ok(form);
  const draw = () => {
    page.draw();
    form.render();
  };
  const wait = (test: () => boolean, label: string) => until(draw, test, label);
  await wait(() => !!form.find(c().note), "bill fields");
  const press = (word: string) => {
    assert.ok(form.find(word), word);
    form.find(word).onPress();
    draw();
  };
  const type = (note: string) => {
    form.find(c().note).onChangeText(note);
    draw();
  };
  const save = async () => {
    press(c().save);
    await wait(() => !page.get("BillEditor"), "save: " + form.lines().join(" "));
  };
  return { form, draw, wait, press, type, save };
}
async function replace(page: Page, customer: Person) {
  const f = await edit(page);
  const bar = f.form.bar("bill-again");
  assert.equal(bar.words[0], "Record again");
  bar.start.onPress();
  await f.wait(() => !!f.form.find(c().chooseAccount), "unlocked customer");
  f.press(c().chooseAccount);
  await f.wait(() => !!f.form.find("BillPicker"), "customer list");
  f.form.find("BillPicker").select({ ...customer, shared: false, balances: [] });
  f.draw();
  return f;
}
async function original(s: Shop, number: string, customer: Person) {
  const id = await s.write(s.bill(number, 200000, 50000, customer));
  await s.sync();
  return id as string;
}
async function keep(page: Page, number: string) {
  await until(page.draw, () => !!page.question(), () =>
    "question after saving " + JSON.stringify([number, page.lines(), page.bar().words]));
  assert.ok(page.question()!.startsWith("Delete bill " + number + "?"));
  page.get("RecordQuestion")!.onKeep();
  page.draw();
  page.close();
}

// p1. A confirmed replacement cannot itself be replaced while the earlier bill stands.
async function chain(s: Shop, ali: Person, karim: Person) {
  const id = await original(s, "24", ali);
  const page = await openBill(id);
  await (await replace(page, karim)).save();
  await keep(page, "24");
  const copy = (await s.notes()).find((n) => n.originalId === id)!.replacementId;
  const second = await openBill(copy);
  const { form } = await edit(second);
  assert.equal(form.bar("bill-again").words[0], "Open bill 24");
  assert.ok(
    form.lines().some((line: string) => line.includes("Delete bill 24 first. It still counts.")),
  );
  assert.equal(form.find(c().chooseAccount), undefined);
  form.bar("bill-again").start.onPress();
  assert.equal(routes.at(-1)[1].params.id, id);
  assert.deepEqual(await lib("bill-again").cannotReplace(s.vault, copy), {
    reason: "replacement_source_alive",
    sourceId: id,
  });
  second.close();
  const both = await s.totals();
  await s.sync();
  assert.deepEqual(await s.totals(), both);
  // Use the linked writer so the fixture also submits the customer's reversal.
  const note = (await s.notes()).find((n) => n.originalId === id)!;
  assert.ok((await lib("bill-again").removeOldBill(s.vault, note)).ok);
  await s.totals();
  await s.sync();
  assert.equal(await lib("bill-again").cannotReplace(s.vault, copy), null);
  assert.equal((await s.totals()).income, both.income - 2000);
}

// p2. A correction arrives while away, or while typing. Exercise both choices.
async function corrections(s: Shop, ali: Person, karim: Person) {
  const id = await original(s, "30", ali);
  let page = await openBill(id);
  let f = await replace(page, karim);
  f.type("begun yesterday");
  page.close();
  await lib("correction-draft").draftsWritten();
  partner(id, 175000);
  await s.sync();
  page = await openBill(id);
  assert.equal(page.bar().words[0], "Go on");
  assert.equal(lib("bill-again").readBillDraft("another-kaata", id), null);
  const corrected = await s.totals();
  page.close();
  page = await openBill(id);
  assert.equal(page.bar().words[0], "Go on");
  assert.deepEqual(await s.totals(), corrected);
  f = await edit(page);
  assert.ok(f.form.lines().some((line: string) => line.includes("1,750 AFN")));
  assert.equal(f.form.find(c().save), undefined);
  assert.ok(f.form.find(c().fromTyped));
  f.press(c().fromCurrent);
  assert.equal(f.form.find(c().note).value, "corrected");
  await f.save();
  await keep(page, "30");
  const copy = (await s.rows()).find((r) => r.bill?.number === "31")!;
  assert.equal(copy.amount_minor, 175000);
  assert.equal(copy.bill?.paid_minor, 25000);
  assert.equal(copy.bill?.customer_id, karim.id);

  const current = await original(s, "32", ali);
  page = await openBill(current);
  f = await replace(page, karim);
  f.type("keep these words");
  partner(current, 210000);
  await s.sync();
  await f.wait(
    () =>
      page
        .get("BillEditor")!
        .book.rows.some((r: BookTransaction) => r.id === current && r.amount_minor === 210000),
    "partner's change",
  );
  if (f.form.find(c().save)) f.press(c().save);
  assert.ok(f.form.find(c().fromCurrent));
  assert.ok(f.form.find(c().fromTyped));
  f.form.find("ProtectedModal").onRequestClose();
  page.draw();
  assert.equal(page.get("BillEditor"), undefined);
  assert.equal(lib("bill-again").readBillDraft(s.vault, current).draft.note, "keep these words");
  f = await edit(page);
  f.press(c().fromTyped);
  assert.equal(f.form.find(c().note).value, "keep these words");
  await f.save();
  await keep(page, "32");
  assert.equal((await s.rows()).find((r) => r.bill?.number === "33")!.note, "keep these words");
}

// p3. Only the server knows about the earlier link. Try again on the same page.
async function queued(s: Shop, ali: Person, karim: Person) {
  const old = await s.write(s.bill("40", 200000, 200000));
  const id = await original(s, "41", ali);
  server.claims.push({ source: old, id });
  const page = await openBill(id);
  const f = await replace(page, karim);
  f.type("queued");
  await f.save();
  await until(page.draw, () => page.bar().words[0] === "Open bill 40", "blocking bill");
  const line = "Delete bill 40 first. It still counts.";
  assert.ok(page.lines().some((l) => l.includes(line)));
  assert.ok((await notices("40")).some((l) => l.includes(line)));
  const held = await s.totals();
  await s.sync();
  assert.deepEqual(await s.totals(), held);
  assert.equal((await notices("40")).filter((l) => l.includes(line)).length, 1);
  page.bar().start!.onPress();
  assert.equal(routes.at(-1)[1].params.id, old);
  partner(old);
  await s.sync();
  await until(page.draw, () => page.bar().words[0] === "Go on", "earlier bill removed");
  const retry = await edit(page);
  assert.equal(retry.form.find(c().note).value, "queued");
  await retry.save();
  await keep(page, "41");
  const note = (await s.notes()).find((n) => n.originalId === id)!;
  assert.equal(note.replacementStatus, "saved");
  assert.equal(note.refusal, undefined);
}

// p4. A settled account and a notification that covers a saving form.
async function settledAndBlur(s: Shop, ali: Person, karim: Person) {
  const paid = { id: await s.person("Settled"), name: "Settled" };
  const id = await original(s, "50", paid);
  let page = await openBill(id);
  await (await replace(page, karim)).save();
  await keep(page, "50");
  await lib("db").createEntry(paid.id, "payment", 1500, "paid");
  const rel = database.prepare("SELECT id FROM relationships WHERE user_b_id=?").get(paid.id) as {
    id: string;
  };
  await lib("event-log").appendEntrySettled({
    relationshipId: rel.id,
    reasonCode: "cash",
    currency: "AFN",
  });
  page = await openBill(id);
  assert.equal(page.bar().words[1], c().keepBoth);
  page.bar().end!.onPress();
  page.draw();
  const dialog = nodes(page.hooks.tree).find(
    (n) => n.type === "ConfirmDialog" && n.props.visible,
  )!.props;
  assert.equal(dialog.confirmLabel, c().keepBoth);
  const both = await s.totals();
  dialog.onCancel();
  page.draw();
  assert.equal(page.bar().words[1], c().keepBoth);
  page.bar().end!.onPress();
  page.draw();
  nodes(page.hooks.tree).find((n) => n.type === "ConfirmDialog" && n.props.visible)!.props.onConfirm();
  await until(page.draw, () => page.bar().words[0] === "Edit", "keep both");
  page.close();
  assert.deepEqual(await notices("50"), []);
  assert.deepEqual(await s.totals(), both);
  assert.ok((await s.rows()).some((r) => r.id === id));

  const next = await original(s, "52", ali);
  page = await openBill(next);
  const f = await replace(page, karim);
  const resume = deferred<void>();
  let sending = false;
  const handle = server.handle;
  server.handle = async (method, url, init) => {
    if (method === "PUT") {
      sending = true;
      await resume.promise;
    }
    return handle(method, url, init);
  };
  f.press(c().save);
  await until(f.draw, () => sending, "replacement on the wire");
  world.focused = false;
  f.draw();
  resume.resolve();
  await until(page.draw, () => !page.get("BillEditor"), "save under notification");
  server.handle = handle;
  world.focused = true;
  await keep(page, "52");
  assert.equal((await s.rows()).filter((r) => r.bill?.number === "53").length, 1);
}

// p5. A refused replacement is retried, then deletion of the old bill is refused.
async function refused(s: Shop, ali: Person, karim: Person) {
  const id = await original(s, "60", ali);
  let page = await openBill(id);
  const f = await replace(page, karim);
  server.refuseNext = (_, tx) =>
    tx.bill.customer_id === karim.id
      ? server.answer(422, { error: "x", error_code: "credit_limit_exceeded" })
      : undefined;
  await f.save();
  assert.equal(page.question(), null);
  page.close();
  const blocked = (await s.rows()).find((r) => r.bill?.number === "61")!;
  assert.equal(blocked.status, "blocked");
  await s.totals();
  page = await openBill(blocked.id);
  server.refuseNext = null;
  await (await edit(page)).save();
  page.close();
  const all = await s.rows();
  assert.ok(!all.some((r) => r.id === blocked.id));
  const saved = all.find((r) => r.bill?.number === "62")!;
  assert.equal(saved.status, "saved");
  const before = await s.totals();
  page = await openBill(id);
  server.refuseNext = (_, tx) =>
    tx.deleted ? server.answer(422, { error: "x", error_code: "bill_entry_rejected" }) : undefined;
  page.bar().end!.onPress();
  await until(page.draw, () => !!page.question(), "confirm old bill deletion");
  said.length = 0;
  page.get("RecordQuestion")!.onConfirm();
  await until(page.draw, () => page.lines().includes(c().deleteRefused), "deletion refusal");
  assert.equal(page.bar().words[1], "Delete");
  assert.deepEqual(said, []);
  assert.deepEqual(await s.totals(), before);
  page.close();
  await s.sync();
  assert.deepEqual(await s.totals(), before);
  assert.deepEqual(await notices("60"), ["The old bill 60 still counts"]);
  page = await openBill(saved.id);
  assert.ok(page.lines().includes("The old bill 60 still counts"));
  page.close();
  server.refuseNext = null;
  page = await openBill(id);
  page.bar().end!.onPress();
  await until(page.draw, () => !!page.question(), "retry deletion");
  page.get("RecordQuestion")!.onConfirm();
  await until(page.draw, () => said.length > 0, "deletion acknowledged");
  page.close();
  assert.equal((await s.totals()).income, before.income - 2000);
  assert.deepEqual(await notices("60"), []);
}

// p6. The list stays mounted throughout the deletion, timeout and 403.
async function expense(s: Shop) {
  const fields = {
    currency: "AFN",
    date: "2026-02-10",
    category: "",
    note: "",
    payment_method: "cash",
  };
  const id = await s.write({ ...fields, kind: "expense", amount_minor: 30000 });
  await s.write({ ...fields, kind: "income", amount_minor: 100000 });
  await s.sync();
  const page = await openPage("transactions");
  const list = () => page.get("FlatList")!;
  const summary = () => {
    const head = nodes(list().ListHeaderComponent).find((n) => n.props.totals)?.props;
    const totals = head?.earned?.totals ?? head?.totals;
    return [String(totals?.income), String(totals?.expenses)];
  };
  const item = () => list().data.find((r: BookTransaction) => r.id === id);
  await until(page.draw, () => !!item(), "expense");
  assert.deepEqual(summary(), ["100000", "30000"]);
  list().renderItem({ item: item() }).props.onOpen();
  page.draw();
  const editor = page.get("TransactionEditor")!;
  await editor.book.remove(item());
  editor.close();
  await until(page.draw, () => item()?.deleted, "struck expense");
  assert.deepEqual(summary(), ["100000", "0"]);
  assert.equal((await s.totals()).cash, "100000");
  server.refuseNext = (_, tx) =>
    tx.deleted
      ? server.answer(403, { error: "x", error_code: "transaction_forbidden" })
      : undefined;
  await lib("deletion-undo").finalizeDeletionUndoForVault(s.vault);
  await s.sync();
  const text = lib("refused-deletion").refusedDeletionText("refused", true);
  await until(
    page.draw,
    () => item()?.deleted === false && list().renderItem({ item: item() }).props.notice === text,
    "restored expense and reason",
  );
  assert.equal(spoken.filter((t) => t === text).length, 1);
  assert.deepEqual(summary(), ["100000", "30000"]);
  assert.equal((await s.totals()).cash, "70000");
  await s.sync();
  page.draw();
  assert.equal(spoken.filter((t) => t === text).length, 1);
  assert.deepEqual(summary(), ["100000", "30000"]);
  page.close();
  server.refuseNext = null;
}

// p7. The local offline copy loses. Only one reminder, with a way to the winner.
async function offline(s: Shop, ali: Person, karim: Person) {
  const id = await original(s, "70", ali);
  server.online = false;
  let page = await openBill(id);
  const f = await replace(page, karim);
  f.type("mine");
  await f.save();
  await until(page.draw, () => page.bar().words[0] === "Open bill 71", "pending replacement");
  page.bar().end!.onPress();
  await until(
    page.draw,
    () => page.lines().includes(c().newWaiting) || !!page.question(),
    () => "offline guard " + JSON.stringify([page.lines(), page.bar().words]),
  );
  assert.ok(page.lines().includes(c().newWaiting), page.lines().join(" "));
  assert.equal(page.question(), null);
  page.close();
  await s.totals();
  const old = server.rows.get(id),
    winner = randomUUID();
  server.online = true;
  server.put(winner, {
    kind: "sale",
    date: old.date,
    currency: "AFN",
    category: "",
    note: "theirs",
    amount_minor: 200000,
    payment_method: "cash",
    mutation_id: randomUUID(),
    base_revision: 0,
    bill: {
      number: "71",
      customer: "",
      items: old.bill.items,
      discount_minor: 0,
      paid_minor: 200000,
    },
    replacement: {
      source_id: id,
      source_revision: old.revision,
      source_mutation_id: old.mutation_id,
    },
  });
  await s.sync();
  assert.equal((await s.notes()).filter((n) => n.originalId === id).length, 2);
  const won = await s.totals();
  await s.sync();
  assert.deepEqual(await s.totals(), won);
  assert.deepEqual(await notices("70"), ["The old bill 70 still counts"]);
  page = await openBill(id);
  assert.ok(page.lines().some((l) => l.includes("Another phone recorded bill 70")));
  page.bar().end!.onPress();
  await until(page.draw, () => !!page.question(), "delete original after conflict");
  said.length = 0;
  page.get("RecordQuestion")!.onConfirm();
  await until(page.draw, () => said.length === 1, "original removed");
  assert.equal(routes.at(-1)[1].params.id, winner);
  page.close();
  const list = await openPage("bill-book");
  const left = noticeProps(list).filter((n) => n.text.includes("70"));
  assert.equal(left.length, 1);
  left[0].onPress();
  assert.equal(routes.at(-1)[1].params.id, winner);
  await until(
    list.draw,
    () => !noticeProps(list).some((n) => n.text.includes("70")),
    "dismiss refusal",
  );
  list.close();
  assert.equal(lib("bill-again").readBillDraft(s.vault, id), null);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-bill-screens-"));
async function main() {
  const s = await shop(dir);
  // At first verified ownership the local draft and sent indicator follow the notes.
  const tx = lib("db-tx");
  const db = await tx.getDb();
  const local = "first-book";
  for (const kind of ["correction_drafts_v1", "bills_sent"])
    await tx.setAppMetaInTx(db, kind + ":local:" + local, "[1]");
  await lib("bill-replacement-state").adoptLocalBillReplacementNotes(db, local, ACCOUNT);
  for (const kind of ["correction_drafts_v1", "bills_sent"]) {
    assert.equal(tx.getAppMetaSync(kind + ":" + ACCOUNT + ":" + local), "[1]");
    assert.equal(tx.getAppMetaSync(kind + ":local:" + local), null);
    assert.equal(tx.getAppMetaSync(kind + ":other:" + local), null);
  }
  await expense(s);
  const ali = { id: await s.person("Ali"), name: "Ali" },
    karim = { id: await s.person("Karim"), name: "Karim" };
  for (const scenario of [chain, corrections, queued, settledAndBlur, refused, offline]) {
    console.log("Checking", scenario.name);
    await scenario(s, ali, karim);
    await s.totals();
  }
  await lib("correction-draft").draftsWritten();
  assert.deepEqual(databaseErrors, []);
  console.log("PASS bill and expense screens with SQLite and simulated sync (p1–p7)");
}
main()
  .catch((error) => {
    console.error(error, databaseErrors);
    process.exitCode = 1;
  })
  .finally(() => {
    database?.close();
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit();
  });
