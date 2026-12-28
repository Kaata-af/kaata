import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hawalaCopy } from "../hawala-copy";
import {
  hawalaAmounts,
  hawalaCashDeltas,
  hawalaEditDraft,
  hawalaInputOf,
  hawalaMessage,
  hawalaRecord,
  hawalaReceipt,
  hawalaSettings,
  hawalaSample,
  hawalaSlip,
  hawalaTotals,
  makeHawala,
  mergeHawalaHeads,
  previewHawalaAmounts,
  type HawalaInput,
  type HawalaRecord,
  type HawalaSettings,
} from "../hawala-model";
import { hawalaNumbering, usualHawalaNumbering } from "../hawala-numbering";
import type { HawalaRow } from "../hawala-queue";
import { toJalali } from "../jalali";
import { editWords } from "./edit-words-fixture";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const vault = randomUUID(),
  device = randomUUID();
const session = { jwt: "test", accountId: randomUUID(), bindingVersion: 1 };
const cash: HawalaInput = {
  id: randomUUID(),
  number: "2107",
  direction: "sent",
  origin: "کابل",
  destination: "خوست",
  district: "",
  sender: { name: "سیلاب", phone: "" },
  recipient: { name: "قمرالله", phone: "" },
  currency: "AFN",
  amount_minor: 2803000,
  occurred_at_ms: Date.now(),
};
const linked = (side: "sender" | "recipient") => ({ ...cash[side], relationship_id: randomUUID() });
const both = { ...cash, sender: linked("sender"), recipient: linked("recipient") };
const accounts = [both.sender, both.recipient].map((p) => ({
  id: randomUUID(),
  name: p.name,
  relationshipId: p.relationship_id,
  phone: p.phone,
  balances: { AFN: -45 },
}));
const currency = {
  getCurrentCurrencyCode: () => "AFN",
  getEnabledCurrencies: async () => ["AFN", "USD", "XAU"],
};
const auth = {
  captureCurrentSession: async () => session,
  applyForCurrentSession: async (s: unknown, fn: () => Promise<void>) => {
    assert.equal(session, s);
    await fn();
  },
};
const transfers = { readTransferAccounts: async () => ({ accounts, canCreate: true }) };
const requests: { url: string; body?: string }[] = [];
const settingsRequests: { method: string; body?: string }[] = [];
let settingsRespond: (body?: string) => unknown = () => ({ revision: 0 });
let settingsStatus = 200;
let respond: (body?: string) => unknown = () => null;
let limited = false,
  granted = true,
  canEdit = true,
  canDelete = true,
  warning = false,
  revoked = false,
  status = 200;
const creditChecks: [string, string, number, string, string][] = [];
const client = compileUI(
  "../hawalas",
  {
    "expo-crypto": { randomUUID },
    "./api": { getBackendUrl: async () => "https://example.test" },
    "./auth": auth,
    "./credit-limits": {
      creditWarning: async (...args: (typeof creditChecks)[number]) => {
        creditChecks.push(args);
        return warning;
      },
    },
    "./currency": currency,
    "./currency-scope": { entryCurrencyMatchesSql: () => "1" },
    "./currency-sync": { currencyRequestHeaders: async () => ({ "X-Kaata-Currencies": "1" }) },
    "./db-tx": {
      getInstallIdSync: () => device,
      getActiveVaultIdSyncMaybe: () => vault,
      getDb: async () => ({ getAllAsync: async () => [] }),
      getAppMetaInTx: async () => null,
      setAppMetaInTx: async () => {},
      isLimitedVault: () => limited,
    },
    "./mesh/device-key": {
      getDeviceSigner: async () => ({ pubkey_b64: "pk", sign: async () => "signature" }),
    },
    "./event-sig": {
      signEvent: async (event: any, sign: () => Promise<string>) => {
        assert.equal(event.vault_id, vault);
        assert.equal(event.device_id, device);
        assert.equal(event.actor_account_id, session.accountId);
        assert.equal(event.payload.entry_id, event.target_id);
        return sign();
      },
    },
    "./hawala-model": require("../hawala-model"),
    "./hawala-numbering": require("../hawala-numbering"),
    "./hawala-notes": require("../hawala-notes"),
    "./hlc": require("../hlc"),
    "./money": require("../money"),
    "./transaction-access": {
      beginTransactionCheck: () => 1,
      setTransactionAccess: (_s: unknown, v: string, _check: number, allowed: boolean) => {
        assert.equal(v, vault);
        revoked = !allowed;
      },
    },
    "./transaction-model": require("../transaction-model"),
    "./transaction-store": {
      withBookStore: async (_s: unknown, _v: string, mode: string, work: Function) => {
        assert.equal(mode, "write");
        return work(
          { getFirstAsync: async () => null },
          { canAccessTransactions: granted, canCreate: true, canEdit, canDelete },
        );
      },
    },
    "./transfers": transfers,
  },
  {
    fetch: async (url: string, init: RequestInit) => {
      assert.equal((init.headers as Record<string, string>)["X-Kaata-Hawala"], "5");
      const body = init.body as string | undefined;
      if (url.endsWith("/hawala-settings")) {
        assert.equal(url, "https://example.test/v1/vaults/" + vault + "/hawala-settings");
        settingsRequests.push({ method: init.method!, body });
        const status = body ? settingsStatus : 200;
        return { ok: status === 200, status, json: async () => settingsRespond(body) };
      }
      requests.push({ url, body });
      return { ok: status === 200, status, json: async () => respond(body) };
    },
  },
) as typeof import("../hawalas");

const queue = compileUI("../hawala-queue", {
  "./currency-scope": {},
  "./db-tx": {},
  "./hlc": {},
  "./hawala-model": require("../hawala-model"),
  "./projection/entries": {},
}) as typeof import("../hawala-queue");

// The journal on this phone, without its database. hawala-offline-selftest.ts
// runs the real one.
function savedJournal() {
  const state = {
    rows: [] as HawalaRow[],
    complete: false,
    numbering: null as unknown,
    settings: null as unknown,
  };
  return {
    state,
    module: {
      readJournal: async () => ({ ...state }),
      syncHawalas: async () => {
        const { records, numbering } = await client.hawalaPage(session, vault, 0);
        state.rows = mergeHawalaHeads(state.rows, records);
        state.complete = true;
        state.numbering = numbering ?? state.numbering;
        state.settings = settingsRespond();
      },
      keepHawala: async (_s: unknown, _v: string, record: HawalaRecord) => {
        state.rows = mergeHawalaHeads(state.rows, [record]);
      },
      keepHawalaSettings: async (_s: unknown, _v: string, value: HawalaSettings) => {
        state.settings = value;
      },
      retryHawalas: () => {},
      hawalasPulledAt: () => 0,
    },
  };
}

const rule = {
  revision: 4,
  count: "partner",
  restart: "year",
  calendar: "shamsi",
  digits: 3,
  sent: "",
  received: "",
};

async function protocol() {
  const r = { ...cash, revision: 1 };
  const next = { ...r, id: randomUUID(), number: "2108", revision: 2 };
  respond = () => ({ records: [r, next], has_more: true });
  assert.deepEqual(await client.hawalaPage(session, vault, 0), {
    records: [r, next],
    more: true,
    numbering: null,
    notes: null,
  });
  assert.ok(requests[0].url.endsWith("/hawalas?after=0&notes="));
  const updated = { ...r, revision: 3, destination: "غزنی" };
  respond = () => ({ records: [updated], has_more: false, numbering: rule });
  assert.deepEqual(await client.hawalaPage(session, vault, 2), {
    records: [updated],
    more: false,
    numbering: rule,
    notes: null,
  });
  respond = () => ({ records: [], has_more: false, numbering: { ...rule, count: "province" } });
  assert.equal(
    (await client.hawalaPage(session, vault, 3)).numbering,
    null,
    "A rule from a newer version must not close the journal",
  );
  respond = () => ({ records: [r], has_more: true });
  await assert.rejects(client.hawalaPage(session, vault, 1), { code: "storage" });
  respond = () => ({ records: [], has_more: true });
  await assert.rejects(client.hawalaPage(session, vault, 1), { code: "storage" });
  limited = true;
  await assert.rejects(client.hawalaPage(session, vault, 0), { code: "access" });
  limited = false;
  status = 403;
  // The login page of a network answers 403 too. It takes no access away.
  respond = () => null;
  await assert.rejects(client.hawalaPage(session, vault, 0), { code: "storage" });
  assert.ok(!revoked);
  respond = () => ({ error_code: "transaction_forbidden" });
  await assert.rejects(client.hawalaPage(session, vault, 0), { code: "access" });
  assert.ok(revoked);
  status = 200;
  revoked = false;
  status = 426;
  respond = () => ({ error_code: "hawala_upgrade_required" });
  await assert.rejects(client.hawalaPage(session, vault, 0), { code: "upgrade" });
  status = 200;
  for (const input of [cash, { ...cash, sender: both.sender }, both]) {
    const review = await client.reviewHawala(session, vault, input);
    const pending = await client.prepareHawala(session, vault, review);
    const { events } = JSON.parse(pending.body);
    assert.equal(events.length, review.parties.length);
    for (const e of events) {
      assert.equal(e.event_sig_b64, "signature");
      assert.equal(e.hlc.device_id, device);
      assert.equal(e.payload.note, "حواله #2107");
      assert.equal(e.payload.hawala_id, input.id);
      assert.equal(e.payload.bill_balance, events.length === 1 ? true : undefined);
    }
    respond = () => ({ hawala: { ...input, revision: 2 }, duplicates: pending.ids });
    assert.deepEqual(await client.submitHawala(pending), { ...input, revision: 2 });
    if (events.length) {
      respond = () => ({ hawala: { ...input, revision: 2 }, accepted: [] });
      await assert.rejects(client.submitHawala(pending), { code: "storage" });
    }
    respond = () => ({ rejected: [{ reason: "credit_limit_exceeded" }] });
    await assert.rejects(client.submitHawala(pending), { code: "credit" });
    status = 403;
    respond = () => ({ error_code: "insufficient_role" });
    await assert.rejects(client.submitHawala(pending), { code: "access" });
    assert.equal(revoked, false);
    status = 409;
    respond = () => ({ error_code: "hawala_number_taken" });
    await assert.rejects(client.submitHawala(pending), { code: "duplicate" });
    status = 200;
  }
  const paid = {
    ...both,
    sender: { ...both.sender, settlement: "cash" as const },
    recipient: { ...both.recipient, settlement: "cash" as const },
  };
  creditChecks.length = 0;
  const paidReview = await client.reviewHawala(session, vault, paid);
  assert.equal(paidReview.parties.length, 2);
  assert.equal(paidReview.deltas.length, 0);
  accounts[0].balances.AFN++;
  const payment = await client.prepareHawala(session, vault, paidReview);
  accounts[0].balances.AFN--;
  assert.equal(payment.ids.length, 0);
  assert.deepEqual(JSON.parse(payment.body).hawala, paid);
  assert.equal(creditChecks.length, 0);
  respond = () => ({ hawala: { ...both, revision: 2 } });
  await assert.rejects(client.submitHawala(payment), { code: "storage" });
  const mixed = { ...paid, recipient: { ...paid.recipient, settlement: "ledger" as const } };
  const mixedReview = await client.reviewHawala(session, vault, mixed);
  assert.deepEqual(creditChecks, [[accounts[1].id, "payment", 28030, vault, "AFN"]]);
  const mixedBody = JSON.parse((await client.prepareHawala(session, vault, mixedReview)).body);
  assert.equal(mixedBody.events.length, 1);
  assert.equal(mixedBody.events[0].relationship_id, both.recipient.relationship_id);
  assert.equal(mixedBody.events[0].payload.bill_balance, true);
  const review = await client.reviewHawala(session, vault, both);
  await assert.rejects(
    client.reviewHawala(session, vault, { ...both, sender: { ...both.sender, name: "Changed" } }),
    { code: "changed" },
  );
  accounts[0].balances.AFN++;
  await assert.rejects(client.prepareHawala(session, vault, review), { code: "changed" });
  accounts[0].balances.AFN--;
  warning = true;
  await assert.rejects(client.prepareHawala(session, vault, review), { code: "changed" });
  warning = false;
  granted = false;
  await assert.rejects(client.prepareHawala(session, vault, review), { code: "access" });
  granted = true;
}

