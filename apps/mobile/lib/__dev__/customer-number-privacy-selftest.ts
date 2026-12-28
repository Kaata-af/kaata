// The number of a customer stays in the kaata. This gives somebody a number that cannot
// be there by chance, sends, prints, exports and shares everything the phone can, and
// looks for it in what left the phone. Real modules on a real phone database. Only what
// this kaata sends to its own full members carries the number (docs/customer-numbers.md).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import Module from "node:module";
import os from "node:os";
import path from "node:path";
import { database, lib, phone, signIn, startApp } from "./headless-phone";

const NUMBER = "807263";
const NAME = "Rahim Sharifi";
const PHONE = "+93700123456";

/** Everything that went out: where it went and every word of it. */
const out: { to: string; text: string }[] = [];
const leave = (to: string, value: unknown) =>
  void out.push({ to, text: typeof value === "string" ? value : JSON.stringify(value) });

const loader = Module as any;
const load = loader._load;
const files = load("expo-file-system", module);
class PrintedFile extends files.File {
  move = (to: { path: string }) => (this as any).moveSync(to);
}
const folder = { get uri() { return phone.dir; }, create() {}, exists: true };
const standIns: Record<string, unknown> = {
  "expo-file-system": new Proxy(files, {
    get: (own, key) =>
      key === "Paths" ? { cache: folder, document: folder }
        : key === "File" ? PrintedFile
        : key === "Directory" ? class { uri = phone.dir; exists = true; create() {} }
          : own[key],
  }),
  "expo-print": {
    printToFileAsync: async ({ html }: { html: string }) => {
      leave("pdf", html);
      const uri = path.join(phone.dir, `${randomUUID()}.pdf`);
      fs.writeFileSync(uri, html);
      return { uri, numberOfPages: 1 };
    },
    printAsync: async (what: object) => leave("printer", what),
  },
  "expo-sharing": {
    shareAsync: async (uri: string) => leave("shared file", uri + "\n" + fs.readFileSync(uri, "utf8")),
  },
  "expo-contacts/legacy": {
    Fields: {}, ContactTypes: { Person: "person" },
    getPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
    getContactsAsync: async () => ({ data: phoneBook, hasNextPage: false, hasPreviousPage: false }),
    getContactByIdAsync: async (id: string) => phoneBook.find((card) => card.id === id),
    addContactAsync: async (card: any) => {
      leave("phone contacts", card);
      phoneBook.push({ ...card, id: "card" });
    },
    updateContactAsync: async (card: object) => leave("phone contacts", card),
  },
};
const phoneBook: any[] = [];
const native = load("react-native", module);
standIns["react-native"] = new Proxy(native, {
  get: (own, key) =>
    key === "Linking" ? { openURL: async (url: string) => leave("whatsapp", decodeURIComponent(url)) }
      : own[key],
});
loader._load = function (request: string) {
  if (request in standIns) return standIns[request];
  return load.apply(this, arguments);
};

/** The number by itself, not digits inside a longer id or time. */
const said = (text: string) => new RegExp(`(?<![0-9a-f-])${NUMBER}(?![0-9a-f-])`, "i").test(text);

