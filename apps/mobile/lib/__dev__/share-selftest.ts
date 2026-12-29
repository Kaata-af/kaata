import assert from "node:assert/strict";
import type { Entry } from "../types";
import type { WhatsAppCurrencyStatement } from "../share";
import { CURRENCIES } from "../currency-catalog";

// Run the actual sharing module; replace only native/storage/network edges.
// All data and URLs are synthetic. Never opens WhatsApp or talks to a backend.
const priorModules = new Map<string, NodeJS.Module | undefined>();
function stub(name: string, exports: object) {
  const filename = require.resolve(name);
  priorModules.set(filename, require.cache[filename]);
  require.cache[filename] = { id: filename, filename, loaded: true, exports } as NodeJS.Module;
}
const priorFetch = globalThis.fetch;
const priorDev = (globalThis as { __DEV__?: boolean }).__DEV__;
(globalThis as { __DEV__?: boolean }).__DEV__ = false;
const opens: string[] = [];
let openError = false;
let counterError = false;
let counters = 0;
let sessionValid = true;
stub("../auth", {
  applyForCurrentSession: async (session: { accountId: string }, action: () => Promise<void>) => {
    if (!sessionValid || session.accountId !== "test-account") throw new Error("session changed");
    await action();
  },
});
stub("react-native", {
  Linking: {
    openURL: async (url: string) => {
      if (openError) throw new Error("synthetic WhatsApp unavailable");
      opens.push(url);
    },
  },
});
let backendWait: Promise<string> | null = null;
let backendReads = 0;
stub("../api", {
  getBackendUrl: async () => {
    backendReads++;
    return backendWait ?? "https://example.invalid";
  },
});
let selectedCalendar = "jalali";
let qamariOffset = 0;
let calendarReads = 0;
stub("../calendar", {
  getEffectiveCalendar: () => {
    calendarReads++;
    return selectedCalendar;
  },
  getQamariOffset: () => qamariOffset,
});
let selectedCurrency = "AFN";
stub("../currency", {
  getCurrentCurrencyCode: () => selectedCurrency,
  getCurrencyLabel: (code: string) => code,
});
stub("../db", {
  getDb: async () => ({
    getFirstAsync: async (_query: string, id: string) => {
      assert.equal(id, "test-book");
      return { version: "11", legacy_currency: "IRR" };
    },
  }),
  bumpUsageCounter: async () => {
    counters++;
    if (counterError) throw new Error("synthetic counter failure");
  },
});
stub("../format", { formatAmount: (amount: number) => String(Math.abs(amount)) });
stub("../i18n", {
  tIn: (_lang: string, key: string, args: Record<string, unknown> = {}) =>
    `${key}${Object.keys(args).length ? ":" + JSON.stringify(args) : ""}`,
});

function tally(id: string, note: string, tab?: Entry["tab"]): Entry {
  return {
    id,
    relationship_id: "r",
    type: "debt",
    amount_afn: 5,
    note,
    created_at: 1,
    updated_at: 1,
    deleted_at: null,
    proposed_by_user_id: null,
    accepted_at: null,
    disputed_at: null,
    disputed_reason: null,
    settled_at: null,
    tab,
  };
}
const meta = {
  tab_id: "tab",
  kind: "entry",
  author_account_id: "a",
  author_party: "a",
  seq: 1,
  rev: 1,
  status: "accepted",
  voided: false,
  local_pending: false,
  by: "me",
  dispute_reason: null,
  other_label: "Other party",
} as const;
const entries = [
  { ...tally("accepted", "Whole statement, even while a note filter is visible"),
    bill: { items: [{ unit_cost_minor: 987654321 }] } },
  tally("pending", "Awaiting review", { ...meta, status: "pending" }),
  tally("unsynced-accept", "Acceptance awaiting sync", { ...meta, local_pending: true }),
  tally("voided", "Cancelled", { ...meta, voided: true }),
  tally("rejected", "Rejected", { ...meta, status: "disputed" }),
];