async function corrections() {
  const previous = { ...both, revision: 10 };
  const change = {
    id: randomUUID(),
    action: "edit" as const,
    expected_revision: 10,
    reason: "Correct district",
  };
  const correction = { previous, change };
  const metadata = { ...both, district: "تڼی" };
  await assert.rejects(client.reviewHawala(session, vault, both, correction), {
    code: "noChanges",
  });
  for (const address of ["", "   "]) {
    const old = makeHawala({ ...both, amount: "28030", address }, ["AFN"]);
    assert.equal(old.address, undefined);
    await assert.rejects(client.reviewHawala(session, vault, old, correction), {
      code: "noChanges",
    });
  }
  for (const reason of [" ", "x".repeat(241)]) {
    await assert.rejects(
      client.reviewHawala(session, vault, metadata, {
        previous,
        change: { ...change, reason },
      }),
      { code: "reasonRequired" },
    );
  }
  await assert.rejects(
    client.reviewHawala(session, vault, metadata, {
      previous: { ...previous, revision: 11 },
      change,
    }),
    { code: "stale" },
  );
  creditChecks.length = 0;
  const info = await client.reviewHawala(session, vault, metadata, correction);
  assert.equal(creditChecks.length, 0);
  canEdit = false;
  await assert.rejects(client.prepareHawala(session, vault, info), { code: "access" });
  canEdit = true;
  const pending = await client.prepareHawala(session, vault, info);
  assert.deepEqual(JSON.parse(pending.body).change, change);
  assert.equal(pending.ids.length, 0);
  respond = () => ({ hawala: { ...metadata, revision: 11 } });
  await client.submitHawala(pending);
  assert.ok(requests.at(-1)?.url.endsWith("/v1/sync/hawala-change"));
  status = 409;
  respond = () => ({ error_code: "hawala_conflict" });
  await assert.rejects(client.submitHawala(pending), { code: "stale" });
  status = 200;
  const corrected = { ...both, amount_minor: both.amount_minor - 1100 };
  const reduced = await client.reviewHawala(session, vault, corrected, correction);
  assert.deepEqual(creditChecks, [
    [accounts[0].id, "payment", 11, vault, "AFN"],
    [accounts[1].id, "debt", 11, vault, "AFN"],
  ]);
  const net = JSON.parse((await client.prepareHawala(session, vault, reduced)).body);
  assert.deepEqual(
    net.events.map((e: any) => [e.payload.type, e.payload.amount_afn]),
    [
      ["payment", 11],
      ["debt", 11],
    ],
  );
  assert.ok(net.events.every((e: any) => e.event_sig_b64 && !e.payload.transfer_id));
  const swapped = await client.reviewHawala(
    session,
    vault,
    { ...both, currency: "USD" },
    correction,
  );
  const four = await client.prepareHawala(session, vault, swapped);
  assert.equal(four.ids.length, 4);
  const toCash = await client.reviewHawala(session, vault, cash, correction);
  accounts[0].balances.AFN++;
  await assert.rejects(client.prepareHawala(session, vault, toCash), { code: "changed" });
  accounts[0].balances.AFN--;
  const cancel = { previous, change: { ...change, action: "cancel" as const } };
  await assert.rejects(client.reviewHawala(session, vault, corrected, cancel), { code: "invalid" });
  const undo = await client.reviewHawala(session, vault, hawalaInputOf(previous), cancel);
  canDelete = false;
  await assert.rejects(client.prepareHawala(session, vault, undo), { code: "access" });
  canDelete = true;
  const reversal = await client.prepareHawala(session, vault, undo);
  const body = JSON.parse(reversal.body);
  assert.ok(body.events.every((e: any) => e.payload.bill_balance === true));
  assert.deepEqual(body.hawala, both);
  assert.deepEqual(
    body.events.map((e: any) => [e.payload.type, e.payload.amount_afn]),
    [
      ["payment", 28030],
      ["debt", 28030],
    ],
  );
  respond = () => ({ hawala: { ...both, revision: 12 }, duplicates: reversal.ids });
  await assert.rejects(client.submitHawala(reversal), { code: "storage" });
  const cancelled = { ...both, revision: 12, cancelled: true };
  respond = () => ({ hawala: cancelled, duplicates: reversal.ids });
  assert.deepEqual(await client.submitHawala(reversal), cancelled);
  assert.equal(requests.at(-1)?.body, requests.at(-2)?.body);
  const audit = { actor: "Ahmad", recorded_at_ms: Date.now() };
  const first = { ...previous, ...audit, action: "create", reason: "" };
  const last = { ...cancelled, ...audit, action: "cancel", reason: "Duplicate" };
  respond = () => ({ records: [first, last] });
  assert.deepEqual(await client.hawalaHistory(session, vault, previous.id), [first, last]);
  assert.ok(requests.at(-1)?.url.endsWith("/hawalas/" + previous.id + "/history"));
  for (const records of [
    [last, first],
    [first, first],
    [first, { ...last, id: randomUUID() }],
  ]) {
    respond = () => ({ records });
    await assert.rejects(client.hawalaHistory(session, vault, previous.id), { code: "storage" });
  }
}

async function commission() {
  const input: HawalaInput = {
    ...both,
    currency: "USD",
    amount_minor: 15000,
    commission_minor: 253,
    commission_payer: "recipient",
  };
  const original = { ...input, revision: 20 };
  const old = { ...cash, id: randomUUID(), number: "2106", revision: 19 };
  respond = () => ({ records: [old, original], has_more: false });
  assert.deepEqual((await client.hawalaPage(session, vault, 0)).records, [old, original]);
  assert.deepEqual(hawalaAmounts(input), { sender: 15000, recipient: 14747, commission: 253 });
  assert.deepEqual(hawalaTotals([original]), [
    { currency: "USD", sent: 15000n, received: 0n, commission: 253n },
  ]);
  const sides = hawalaEditDraft(input, "sides");
  assert.deepEqual(previewHawalaAmounts(sides), hawalaAmounts(input));
  assert.deepEqual(makeHawala(sides, ["USD"]), input);
  assert.deepEqual(makeHawala(hawalaEditDraft(input, "commission"), ["USD"]), input);
  for (const change of [
    { commission_minor: 0 },
    { commission_minor: 1.01 },
    { commission_minor: 15000 },
    { commission_payer: undefined },
  ]) {
    assert.throws(() => hawalaRecord({ ...original, ...change }));
  }
  assert.equal(hawalaSlip(input).amount, "147.47");
  assert.match(hawalaMessage(input), /147\.47/);
  assert.match(hawalaReceipt(input), /147\.47 USD/);
  assert.doesNotMatch(hawalaMessage(input), /150\.00|2\.53/);

  const creation = await client.prepareHawala(
    session,
    vault,
    await client.reviewHawala(session, vault, input),
  );
  const postings = (body: string) =>
    JSON.parse(body).events.map((event: any) => [event.payload.type, event.payload.amount_afn]);
  assert.deepEqual(postings(creation.body), [["debt", 150], ["payment", 147.47]]);
  assert.deepEqual(JSON.parse(creation.body).hawala, input);
  respond = () => ({ hawala: original, duplicates: creation.ids });
  assert.deepEqual(await client.submitHawala(creation), original);

  const separate = { ...input, commission_payer: "sender" as const };
  const edit = {
    id: randomUUID(),
    action: "edit" as const,
    expected_revision: original.revision,
    reason: "Fee collected separately",
  };
  const correction = await client.prepareHawala(
    session,
    vault,
    await client.reviewHawala(session, vault, separate, { previous: original, change: edit }),
  );
  assert.deepEqual(postings(correction.body), [["debt", 2.53], ["payment", 2.53]]);
  const edited = { ...separate, revision: 21 };
  assert.deepEqual(makeHawala(hawalaEditDraft(edited, "sides"), ["USD"]), separate);
  respond = () => ({ hawala: edited, duplicates: correction.ids });
  assert.deepEqual(await client.submitHawala(correction), edited);

  const cancel = {
    ...edit,
    id: randomUUID(),
    action: "cancel" as const,
    expected_revision: edited.revision,
  };
  const undo = await client.prepareHawala(
    session,
    vault,
    await client.reviewHawala(session, vault, hawalaInputOf(edited), { previous: edited, change: cancel }),
  );
  assert.deepEqual(postings(undo.body), [["payment", 152.53], ["debt", 150]]);
  const cancelled = { ...edited, revision: 22, cancelled: true };
  respond = () => ({ hawala: cancelled, duplicates: undo.ids });
  assert.deepEqual(await client.submitHawala(undo), cancelled);
  const audit = { actor: "QA", recorded_at_ms: Date.now() };
  const history = [
    { ...original, ...audit, action: "create", reason: "" },
    { ...edited, ...audit, action: "edit", reason: edit.reason },
    { ...cancelled, ...audit, action: "cancel", reason: cancel.reason },
  ];
  respond = () => ({ records: history });
  assert.deepEqual(await client.hawalaHistory(session, vault, input.id), history);

  const cashInput = { ...input, sender: cash.sender, recipient: cash.recipient };
  assert.deepEqual(hawalaCashDeltas(null, cashInput), [
    { currency: "USD", cash_in: 15000, cash_out: 14747 },
  ]);
}

