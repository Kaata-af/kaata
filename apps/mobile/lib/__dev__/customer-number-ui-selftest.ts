// The number of a customer on the real screens, on a real phone database: adding,
// changing, clearing, a number that is in use, the switch, and who may do what. Only
// React's hooks, native parts and navigation are replaced.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import Module from "node:module";
import os from "node:os";
import path from "node:path";
import { database, databaseErrors, lib, signIn, startApp } from "./headless-phone";
import { standardPrimary } from "../primary-theme";
import { jsx, nodes, uiHooks, type UINode } from "./ui-fixture";

let hooks = uiHooks();
let params: Record<string, string> = {};
const said: string[] = [];
const routes: unknown[] = [];
const app = path.resolve(__dirname, "../..");

const loader = Module as any;
const load = loader._load;
const plain = require("react");
const more: Record<string, unknown> = {
  useSyncExternalStore: (_listen: unknown, read: () => unknown) => read(),
  useContext: (context: any) => context._currentValue,
  useDeferredValue: (value: unknown) => value,
  useLayoutEffect: (...args: [any, any]) => hooks.react.useEffect(...args),
};
const react = new Proxy({} as any, {
  get: (_, name: string) => more[name] ?? (hooks.react as any)[name] ?? plain[name],
});
const router = new Proxy({} as any, {
  get: (_, name) => (to?: unknown) => (name === "canGoBack" ? true : void routes.push([name, to])),
});
// One object, as in the app: the pages read again when it changes.
const toast = { push: (text: string) => void said.push(text) };
const nothing = load("expo-haptics", module);
const native = new Proxy(load("react-native", module), {
  get: (target, name) =>
    name === "useWindowDimensions"
      ? () => ({ width: 360, height: 800, fontScale: 1 })
      : name === "StyleSheet"
        ? { create: (styles: unknown) => styles, hairlineWidth: 1 }
        : target[name],
});
const standIns: Record<string, unknown> = {
  react,
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
  "react-native": native,
  "expo-network": {
    ...load("expo-network", module),
    useNetworkState: () => ({ isConnected: false }),
  },
  "expo-router": {
    useRouter: () => router,
    router,
    useLocalSearchParams: () => params,
    useIsFocused: () => true,
    useFocusEffect: (run: () => void) => hooks.react.useEffect(run, [run]),
    Stack: { Screen: "Stack.Screen" },
  },
};
loader._load = function (request: string) {
  if (request in standIns) return standIns[request];
  if (/\/primary-theme$/.test(request)) return { standardPrimary, usePrimary: () => standardPrimary };
  if (/\/Toast$/.test(request)) return { useToast: () => toast, showToast: nothing };
  return load.apply(this, arguments);
};
const page = (file: string) => require(path.join(app, file));

const rest = (ms = 5) => new Promise((done) => setTimeout(done, ms));
/** The screen with the number field opened up, as somebody sees it. */
function show(Screen: (props: any) => UINode, props: object = {}) {
  hooks = uiHooks();
  const { CustomerNumberField } = page("components/CustomerNumberField");
  const draw = () =>
    hooks.render(() => {
      const tree = Screen(props);
      const field = nodes(tree).find((node) => node.type === CustomerNumberField);
      return jsx("Screen", { children: [tree, field ? field.type(field.props) : null] });
    });
  draw();
  const all = () => (draw(), nodes(hooks.tree));
  const one = (id: string) => all().find((node) => node.props?.testID === id);
  const words = (node: any): string =>
    nodes(node)
      .flatMap((n) => n.props?.children)
      .flat(9)
      .filter((text) => typeof text === "string" || typeof text === "number")
      .join(" ")
      .replace(/[\u2066-\u2069]/g, "");
  const until = async (what: string, ready: () => unknown) => {
    for (let i = 0; i < 400; i++) {
      if (ready()) return;
      await rest();
    }
    const buttons = all().map((n) => n.props?.label && [n.props.label, n.props.disabled]).filter(Boolean);
    assert.fail(`${what}: ${words(hooks.tree).slice(-600)} ${JSON.stringify(buttons)}`);
  };
  const button = (label: string) =>
    all()
      .flatMap((node) => [node.props, node.props?.action])
      .find((part) => part?.label === label && part.onPress);
  return {
    all,
    one,
    until,
    button,
    text: (id: string) => words(one(id)),
    number: (): any => one("customer-number-input")?.props,
    input: (label: string): any => all().find((n) => n.props?.accessibilityLabel === label && n.props.onChangeText)?.props,
    async press(label: string) {
      await until(`button ${label}`, () => button(label) && !button(label).disabled);
      await button(label).onPress();
      await rest(20);
      draw();
    },
    close: () => hooks.unmount(),
  };
}