async function main() {
  const { shareKaataViaWhatsApp, shareKaataCurrenciesViaWhatsApp, BillMediaShareError } =
    require("../share") as typeof import("../share");
  const person = { id: "synthetic", name: "Test person", phone: "+93 (700) 000 001" };
  const stages: string[] = [];
  let snapshot: Record<string, any> | undefined;
  let completeUpload!: (value: Response) => void;
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    snapshot = JSON.parse(String(init.body));
    return new Promise<Response>((resolve) => {
      completeUpload = resolve;
    });
  }) as typeof fetch;
  const pending = shareKaataViaWhatsApp(
    person,
    10,
    null,
    entries,
    "fa",
    { settledChapters: 0, settledBoundaryMs: null, settledBoundaries: [] },
    (stage) => stages.push(stage),
  );
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(stages, ["preparing"]);
  assert.equal(opens.length, 0, "WhatsApp waits while the statement is preparing");
  assert.doesNotMatch(JSON.stringify(snapshot), /unit_cost_minor|987654321|9,?876,?543\.21/);
  assert.equal(snapshot!.locale, "fa");
  assert.equal(snapshot!.calendar, "jalali");
  assert.equal(
    snapshot!.entries[0].recorded_at_ms,
    1,
    "legacy rows retain their immutable date fallback in new bills",
  );
  assert.equal("qamari_offset" in snapshot!, false, "no adjustment field off Qamari");
  assert.deepEqual(
    snapshot!.entries.map((entry: any) => entry.note),
    entries.slice(0, 1).map((e) => e.note),
    "a public bill lists confirmed amounts; pending reviews cannot masquerade as ordinary payments",
  );
  assert.equal(snapshot!.balance, 10);
  completeUpload(
    new Response(JSON.stringify({ url: "https://example.invalid/v/bill" }), { status: 201 }),
  );
  assert.equal(await pending, true);
  assert.deepEqual(stages, ["preparing", "opening"]);
  const first = new URL(opens[0]);
  assert.equal(first.searchParams.get("phone"), "+93700000001");
  assert.match(first.searchParams.get("text")!, /share.theyOwe.header/);
  assert.match(first.searchParams.get("text")!, /https:\/\/example.invalid\/v\/bill/);
  assert.equal(counters, 1);

  // Freeze the explicit third calendar even when the message language is
  // English. Later local preference changes cannot mutate an issued bill.
  selectedCalendar = "qamari";
  qamariOffset = -1;
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    snapshot = JSON.parse(String(init.body));
    return new Response(JSON.stringify({ url: "https://example.invalid/v/qamari" }), {
      status: 201,
    });
  }) as typeof fetch;
  assert.equal(await shareKaataViaWhatsApp(person, 10, null, entries, "en"), true);
  assert.equal(snapshot!.calendar, "qamari");
  assert.equal(snapshot!.qamari_offset, -1, "the Qamari adjustment is frozen too (audit #15)");
  assert.equal(snapshot!.locale, "en");
  assert.equal(snapshot!.entries[0].date, entries[0].created_at, "timestamps remain unchanged");
  selectedCalendar = "gregorian";
  qamariOffset = 0;
  assert.equal(snapshot!.calendar, "qamari", "bill calendar stays frozen");
  // Restore the prior fixture's counters for its routing/failure assertions.
  opens.pop();
  counters--;

  // Network failure still opens an ordinary text reminder; metadata writes
  // must not turn a successful open into a reported failure.
  globalThis.fetch = (async () => {
    throw new Error("synthetic offline");
  }) as typeof fetch;
  counterError = true;
  const fallbackStages: string[] = [];
  assert.equal(
    await shareKaataViaWhatsApp(
      { ...person, phone: null },
      -10,
      null,
      entries,
      "en",
      undefined,
      (stage) => fallbackStages.push(stage),
    ),
    true,
  );
  assert.deepEqual(fallbackStages, ["preparing", "opening"]);
  const fallback = new URL(opens[1]);
  assert.equal(fallback.searchParams.get("phone"), null);
  assert.match(fallback.searchParams.get("text")!, /share.youOwe.header/);
  assert.match(fallback.searchParams.get("text")!, /share.footer/);
  assert.doesNotMatch(fallback.searchParams.get("text")!, /share.fullLedger/);

  // A reached server that gives no usable link has the same plain-text path.
  globalThis.fetch = (async () => new Response(JSON.stringify({ url: "" }))) as typeof fetch;
  assert.equal(await shareKaataViaWhatsApp(person, 0, null, entries, "en"), true);
  assert.match(new URL(opens[2]).searchParams.get("text")!, /share.settled.line/);
  openError = true;
  const beforeCounters = counters;
  const savedWarn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await shareKaataViaWhatsApp(person, 0, null, entries, "en"), false);
  } finally {
    console.warn = savedWarn;
  }
  assert.equal(counters, beforeCounters, "failed WhatsApp opens do not count as successful shares");
  openError = false;
  const controller = new AbortController();
  const cancelStages: string[] = [];
  let uploadSignal: AbortSignal | undefined;
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    uploadSignal = init.signal as AbortSignal;
    return new Promise<Response>((resolve) => {
      completeUpload = resolve;
    });
  }) as typeof fetch;
  const cancelled = shareKaataViaWhatsApp(
    person,
    10,
    null,
    entries,
    "en",
    undefined,
    (stage) => cancelStages.push(stage),
    controller.signal,
  );
  await Promise.resolve();
  await Promise.resolve();
  controller.abort();
  assert.equal(uploadSignal!.aborted, true, "leaving aborts the snapshot request too");
  completeUpload(new Response(JSON.stringify({ url: "https://example.invalid/v/late" })));
  assert.equal(await cancelled, false);
  assert.deepEqual(cancelStages, ["preparing"], "late upload completion never reaches opening");
  assert.equal(opens.length, 3, "a cancelled reminder cannot launch WhatsApp from another screen");
  assert.equal(
    await shareKaataViaWhatsApp(
      person,
      10,
      null,
      entries,
      "en",
      undefined,
      undefined,
      controller.signal,
    ),
    false,
  );
  selectedCurrency = "USD";
  const usdEntries = entries.map((entry) => ({ ...entry, currency: "USD" }));
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    snapshot = JSON.parse(String(init.body));
    selectedCurrency = "AFN";
    return new Response(JSON.stringify({ url: "https://example.invalid/v/usd" }), { status: 201 });
  }) as typeof fetch;
  assert.equal(await shareKaataViaWhatsApp(person, 10, null, usdEntries, "en"), true);
  assert.equal(snapshot!.currency_code, "USD");
  assert.equal(snapshot!.currency, "USD", "issued currency is frozen despite a view change");
  assert.match(new URL(opens.at(-1)!).searchParams.get("text")!, /USD/);
  assert.doesNotMatch(new URL(opens.at(-1)!).searchParams.get("text")!, /\$/);
  await assert.rejects(
    shareKaataViaWhatsApp(
      person,
      10,
      null,
      [...usdEntries, { ...entries[0], currency: "AFN" }],
      "en",
    ),
    /different currencies/,
  );

  const afnHistory = Array.from({ length: 140 }, (_, i) => ({
    ...tally(
      `afn-${i}`,
      i === 0 ? "Old settled tally outside visible search/date filter" : `AFN tally ${i}`,
    ),
    currency: "AFN",
    created_at: i + 1,
  }));
  const usdHistory = [
    {
      ...tally("usd-receipt", "Received in USD"),
      currency: "USD",
      type: "payment" as const,
      amount_afn: 700,
      created_at: 200,
    },
    {
      ...tally("usd-pending", "Not acknowledged", { ...meta, status: "pending" }),
      currency: "USD",
      amount_afn: 50,
    },
  ];
  const audHistory = [
    { ...tally("aud-a", "AUD exact cents"), currency: "AUD", amount_afn: 0.1 },
    { ...tally("aud-b", "AUD exact cents"), currency: "AUD", amount_afn: 0.2 },
    {
      ...tally("aud-paid", "AUD settled"),
      currency: "AUD",
      type: "payment" as const,
      amount_afn: 0.3,
    },
  ];
  const statements = [
    {
      currency: "AFN",
      balance: 700,
      entries: afnHistory,
      settled: { settledChapters: 1, settledBoundaryMs: 70, settledBoundaries: [70] },
    },
    { currency: "USD", balance: -700, entries: usdHistory },
    { currency: "AUD", balance: 0, entries: audHistory },
  ];
  const requests: string[] = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    requests.push(String(url));
    if (String(url).endsWith("/capabilities"))
      return Response.json({ bill_versions: [1, 2], multi_currency: true });
    snapshot = JSON.parse(String(init?.body));
    selectedCurrency = "EUR";
    return Response.json({ bill_version: 2, url: "https://example.invalid/v2/all-currencies" });
  }) as typeof fetch;
  const fullStages: string[] = [];
  assert.equal(
    await shareKaataCurrenciesViaWhatsApp(person, null, statements, "fa", (stage) =>
      fullStages.push(stage),
    ),
    true,
  );
  assert.deepEqual(fullStages, ["preparing", "opening"]);
  assert.ok(requests[0].endsWith("/v1/shared/capabilities"));
  assert.ok(requests[1].endsWith("/v1/shared"));
  assert.equal(snapshot!.v, 2);
  assert.equal("balance" in snapshot!, false);
  assert.equal("currency" in snapshot!, false);
  assert.equal("entries" in snapshot!, false);
  assert.deepEqual(
    snapshot!.currencies.map((section: any) => [section.currency_code, section.balance]),
    [
      ["AFN", 700],
      ["USD", -700],
      ["AUD", 0],
    ],
  );
  assert.equal(
    snapshot!.currencies[0].entries.length,
    140,
    "full history is never silently truncated at100",
  );
  assert.equal(
    snapshot!.currencies[0].entries[0].note,
    afnHistory[0].note,
    "folded/search/date-hidden history remains on the bill",
  );
  assert.deepEqual(snapshot!.currencies[0].settled_boundaries, [70]);
  assert.deepEqual(
    snapshot!.currencies[1].settled_boundaries,
    [],
    "settlement metadata never crosses currencies",
  );
  assert.equal(
    snapshot!.currencies[1].entries.length,
    1,
    "unacknowledged rows never masquerade as billed money",
  );
  for (const section of snapshot!.currencies) {
    assert.equal(section.currency, section.currency_code, "one currency label per bill section");
    assert.ok(section.entries.every((entry: any) => entry.currency === section.currency_code));
  }
  const fullText = new URL(opens.at(-1)!).searchParams.get("text")!;
  assert.match(fullText, /share.theyOwe.amount.*700.*AFN/);
  assert.match(fullText, /share.youOwe.amount.*700.*USD/);
  assert.match(fullText, /share.currencySettled.*AUD/);
  assert.equal(
    fullText.match(/share\.balanceClosing/g)?.length,
    1,
    "one closing for mixed balances",
  );
  assert.doesNotMatch(fullText, /[؋$]/, "all currency labels use codes without extra symbols");
  assert.doesNotMatch(fullText, /share.settled.line/);
  assert.match(fullText, /https:\/\/example.invalid\/v2\/all-currencies/);

  let resolveBackend!: (value: string) => void;
  backendWait = new Promise<string>((resolve) => {
    resolveBackend = resolve;
  });
  const frozenPerson = { ...person };
  const frozenEntry = { ...tally("frozen", "Original note"), currency: "AFN", amount_afn: 1 };
  const frozenBoundaries = [1];
  const frozenStatement = {
    currency: "AFN",
    balance: 1,
    entries: [frozenEntry],
    settled: { settledChapters: 1, settledBoundaryMs: 1, settledBoundaries: frozenBoundaries },
  };
  selectedCalendar = "qamari";
  qamariOffset = -1;
  const freeze = shareKaataCurrenciesViaWhatsApp(frozenPerson, null, [frozenStatement], "ps");
  frozenEntry.amount_afn = 999;
  frozenEntry.currency = "USD";
  frozenEntry.note = "Changed while waiting";
  frozenStatement.balance = 999;
  frozenBoundaries.push(99);
  frozenPerson.phone = "+61499999999";
  selectedCalendar = "gregorian";
  qamariOffset = 2;
  resolveBackend("https://example.invalid");
  await freeze;
  backendWait = null;
  assert.equal(snapshot!.calendar, "qamari");
  assert.equal(snapshot!.qamari_offset, -1);
  assert.equal(snapshot!.locale, "ps");
  assert.equal(snapshot!.currencies[0].balance, 1);
  assert.deepEqual(snapshot!.currencies[0].entries, [
    { currency: "AFN", type: "debt", amount: 1, note: "Original note", date: 1, recorded_at_ms: 1 },
  ]);
  assert.deepEqual(snapshot!.currencies[0].settled_boundaries, [1]);
  assert.equal(
    new URL(opens.at(-1)!).searchParams.get("phone"),
    "+93700000001",
    "recipient and statement are frozen before any asynchronous preparation",
  );
  await shareKaataCurrenciesViaWhatsApp(
    person,
    null,
    [{ currency: "AUD", balance: 0, entries: audHistory }],
    "en",
  );
  const singleSettledText = new URL(opens.at(-1)!).searchParams.get("text")!;
  assert.match(singleSettledText, /share.billSettled/, "a single settled bill has a plain status");
  assert.doesNotMatch(singleSettledText, /AUD|share.currencySettled/);
  assert.equal(
    snapshot!.currencies[0].currency_code,
    "AUD",
    "the bill retains its actual currency",
  );
  const capacity = Array.from({ length: 5000 }, (_, i) => ({
    ...tally(`capacity-${i}`, "Complete maximum-size bill"),
    currency: "AFN",
    amount_afn: 1,
  }));
  await shareKaataCurrenciesViaWhatsApp(
    person,
    null,
    [{ currency: "AFN", balance: 5000, entries: capacity }],
    "en",
  );
  assert.equal(
    snapshot!.currencies[0].entries.length,
    5000,
    "the complete accepted capacity reaches the server unchanged",
  );

  const catalogStatements = CURRENCIES.map(({ code }) => ({
    currency: code,
    balance: 0.01,
    entries: [{ ...tally(`catalog-${code}`, code), currency: code, amount_afn: 0.01 }],
  }));
  await shareKaataCurrenciesViaWhatsApp(person, null, catalogStatements, "en");
  assert.deepEqual(
    snapshot!.currencies.map((section: any) => section.currency_code),
    CURRENCIES.map(({ code }) => code),
    "All catalog currencies reach one complete bill",
  );
  assert.deepEqual(
    snapshot!.currencies.map((section: any) => section.currency),
    CURRENCIES.map(({ code, unit }) => unit?.en ?? code),
    "Every catalog currency uses a single unambiguous bill label",
  );
  const allCodes = Array.from({ length: 257 }, (_, i) =>
    String.fromCharCode(65 + Math.floor(i / 676), 65 + (Math.floor(i / 26) % 26), 65 + (i % 26)),
  );
  const broadHistory = allCodes.map((currency) => ({ currency, balance: 0, entries: [] }));
  await shareKaataCurrenciesViaWhatsApp(person, null, broadHistory.slice(0, 256), "en");
  assert.equal(
    snapshot!.currencies.length,
    256,
    "The exact bound includes historical ISO codes beyond the current catalog",
  );
  const beforeTooManyCurrencies = requests.length;
  await shareKaataCurrenciesViaWhatsApp(person, null, broadHistory, "en");
  assert.equal(
    requests.length,
    beforeTooManyCurrencies,
    "An oversized currency set makes no partial upload",
  );
  const broadFallback = new URL(opens.at(-1)!).searchParams.get("text")!;
  assert.match(broadFallback, /share.billUnavailable/);
  assert.doesNotMatch(broadFallback, /share.fullLedger|https:\/\/example.invalid\/v2/);

  const historyRequests: string[] = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    historyRequests.push(String(url));
    if (String(url).endsWith("/capabilities")) return Response.json({ bill_versions: [1, 2, 3] });
    snapshot = JSON.parse(String(init?.body));
    return Response.json({
      bill_version: snapshot!.v,
      url: "https://example.invalid/v3/full-history",
    });
  }) as typeof fetch;
  const historyStatements = [
    {
      currency: "AFN",
      balance: 40,
      entries: [
        {
          ...tally("current-opening", "", { ...meta, kind: "opening" }),
          note: null,
          currency: "AFN",
          amount_afn: 40,
        },
      ],
      history: [
        {
          kind: "pre_link" as const,
          entries: [
            {
              ...tally("private-old", "Private before sharing"),
              currency: "AFN",
              amount_afn: 20,
              created_at: 100,
            },
            {
              ...tally("private-receipt", "Earlier receipt"),
              currency: "AFN",
              amount_afn: 10,
              type: "payment" as const,
              created_at: 200,
            },
          ],
          settledBoundaries: [150],
        },
        {
          kind: "closed_shared" as const,
          entries: [
            {
              ...tally("shared-backdated", "Backdated after clearance", { ...meta, seq: 2 }),
              currency: "AFN",
              type: "payment" as const,
              amount_afn: 50,
              created_at: 1000,
            },
            {
              ...tally("shared-old", "Old shared tally", { ...meta, seq: 1 }),
              currency: "AFN",
              amount_afn: 90,
              created_at: 3000,
            },
            {
              ...tally("old-unconfirmed", "Not billed", { ...meta, status: "pending", seq: 3 }),
              currency: "AFN",
            },
          ],
          settlements: [{ through_seq: 1, settled_at_ms: 3500 }],
        },
      ],
    },
  ];
  await shareKaataCurrenciesViaWhatsApp(person, null, historyStatements, "fa");
  assert.equal(snapshot!.v, 3);
  assert.equal(
    snapshot!.currencies[0].balance,
    40,
    "Earlier carried books never add to the confirmed current balance",
  );
  assert.deepEqual(
    snapshot!.currencies[0].entries.map((entry: any) => entry.id),
    ["current-opening"],
  );
  assert.deepEqual(
    snapshot!.currencies[0].history.map((group: any) =>
      group.entries.map((entry: any) => entry.id),
    ),
    [
      ["private-old", "private-receipt"],
      ["shared-old", "shared-backdated"],
    ],
  );
  assert.deepEqual(snapshot!.currencies[0].history[0].settlements, [
    { after_entry_id: "private-old", date: 150 },
  ]);
  assert.deepEqual(
    snapshot!.currencies[0].history[1].settlements,
    [{ after_entry_id: "shared-old", date: 3500 }],
    "Shared clearances follow server sequence rather than an editable tally date",
  );
  assert.match(new URL(opens.at(-1)!).searchParams.get("text")!, /\/v3\/full-history/);
  const privateRows = [
    {
      ...tally("old-gave", "Old given"),
      currency: "AFN",
      amount_afn: 3100,
      created_at: 900,
      recorded_at_ms: 100,
    },
    {
      ...tally("old-paid", "Old received"),
      currency: "AFN",
      type: "payment" as const,
      amount_afn: 3100,
      created_at: 120,
      recorded_at_ms: 120,
    },
    {
      ...tally("backdated-gave", "New backdated given"),
      currency: "AFN",
      amount_afn: 2660,
      created_at: 50,
      recorded_at_ms: 300,
    },
    {
      ...tally("new-paid", "New received"),
      currency: "AFN",
      type: "payment" as const,
      amount_afn: 2660,
      created_at: 400,
      recorded_at_ms: 400,
    },
  ];
  await shareKaataCurrenciesViaWhatsApp(
    person,
    null,
    [
      {
        currency: "AFN",
        balance: 0,
        entries: privateRows,
        settled: { settledChapters: 1, settledBoundaryMs: 200, settledBoundaries: [200] },
        history: [
          {
            kind: "pre_link",
            entries: privateRows.map((entry) => ({ ...entry, id: `prior-${entry.id}` })),
            settledBoundaries: [200],
          },
        ],
      },
    ],
    "en",
  );
  assert.deepEqual(
    snapshot!.currencies[0].entries.map((entry: any) => [entry.date, entry.recorded_at_ms]),
    [
      [900, 100],
      [120, 120],
      [50, 300],
      [400, 400],
    ],
    "bill keeps the displayed dates separate from settlement membership",
  );
  assert.deepEqual(
    snapshot!.currencies[0].history[0].entries.map((entry: any) => entry.id),
    ["prior-old-gave", "prior-old-paid", "prior-backdated-gave", "prior-new-paid"],
  );
  assert.deepEqual(
    snapshot!.currencies[0].history[0].settlements,
    [{ after_entry_id: "prior-old-paid", date: 200 }],
    "private bill history anchors the true settled pair, never the later backdated row",
  );
  await shareKaataCurrenciesViaWhatsApp(
    person,
    null,
    catalogStatements.map((statement, index) =>
      index ? statement : { ...statement, history: historyStatements[0].history },
    ),
    "en",
  );
  assert.equal(snapshot!.v, 3);
  assert.equal(
    snapshot!.currencies.length,
    CURRENCIES.length,
    "All currencies and complete historical books remain in one versioned bill",
  );
  assert.equal(snapshot!.currencies[0].history.length, 2);
  const beforeHistoryOversize = historyRequests.length;
  await shareKaataCurrenciesViaWhatsApp(
    person,
    null,
    [{ ...historyStatements[0], entries: capacity }],
    "en",
  );
  assert.equal(
    historyRequests.length,
    beforeHistoryOversize,
    "History rows share the5000total-entry cap with current rows",
  );
  assert.match(new URL(opens.at(-1)!).searchParams.get("text")!, /share.billUnavailable/);

  let historyPosts = 0;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    if (init?.method === "POST") historyPosts++;
    return Response.json({ bill_versions: [1, 2] });
  }) as typeof fetch;
  await shareKaataCurrenciesViaWhatsApp(person, null, historyStatements, "en");
  assert.equal(historyPosts, 0, "V2-only workers never receive a history bill they would shorten");
  assert.doesNotMatch(new URL(opens.at(-1)!).searchParams.get("text")!, /share.fullLedger|\/v3\//);
  globalThis.fetch = (async (url: unknown) =>
    String(url).endsWith("/capabilities")
      ? Response.json({ bill_versions: [1, 2, 3] })
      : Response.json({
          bill_version: 2,
          url: "https://example.invalid/v2/old-worker",
        })) as typeof fetch;
  await shareKaataCurrenciesViaWhatsApp(person, null, historyStatements, "en");
  assert.doesNotMatch(
    new URL(opens.at(-1)!).searchParams.get("text")!,
    /share.fullLedger|old-worker/,
  );
  await assert.rejects(
    shareKaataCurrenciesViaWhatsApp(
      person,
      null,
      [
        {
          ...historyStatements[0],
          history: [{ kind: "pre_link", entries: historyStatements[0].entries }],
        },
      ],
      "en",
    ),
    /Duplicate bill entry/,
  );
  await assert.rejects(
    shareKaataCurrenciesViaWhatsApp(
      person,
      null,
      [
        {
          ...historyStatements[0],
          history: [
            {
              kind: "pre_link",
              entries: [
                { ...historyStatements[0].entries[0], id: "foreign-history", currency: "USD" },
              ],
            },
          ],
        },
      ],
      "en",
    ),
    /different currencies/,
  );

  // The older explicit-row API remains scoped to exactly the supplied rows.
  selectedCurrency = "USD";
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    snapshot = JSON.parse(String(init?.body));
    return Response.json({ url: "https://example.invalid/v/selected" });
  }) as typeof fetch;
  assert.equal(
    await shareKaataViaWhatsApp(
      person,
      -700,
      null,
      [usdHistory[0]],
      "en",
      undefined,
      undefined,
      undefined,
      "USD",
    ),
    true,
  );
  assert.equal(snapshot!.v, 1);
  assert.equal(snapshot!.entries.length, 1);
  assert.equal(snapshot!.entries[0].note, "Received in USD");
  const selectedRows = afnHistory.slice(20, 121).map((entry) => ({ ...entry, currency: "USD" }));
  await shareKaataViaWhatsApp(
    person,
    selectedRows.length * 5,
    null,
    selectedRows,
    "en",
    undefined,
    undefined,
    undefined,
    "USD",
  );
  assert.equal(
    snapshot!.entries.length,
    101,
    "an explicit selection over100 rows also stays complete",
  );
  assert.deepEqual(
    snapshot!.entries.map((entry: any) => entry.note),
    selectedRows.map((entry) => entry.note),
    "scoped sharing never expands to hidden/unselected customer rows",
  );

  // An older backend must never get a v2 packet it would misrender as zero.
  let posts = 0;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    if (init?.method === "POST") posts++;
    return new Response(null, { status: 404 });
  }) as typeof fetch;
  assert.equal(await shareKaataCurrenciesViaWhatsApp(person, null, statements, "en"), true);
  assert.equal(posts, 0);
  let fallbackText = new URL(opens.at(-1)!).searchParams.get("text")!;
  assert.match(fallbackText, /share.billUnavailable/);
  assert.doesNotMatch(fallbackText, /share.fullLedger|https:\/\/example.invalid\/v/);
  assert.match(fallbackText, /AFN/);
  assert.match(fallbackText, /USD/);
  assert.match(fallbackText, /AUD/);

  // Probe may reach a new worker while POST reaches an old rolling worker.
  globalThis.fetch = (async (url: unknown) =>
    String(url).endsWith("/capabilities")
      ? Response.json({ bill_versions: [1, 2] })
      : Response.json({ url: "https://example.invalid/v/old-zero-renderer" })) as typeof fetch;
  await shareKaataCurrenciesViaWhatsApp(person, null, statements, "en");
  fallbackText = new URL(opens.at(-1)!).searchParams.get("text")!;
  assert.match(fallbackText, /share.billUnavailable/);
  assert.doesNotMatch(fallbackText, /old-zero-renderer|share.fullLedger/);

  // Server body limit rejects the whole bill; no shortened link is substituted.
  globalThis.fetch = (async (url: unknown) =>
    String(url).endsWith("/capabilities")
      ? Response.json({ bill_versions: [2] })
      : new Response(null, { status: 413 })) as typeof fetch;
  await shareKaataCurrenciesViaWhatsApp(person, null, statements, "en");
  assert.match(new URL(opens.at(-1)!).searchParams.get("text")!, /share.billUnavailable/);
  globalThis.fetch = (async () => {
    throw new Error("synthetic offline");
  }) as typeof fetch;
  await shareKaataCurrenciesViaWhatsApp(person, null, statements, "en");
  assert.match(new URL(opens.at(-1)!).searchParams.get("text")!, /share.billUnavailable/);

  // Capacity is all-or-nothing, with no POST or partial public link.
  let oversizeRequests = 0;
  globalThis.fetch = (async () => {
    oversizeRequests++;
    throw new Error("must not upload an oversized bill");
  }) as typeof fetch;
  const tooMany = Array.from({ length: 5001 }, (_, i) => ({
    ...tally(`large-${i}`, "Full history"),
    currency: "AFN",
    amount_afn: 1,
  }));
  await shareKaataCurrenciesViaWhatsApp(
    person,
    null,
    [{ currency: "AFN", balance: 5001, entries: tooMany }],
    "en",
  );
  assert.equal(oversizeRequests, 0);
  assert.match(new URL(opens.at(-1)!).searchParams.get("text")!, /share.billUnavailable/);

  const beforeInvalid = opens.length;
  await assert.rejects(
    shareKaataCurrenciesViaWhatsApp(person, null, [{ ...statements[0], pending: true }], "en"),
    /not fully synced/,
  );
  await assert.rejects(
    shareKaataCurrenciesViaWhatsApp(person, null, [{ ...statements[0], currency: "USD" }], "en"),
    /different currencies/,
  );
  assert.equal(opens.length, beforeInvalid);

  let finishBill!: (response: Response) => void;
  let billSignal: AbortSignal | undefined;
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    if (String(url).endsWith("/capabilities")) return Response.json({ bill_versions: [2] });
    billSignal = init?.signal as AbortSignal;
    return new Promise<Response>((resolve) => {
      finishBill = resolve;
    });
  }) as typeof fetch;
  const billController = new AbortController();
  const beforeCancel = opens.length;
  const bill = shareKaataCurrenciesViaWhatsApp(
    person,
    null,
    statements,
    "en",
    undefined,
    billController.signal,
  );
  for (let i = 0; i < 20 && !finishBill; i++) await Promise.resolve();
  assert.ok(finishBill);
  billController.abort();
  assert.equal(billSignal!.aborted, true);
  finishBill(Response.json({ bill_version: 2, url: "https://example.invalid/v2/late" }));
  assert.equal(await bill, false);
  assert.equal(
    opens.length,
    beforeCancel,
    "late all-currency uploads cannot open another app after leaving",
  );

  // Review happens before even the capabilities request. The edited text
  // belongs in WhatsApp only, never in the public bill.
  const beforeEdit = { backendReads, counters, opens: opens.length };
  let draftRequests = 0;
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    draftRequests++;
    if (String(url).endsWith("/capabilities")) return Response.json({ bill_versions: [2] });
    snapshot = JSON.parse(String(init?.body));
    return Response.json({ bill_version: 2, url: "https://example.invalid/v2/edit" });
  }) as typeof fetch;
  for (const reply of [null, "  \n ", "late confirmation"]) {
    const abort = new AbortController();
    const sent = await shareKaataCurrenciesViaWhatsApp(
      person,
      null,
      statements,
      "fa",
      undefined,
      abort.signal,
      {
        editMessage: async (initial) => {
          assert.equal(initial, fullText.split("\n\nshare.fullLedger")[0]);
          if (reply === "late confirmation") abort.abort();
          return reply;
        },
      },
    );
    assert.equal(sent, false);
  }
  assert.deepEqual({ backendReads, counters, opens: opens.length }, beforeEdit);
  assert.equal(draftRequests, 0);

  const custom = "سلام و تشکر 🙏\nA & B + C? #1";
  const editablePerson = { ...person };
  const editableEntry = { ...afnHistory[0] };
  const edited = await shareKaataCurrenciesViaWhatsApp(
    editablePerson,
    null,
    [{ currency: "AFN", balance: 5, entries: [editableEntry] }],
    "fa",
    undefined,
    undefined,
    {
      editMessage: async (initial) => {
        assert.match(initial, /share\.theyOwe\.amount.*5.*AFN/);
        assert.doesNotMatch(initial, /share\.footer|share\.fullLedger/);
        assert.equal(draftRequests, 0);
        editablePerson.phone = "+61499999999";
        editableEntry.amount_afn = 999;
        return custom;
      },
    },
  );
  assert.equal(edited, true);
  assert.equal(draftRequests, 2);
  assert.equal(snapshot!.currencies[0].entries[0].amount, 5);
  assert.ok(!JSON.stringify(snapshot).includes("🙏"));
  const handoff = new URL(opens.at(-1)!);
  assert.equal(handoff.searchParams.get("phone"), "+93700000001");
  assert.equal(
    handoff.searchParams.get("text"),
    `${custom}\n\nshare.fullLedger\nhttps://example.invalid/v2/edit`,
  );
  globalThis.fetch = async () => new Response("", { status: 503 });
  await shareKaataCurrenciesViaWhatsApp(person, null, statements, "en", undefined, undefined, {
    editMessage: async () => custom,
  });
  assert.equal(
    new URL(opens.at(-1)!).searchParams.get("text"),
    `${custom}\n\nshare.billUnavailable\nshare.footer`,
  );

  // Deliberately omitting a bill must never inspect ledger history, even when
  // that history is unavailable, invalid or beyond the public bill's limits.
  const historyMustStayPrivate = () => {
    throw new Error("balance-only sharing must not inspect bill data");
  };
  const balanceOnly = (currency: string, balance: number, pending = false) =>
    Object.defineProperties(
      { currency, balance, pending },
      Object.fromEntries(
        ["entries", "history", "settled", "toJSON"].map((key) => [
          key,
          { get: historyMustStayPrivate },
        ]),
      ),
    ) as WhatsAppCurrencyStatement;
  const noBill = { includeBillLink: false };
  const beforeBalanceBackend = backendReads;
  const beforeBalanceCalendar = calendarReads;
  let balanceRequests = 0;
  globalThis.fetch = (async () => {
    balanceRequests++;
    throw new Error("balance-only sharing must not use the network");
  }) as typeof fetch;
  const balanceStages: string[] = [];
  assert.equal(
    await shareKaataCurrenciesViaWhatsApp(
      person,
      { name: "Owner", shop_name: "Test shop" } as any,
      [balanceOnly("AFN", 0.29), balanceOnly("USD", -0.01), balanceOnly("AUD", 0)],
      "fa",
      (stage) => balanceStages.push(stage),
      undefined,
      noBill,
    ),
    true,
  );
  const balanceText = new URL(opens.at(-1)!).searchParams.get("text")!;
  assert.match(balanceText, /share.greeting.*Test person/);
  assert.match(balanceText, /share.theyOwe.header.*Test shop/);
  assert.match(balanceText, /share.theyOwe.amount.*"amount":"0.29".*AFN/);
  assert.match(balanceText, /share.youOwe.amount.*"amount":"0.01".*USD/);
  assert.match(balanceText, /share.currencySettled.*AUD/);
  assert.doesNotMatch(balanceText, /[؋$]/, "balance-only reminders use one label too");
  assert.equal(balanceText.match(/share\.balanceClosing/g)?.length, 1);
  assert.match(balanceText, /share.footer/);
  assert.doesNotMatch(balanceText, /share.billUnavailable|share.fullLedger|example.invalid/);
  assert.deepEqual(balanceStages, ["preparing", "opening"]);
  await shareKaataCurrenciesViaWhatsApp(
    person,
    null,
    allCodes.map((code) => balanceOnly(code, 0)),
    "en",
    undefined,
    undefined,
    noBill,
  );
  assert.match(
    new URL(opens.at(-1)!).searchParams.get("text")!,
    new RegExp(allCodes.at(-1)!),
    "public bill section limits never shorten an intentional balance-only message",
  );
  assert.match(new URL(opens.at(-1)!).searchParams.get("text")!, /share\.settled\.cta/);
  assert.doesNotMatch(new URL(opens.at(-1)!).searchParams.get("text")!, /share\.balanceClosing/);
  const unreadableRows = new Proxy([] as Entry[], { get: historyMustStayPrivate });
  assert.equal(
    await shareKaataViaWhatsApp(
      { ...person, currency: "USD" },
      -0.29,
      null,
      unreadableRows,
      "en",
      new Proxy({} as any, { get: historyMustStayPrivate }),
      undefined,
      undefined,
      "USD",
      noBill,
    ),
    true,
  );
  const singleBalanceText = new URL(opens.at(-1)!).searchParams.get("text")!;
  assert.match(singleBalanceText, /share.youOwe.amount.*"amount":"0.29".*USD/);
  assert.match(singleBalanceText, /share\.balanceClosing/);
  assert.match(singleBalanceText, /share.footer/);
  assert.doesNotMatch(singleBalanceText, /share.billUnavailable|share.fullLedger/);
  await shareKaataViaWhatsApp(
    { ...person, currency: "USD" },
    -0.29,
    null,
    unreadableRows,
    "en",
    undefined,
    undefined,
    undefined,
    "USD",
    {
      ...noBill,
      editMessage: async (initial) => {
        assert.equal(initial, singleBalanceText.split("\n\nshare.footer")[0]);
        return custom;
      },
    },
  );
  assert.equal(new URL(opens.at(-1)!).searchParams.get("text"), `${custom}\n\nshare.footer`);

  await shareKaataCurrenciesViaWhatsApp(
    person,
    { name: "Owner", shop_name: "Old name", kaata_name: "Test shop" } as any,
    [balanceOnly("AFN", 12), balanceOnly("USD", -4)],
    "en",
    undefined,
    undefined,
    {
      ...noBill,
      messageTemplate: "Hi {name} from {kaata}\n{balances}\nThanks!",
      editMessage: async (initial) => {
        assert.ok(initial.startsWith("Hi Test person from Test shop\n"));
        assert.match(initial, /share.theyOwe.amount.*"12".*AFN/);
        assert.match(initial, /share.youOwe.amount.*"4".*USD/);
        assert.doesNotMatch(initial, /share.greeting|share.footer|share.balanceClosing/);
        return initial;
      },
    },
  );
  assert.ok(new URL(opens.at(-1)!).searchParams.get("text")!.endsWith("Thanks!\n\nshare.footer"));
  await shareKaataViaWhatsApp(
    { ...person, currency: "USD" },
    0,
    null,
    unreadableRows,
    "en",
    undefined,
    undefined,
    undefined,
    "USD",
    { ...noBill, messageTemplate: "Thank you {name}" },
  );
  assert.equal(
    new URL(opens.at(-1)!).searchParams.get("text"),
    "Thank you Test person\n\nshare.settled.line\n\nshare.footer",
  );

  const beforeInvalidBalance = opens.length;
  for (const invalid of [
    balanceOnly("AFN", 1, true),
    balanceOnly("not-an-iso-code", 1),
    balanceOnly("AFN", NaN),
    balanceOnly("AFN", Infinity),
    balanceOnly("AFN", 0.001),
    balanceOnly("AFN", Number.MAX_SAFE_INTEGER),
  ])
    await assert.rejects(
      shareKaataCurrenciesViaWhatsApp(person, null, [invalid], "en", undefined, undefined, noBill),
    );
  await assert.rejects(
    shareKaataCurrenciesViaWhatsApp(
      person,
      null,
      [balanceOnly("AFN", 1), balanceOnly("AFN", 2)],
      "en",
      undefined,
      undefined,
      noBill,
    ),
    /Duplicate bill currency/,
  );
  await assert.rejects(
    shareKaataViaWhatsApp(
      { ...person, currency: "USD", tab_unsynced: 1 },
      0,
      null,
      unreadableRows,
      "en",
      undefined,
      undefined,
      undefined,
      "USD",
      noBill,
    ),
    /not fully synced/,
  );
  assert.equal(opens.length, beforeInvalidBalance, "unknown or invalid money cannot be shared");

  for (const abortStage of ["preparing", "opening"] as const) {
    const controller = new AbortController();
    assert.equal(
      await shareKaataCurrenciesViaWhatsApp(
        person,
        null,
        [balanceOnly("AFN", 1)],
        "en",
        (stage) => {
          if (stage === abortStage) controller.abort();
        },
        controller.signal,
        noBill,
      ),
      false,
    );
  }
  const alreadyCancelled = new AbortController();
  alreadyCancelled.abort();
  assert.equal(
    await shareKaataCurrenciesViaWhatsApp(
      person,
      null,
      new Proxy([] as WhatsAppCurrencyStatement[], { get: historyMustStayPrivate }),
      "en",
      undefined,
      alreadyCancelled.signal,
      noBill,
    ),
    false,
  );
  assert.equal(opens.length, beforeInvalidBalance, "cancelled reminders never launch WhatsApp");
  assert.equal(backendReads, beforeBalanceBackend, "bill links off never reads the backend URL");
  assert.equal(calendarReads, beforeBalanceCalendar, "bill links off never builds a snapshot");
  assert.equal(balanceRequests, 0, "bill links off never probes or uploads a bill");
  const session = { jwt: "test-bearer", accountId: "test-account", bindingVersion: 4 };
  const photo = { id: "p", entry_id: "usd-receipt", scope: "private" as const, uri: "local-only" };
  const old = { id: "r", entry_id: "private-old", scope: "private" as const };
  const voice = { id: "v", entry_id: "shared-old", scope: "shared" as const };
  const selection = { session, vaultId: "test-book", attachments: [photo] };
  const mediaOps = {
    editMessage: async () => "Reviewed text",
    billMedia: async () => selection,
  };
  const mediaPosts: { path: string; init: RequestInit; body: any }[] = [];
  let supportedMedia = true;
  let mediaStatus = 200;
  let responseCount = 1;
  let switchAccount = false;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/capabilities")) {
      assert.equal(new Headers(init?.headers).has("Authorization"), false);
      return Response.json({ bill_versions: [1, 2, 3], bill_attachments: supportedMedia });
    }
    const body = JSON.parse(String(init!.body));
    mediaPosts.push({ path: new URL(String(url)).pathname, init: init!, body });
    if (switchAccount) sessionValid = false;
    const version = body.bill?.v ?? body.v;
    return Response.json(
      {
        bill_version: version,
        url: "https://example.invalid/v" + version + "/test",
        attachment_count: responseCount,
      },
      { status: mediaStatus },
    );
  };
  const shareMedia = (opts: import("../share").WhatsAppShareOptions = mediaOps) =>
    shareKaataCurrenciesViaWhatsApp(person, null, statements, "en", undefined, undefined, opts);
  const beforePosts = opens.length;
  assert.equal(
    await shareMedia({
      ...mediaOps,
      editMessage: async () => null,
      billMedia: async () => assert.fail("cancelled review must not request files"),
    }),
    false,
  );
  assert.equal(opens.length, beforePosts);
  await shareMedia({
    includeBillLink: false,
    billMedia: async () => assert.fail("balance-only sends never access files"),
  });
  assert.equal(mediaPosts.length, 0);
  assert.equal(await shareMedia(), true);
  const published = mediaPosts.at(-1)!;
  assert.equal(published.path, "/v1/vaults/test-book/shared");
  assert.equal(new Headers(published.init.headers).get("Authorization"), "Bearer test-bearer");
  assert.equal(new Headers(published.init.headers).get("X-Kaata-Book-Version"), "11");
  assert.equal(published.body.customer_id, person.id);
  assert.deepEqual(published.body.attachments, [
    { id: "p", entry_id: "usd-receipt", scope: "private" },
  ]);
  assert.equal(published.body.bill.currencies[1].entries[0].id, "usd-receipt");
  assert.equal(published.body.bill.currencies[0].entries[0].id, undefined);
  assert.doesNotMatch(String(published.init.body), /local-only|test-bearer|Reviewed text/);
  assert.equal(
    new URL(opens.at(-1)!).searchParams.get("text"),
    "Reviewed text\n\nshare.fullLedger\nhttps://example.invalid/v2/test",
  );
  responseCount = 2;
  await shareKaataCurrenciesViaWhatsApp(
    person,
    null,
    historyStatements,
    "fa",
    undefined,
    undefined,
    {
      ...mediaOps,
      billMedia: async () => ({ ...selection, attachments: [old, voice] }),
    },
  );
  assert.equal(mediaPosts.at(-1)!.body.bill.v, 3);
  assert.deepEqual(mediaPosts.at(-1)!.body.attachments, [old, voice]);
  const beforeFailure = opens.length;
  const uploads = mediaPosts.length;
  for (const attachments of [[voice], [photo, photo], [{ ...photo, scope: "shared" as const }]]) {
    await assert.rejects(
      shareMedia({
        ...mediaOps,
        billMedia: async () => ({ ...selection, attachments }),
      }),
      BillMediaShareError,
    );
  }
  supportedMedia = false;
  await assert.rejects(shareMedia(), BillMediaShareError);
  supportedMedia = true;
  sessionValid = false;
  await assert.rejects(shareMedia(), BillMediaShareError);
  sessionValid = true;
  assert.equal(
    mediaPosts.length,
    uploads,
    "ineligible files, old servers and stale sessions do not publish",
  );
  await assert.rejects(shareMedia(), BillMediaShareError, "wrong published file count");
  responseCount = 1;
  mediaStatus = 409;
  await assert.rejects(shareMedia(), BillMediaShareError);
  mediaStatus = 200;
  switchAccount = true;
  await assert.rejects(shareMedia(), BillMediaShareError);
  sessionValid = true;
  switchAccount = false;
  assert.equal(
    opens.length,
    beforeFailure,
    "never silently send a partial bill or open a stale link",
  );
  assert.equal(await shareMedia({ ...mediaOps, billMedia: async () => null }), true);
  const ordinary = mediaPosts.at(-1)!;
  assert.equal(ordinary.path, "/v1/shared");
  assert.equal(new Headers(ordinary.init.headers).has("Authorization"), false);
  assert.equal(new Headers(ordinary.init.headers).has("X-Kaata-Book-Version"), false);
  assert.equal(ordinary.body.attachments, undefined);
  assert.equal(ordinary.body.currencies[1].entries[0].id, undefined);
  console.log(
    "PASS authenticated bill media, explicit opt-out, private and shared history, old servers, session changes and failure handling",
  );
  console.log(
    "PASS: complete multi-currency WhatsApp bills, optional balance-only reminders without history/network access, scoped rows, exact balances/chapters, version/limit/offline fallback and abort guards",
  );
}
main()
  .finally(() => {
    globalThis.fetch = priorFetch;
    (globalThis as { __DEV__?: boolean }).__DEV__ = priorDev;
    for (const [filename, prior] of priorModules) {
      if (prior) require.cache[filename] = prior;
      else delete require.cache[filename];
    }
  })
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