function compileSheet(
  hooks: ReturnType<typeof uiHooks>,
  lang: keyof typeof hawalaCopy,
  onLedgerSync = () => {},
  onCashSync = (..._args: unknown[]) => {},
  outbox: Record<string, unknown> = {},
) {
  return compileUI("../../components/HawalaSheet", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "expo-crypto": { randomUUID },
    "react-native": {
      Keyboard: { dismiss() {} },
      Platform: { OS: "ios" },
      View: "View",
      Text: "Text",
      Pressable: "Pressable",
      StyleSheet: { create: (styles: unknown) => styles },
    },
    "../lib/auth": auth,
    "../lib/bill-book-copy": require("../bill-book-copy"),
    "../lib/calendar": { useCalendar: () => "jalali" },
    "../lib/colors": require("../colors"),
    "../lib/currency": currency,
    "../lib/deletions": { sayDeleted: () => {} },
    "../lib/edit-text": editWords(lang),
    // hawala-screen-selftest.ts reads the balances and draws the page for real.
    "../lib/hawala-cancel": compileUI("../hawala-cancel", {
      "./db": { getDb: async () => ({ getFirstAsync: async () => null, getAllAsync: async () => [] }) },
      "./hawala-model": require("../hawala-model"),
      "./hawala-queue": queue,
      "./money": require("../money"),
      "./record-view": require("../record-view"),
    }),
    "../lib/last-answer": compileUI("../last-answer", {
      react: hooks.react,
      "./db-tx": { getAccountIdSync: () => session.accountId },
    }),
    "../lib/ledger-events": { useLedgerRefresh: () => {} },
    "../lib/record-view": require("../record-view"),
    "../lib/seen-before": {
      seenCurrencies: () => null,
      readCurrencies: currency.getEnabledCurrencies,
    },
    "../lib/customer-picker-search": require("../customer-picker-search"),
    "../lib/customer-reference": { customerDetails: () => "", customerReference: () => "" },
    "../lib/digits": require("../digits"),
    "../lib/direction": {
      bidiIsolate: String,
      ltrIsolate: String,
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => lang !== "en",
    },
    "../lib/entry-date": require("../entry-date"),
    "../lib/format": { formatDate: String, formatTimestamp: String },
    "../lib/from-to": require("../from-to"),
    "../lib/hawala-copy": { hawalaCopy },
    "../lib/hawala-model": require("../hawala-model"),
    "../lib/hawala-numbering": require("../hawala-numbering"),
    "../lib/hawala-notes": require("../hawala-notes"),
    "../lib/hawala-queue": queue,
    "../lib/hawala-sync": outbox,
    "../lib/hawalas": client,
    "../lib/i18n": { getLocale: () => lang },
    "../lib/money": require("../money"),
    "../lib/receipt-method": require("../receipt-method"),
    "../lib/sync": { syncActiveVaultNow: async () => onLedgerSync() },
    "../lib/tokens": { space: {}, radius: {}, typography: {} },
    "../lib/transaction-copy": require("../transaction-copy"),
    "../lib/transaction-sync": { syncTransactions: async (...args: unknown[]) => onCashSync(...args) },
    "../lib/transaction-view": { formatTransactionAmount: String },
    "../lib/transfer-copy": require("../transfer-copy"),
    "../lib/transfers": transfers,
    "./Button": { Button: "Button" },
    "./CalendarDayPicker": { CalendarDayPicker: "Calendar" },
    "./ConfirmDialog": { ConfirmDialog: "Confirm" },
    "./CurrencySelector": { CurrencySelector: "Currency" },
    "./EmptyState": { EmptyState: "Empty" },
    "./useFieldProblem": compileUI("../../components/useFieldProblem", { react: hooks.react }),
    "./FormField": { FormField: "Field" },
    "./HawalaSlipOptions": { HawalaSlipOptions: "SlipOptions", HawalaPngPreview: "Png" },
    "./HawalaNote": { HawalaNoteField: "NoteField" },
    "./HawalaCancel": { HawalaCancel: "CancelPage" },
    "./RecordActions": {
      RecordActions: "Bar",
      recordBarButton: (
        { action }: { action: "edit" },
        onPress: () => void,
        options: { disabled?: boolean },
      ) => ({ label: editWords(lang).editText(action), onPress, ...options }),
    },
    "./RecordQuestion": { RecordQuestion: "Question" },
    "./PageSheet": {
      SheetFlatList: "List",
      SheetKeyboardAvoidingView: "Keyboard",
      SheetScrollView: "Scroll",
    },
    "./ProtectedModal": { ProtectedModal: "Modal" },
    "./SettingsScreen": { ScreenHeader: "Header" },
    "./SheetBackdrop": { useSheetMotionPreference: () => false },
    "./SheetSurface": { SheetSurface: "Surface" },
    "./Toast": { ToastHost: "Toast", useToast: () => ({ push() {} }) },
  });
}

// The kaata's rule is chosen on the web. The phone follows it.
async function numbers() {
  const hooks = uiHooks(),
    c = hawalaCopy.en;
  const { HawalaSheet } = compileSheet(hooks, "en");
  const year = toJalali(Date.now()).jy;
  const taken = `HRT-${year}/007`;
  const recipient = { ...cash.recipient, relationship_id: accounts[0].relationshipId };
  const props = {
    initial: "new",
    settings: hawalaSettings({ revision: 0 }, "shamsi"),
    vault,
    entries: [{ ...cash, number: taken, recipient, revision: 1 }],
    numbering: hawalaNumbering(rule)!,
    complete: false,
    repeated: false,
    direction: "sent",
    canCreate: true,
    canEdit: true,
    canCancel: true,
    offline: false,
    onBusy: () => {},
    current: () => true,
  };
  const render = () => hooks.render(() => HawalaSheet(props));
  const find = (type: string, label?: string) =>
    nodes(hooks.tree).find((n) => n.type === type && (!label || n.props.label === label))?.props;
  const number = () => find("Field", c.number)!.value;
  const pick = (index: number) => {
    nodes(hooks.tree)
      .filter((n) => n.props.accessibilityLabel?.startsWith(c.recipient + " · "))
      .find((n) => [c.choose, c.changeAccount].includes(n.props.label))!
      .props.onPress();
    render();
    find("List")!.renderItem({ item: accounts[index] }).props.onPress();
    render();
  };
  const review = async () => {
    await find("Button", c.review)!.onPress();
    render();
  };
  const refused = () => nodes(hooks.tree).some((n) => n.props.children === c.duplicate);
  render();
  await settleUI();
  render();
  assert.equal(number(), "", "Half a journal doesn't know the next number");
  assert.equal(find("Field", c.number)!.hint, c.numberOffline);
  props.complete = true;
  render();
  assert.equal(number(), year + "/001", "The suggestion comes with the rest of the journal");
  let scrollY = -1;
  find("Scroll")!.ref.current = {
    getInnerViewRef: () => ({}),
    scrollTo: ({ y }: { y: number }) => { scrollY = y; },
  };
  find("Field", c.amount)!.ref({
    measureLayout: (_: unknown, done: (x: number, y: number) => void) => done(0, 420),
  });
  await review();
  assert.equal(scrollY, 356, "Review brings the first missing field and its label into view");
  assert.equal(find("Field", c.amount)!.error, c.invalid);
  assert.equal(find("Field", c.destination)!.error, undefined);
  pick(0);
  assert.equal(number(), `HRT-${year}/008`, "A partner's own letters and count go on");
  find("Button", c.received)!.onPress();
  render();
  assert.equal(number(), year + "/001", "The other direction has a count of its own");
  find("Button", c.sent)!.onPress();
  render();
  assert.equal(number(), `HRT-${year}/008`);
  find("Field", c.number)!.onChangeText(taken);
  render();
  find("Field", c.amount)!.onChangeText("100");
  find("Field", c.destination)!.onChangeText("Herat");
  render();
  nodes(hooks.tree)
    .find((n) => n.type === "Field" && n.props.label === c.name)!
    .props.onChangeText("Ahmad");
  render();
  await review();
  assert.ok(refused(), "A number is used once with each partner");
  pick(1);
  assert.equal(number(), taken, "A typed number stays");
  await review();
  assert.ok(!refused(), "Another partner may use the same number");
  hooks.unmount();
}