async function exercise(dir: string) {
  const { installId } = await startApp(dir);
  const account = randomUUID();
  await signIn(account, installId);
  const db = lib("db"), tx = lib("db-tx"), labels = lib("customer-numbers");
  const { setLocale } = lib("i18n");
  await db.createSelfProfile("Owner", "Shop", "+93700999888", "AFN", ["AFN", "USD"]);
  tx.setLocalSelfUserIdCache((await db.getLocalSelf()).user_id);
  const book = tx.getActiveVaultIdSync();

  // What the kaata sends to its own server, for its own members, is not a leak.
  const own = /^\/v1\/sync\//;
  phone.server = async (method, url, request) => {
    if (method !== "GET" && !own.test(url)) leave(`${method} ${url}`, String(request.body ?? ""));
    leave("address", url);
    if (url === "/v1/shared/capabilities") return { bill_versions: [1, 2, 3], bill_attachments: false };
    if (url === "/v1/shared") return { id: "abcdefgh", url: "https://kaata.example/s/abcdefgh" };
    if (url === "/v1/sync/capabilities")
      return {
        multi_currency: true, multi_currency_tabs: true,
        notification_only_tallies: true, one_way_tallies: true,
      };
    return undefined;
  };
  const reached = (to: string | RegExp, contains = NAME) => {
    const found = out.filter((one) => (typeof to === "string" ? one.to === to : to.test(one.to)));
    assert.ok(found.length > 0, `${to} was really used (${[...new Set(out.map((o) => o.to))].join(", ")})`);
    if (contains) assert.ok(found.some((one) => one.text.includes(contains)), `${to} is about the customer`);
  };

  const made = await db.createPerson("Rahim", "Sharifi", PHONE, "AF", {
    customerNumber: NUMBER, note: "Pays on Thursdays",
  });
  assert.ok(made.ok);
  assert.equal(made.customerNumber, NUMBER);
  await db.createEntry(made.id, "debt", 120, "Rice");
  await db.createEntry(made.id, "payment", 20, "Cash");
  const second = await db.createPerson("Karim", null, null, undefined, { customerNumber: NUMBER });
  await db.createEntry(second.id, "debt", 7, "Tea");
  const relationship = await db.getActiveRelationshipIdForPerson(made.id);

  // ── Phone contacts ── adding, a new name and a new number, with the row as it is read.
  for (let i = 0; i < 100 && !phoneBook.length; i++) await new Promise((go) => setTimeout(go, 5));
  reached("phone contacts", "Rahim");
  assert.equal(phoneBook.length, 1, "nobody without a phone is written there");
  await lib("contacts-sync").upsertPersonInPhoneBook("Rahim", "Sharif", PHONE, {
    expectedExistingName: NAME, previousPhoneE164: PHONE,
  });
  assert.ok(out.filter((one) => one.to === "phone contacts").length >= 1);

  const row = await db.getPerson(made.id, "AFN", { allCurrencies: true });
  assert.equal(row.customer_number, NUMBER, "the row that every output starts from has the number");
  const entries = await db.listEntries(made.id, "AFN", { allCurrencies: true });
  const self = await db.getLocalSelf();
  const { exportPersonStatement, exportVaultReport } = lib("export");
  const share = lib("share");
  for (const locale of ["fa", "ps", "en"] as const) {
    setLocale(locale);
    // ── PDF and CSV ── of the customer and of the whole kaata, with notes.
    await Promise.all([
      exportPersonStatement(made.id, "pdf", "share", { includeNotes: true }),
      exportPersonStatement(made.id, "csv", "share", { includeNotes: true }),
      exportVaultReport({ id: book, name: "Shop", currency: "AFN" }, "pdf", "share", { includeNotes: true }),
      exportVaultReport({ id: book, name: "Shop", currency: "AFN" }, "csv", "share", { includeNotes: true }),
    ]);
    // ── WhatsApp ── the reminder with its bill page, given the whole customer.
    assert.equal(await share.shareKaataCurrenciesViaWhatsApp(
      row, self, [{ currency: "AFN", balance: 100, entries }], locale,
    ), true);
    assert.equal(await share.shareKaataCurrenciesViaWhatsApp(
      row, self, [{ currency: "AFN", balance: 0, entries: [] }], locale, undefined, undefined,
      { includeBillLink: false },
    ), true);
  }
  setLocale("en");
  reached("pdf");
  reached("shared file");
  reached("whatsapp");
  reached("POST /v1/shared");

  // ── Shared accounts and invitations ── for a kaata that the server knows.
  database.prepare("UPDATE event_log SET server_acked_at=1").run();
  database.prepare("UPDATE vaults SET registered_with_server_at=1").run();
  database
    .prepare("INSERT OR REPLACE INTO vault_members_mirror(vault_id,account_id,role,accepted_at) VALUES(?,?,'owner',1)")
    .run(book, account);
  // The server never answers here: what was asked of it is what counts.
  const tabs = lib("tabs/link");
  await tabs.linkContactGroup(made.id, { myLabel: "Shop" }).catch(() => {});
  await tabs.linkContact(made.id, { myLabel: "Shop", currency: "AFN", openingNote: "Old balance" }).catch(() => {});
  reached("POST /v1/tab-groups", "Shop");
  reached("POST /v1/tabs", "Shop");
  const { tIn } = lib("i18n");
  for (const locale of ["fa", "ps", "en"])
    for (const kind of ["oneWayMessage", "notifyMessage", "message"]) {
      const url = "https://kaata.example/t/abc";
      const text = tIn(locale, `tab.invite.${kind}`, { name: "Shop", url });
      assert.equal(await tabs.shareTabLinkOnWhatsApp({ invite_url: url }, row, text), true);
    }
  // ── The page of a customer that stays up to date ──
  await lib("live-link").createLiveLink(book, relationship, 0);
  reached(`POST /v1/vaults/${book}/live-links/${relationship}`, "");

  // ── Bills and hawala slips ── with the customer as the pickers hold them.
  const customers = lib("bill-book").billCustomers
    ? lib("bill-book").billCustomers([row])
    : [{ ...row, shared: false, balances: [] }];
  const bill = lib("bill-draft").prepareBill({
    number: "1", note: "", percent: false, customer: NAME, customerId: made.id, date: "2026-12-28",
    currency: "AFN", discount: "", paid: "0",
    items: [{ key: 1, name: "Rice", quantity: "2", price: "50" }],
  }, undefined, customers);
  assert.ok(bill.input, JSON.stringify(bill));
  leave("bill", bill.input);
  const document = lib("bill-receipt").billDocument({ ...bill.input, id: randomUUID() }, "Shop");
  for (const paper of ["A4", "80mm"]) await lib("export/pdf").renderBillPdf(document, `bill-${paper}.pdf`, paper);
  leave("printed bill", document);
  const hawala = lib("hawala-model");
  const slip = {
    ...hawala.hawalaSample,
    sender: { ...row, name: NAME, phone: PHONE, relationship_id: relationship },
  };
  const settings = { ...hawala.hawalaSettings({ revision: 0 }, "shamsi"), include_contacts: true };
  for (const make of ["hawalaMessage", "hawalaSlip", "hawalaReceipt"]) leave(make, hawala[make](slip, settings));
  leave("hawala link", decodeURIComponent(hawala.hawalaLink(slip, "whatsapp", "sender", settings)));
  for (const to of ["bill", "printed bill", "hawalaMessage", "hawalaSlip", "hawalaReceipt", "hawala link"]) reached(to);

  for (const one of out) {
    assert.equal(said(one.text), false, `${one.to}: ${one.text.slice(Math.max(0, one.text.indexOf(NUMBER) - 80), one.text.indexOf(NUMBER) + 40)}`);
    assert.doesNotMatch(one.text, /customer_number|Customer number|شمارهٔ مشتری|د پېرودونکي شمېره/, one.to);
  }
  // The search finds it where it belongs, so it would have been found above.
  assert.ok(said(JSON.stringify(row)));
  assert.equal(await labels.nextCustomerNumber(book), undefined);
  assert.equal((await db.getPerson(made.id)).customer_number, NUMBER);

  // Files that make something for others do not even know the number.
  const root = path.resolve(__dirname, "..");
  const outward = [
    ...["export", "tabs"].flatMap((name) => fs.readdirSync(path.join(root, name)).map((file) => path.join(name, file))),
    ...fs.readdirSync(root).filter((file) =>
      /^(share|live-link|contacts-|bill-receipt|inventory-output|hawala-(model|slip|output|receipt)|reminder-|customer-reminders|shared-)/.test(file)),
  ].filter((file) => /\.tsx?$/.test(file));
  assert.ok(outward.length > 40, String(outward.length));
  for (const file of outward)
    assert.doesNotMatch(
      fs.readFileSync(path.join(root, file), "utf8"),
      /customer_number|customer-number|customer-reference/,
      file,
    );
  console.log(`PASS customer number stays private: ${out.length} outputs, ${new Set(out.map((o) => o.to)).size} ways out`);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-number-private-"));
exercise(dir)
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    database?.close();
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  });