async function exercise(folder: string) {
  const { installId } = await startApp(folder);
  const account = randomUUID();
  await signIn(account, installId);
  const db = lib("db"),
    tx = lib("db-tx"),
    labels = lib("customer-numbers"),
    drafts = lib("person-draft"),
    { t, setLocale } = lib("i18n"),
    { numberText } = lib("customer-number-copy"),
    { editText } = lib("edit-text");
  await db.createSelfProfile("Owner", "Shop", null, "AFN", ["AFN"]);
  tx.setLocalSelfUserIdCache((await db.getLocalSelf()).user_id);
  const book = tx.getActiveVaultIdSync();
  const New = page("app/person/new").default;
  const Edit = page("app/person/[id]/edit").default;
  const Settings = page("app/vault/settings").default;
  const numberOf = async (id: string) => (await db.getPerson(id))?.customer_number ?? null;
  const named = (name: string) =>
    database
      .prepare("SELECT u.id FROM users u WHERE u.display_name=? ORDER BY u.rowid DESC")
      .pluck()
      .get(name) as string | undefined;
  const relationshipOf = (id: string) =>
    database.prepare("SELECT id FROM relationships WHERE user_b_id=?").pluck().get(id);
  const events = () =>
    database.prepare("SELECT event_type FROM event_log ORDER BY rowid").pluck().all() as string[];
  const role = (is: string | null) => {
    database.prepare("DELETE FROM vault_members_mirror WHERE vault_id=?").run(book);
    if (is)
      database
        .prepare(
          "INSERT INTO vault_members_mirror(vault_id,account_id,role,accepted_at) VALUES(?,?,?,1)",
        )
        .run(book, account, is);
    lib("use-vault-role").invalidateVaultRoleCache(book);
  };

  /** A new customer, typed the way a shopkeeper does it. */
  const add = async (name: string, number?: string, open?: string) => {
    params = { mode: "add", ...(open ? { draft: drafts.preparePersonDraft(open) } : {}) };
    const screen = show(New);
    await screen.until("the form", () => screen.input(t("personEdit.firstName.label")));
    screen.input(t("personEdit.firstName.label")).onChangeText(name);
    if (number !== undefined) screen.number().onChangeText(number);
    return screen;
  };
  const save = (name: string) => t("personAdd.add", { name });
  const saved = async (screen: ReturnType<typeof show>, name: string) => {
    await screen.until(`${name} is saved`, () => named(name));
    await rest(20);
    screen.close();
    return numberOf(named(name)!);
  };

  // Off at the start: the field is there, empty, and nobody has to fill it in.
  let screen = await add("Rahim");
  assert.equal(screen.number().value, "");
  assert.equal(screen.number().keyboardType, "number-pad");
  await screen.press(save("Rahim"));
  assert.equal(await saved(screen, "Rahim"), null);
  assert.ok(!events().includes("vault_setting_set") || !database
    .prepare("SELECT 1 FROM event_log WHERE payload_json LIKE '%customer_number%'").get());

  // A page number typed with Persian digits.
  screen = await add("Karim", "۰۲۵");
  assert.equal(screen.number().value, "025", "English digits while typing");
  await screen.press(save("Karim"));
  assert.equal(await saved(screen, "Karim"), "25");
  const karim = named("Karim")!;

  // In use: said once with the name, and the same button saves it anyway.
  screen = await add("Salim", "25");
  await screen.press(save("Salim"));
  assert.equal(named("Salim"), undefined, "a new warning is read before the save");
  assert.match(screen.text("customer-number-taken"), /^Number 25 is already in use: Karim You can still/);
  assert.equal(screen.button(save("Salim")), undefined);
  await screen.press(numberText("addSame"));
  assert.equal(await saved(screen, "Salim"), "25");
  assert.equal(await numberOf(karim), "25", "nobody is renumbered");

  // Another number takes the warning away. Typing alone brings it, without a tap.
  screen = await add("Nabi", "25");
  await screen.until("the warning by itself", () => screen.one("customer-number-taken"));
  assert.match(screen.text("customer-number-taken"), /Karim.*Salim|Salim.*Karim/);
  screen.number().onChangeText("26");
  assert.equal(screen.one("customer-number-taken"), undefined);
  await screen.press(save("Nabi"));
  assert.equal(await saved(screen, "Nabi"), "26");

  // A customer who was taken off the list still has the number.
  const nabi = named("Nabi")!;
  await db.archivePerson(nabi);
  screen = await add("Wali", "26");
  await screen.until("the archived holder", () => screen.one("customer-number-taken"));
  assert.match(screen.text("customer-number-taken"), /Nabi · removed from the list/);
  await screen.press(numberText("addSame"));
  assert.equal(await saved(screen, "Wali"), "26");

  // Not a number: nothing is saved until it is right, or there is none.
  for (const wrong of ["12a", "0", "0700123456", "-4", "2 5"]) {
    screen = await add("Zaki", wrong);
    assert.ok(screen.all().some((n) => n.props?.children === numberText("invalid")), wrong);
    await screen.press(save("Zaki"));
    assert.equal(named("Zaki"), undefined, wrong);
    screen.close();
  }
  screen = await add("Zaki", "12a");
  screen.one("customer-number-without")!.props.onPress();
  assert.equal(screen.number().value, "");
  await screen.press(save("Zaki"));
  assert.equal(await saved(screen, "Zaki"), null);

  // Searched for 31 and found nobody: 31 is the number, not a phone.
  screen = await add("Jamal", undefined, "۳۱");
  assert.equal(screen.number().value, "31");
  assert.equal(screen.input(t("personEdit.phone.label"))?.value ?? "", "");
  await screen.press(save("Jamal"));
  assert.equal(await saved(screen, "Jamal"), "31");

  // ── The switch ──
  params = {};
  const toggle = () => screen.one("vault-auto-customer-numbers")?.props;
  screen = show(Settings);
  await screen.until("the switch", toggle);
  assert.equal(toggle()!.value, false, "off at the start");
  const before = events().length;
  toggle()!.onValueChange(true);
  toggle()!.onValueChange(true);
  await screen.until("saved", () => said.includes(numberText("autoOn")));
  assert.deepEqual(events().slice(before), ["vault_setting_set"], "one write, no customer is changed");
  assert.equal(toggle()!.value, true);
  screen.close();
  assert.equal(await labels.nextCustomerNumber(book), "32");

  // The next number stands there and can be left, changed or cleared.
  screen = await add("Omar");
  await screen.until("the next number", () => screen.number().value === "32");
  await screen.press(save("Omar"));
  assert.equal(await saved(screen, "Omar"), "32");
  screen = await add("Bashir");
  await screen.until("the next number", () => screen.number().value === "33");
  screen.number().onChangeText("40");
  await screen.press(save("Bashir"));
  assert.equal(await saved(screen, "Bashir"), "40");
  screen = await add("Hamid");
  await screen.until("one after the highest", () => screen.number().value === "41");
  screen.number().onChangeText("");
  await screen.press(save("Hamid"));
  assert.equal(await saved(screen, "Hamid"), null, "a cleared number stays away");

  // Somebody else took the number while this form was open: the next one, and it is said.
  screen = await add("Latif");
  await screen.until("41 again", () => screen.number().value === "41");
  await db.createPerson("Meanwhile", null, null, undefined, {});
  await screen.press(save("Latif"));
  assert.equal(await saved(screen, "Latif"), "42");
  assert.equal(said.at(-1)!.replace(/[\u2066-\u2069]/g, ""), "This customer got number 42.");

  // The last number: the add still works, and the form says why it is empty.
  await db.createPerson("Last", null, null, undefined, { customerNumber: "999999" });
  screen = await add("After");
  await screen.until("the end", () => screen.text("customer-number").includes("end at 999999"));
  assert.equal(screen.number().value, "");
  await screen.press(save("After"));
  assert.equal(await saved(screen, "After"), null);

  // ── The edit page ──
  const edit = async (id: string) => {
    params = { id };
    const opened = show(Edit);
    await opened.until("the customer", () => opened.input(t("personEdit.firstName.label")));
    await rest(30);
    return opened;
  };
  const jamal = named("Jamal")!;
  screen = await edit(jamal);
  assert.equal(screen.number().value, "31", "in the first frame that shows the customer");
  assert.equal(screen.button(editText("save")).disabled, true, "nothing changed yet");
  let mark = events().length;
  screen.number().onChangeText("77");
  await screen.press(editText("save"));
  await screen.until("77", () => events().length > mark);
  assert.deepEqual(events().slice(mark), ["vault_setting_set"], "only the number is written");
  assert.equal(await numberOf(jamal), "77");
  screen.close();

  screen = await edit(jamal);
  mark = events().length;
  screen.number().onChangeText("25");
  await screen.press(editText("save"));
  assert.equal(events().length, mark, "in use: first read, then saved");
  assert.match(screen.text("customer-number-taken"), /Karim/);
  await screen.press(numberText("saveSame"));
  await screen.until("25 for a third", () => events().length > mark);
  assert.equal(await numberOf(jamal), "25");
  screen.close();

  // Opened again, the page says who shares the number, and other changes save in one tap.
  screen = await edit(jamal);
  await screen.until("who shares it", () => screen.one("customer-number-taken"));
  mark = events().length;
  screen.input(t("personEdit.firstName.label")).onChangeText("Jamaluddin");
  await screen.press(editText("save"));
  await screen.until("the name", () => events().length > mark);
  assert.deepEqual(events().slice(mark), ["person_renamed"]);
  screen.close();

  screen = await edit(jamal);
  screen.number().onChangeText("abc");
  screen.one("customer-number-without")!.props.onPress();
  assert.equal(screen.number().value, "25", "a wrong number goes back to the old one");
  screen.number().onChangeText("");
  await screen.press(editText("save"));
  await screen.until("cleared", () => !database
    .prepare("SELECT value FROM vault_settings WHERE key='customer_number:'||?")
    .pluck().get(relationshipOf(jamal)));
  assert.equal(await numberOf(jamal), null);
  screen.close();

  // ── Who may do what ──
  role("editor");
  screen = await edit(karim);
  await screen.until("read only", () => screen.number()?.editable === false);
  assert.equal(screen.text("customer-number").includes("(optional)"), false);
  assert.ok(screen.text("customer-number").includes(lib("members-copy").membersText("staffOnly")),
    "A helper knows who can correct the number");
  screen.close();
  screen = await edit(jamal);
  await rest(30);
  assert.equal(screen.number(), undefined, "no number and no right to give one: nothing to see");
  screen.close();
  for (const who of ["editor", "clerk"]) {
    role(who);
    screen = await add(`By ${who}`, "90");
    await screen.press(save(`By ${who}`));
    if (who === "clerk") await screen.press(numberText("addSame"));
    assert.equal(await saved(screen, `By ${who}`), "90", `${who} numbers a new customer`);
  }
  for (const [who, sees] of [["manager", true], ["editor", false], ["clerk", false], ["viewer", false]] as const) {
    role(who);
    params = {};
    screen = show(Settings);
    let flashed = false;
    for (let i = 0; i < 60; i++) {
      flashed ||= !!toggle();
      await rest(3);
    }
    assert.equal(!!toggle(), sees, who);
    assert.equal(flashed, sees, `${who}: not for a moment either`);
    screen.close();
  }
  role(null);

  // ── A customer added from a bill ──
  const { BillAddCustomer } = page("components/BillAddCustomer");
  const fromBill = (query: string) =>
    show(BillAddCustomer, {
      vault: book, allowed: true, due: false, query, setSaving() {}, customers: [], select() {},
    });
  screen = fromBill("۸۸");
  assert.equal(screen.number().value, "88", "nobody has 88: it is the number of the new one");
  screen.close();
  screen = fromBill("0700");
  assert.equal(screen.number().value, "", "the start of a phone number is a phone number");
  screen.close();
  screen = fromBill("Gul");
  screen.number().onChangeText("25");
  const addFromBill = () => screen.all().map((n) => n.props).find((p) => p?.fullWidth && p.onPress)!;
  await addFromBill().onPress();
  assert.equal(named("Gul"), undefined);
  assert.match(screen.text("customer-number-taken"), /Karim/);
  assert.equal(addFromBill().label, numberText("addSame"));
  await addFromBill().onPress();
  assert.equal(await saved(screen, "Gul"), "25");

  // ── Where the number is seen ──
  const rows = await db.listAllPeopleForSearch(book, "AFN", { allCurrencies: true });
  const customer = rows.find((row: any) => row.id === karim);
  assert.equal(customer.customer_number, "25");
  const { customerDetails, customerReference, namesakeCodes } = lib("customer-reference");
  const bare = (text: string) => text.replace(/[\u2066-\u2069]/g, "");
  assert.equal(bare(customerReference(customer)), "#25");
  assert.equal(bare(customerReference({ ...customer, phone: "+93700000001" })), "+93700000001");
  assert.equal(bare(customerDetails({ ...customer, phone: "+93700000001" })), "#25 · +93700000001");
  const missing = { ...customer, phone: null, customer_number: null };
  const other = { ...missing, id: "second-12ab34cd" };
  const codes = namesakeCodes([missing, other]);
  assert.equal(namesakeCodes([missing, { ...other, customer_number: "25" }]).size, 0);
  assert.equal(namesakeCodes([missing, { ...other, phone: "+93700000001" }]).size, 0);
  assert.equal(namesakeCodes([missing, missing]).size, 0);
  assert.equal(bare(customerReference(other, codes)), "No phone number · 12AB34CD");
  assert.equal(bare(customerDetails(missing)), "No phone number");
  const description = lib("tally-transfer").transferDescription({
    from: customer, to: { ...other, customer_number: "26" },
    after: { from: 0, to: 0 }, warning: false,
    draft: { locale: "en", fromCurrency: "AFN", fromAmount: 10 },
  });
  assert.match(bare(description), /#25[^]*#26/, "Two customers with one name are told apart");
  assert.doesNotMatch(description, /No phone number/);
  const { PersonRow } = page("components/PersonRow");
  const inList = (over: object, showReference = false, codes?: ReadonlySet<string>) => {
    screen = show(PersonRow.type, {
      person: { ...customer, ...over }, currency: "AFN", showReference, codes, onPress() {},
    });
    const lines = screen.all().map((n) => n.props?.children).filter((c) => typeof c === "string");
    screen.close();
    return lines.map(bare);
  };
  const phoned = { phone: "+93700000001" };
  assert.ok(inList({}).some((line) => line.startsWith("#25 · ")), "Home: in front of the small line");
  assert.ok(inList(phoned, true).includes("#25 · +93700000001"), "Search: number and phone");
  assert.ok(inList(other, true).includes("No phone number"));
  assert.ok(inList(other, true, codes).includes("No phone number · 12AB34CD"));
  assert.ok(!inList({}, true).some((line) => line.includes(karim.slice(-8).toUpperCase())), "no code beside a number");
  assert.ok(!inList({ customer_number: null }).some((line) => line.includes("#")));
  const { CustomerLine } = page("components/CustomerLine");
  for (const language of ["en", "fa", "ps"]) {
    setLocale(language);
    assert.match(customerReference(missing), language === "fa" ? /تلفون/ : language === "ps" ? /ټیلیفون/ : /No phone number/);
    screen = show(CustomerLine, { phone: "+93700000001", number: "25", groups: ["VIP"], shared: false });
    const line = screen.all().find((n) => n.props?.numberOfLines === 1)!.props;
    assert.match(bare(line.children), /^#25 · /, language);
    assert.equal(line.accessibilityLabel.startsWith(`${numberText("short")} 25`), true);
    screen.close();
  }
  setLocale("en");

  // ── A limited helper ──
  tx.cacheLimitedState({
    books: [{ id: book, owner: randomUUID(), name: "Shop", currency: "AFN", active: true }],
    noMesh: [],
  });
  const { useCustomerNumber } = lib("use-customer-number");
  let seen: any;
  screen = show(() => {
    seen = useCustomerNumber({ vaultId: book, stored: "25", personId: karim, enabled: true });
    return jsx("Nothing", {});
  });
  await rest(20);
  screen.all();
  assert.equal(seen.active, false);
  assert.deepEqual(seen.holders, []);
  assert.equal(seen.changed, false);
  screen.close();
  assert.deepEqual(await db.listAllPeopleForSearch(book), []);
  assert.deepEqual(databaseErrors, []);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-number-ui-"));
exercise(dir)
  .then(() => console.log("PASS customer number on the add, edit and settings screens"))
  .catch((error) => {
    console.error(error, databaseErrors);
    process.exitCode = 1;
  })
  .finally(() => {
    database?.close();
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  });