async function editor(lang: keyof typeof hawalaCopy) {
  let ledgerRefreshes = 0;
  const cashRefreshes: unknown[][] = [];
  const recorded: Awaited<ReturnType<typeof client.reviewHawala>>[] = [];
  const removed: string[] = [],
    kept: HawalaRecord[] = [];
  let record: (input: HawalaInput) => HawalaRow = (input) => ({ ...input, revision: 2 });
  const hooks = uiHooks(),
    c = hawalaCopy[lang];
  const { HawalaSheet } = compileSheet(
    hooks,
    lang,
    () => ledgerRefreshes++,
    (...args) => cashRefreshes.push(args),
    {
      recordHawala: async (_s: unknown, v: string, review: (typeof recorded)[number]) => {
        assert.equal(v, vault);
        recorded.push(review);
        return record(review.input);
      },
      removeHawala: async (_s: unknown, _v: string, id: string) => removed.push(id),
      holdHawala: () => () => {},
      pullHawalas: async () => {},
      keepHawala: async (_s: unknown, _v: string, row: HawalaRecord) => kept.push(row),
    },
  );
  const shared: string[] = [];
  let closed = 0;
  const props = {
    initial: "new" as "new" | HawalaRow,
    settings: hawalaSettings({ revision: 0 }, "shamsi"),
    vault,
    entries: [{ ...cash, revision: 1 }],
    numbering: usualHawalaNumbering,
    complete: true,
    repeated: false,
    direction: "received",
    canCreate: true,
    canEdit: true,
    canCancel: true,
    offline: false,
    onBusy: () => {},
    onClose: () => closed++,
    onRefresh: () => {},
    current: () => true,
    onSaved: (item: HawalaRow) => {
      props.initial = item;
    },
    share: (item: HawalaRow, app: string, target?: string) => {
      shared.push(target ?? app);
      assert.equal(item, props.initial);
    },
  };
  const render = () => hooks.render(() => HawalaSheet(props));
  const get = (type: string, label?: string) =>
    nodes(hooks.tree).find((n) => n.type === type && (!label || n.props.label === label))!.props;
  const say = editWords(lang).editText;
  const bar = () =>
    nodes(hooks.tree)
      .filter((n) => n.type === "Bar")
      .flatMap((n) => [n.props.start, n.props.end])
      .filter(Boolean);
  const button = (label: string) =>
    bar().find((item) => item.label === label) ?? get("Button", label);
  const option = (kind: string) =>
    nodes(hooks.tree).find((n) => n.type === "SlipOptions" && n.props.kind === kind)!.props;
  const father = (side: "sender" | "recipient") =>
    nodes(hooks.tree).find((n) => n.props.testID === "hawala-" + side + "-father")!.props;
  const method = (side: "sender" | "recipient", key: "cash" | "ledger") =>
    nodes(hooks.tree).find((n) => n.props.testID === "hawala-" + side + "-" + key)!.props;
  const chooseMethod = (side: "sender" | "recipient", key: "cash" | "ledger") => {
    const toggle = method(side, key);
    assert.equal(toggle.disabled, false);
    toggle.onPress();
    render();
    assert.ok(method(side, key).accessibilityState.checked);
  };
  const pickAccount = (side: "sender" | "recipient", index: number) => {
    const choose = nodes(hooks.tree).find(
      (n) =>
        n.type === "Button" &&
        [c.choose, c.changeAccount].includes(n.props.label) &&
        n.props.accessibilityLabel === c[side] + " · " + n.props.label,
    )!;
    choose.props.onPress();
    render();
    const list = get("List");
    assert.ok(list.data.includes(accounts[index]));
    list.renderItem({ item: accounts[index] }).props.onPress();
    render();
  };
  const change = (label: string, value: string) => {
    get("Field", label).onChangeText(value);
    render();
  };
  render();
  await settleUI();
  render();
  assert.equal(get("Field", c.number).value, "1");
  for (const side of ["sender", "recipient"] as const) {
    assert.ok(method(side, "cash").accessibilityState.checked);
    assert.ok(method(side, "ledger").disabled, "Ledger needs a linked account");
  }
  button(c.sent).onPress();
  render();
  assert.equal(get("Field", c.number).value, "2108");
  assert.deepEqual(get("Field", c.amount).trailing.props.allowedCurrencies, ["AFN", "USD"]);
  change(c.amount, "۲۸۰۳۰");
  change(c.destination, "خوست");
  change(c.address, "منزل دوم، دکان ۴۱");
  assert.equal(option("calendar").value, "shamsi");
  nodes(hooks.tree)
    .find((n) => n.props.icon === "calendar-outline")!
    .props.onPress();
  render();
  const occurred = get("Calendar").value;
  assert.equal(get("Calendar").calendar, "jalali");
  option("calendar").onChange("miladi");
  render();
  assert.equal(get("Calendar").calendar, "gregorian");
  assert.equal(get("Calendar").value, occurred);
  assert.equal(father("sender").label, c.fatherName);
  assert.ok(!father("recipient").required);
  const recipientPhone = () =>
    nodes(hooks.tree).find((n) => n.props.accessibilityLabel === c.recipient + " · " + c.phone)!
      .props;
  assert.equal(recipientPhone().hint, c.whatsappPhone);
  recipientPhone().onChangeText("۰۷۹۱");
  render();
  assert.equal(recipientPhone().hint, c.whatsappPhone);
  recipientPhone().onChangeText("۰۷۹۱۲۳۴۵۶۷");
  render();
  assert.equal(recipientPhone().hint, undefined);
  recipientPhone().onChangeText("");
  render();
  father("sender").onChangeText("Old cash party");
  render();
  pickAccount("sender", 1);
  assert.equal(father("sender").value, "");
  assert.ok(method("sender", "cash").accessibilityState.checked);
  chooseMethod("sender", "ledger");
  father("sender").onChangeText("Old account");
  render();
  pickAccount("sender", 0);
  assert.ok(method("sender", "cash").accessibilityState.checked, "A new identity starts on cash");
  assert.equal(father("sender").value, "");
  button(c.clearAccount).onPress();
  render();
  assert.equal(get("Field", c.name).value, accounts[0].name);
  assert.ok(method("sender", "ledger").disabled);
  pickAccount("sender", 0);
  father("sender").onChangeText("احمدخان");
  render();
  chooseMethod("sender", "ledger");
  pickAccount("sender", 0);
  assert.equal(father("sender").value, "احمدخان");
  assert.ok(
    method("sender", "ledger").accessibilityState.checked,
    "Re-selecting the same account keeps settlement",
  );
  chooseMethod("sender", "cash");
  change(c.name, "قمرالله");
  pickAccount("recipient", 1);
  father("recipient").onChangeText("نورمحمد");
  render();
  recipientPhone().onChangeText("123");
  render();
  chooseMethod("recipient", "ledger");
  chooseMethod("recipient", "cash");
  assert.equal(recipientPhone().value, "123");
  assert.equal(father("recipient").value, "نورمحمد");
  recipientPhone().onChangeText("");
  render();
  requests.length = 0;
  await button(c.review).onPress();
  render();
  const cashReview = nodes(hooks.tree).find((n) => n.props.input)!;
  assert.equal(cashReview.props.input.sender.relationship_id, accounts[0].relationshipId);
  assert.equal(cashReview.props.input.recipient.relationship_id, accounts[1].relationshipId);
  assert.equal(cashReview.props.review.deltas.length, 0);
  const cashLines = nodes(cashReview.type(cashReview.props)).filter((n) => n.type === "Text");
  assert.equal(cashLines.filter((n) => n.props.children === c.cashHint).length, 2);
  for (const cashLabel of [c.cashIn, c.cashOut]) {
    assert.ok(cashLines.some((n) => n.props.children?.includes(cashLabel)));
  }
  assert.ok(
    !cashLines.some(
      (n) => n.props.children?.includes(c.debit) || n.props.children?.includes(c.creditEntry),
    ),
  );
  button(c.back).onPress();
  render();
  change(c.commission, "30");
  assert.equal(option("commissionPayer").value, "recipient");
  await button(c.review).onPress();
  render();
  const feeReview = nodes(hooks.tree).find((n) => n.props.input)!;
  assert.equal(feeReview.props.input.commission_minor, 3000);
  assert.equal(feeReview.props.input.commission_payer, "recipient");
  const feeLines = nodes(feeReview.type(feeReview.props)).filter((n) => n.type === "Text");
  assert.ok(feeLines.some((n) => String(n.props.children).includes("28030")));
  assert.ok(feeLines.some((n) => String(n.props.children).includes("28000")));
  assert.match(hawalaMessage(feeReview.props.input), /28000/);
  button(c.back).onPress();
  render();
  change(c.commission, "");
  chooseMethod("sender", "ledger");
  await button(c.review).onPress();
  render();
  assert.equal(requests.length, 0);
  const preview = nodes(hooks.tree).find((n) => n.props.input)?.props.input;
  assert.equal(preview.sender.relationship_id, accounts[0].relationshipId);
  assert.equal(preview.sender.settlement, "ledger");
  assert.equal(preview.recipient.relationship_id, accounts[1].relationshipId);
  assert.equal(preview.recipient.settlement, "cash");
  assert.equal(preview.sender.father_name, "احمدخان");
  assert.equal(preview.recipient.father_name, "نورمحمد");
  const panel = nodes(hooks.tree).find((n) => n.props.input)!;
  const detail = nodes(panel.type(panel.props));
  assert.equal(detail.filter((n) => n.props.children === c.cashHint).length, 1);
  assert.ok(detail.some((n) => n.type === "Text" && n.props.children?.includes(c.debit)));
  for (const fatherName of ["احمدخان", "نورمحمد"]) {
    assert.ok(detail.some((n) => n.type === "Text" && n.props.children?.includes(fatherName)));
    assert.ok(!hawalaReceipt(preview).includes(fatherName));
  }
  assert.equal(preview.occurred_at_ms, occurred);
  assert.equal(preview.calendar, "miladi");
  assert.equal(preview.address, "منزل دوم، دکان ۴۱");
  assert.match(hawalaMessage(preview), /28030/);
  assert.match(hawalaMessage(preview), /منزل دوم، دکان ۴۱/);
  assert.match(hawalaMessage(preview), /میلادی/);
  assert.doesNotMatch(hawalaMessage(preview), /احمدخان|نورمحمد/);
  assert.match(hawalaMessage(preview, props.settings), /احمدخان/);
  assert.equal(get("Png").current, undefined, "Review cannot hand off an unsaved image");
  const labels = () =>
    [...nodes(hooks.tree).filter((n) => n.type === "Button").map((n) => n.props), ...bar()].map(
      (item) => item.label,
    );
  const notes = () =>
    nodes(hooks.tree)
      .filter((n) => n.props.unsent)
      .flatMap((n) => nodes(n.type(n.props)))
      .map((n) => n.props.children);
  const show = (item: HawalaRow) => {
    props.initial = item;
    render();
  };
  // A refusal goes back into the form, and the next try is another hawala.
  record = () => {
    throw new client.HawalaError("credit");
  };
  await Promise.all([button(c.confirm).onPress(), button(c.confirm).onPress()]);
  render();
  assert.equal(recorded.length, 1, "Two taps record one hawala");
  assert.deepEqual(recorded[0].input, preview);
  assert.ok(nodes(hooks.tree).some((n) => n.props.children === c.credit));
  assert.equal(get("Field", c.amount).value, "۲۸۰۳۰");
  await button(c.review).onPress();
  render();
  // Without an answer the slip is there at once.
  const waiting = { status: "waiting", reason: null, deferred: false } as const;
  record = (input) => ({ ...input, revision: 2, unsent: waiting });
  await button(c.confirm).onPress();
  render();
  const offline = props.initial as HawalaRow;
  assert.notEqual(offline.id, preview.id);
  assert.deepEqual({ ...recorded[1].input, id: preview.id }, preview);
  assert.equal(ledgerRefreshes, 0, "Nothing new to download yet");
  assert.deepEqual([notes().includes(c.notSent), notes().includes(c.unsentNote)], [true, true]);
  assert.ok(labels().includes(say("edit")) && labels().includes(say("delete")));
  assert.ok(!labels().includes(say("hawalaHistory")) && !labels().includes(say("cancelHawala")));
  assert.equal(get("Png").current(), true, "The customer gets the slip without internet");
  show({ ...offline, unsent: { ...waiting, status: "uncertain" } });
  assert.ok(notes().includes(c.uncertainNote));
  assert.ok(!labels().includes(say("edit")) && !labels().includes(say("delete")));
  show({ ...offline, unsent: { ...waiting, reason: "future_hlc" } });
  assert.ok(notes().includes(c.wrongClock));
  show({ ...offline, unsent: { ...waiting, deferred: true } });
  assert.ok(notes().includes(c.deferredNote));
  assert.ok(!nodes(hooks.tree).some((n) => n.type === "Png"), "No slip before it counts");
  const refused: HawalaRow = {
    ...offline,
    unsent: { status: "refused", reason: "credit_limit_exceeded", deferred: false },
  };
  show(refused);
  assert.ok(notes().includes(c.refused) && notes().includes(c.credit));
  assert.ok(!nodes(hooks.tree).some((n) => n.type === "Png"));
  assert.ok(!labels().includes(c.copy) && !labels().includes(say("edit")));
  show({ ...refused, unsent: { ...refused.unsent!, reason: "restored" } });
  assert.ok(notes().includes(c.restored));
  show(refused);
  button(say("delete")).onPress();
  render();
  const question = get("Question");
  assert.equal(question.question.title.key, "askDeleteHawala");
  assert.ok(question.question.red && !question.question.undo);
  assert.deepEqual(
    question.question.body.map((line: { key: string }) => line.key),
    ["hawalaNeverSent", "cantUndo"],
  );
  assert.deepEqual(removed, []);
  question.onConfirm();
  await settleUI();
  render();
  assert.deepEqual(removed, [offline.id]);
  assert.equal(closed, 1);
  // Recorded again, it keeps its number and becomes a new hawala.
  button(say("recordAgain")).onPress();
  render();
  await settleUI();
  render();
  assert.equal(get("Header").title, c.recordAgain);
  assert.equal(get("Field", c.number).value, offline.number);
  assert.equal(get("Field", c.amount).value, "28030");
  assert.ok(!nodes(hooks.tree).some((n) => n.props.label === c.reason));
  props.entries = [...props.entries, refused];
  render();
  await button(c.review).onPress();
  render();
  // Another device can take it off the list while the form is open.
  show({ ...offline, unsent: { ...waiting, status: "uncertain" } });
  assert.equal(get("Empty").title, c.stale);
  show(refused);
  record = (input) => ({ ...input, revision: 2 });
  await button(c.confirm).onPress();
  render();
  assert.equal(recorded[2].replaces, refused);
  assert.notEqual(recorded[2].input.id, offline.id);
  assert.deepEqual({ ...recorded[2].input, id: preview.id }, preview);
  props.entries = props.entries.slice(0, 1);
  props.repeated = true;
  render();
  assert.ok(nodes(hooks.tree).some((n) => n.props.children === c.usedTwiceNote));
  props.repeated = false;
  render();
  assert.equal(requests.length, 0, "The form leaves sending to the outbox");
  const whatsapp = () =>
    nodes(hooks.tree)
      .filter((n) => n.type === "Button" && n.props.icon === "logo-whatsapp")
      .map((n) => n.props);
  assert.deepEqual(shared, [], "Saving must never open a chat automatically");
  assert.equal(whatsapp().length, 0);
  assert.equal(option("format").value, "image");
  assert.equal(get("Png").current(), true);
  assert.equal(get("Png").row.address, preview.address);
  option("format").onChange("text");
  render();
  assert.ok(
    nodes(hooks.tree).some((n) => n.props.children === hawalaMessage(preview, props.settings)),
  );
  assert.equal(whatsapp().length, 1);
  for (const label of [c.chooseChat, "Telegram", c.copy, c.print]) button(label).onPress();
  assert.deepEqual(shared, ["choose", "telegram", "copy", "print"]);
  const saved = props.initial as HawalaRecord;
  const phones = (from: string, to: string) => {
    props.initial = {
      ...saved,
      sender: { ...saved.sender, phone: from },
      recipient: { ...saved.recipient, phone: to },
    };
    render();
    return whatsapp();
  };
  const direct = phones("+93700123456", "۰۷۹۱۲۳۴۵۶۷");
  assert.equal(direct.length, 3);
  assert.equal(direct[0].variant, "primary");
  assert.ok(
    direct[0].label.includes(saved.recipient.name) && direct[0].label.includes("+93791234567"),
  );
  assert.ok(direct[1].label.includes(c.sender) && direct[1].label.includes("+93700123456"));
  assert.equal(direct[2].label, c.chooseChat);
  for (const action of direct) action.onPress();
  assert.deepEqual(shared.slice(-3), ["recipient", "sender", "choose"]);
  const missing = phones("+93700123456", "123");
  assert.equal(missing[0].label, c.chooseChat);
  assert.equal(missing[0].variant, "primary");
  assert.ok(missing[1].label.includes(c.sender));
  missing[0].onPress();
  assert.equal(
    shared.at(-1),
    "choose",
    "A missing recipient must never silently target the sender",
  );
  assert.equal(phones("+93700123456", "0700123456").length, 2, "Hide duplicate destinations");
  // The same ledger posting from a pre-settlement release has no method.
  props.initial = { ...saved, sender: { ...saved.sender, settlement: undefined } };
  props.canCancel = props.canEdit = false;
  render();
  assert.ok(labels().includes(say("hawalaHistory")));
  assert.ok(!labels().includes(say("edit")) && !labels().includes(say("cancelHawala")));
  props.canCancel = props.canEdit = true;
  render();
  const beginEdit = async () => {
    button(say("edit")).onPress();
    render();
    await settleUI();
    render();
  };
  await beginEdit();
  assert.ok(method("sender", "ledger").accessibilityState.checked);
  assert.ok(method("recipient", "cash").accessibilityState.checked);
  assert.equal(get("Field", c.number).value, saved.number);
  assert.equal(get("Field", c.amount).value, "28030");
  assert.equal(get("Field", c.address).value, saved.address);
  assert.equal(option("calendar").value, "miladi", "Keep the original record's calendar");
  assert.equal(father("recipient").value, "نورمحمد");
  await button(c.review).onPress();
  render();
  assert.ok(nodes(hooks.tree).some((n) => n.props.children === c.reasonRequired));
  change(c.reason, "Different amount");
  change(c.address, "Bad\nline");
  await button(c.review).onPress();
  render();
  assert.ok(nodes(hooks.tree).some((n) => n.props.children === c.invalid));
  change(c.address, "  " + saved.address + "  ");
  chooseMethod("sender", "cash");
  await button(c.review).onPress();
  render();
  const settlementChange = nodes(hooks.tree).find((n) => n.props.review?.correction)!;
  assert.deepEqual(
    settlementChange.props.review.deltas.map((d: any) => d.amount_minor),
    [-2803000],
  );
  assert.equal(
    settlementChange.props.review.input.sender.relationship_id,
    accounts[0].relationshipId,
  );
  button(c.back).onPress();
  render();
  chooseMethod("sender", "ledger");
  await button(c.review).onPress();
  render();
  assert.ok(nodes(hooks.tree).some((n) => n.props.children === c.noChanges));
  change(c.amount, "28000");
  await button(c.review).onPress();
  render();
  const summary = nodes(hooks.tree).find((n) => n.props.review?.correction)!;
  assert.deepEqual(
    summary.props.review.deltas.map((d: any) => d.amount_minor),
    [-3000],
  );
  const changes = nodes(summary.type(summary.props)).map((n) => n.props.children);
  assert.ok(changes.includes(c.accountChanges) && changes.includes(c.cashChanges));
  respond = () => null;
  await button(c.saveChanges).onPress();
  render();
  const edit = JSON.parse(requests.at(-1)!.body!);
  assert.equal(edit.hawala.occurred_at_ms, saved.occurred_at_ms);
  assert.equal(edit.change.reason, "Different amount");
  assert.equal(edit.change.expected_revision, saved.revision);
  assert.equal(edit.change.action, "edit");
  assert.equal(edit.events[0].payload.amount_afn, 30);
  assert.equal(edit.events[0].payload.type, "payment");
  respond = () => ({
    hawala: { ...edit.hawala, revision: 3 },
    duplicates: [edit.events[0].event_id],
  });
  await button(c.retry).onPress();
  render();
  assert.equal(requests.at(-1)?.body, requests.at(-2)?.body);
  const amended = props.initial;
  assert.equal(amended.revision, 3);
  assert.deepEqual(kept, [amended], "The journal here has the change at once");
  await beginEdit();
  props.initial = { ...amended, revision: 4 };
  render();
  assert.equal(get("Empty").title, c.stale);
  get("Empty").action.props.onPress();
  render();
  button(say("cancelHawala")).onPress();
  render();
  assert.equal(bar().length, 0);
  assert.equal(get("CancelPage").hawala.revision, 4);
  assert.equal(button(say("cancelHawala")).variant, "danger");
  const beforeCancel = requests.length;
  await button(say("cancelHawala")).onPress();
  render();
  assert.ok(nodes(hooks.tree).some((n) => n.props.children === c.reasonRequired));
  assert.equal(requests.length, beforeCancel, "Nothing leaves without a reason");
  get("CancelPage").onReason("Duplicate");
  render();
  respond = (value) => {
    const body = JSON.parse(value!);
    assert.equal(body.change.action, "cancel");
    assert.equal(body.change.expected_revision, 4);
    assert.deepEqual(body.hawala, edit.hawala);
    return { hawala: { ...body.hawala, revision: 5, cancelled: true }, accepted: body.events };
  };
  // An answer that got lost: the same request goes again, and nothing in it changes.
  const cancelled = respond;
  respond = () => null;
  await button(say("cancelHawala")).onPress();
  render();
  assert.ok(get("CancelPage").locked);
  respond = cancelled;
  await button(c.retry).onPress();
  assert.equal(requests.at(-1)?.body, requests.at(-2)?.body);
  render();
  assert.equal(props.initial.cancelled, true);
  assert.ok(!nodes(hooks.tree).some((n) => n.type === "Png" || n.type === "SlipOptions"));
  assert.equal(ledgerRefreshes, 3, "Refresh only after confirmed create, edit and cancellation");
  assert.deepEqual(
    cashRefreshes,
    Array(3).fill([vault, true, false, { retryActiveFailure: true }]),
  );
  assert.equal(whatsapp().length, 0);
  assert.deepEqual(
    bar().map((item) => item.label),
    [say("recordAgain")],
    "The journal keeps it, so there is no Delete",
  );
  for (const hidden of ["Telegram", c.copy, c.print]) {
    assert.ok(!labels().includes(hidden));
  }
  const audit = { actor: "Ahmad", recorded_at_ms: Date.now() };
  respond = () => ({
    records: [
      { ...saved, ...audit, action: "create", reason: "" },
      { ...amended, ...audit, action: "edit", reason: "Different amount" },
      { ...(props.initial as HawalaRecord), ...audit, action: "cancel", reason: "Duplicate" },
    ],
  });
  button(say("hawalaHistory")).onPress();
  render();
  await settleUI();
  await settleUI();
  render();
  const versions = nodes(hooks.tree).filter((n) => n.props.input);
  assert.deepEqual(
    versions.map((n) => n.props.input.revision),
    [5, 3, 2],
  );
  assert.ok(
    nodes(hooks.tree).some(
      (n) => n.type === "Text" && n.props.children?.includes("Different amount"),
    ),
  );
  assert.equal(whatsapp().length, 0);
  hooks.unmount();
}

async function journal(source: "daybook" | "tab" | "link") {
  const linked = source === "link";
  settingsRespond = () => ({ revision: 0 });
  const hooks = uiHooks();
  const links: URL[] = [];
  const copies: string[] = [],
    prints: string[] = [];
  let fallback = false;
  const c = hawalaCopy.fa;
  const saved = savedJournal();
  let changed: (vault: string, change: string) => void = () => {};
  const keyAware = (type: unknown, props: Record<string, unknown>, key?: string) => ({
    ...jsx(type, props),
    key,
  });
  const { HawalaPage } = compileUI("../../components/HawalaPage", {
    react: hooks.react,
    "react/jsx-runtime": { jsx: keyAware, jsxs: keyAware, Fragment: "Fragment" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "expo-clipboard": {
      setStringAsync: async (s: string, options: unknown) => {
        assert.deepEqual(options, { android: { isSensitive: true } });
        copies.push(s);
        return true;
      },
    },
    "expo-print": { printAsync: async ({ html }: { html: string }) => prints.push(html) },
    "expo-router": { useRouter: () => ({}), useIsFocused: () => true },
    "react-native": {
      AppState: { addEventListener: () => ({ remove() {} }) },
      Keyboard: { dismiss() {} },
      Linking: {
        openURL: async (s: string) => {
          const url = new URL(s);
          links.push(url);
          if (url.protocol === "tg:" || (url.protocol === "whatsapp:" && fallback))
            throw new Error("No handler");
        },
      },
      FlatList: "List",
      Pressable: "Pressable",
      Text: "Text",
      View: "View",
      StyleSheet: { create: (s: unknown) => s },
    },
    "../lib/auth": auth,
    "../lib/db-tx": { getAccountIdSync: () => session.accountId },
    "../lib/calendar": { useCalendar: () => "jalali" },
    "../lib/colors": require("../colors"),
    "../lib/direction": {
      bidiIsolate: String,
      ltrIsolate: String,
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => true,
    },
    "../lib/format": { formatDate: String },
    "../lib/from-to": require("../from-to"),
    "../lib/hawala-copy": { hawalaCopy },
    "../lib/hawala-model": require("../hawala-model"),
    "../lib/hawala-numbering": require("../hawala-numbering"),
    "../lib/hawala-queue": queue,
    "../lib/hawala-sync": saved.module,
    "../lib/hawalas": client,
    "../lib/i18n": { getLocale: () => "fa", t: String },
    "../lib/last-answer": compileUI("../last-answer", {
      react: hooks.react,
      "./db-tx": { getAccountIdSync: () => session.accountId },
    }),
    "../lib/transaction-sync": {
      subscribeTransactions: (listener: typeof changed) => {
        changed = listener;
        return () => {};
      },
    },
    "../lib/tally-date-filter": {},
    "../lib/tokens": { radius: {}, space: {}, typography: {} },
    "../lib/transaction-view": { formatTransactionAmount: String },
    "./Button": { Button: "Button" },
    "./EmptyState": { EmptyState: "Empty" },
    "./FormField": { FormField: "Field" },
    "./HawalaSheet": { HawalaSheet: "Sheet" },
    "./HawalaSettingsSheet": { HawalaSettingsSheet: "Settings" },
    "./OptionSheet": { OptionSheet: "Options" },
    "./Toast": { useToast: () => ({ push() {} }) },
    "./TransactionDates": { TransactionDates: "Dates" },
  });
  let current = true;
  const props = {
    book: {
      vaultId: vault,
      ready: true,
      canAccessTransactions: true,
      onlineAccount: true,
      canCreate: false,
      isCurrent: () => current,
    },
    ...(linked
      ? { linked: { id: cash.id, close: () => {} } }
      : source === "tab"
        ? { standalone: true }
        : { onEditorChange: () => {} }),
    bottomClearance: 0,
  };
  const render = () =>
    hooks.render(() => {
      const page = HawalaPage(props);
      assert.equal(
        page.key,
        JSON.stringify([session.accountId, vault, ...(linked ? [cash.id] : [])]),
      );
      return page.type(page.props);
    });
  respond = () => ({
    records: [
      {
        ...cash,
        sender: { ...cash.sender, father_name: "احمدخان", phone: "+93700123456" },
        recipient: { ...cash.recipient, phone: "0791234567" },
        revision: 1,
      },
    ],
    has_more: false,
    numbering: rule,
  });
  if (linked) {
    const audit = { actor: "Ahmad", recorded_at_ms: Date.now() };
    respond = () => ({
      records: [
        { ...cash, ...audit, revision: 1, action: "create", reason: "" },
        { ...cash, ...audit, revision: 2, action: "edit", destination: "غزنی", reason: "Place" },
      ],
    });
  }
  const settled = async () => {
    for (let i = 0; i < 6; i++) await settleUI();
    render();
  };
  render();
  await settled();
  if (linked) {
    assert.equal(hooks.tree.type, "Sheet");
    assert.equal(hooks.tree.props.initial.destination, "غزنی");
    assert.equal(hooks.tree.props.canEdit, false);
    assert.equal(hooks.tree.props.canCancel, false);
    assert.ok(requests.some(({ url }) => url.endsWith("/hawalas/" + cash.id + "/history")));
    // Once it is on this phone, the tally opens it without internet.
    const again = requests.length;
    changed(vault, "data");
    await settled();
    assert.equal(hooks.tree.type, "Sheet");
    assert.equal(requests.length, again);
    hooks.unmount();
    return;
  }
  const initialList = nodes(hooks.tree).find((n) => n.type === "List")!.props;
  nodes(initialList.renderItem({ item: initialList.data[0] }))
    .find((n) => n.props.accessibilityLabel?.includes(c.preview))!
    .props.onPress();
  render();
  const preview = nodes(hooks.tree).find((n) => n.type === "Sheet")!.props;
  assert.equal(preview.initial.id, cash.id);
  assert.equal(preview.settings.format, "image");
  assert.deepEqual(preview.numbering, rule);
  assert.equal(links.length, 0, "An image preview never opens a text link");
  preview.onClose();
  await settled();
  nodes(initialList.ListHeaderComponent)
    .find((n) => n.props.accessibilityLabel === c.settings)!
    .props.onPress();
  render();
  const options = nodes(hooks.tree).find((n) => n.type === "Settings")!.props;
  assert.equal(options.initial.format, "image");
  assert.equal(options.initial.calendar, "shamsi");
  assert.equal(options.initial.include_contacts, true);
  const next = {
    ...options.initial,
    revision: 1,
    format: "text",
    calendar: "miladi",
    include_contacts: false,
    company: "Journal",
  };
  settingsRespond = () => next;
  options.onSaved(next);
  render();
  const list = nodes(hooks.tree).find((n) => n.type === "List")!.props;
  assert.equal(list.data.length, 1);
  assert.equal(
    nodes(list.ListHeaderComponent).find((n) => n.type === "Dates")!.props.calendar,
    "gregorian",
  );
  await preview.share(preview.initial, "copy");
  assert.equal(
    copies.length,
    0,
    "A previous handler cannot share after turning off contact details",
  );
  assert.ok(!nodes(list.ListHeaderComponent).some((n) => n.props.label === c.new));
  const row = list.renderItem({ item: list.data[0] });
  assert.ok(nodes(row).some((n) => n.type === "Text" && n.props.children?.includes("احمدخان")));
  const search = nodes(list.ListHeaderComponent).find((n) => n.type === "Field")!.props;
  search.onChangeText("احمدخان");
  render();
  assert.equal(nodes(hooks.tree).find((n) => n.type === "List")!.props.data.length, 1);
  const action = (label: string, source = row) =>
    nodes(source).find((n) => n.props.accessibilityLabel?.includes(label))!.props.onPress;
  await action(c.whatsappTo)();
  assert.equal(links[0].searchParams.get("phone"), "93791234567");
  fallback = true;
  await action(c.whatsappTo)();
  assert.equal(links[2].host, "wa.me");
  assert.equal(links[2].pathname, "/93791234567");
  await action("Telegram")();
  assert.deepEqual(
    links.map((url) => url.protocol),
    ["whatsapp:", "whatsapp:", "https:", "tg:", "https:"],
  );
  const noRecipientPhone = list.renderItem({
    item: { ...list.data[0], recipient: { ...cash.recipient, phone: "123" } },
  });
  await action(c.chooseChat, noRecipientPhone)();
  assert.equal(links[5].protocol, "whatsapp:");
  assert.ok(!links[5].searchParams.has("phone"));
  assert.equal(links[6].host, "wa.me");
  assert.equal(links[6].pathname, "/");
  for (const url of links) assert.equal(url.searchParams.get("text"), hawalaMessage(cash, next));
  nodes(row)
    .find((n) => n.type === "Pressable")!
    .props.onPress();
  render();
  const slip = nodes(hooks.tree).find((n) => n.type === "Sheet")!.props;
  await slip.share(slip.initial, "copy");
  await slip.share(slip.initial, "print");
  assert.deepEqual(copies, [hawalaMessage(cash, next)]);
  assert.deepEqual(prints, [hawalaReceipt(cash, next)]);
  assert.doesNotMatch(copies[0] + prints[0], /احمدخان|93700123456|0791234567/);
  current = false;
  await action(c.whatsappTo)();
  assert.equal(links.length, 7, "A stale handler must not share on a different account");
  current = true;
  respond = () => ({
    records: [{ ...list.data[0], revision: 2, cancelled: true }],
    has_more: false,
  });
  await list.onRefresh();
  render();
  const refreshed = nodes(hooks.tree).find((n) => n.type === "List")!.props;
  assert.equal(refreshed.data.length, 1);
  const cancelledRow = refreshed.renderItem({ item: refreshed.data[0] });
  assert.ok(nodes(cancelledRow).some((n) => n.props.children === c.cancelled));
  assert.equal(nodes(cancelledRow).filter((n) => n.type === "Pressable").length, 1);
  await action(c.whatsappTo)();
  assert.equal(links.length, 7, "A superseded row cannot share a cancelled hawala");
  search.onChangeText("");
  respond = () => ({
    records: [
      { ...both, id: randomUUID(), number: "2108", revision: 3 },
      {
        ...both,
        id: randomUUID(),
        number: "2109",
        revision: 4,
        recipient: { ...both.recipient, settlement: "cash" },
        commission_minor: 3000,
        commission_payer: "recipient",
      },
    ],
    has_more: false,
  });
  await refreshed.onRefresh();
  render();
  const visibleList = () => nodes(hooks.tree).find((n) => n.type === "List")!.props;
  const selectMethod = (key: string) => {
    const header = visibleList().ListHeaderComponent;
    nodes(header)
      .find((n) => n.props.icon === "options-outline")!
      .props.onPress();
    render();
    const sheet = nodes(hooks.tree).find((n) => n.type === "Options" && n.props.visible)!;
    assert.equal(sheet.props.title, c.settlement);
    sheet.props.onSelect(key);
    render();
    return visibleList().data.map((r: HawalaRecord) => r.number);
  };
  assert.deepEqual(selectMethod("cash"), ["2107"]);
  assert.deepEqual(selectMethod("ledger"), ["2108"]);
  assert.deepEqual(selectMethod("mixed"), ["2109"]);
  assert.ok(nodes(visibleList().ListHeaderComponent).some((n) => n.props.children === c.commission));
  const item = visibleList().data[0];
  const mixed = visibleList().renderItem({
    item: {
      ...item,
      sender: { ...item.sender, name: "Aziz" },
      recipient: { ...item.recipient, name: "Omar" },
    },
  });
  const parties = nodes(mixed).filter(
    (n) => n.type === "Text" && [c.sender, c.recipient].includes(n.props.children?.[0]),
  );
  assert.equal(parties.length, 2, "each party has its own labelled line");
  for (const [index, label, name, method] of [
    [0, c.sender, "Aziz", c.ledger],
    [1, c.recipient, "Omar", c.cash],
  ] as const) {
    const line = parties[index];
    assert.equal(line.props.children[0], label);
    assert.ok(line.props.children.join("").includes(name));
    assert.ok(nodes(line).some((n) => n.props.children?.includes(method)));
  }
  assert.equal(selectMethod("all").length, 3);
  // Without internet the saved journal stays, with what still has to be sent.
  const header = () => nodes(visibleList().ListHeaderComponent);
  status = 503;
  respond = () => null;
  const unsent = { reason: null, deferred: false };
  const local = { ...cash, amount_minor: 100 };
  saved.state.rows = [
    ...saved.state.rows,
    { ...local, id: randomUUID(), number: "1", revision: 5, unsent: { ...unsent, status: "waiting" } },
    { ...local, id: randomUUID(), number: "2", revision: 6, unsent: { ...unsent, status: "refused" } },
    // The rule counts for each partner, so only the same partner is a clash.
    { ...both, amount_minor: 100, id: randomUUID(), number: "2109", revision: 7 },
  ];
  await visibleList().onRefresh();
  await settled();
  status = 200;
  assert.ok(header().some((n) => n.type === "Button" && n.props.label === c.offline));
  const rows: HawalaRow[] = visibleList().data;
  assert.equal(rows.length, 6);
  const drawn = (number: string) =>
    rows
      .filter((row) => row.number === number)
      .flatMap((item) => nodes(visibleList().renderItem({ item })))
      .map((n) => n.props.children);
  assert.ok(drawn("1").includes(c.notSent));
  assert.ok(drawn("2").includes(c.refused));
  assert.equal(drawn("2109").filter((text) => text === c.usedTwice).length, 2);
  const refusedRow = visibleList().renderItem({ item: rows.find((row) => row.number === "2") });
  assert.equal(
    nodes(refusedRow).filter((n) => n.type === "Pressable").length,
    1,
    "Nobody shares a refused hawala",
  );
  assert.ok(
    header().some((n) => String(n.props.children).includes("5606200")),
    "The totals leave out what was refused",
  );
  hooks.unmount();
}

async function slipSettings() {
  const hooks = uiHooks();
  const c = hawalaCopy.en;
  const removed: string[] = [];
  const released: string[] = [];
  const stored: HawalaSettings[] = [],
    conflicts: HawalaSettings[] = [];
  const base = await client.readHawalaSettings(session, vault, "miladi");
  assert.equal(base.revision, 0);
  assert.equal(base.calendar, "miladi");
  assert.equal(base.include_contacts, true);
  const { HawalaSettingsSheet } = compileUI("../../components/HawalaSettingsSheet", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": {
      Platform: { OS: "android" },
      Keyboard: { dismiss() {} },
      View: "View",
      Text: "Text",
      Switch: "Switch",
      Image: "Image",
      StyleSheet: { create: (s: unknown) => s },
    },
    "expo-image-picker": {
      launchImageLibraryAsync: async () => ({
        canceled: false,
        assets: [{ uri: "file:///original" }],
      }),
    },
    "expo-image-manipulator": {
      SaveFormat: { PNG: "png", JPEG: "jpeg" },
      ImageManipulator: {
        manipulate: (source: string, options: unknown) => {
          assert.equal(source, "file:///original");
          assert.deepEqual(options, { maxWidth: 400, maxHeight: 400 });
          return {
            renderAsync: async () => ({
              saveAsync: async ({ format }: { format: string }) => ({
                uri: "file:///temp." + format,
                base64: format === "png" ? "X".repeat(180000) : "QUJD",
              }),
              release: () => released.push("image"),
            }),
            release: () => released.push("context"),
          };
        },
      },
    },
    "expo-file-system": {
      File: class {
        constructor(private uri: string) {}
        delete() {
          removed.push(this.uri);
        }
      },
    },
    "../lib/auth": auth,
    "../lib/colors": require("../colors"),
    "../lib/digits": require("../digits"),
    "../lib/direction": { rowDir: () => ({}), textDir: () => ({}), useIsRTL: () => false },
    "../lib/hawala-copy": { hawalaCopy },
    "../lib/hawala-model": require("../hawala-model"),
    "../lib/hawalas": client,
    "../lib/i18n": { getLocale: () => "en" },
    "../lib/tokens": { radius: {}, space: {}, typography: {} },
    "./Button": { Button: "Button" },
    "./FormField": { FormField: "Field" },
    "./HawalaSlipOptions": { HawalaSlipOptions: "Option", HawalaPngPreview: "Png" },
    "./PageSheet": { SheetKeyboardAvoidingView: "KAV", SheetScrollView: "Scroll" },
    "./ProtectedModal": { ProtectedModal: "Modal" },
    "./SettingsScreen": { ScreenHeader: "Header" },
    "./SheetBackdrop": { useSheetMotionPreference: () => false },
    "./SheetSurface": { SheetSurface: "Surface" },
  });
  let current = true;
  const render = () =>
    hooks.render(() =>
      HawalaSettingsSheet({
        vault,
        initial: base,
        current: () => current,
        onSaved: (s: HawalaSettings) => stored.push(s),
        onConflict: (s: HawalaSettings) => conflicts.push(s),
      }),
    );
  const get = (type: string, label?: string) =>
    nodes(hooks.tree).find(
      (n) => n.type === type && (!label || n.props.label === label || n.props.kind === label),
    )!.props;
  render();
  assert.equal(get("Png").settings.include_contacts, true);
  assert.equal(get("Option", "amountMode").value, "commission");
  get("Option", "amountMode").onChange("sides");
  get("Field", c.office).onChangeText("Bad\nline");
  render();
  assert.ok(get("Button", c.save).disabled);
  assert.ok(!nodes(hooks.tree).some((n) => n.type === "Png"));
  get("Field", c.office).onChangeText(" Kabul ");
  get("Field", c.company).onChangeText("Nawin");
  get("Field", c.phones).onChangeText("۰۷۰۰۱۲۳۴۵۶");
  get("Field", c.note).onChangeText("Thank you");
  get("Switch").onValueChange(false);
  get("Option", "calendar").onChange("shamsi");
  render();
  assert.equal(get("Png").row.calendar, "shamsi");
  await get("Button", c.chooseLogo).onPress();
  render();
  assert.deepEqual(removed, ["file:///temp.png", "file:///temp.jpeg"]);
  assert.deepEqual(released, ["image", "context"]);
  assert.equal(get("Png").settings.logo, "data:image/jpeg;base64,QUJD");
  get("Button", c.removeLogo).onPress();
  get("Option", "format").onChange("text");
  render();
  const expected = {
    ...base,
    calendar: "shamsi",
    format: "text",
    company: "Nawin",
    phones: "0700123456",
    office: "Kabul",
    note: "Thank you",
    include_contacts: false,
    amount_mode: "sides",
  } as const;
  const message = hawalaMessage({ ...hawalaSample, calendar: "shamsi" }, expected);
  const legacy = { ...cash, amount_minor: 1234567 };
  for (const settings of [base, expected]) {
    assert.equal(hawalaSlip(legacy, settings).amount, "12345.67");
    assert.equal(legacy.amount_minor, 1234567);
  }
  assert.ok(nodes(hooks.tree).some((n) => n.props.children === message));
  assert.ok(!message.includes(hawalaSample.sender.father_name!));
  settingsRespond = (body) => ({ ...JSON.parse(body!), revision: 1 });
  await Promise.all([get("Button", c.save).onPress(), get("Button", c.save).onPress()]);
  assert.equal(settingsRequests.at(-1)?.method, "PUT");
  assert.deepEqual(JSON.parse(settingsRequests.at(-1)!.body!), expected);
  assert.deepEqual(stored, [{ ...expected, revision: 1 }]);
  settingsStatus = 409;
  const fresh = { ...base, revision: 2, company: "Updated elsewhere" };
  settingsRespond = (body) => (body ? { error_code: "hawala_settings_conflict" } : fresh);
  await get("Button", c.save).onPress();
  render();
  assert.deepEqual(conflicts, [fresh]);
  assert.equal(get("Field", c.company).value, fresh.company);
  assert.ok(nodes(hooks.tree).some((n) => n.props.children === c.settingsStale));
  assert.deepEqual(
    settingsRequests.slice(-2).map((r) => r.method),
    ["PUT", "GET"],
  );
  const before = settingsRequests.length;
  current = false;
  await get("Button", c.save).onPress();
  assert.equal(settingsRequests.length, before);
  settingsStatus = 200;
  settingsRespond = () => ({ revision: 0 });
  hooks.unmount();
}

async function sharePng() {
  const hooks = uiHooks();
  const c = hawalaCopy.ps;
  const shares: unknown[][] = [];
  const { HawalaPngPreview } = compileUI("../../components/HawalaSlipOptions", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": { View: "View", Text: "Text", StyleSheet: { create: (s: unknown) => s } },
    "expo-sharing": {
      isAvailableAsync: async () => true,
      shareAsync: async (...args: unknown[]) => {
        shares.push(args);
      },
    },
    "../lib/colors": require("../colors"),
    "../lib/direction": { textDir: () => ({}), useIsRTL: () => true },
    "../lib/hawala-copy": { hawalaCopy },
    "../lib/i18n": { getLocale: () => "ps" },
    "../lib/tokens": { radius: {}, space: {}, typography: {} },
    "./Button": { Button: "Button" },
    "./HawalaSlipImage": { HawalaSlipImage: "Slip" },
  });
  let current = true;
  const settings = hawalaSettings({ revision: 0 }, "shamsi");
  const render = () =>
    hooks.render(() => HawalaPngPreview({ row: cash, settings, current: () => current }));
  const get = (type: string) => nodes(hooks.tree).find((n) => n.type === type)!.props;
  render();
  const ref = get("Slip").ref;
  ref.current = { capture: async () => "file:///slip.png" };
  assert.equal(get("Button").disabled, true);
  await get("Button").onPress();
  get("Slip").onReady(true);
  render();
  assert.deepEqual(shares, []);
  await Promise.all([get("Button").onPress(), get("Button").onPress()]);
  assert.deepEqual(shares, [
    ["file:///slip.png", { mimeType: "image/png", UTI: "public.png", dialogTitle: c.shareImage }],
  ]);
  const pending = deferred<string>();
  ref.current.capture = () => pending.promise;
  const sharing = get("Button").onPress();
  await settleUI();
  current = false;
  pending.resolve("file:///stale.png");
  await sharing;
  assert.equal(shares.length, 1, "Switching books during capture stops sharing");
  current = true;
  ref.current.capture = () => Promise.reject(new Error("Capture failed"));
  await get("Button").onPress();
  render();
  assert.ok(nodes(hooks.tree).some((n) => n.props.children === c.imageFailed));
  assert.equal(shares.length, 1, "Image failure must not silently send text");
  hooks.unmount();
}

async function sourceLink() {
  const hooks = uiHooks();
  const destinations: unknown[] = [];
  let account = session.accountId;
  let allowed = false;
  let accessChanged: (id: string) => void = () => {};
  const router = { push: (screen: unknown) => destinations.push(screen) };
  const db = {
    getAccountIdSync: () => account,
    getActiveVaultIdSyncMaybe: () => vault,
    isLimitedVault: () => false,
    onAccountIdentityChanged: () => () => {},
    onLimitedAccessChanged: () => () => {},
  };
  const common = {
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "../lib/colors": require("../colors"),
    "../lib/db-tx": db,
    "../lib/direction": { useIsRTL: () => false, rowDir: () => ({}) },
    "../lib/hawala-copy": { hawalaCopy },
    "../lib/i18n": { getLocale: () => "en" },
  };
  const { BookSourceLink } = compileUI("../../components/BookSourceLink", {
    ...common,
    react: hooks.react,
    "@expo/vector-icons": { Ionicons: "Icon" },
    "expo-router": {
      useFocusEffect: (callback: () => void) => hooks.react.useEffect(callback, [callback]),
      useRouter: () => router,
    },
    "react-native": { Pressable: "Link", Text: "Text", StyleSheet: { create: (s: unknown) => s } },
    "../lib/auth": auth,
    "../lib/bill-book-copy": {},
    "../lib/tokens": { space: {}, typography: {} },
    "../lib/transaction-access": {
      onTransactionAccessChanged: (listener: typeof accessChanged) => {
        accessChanged = listener;
        return () => {};
      },
    },
    "../lib/transaction-store": { transactionAccess: async () => allowed },
    "../lib/transaction-sync": { subscribeTransactions: () => () => {} },
    "../lib/transaction-view": {},
  });
  const params = { account, vault, id: both.id };
  const render = () =>
    hooks.render(() =>
      BookSourceLink({ vault, account: params.account, entry: "posting", hawala: params.id }),
    );
  render();
  await settleUI();
  assert.equal(render(), null);
  allowed = true;
  accessChanged(vault);
  await settleUI();
  const link = render();
  link.props.onPress();
  assert.deepEqual(destinations, [{ pathname: "/hawala", params }]);
  account = randomUUID();
  link.props.onPress();
  assert.equal(destinations.length, 1);
  account = session.accountId;
  allowed = false;
  accessChanged(vault);
  link.props.onPress();
  assert.equal(destinations.length, 1);
  await settleUI();
  assert.equal(render(), null);
  hooks.unmount();
  const screen = compileUI("../../app/hawala", {
    ...common,
    "expo-router": { useRouter: () => router, useLocalSearchParams: () => params },
    "react-native-safe-area-context": { SafeAreaView: "Safe" },
    "../components/EmptyState": { EmptyState: "Empty" },
    "../components/HawalaPage": { HawalaPage: "Journal" },
    "../components/SettingsScreen": { ScreenHeader: "Header" },
    "../lib/transaction-model": require("../transaction-model"),
    "../lib/transactions": { useTransactions: () => ({ vaultId: vault }) },
  }).default;
  const selected = () => nodes(screen()).find((n) => n.type === "Journal")?.props.linked.id;
  assert.equal(selected(), both.id);
  account = randomUUID();
  assert.equal(selected(), undefined);
  account = session.accountId;
  params.vault = randomUUID();
  assert.equal(selected(), undefined);
}

async function run() {
  await protocol();
  await corrections();
  await commission();
  await numbers();
  for (const lang of ["en", "fa", "ps"] as const) await editor(lang);
  await slipSettings();
  await sharePng();
  await journal("daybook");
  await journal("tab");
  await journal("link");
  await sourceLink();
  console.log(
    "PASS mobile hawala numbers, create, correction, cancellation, history, source links, credit checks, signed retries, calendars, settings, PNG and text sharing in EN/FA/PS",
  );
}
void run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
