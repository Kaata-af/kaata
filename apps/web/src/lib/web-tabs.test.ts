import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { clearWebSession } from "./web-auth";
import type { WebLedger, WebPerson } from "./web-ledger";
import {
  assertWebTabChange,
  cancelWebInvitation,
  cancelWebInvitationDraft,
  canCancelWebInvitation,
  changeWebDueReminder,
  createWebTabGroup,
  closeWebSharedAccount,
  fetchWebDueReminder,
  fetchWebTab,
  findWebSharedInvitationContact,
  joinWebSharedInvitation,
  parseWebTabResponse,
  prepareWebSharedCurrencies,
  sendWebTabChange,
  webInvitationState,
  webSharedAmount,
  webSharedMinor,
  type WebTab,
  type WebTabAppend,
  type WebTabChange,
  type WebSharedInvitation,
} from "./web-tabs";

const TAB = "10000000-0000-4000-8000-000000000001";
const ENTRY = "20000000-0000-4000-8000-000000000001";
const VAULT = "30000000-0000-4000-8000-000000000001";
const PERSON = "40000000-0000-4000-8000-000000000001";
const GROUP = "50000000-0000-4000-8000-000000000001";
const originalFetch = globalThis.fetch;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const storage = new Map<string, string>();
const browser = Object.assign(new EventTarget(), {
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  },
  sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
});
Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
function login() {
  const account = "60000000-0000-4000-8000-000000000001",
    install = "70000000-0000-4000-8000-000000000001";
  const claims = {
    account_id: account,
    install_id: install,
    provider: "google",
    provider_sub: "synthetic",
    ep: 1,
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
  storage.set(
    "kaata_web_session_v2",
    JSON.stringify({
      account_id: account,
      install_id: install,
      default_vault_id: VAULT,
      user: { has_password: false },
      session_jwt: `head.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`,
    }),
  );
}
function tab(override: Partial<WebTab> = {}): WebTab {
  return {
    id: TAB,
    currency: "AFN",
    recording_mode: "review",
    you: "a",
    rev: 4,
    created_at_ms: 1,
    closed_at_ms: null,
    closed_by: null,
    parties: {
      a: { label: "Me", bound: true, joined_at_ms: 1, linked_at_ms: 5, history_order: "1" },
      b: { label: "Peer", bound: true, joined_at_ms: 2 },
    },
    balance: { a: "0", b: "0" },
    recorded_balance: { a: "0", b: "0" },
    confirmed_balance: { a: "0", b: "0" },
    pending_for_you: 0,
    unjoined_invitation: false,
    access: { append: true, review: true, void: true, settle: true, manage: true },
    ...override,
  };
}
const entry = {
  id: ENTRY,
  seq: 1,
  rev: 1,
  created_by: "a",
  direction: "a_to_b",
  amount: "12.34",
  kind: "entry",
  note: null,
  occurred_at_ms: 1,
  created_at_ms: 1,
  status: "pending",
  status_at_ms: null,
  dispute_reason: null,
  voids_entry_id: null,
  voided_by_entry_id: null,
};
const person: WebPerson = {
  relationship_id: PERSON,
  user_id: PERSON,
  name: "Peer",
  phone_e164: null,
  default_entry_currency: null,
  archived_at: null,
  read_only: false,
  read_only_reason: null,
};
const ledger: WebLedger = {
  vault_id: VAULT,
  name: "Shop",
  role: "owner",
  currency: "AFN",
  legacy_currency: "AFN",
  default_entry_currency: "AFN",
  enabled_currencies: ["AFN"],
  archived_at_ms: null,
  server_seq: 1,
  hlc_last: { pms: 1, l: 0, did: TAB },
  device_registered: true,
  people: [person],
  entries: [],
  incomplete_people: 0,
};
beforeEach(() => {
  clearWebSession();
  storage.clear();
  login();
});
after(() => {
  globalThis.fetch = originalFetch;
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

test("shared amounts preserve exact signed hundredths beyond floating-point precision", () => {
  assert.equal(webSharedMinor("90071992547409.93"), 9007199254740993n);
  assert.equal(webSharedAmount(-1234n), "-12.34");
  assert.throws(() => webSharedMinor("12.345"));
});
test("full reads send the resolved party and reject mismatched or partial history", async () => {
  globalThis.fetch = (async (_url, init) => {
    assert.equal(new Headers(init?.headers).get("X-Kaata-Party"), "a");
    assert.equal(new Headers(init?.headers).get("X-Kaata-Tab-One-Way"), "1");
    return Response.json({ tab: tab(), entries: [entry], full: true });
  }) as typeof fetch;
  assert.equal((await fetchWebTab(TAB, "a")).entries.length, 1);
  await assert.rejects(fetchWebTab(TAB, "b"));
  assert.throws(() => parseWebTabResponse({ tab: tab(), entries: [entry], full: false }));
  assert.throws(() =>
    parseWebTabResponse({
      tab: tab({ recording_mode: "future" as never }),
      entries: [],
      full: true,
    }),
  );
});
test("shared reminders use the observed time and allow one-way recipients to stop them", async () => {
  const due = Date.now() + 3_600_000;
  const later = due + 60_000;
  const fresh = { reminder: null, can_set: true, can_cancel: false, suggested_entry_id: ENTRY };
  const saved = { ...fresh, reminder: { entry_id: ENTRY, due_at_ms: due }, can_cancel: true };
  const viewer = tab({
    you: "b",
    recording_mode: "notify_one_way",
    access: { ...tab().access!, append: false },
  });
  const calls: string[] = [];
  globalThis.fetch = (async (url, init) => {
    if (String(url).endsWith("capabilities"))
      return Response.json({
        multi_currency: true,
        notification_only_tallies: true,
        one_way_tallies: true,
      });
    calls.push(String(init?.method));
    const party = new Headers(init?.headers).get("X-Kaata-Party");
    if (init?.method === "DELETE") {
      assert.equal(party, "b");
      assert.ok(String(url).endsWith(`/v1/tabs/${TAB}/due-reminder?expected_due_at_ms=${later}`));
      assert.equal(init.body, undefined);
      return Response.json({ ...fresh, can_set: false });
    }
    assert.equal(party, "a");
    assert.ok(String(url).endsWith(`/v1/tabs/${TAB}/due-reminder`));
    if (init?.method === "GET") return Response.json(fresh);
    const edit = calls.length === 3;
    assert.deepEqual(JSON.parse(String(init?.body)), {
      entry_id: ENTRY,
      due_at_ms: edit ? later : due,
      expected_due_at_ms: edit ? due : null,
    });
    return Response.json(
      edit ? { ...saved, reminder: { entry_id: ENTRY, due_at_ms: later } } : saved,
    );
  }) as typeof fetch;
  const initial = await fetchWebDueReminder(tab());
  await assert.rejects(changeWebDueReminder(tab(), initial, Date.now() - 1));
  await assert.rejects(changeWebDueReminder(tab(), initial, null));
  const current = await changeWebDueReminder(tab(), initial, due);
  const updated = await changeWebDueReminder(
    tab(),
    { ...current, suggested_entry_id: PERSON },
    later,
  );
  await assert.rejects(changeWebDueReminder(viewer, updated, later));
  const stopped = await changeWebDueReminder(viewer, { ...updated, can_set: false }, null);
  assert.equal(stopped.reminder, null);
  assert.deepEqual(calls, ["GET", "PUT", "PUT", "DELETE"]);
});

test("shared reminder reads preserve chapter eligibility and role-relative push readiness", async () => {
  let state: unknown = {
    reminder: null,
    can_set: true,
    can_cancel: false,
    suggested_entry_id: ENTRY,
    offer_entry_id: null,
    offer_chapter_seq: 7,
    your_push_ready: false,
    other_push_ready: true,
  };
  globalThis.fetch = (async () => Response.json(state)) as typeof fetch;
  assert.deepEqual(await fetchWebDueReminder(tab()), state);
  state = { ...(state as object), offer_entry_id: ENTRY };
  assert.deepEqual(await fetchWebDueReminder(tab()), state);
  state = { ...(state as object), offer_entry_id: "wrong-tab" };
  await assert.rejects(fetchWebDueReminder(tab()));
});
/** Every form checks first. Then the page or its queue sends it. */
async function save(current: WebTab, change: WebTabChange, signal?: AbortSignal) {
  assertWebTabChange(current, change);
  return sendWebTabChange(current, change, signal);
}
const append = (current: WebTab, row: WebTabAppend, signal?: AbortSignal) =>
  save(current, { kind: "append", entry: row }, signal);
test("only a receiving party can classify a payment and the method survives acknowledgement", async () => {
  let saved = 0;
  globalThis.fetch = (async (url, init) => {
    if (String(url).endsWith("capabilities")) return Response.json({ multi_currency: true });
    saved++;
    const body = JSON.parse(String(init?.body));
    assert.equal(body.receipt_method, "bank");
    return Response.json({ tab: tab(), entry: { ...entry, ...body } });
  }) as typeof fetch;
  const payment = { id: ENTRY, amount: "12.34", note: null, occurred_at_ms: 1, receipt_method: "bank" as const };
  await assert.rejects(append(tab(), { ...payment, direction: "a_to_b" }));
  const [confirmed] = await append(tab(), { ...payment, direction: "b_to_a" });
  assert.equal(confirmed.receipt_method, "bank");
  assert.equal(saved, 1);
});
test("each financial mutation probes capabilities before sending the stable entry ID", async () => {
  const calls: string[] = [];
  globalThis.fetch = (async (url, init) => {
    calls.push(String(url));
    if (String(url).endsWith("capabilities")) return Response.json({ multi_currency: true });
    assert.equal(JSON.parse(String(init?.body)).id, ENTRY);
    return Response.json({ tab: tab(), entry });
  }) as typeof fetch;
  await append(tab(), {
    id: ENTRY,
    direction: "a_to_b",
    amount: "12.34",
    note: null,
    occurred_at_ms: 1,
  });
  assert.equal(calls.length, 2);
  calls.length = 0;
  globalThis.fetch = (async (url) => {
    calls.push(String(url));
    return Response.json({ multi_currency: true, notification_only_tallies: false });
  }) as typeof fetch;
  await assert.rejects(
    append(tab({ recording_mode: "notify" }), {
      id: ENTRY,
      direction: "a_to_b",
      amount: "12.34",
      note: null,
      occurred_at_ms: 1,
    }),
  );
  assert.equal(calls.length, 1);
});
test("logout or abort during the capability probe prevents the write", async () => {
  for (const scenario of ["logout", "abort"]) {
    login();
    const controller = new AbortController();
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      if (scenario === "logout") clearWebSession();
      else controller.abort();
      return Response.json({ multi_currency: true });
    }) as typeof fetch;
    await assert.rejects(
      append(
        tab(),
        { id: ENTRY, direction: "a_to_b", amount: "1", note: null, occurred_at_ms: 1 },
        controller.signal,
      ),
    );
    assert.equal(calls, 1);
  }
});
test("unknown server permissions and one-way recipient permissions fail closed", async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return Response.json({});
  }) as typeof fetch;
  for (const current of [
    tab({ access: undefined }),
    tab({
      you: "b",
      recording_mode: "notify_one_way",
      access: { append: false, review: false, void: false, settle: false, manage: false },
    }),
  ])
    await assert.rejects(
      append(current, {
        id: ENTRY,
        direction: "a_to_b",
        amount: "1",
        note: null,
        occurred_at_ms: 1,
      }),
    );
  assert.equal(calls, 0);
});
test("replacement openings use authoritative unified totals and all prior revisions", async () => {
  const currentPerson: WebPerson = {
    ...person,
    shared: {
      tabs: [
        {
          id: TAB,
          role: "a",
          currency: "AFN",
          history_order: "1",
          linked_at_ms: 5,
          closed_at_ms: 9,
          recording_mode: "review",
          rev: 4,
          unjoined_invitation: false,
        },
      ],
      balances: [
        { currency: "AFN", recorded: "31.27", confirmed: "25", pending: "0", private: "6.27" },
      ],
      pending_for_you: 0,
    },
  };
  globalThis.fetch = (async () =>
    Response.json({ tab: tab({ closed_at_ms: 9 }), entries: [], full: true })) as typeof fetch;
  const prepared = await prepareWebSharedCurrencies(
    { ...ledger, people: [currentPerson] },
    currentPerson,
  );
  assert.equal(prepared[0].opening?.amount, "31.27");
  assert.deepEqual(prepared[0].expected_history_revisions, { [TAB]: 4 });
  globalThis.fetch = (async () =>
    Response.json({ tab: tab({ closed_at_ms: 9 }), entries: [entry], full: true })) as typeof fetch;
  await assert.rejects(
    prepareWebSharedCurrencies({ ...ledger, people: [currentPerson] }, currentPerson),
  );
});
test("a lost group-create response reuses its exact source boundary on retry", async () => {
  const bodies: string[] = [];
  globalThis.fetch = (async (url, init) => {
    if (String(url).endsWith("capabilities"))
      return Response.json({ multi_currency: true, multi_currency_tabs: true });
    bodies.push(String(init?.body));
    if (bodies.length === 1) throw new Error("lost response");
    return Response.json({
      group: {
        id: GROUP,
        recording_mode: "review",
        rev: 1,
        you: "a",
        currencies: ["AFN"],
        parties: { a: { vault_id: VAULT, relationship_id: PERSON } },
      },
      tabs: [{ tab: tab({ group_id: GROUP }), entries: [], full: true }],
    });
  }) as typeof fetch;
  const draft = {
    request_id: GROUP,
    invite_token: "a".repeat(43),
    label: "My shop",
    recording_mode: "review" as const,
  };
  await assert.rejects(createWebTabGroup(ledger, person, draft));
  await createWebTabGroup(ledger, person, draft);
  assert.equal(bodies[0], bodies[1]);
});

test("keeping an uncertain invitation private abandons its exact draft or cancels the matching committed group", async () => {
  for (const outcome of ["abandoned", "committed", "closed", "joined"] as const) {
    const calls: string[] = [];
    const pending = unjoined(GROUP);
    globalThis.fetch = (async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("capabilities"))
        return Response.json({ multi_currency: true, multi_currency_tabs: true });
      calls.push(path);
      if (path.endsWith("/abandon-creation")) {
        assert.deepEqual(JSON.parse(String(init?.body)), {
          vault_id: VAULT,
          relationship_id: PERSON,
        });
        return Response.json({ abandoned: outcome === "abandoned" });
      }
      if (path === "/v1/tab-groups") throw new Error("lost response");
      if (path === `/v1/tab-groups/${GROUP}`) assert.equal(init?.method, "GET");
      const closed = outcome === "closed" || path.endsWith("/cancel-invitation");
      const tab =
        outcome === "joined"
          ? { ...pending, unjoined_invitation: false }
          : closed
            ? { ...pending, closed_at_ms: 10, closed_by: "a" }
            : pending;
      return Response.json({
        group: {
          id: GROUP,
          recording_mode: "review",
          rev: 1,
          you: "a",
          currencies: ["AFN"],
          closed_at_ms: closed ? 10 : null,
          parties: { a: { vault_id: VAULT, relationship_id: PERSON } },
        },
        tabs: [{ tab, entries: [], full: true }],
      });
    }) as typeof fetch;
    const draft = {
      request_id: GROUP,
      invite_token: "a".repeat(43),
      label: "My shop",
      recording_mode: "review" as const,
    };
    await assert.rejects(createWebTabGroup(ledger, person, draft));
    if (outcome === "joined") {
      await assert.rejects(cancelWebInvitationDraft(ledger, person, draft), {
        code: "invitation_already_joined",
      });
    } else await cancelWebInvitationDraft(ledger, person, draft);
    assert.deepEqual(calls, [
      "/v1/tab-groups",
      `/v1/tab-groups/${GROUP}/abandon-creation`,
      ...(outcome !== "abandoned" ? [`/v1/tab-groups/${GROUP}`] : []),
      ...(outcome === "committed" ? [`/v1/tab-groups/${GROUP}/cancel-invitation`] : []),
    ]);
  }
});

test("append accepts 500 Unicode note characters and dispute keeps its 300-character limit", async () => {
  let writes = 0;
  globalThis.fetch = (async (url, init) => {
    if (String(url).endsWith("capabilities")) return Response.json({ multi_currency: true });
    writes++;
    const body = JSON.parse(String(init?.body));
    if (String(url).endsWith("dispute")) assert.equal(body.reason, "r".repeat(300));
    return Response.json({ tab: tab(), entry });
  }) as typeof fetch;
  await append(tab(), {
    id: ENTRY,
    direction: "a_to_b",
    amount: "1",
    note: "😀".repeat(500),
    occurred_at_ms: 1,
  });
  await assert.rejects(
    append(tab(), {
      id: ENTRY,
      direction: "a_to_b",
      amount: "1",
      note: "😀".repeat(501),
      occurred_at_ms: 1,
    }),
  );
  const row = { id: ENTRY, rev: 1, direction: "a_to_b", amount: "1", status: "pending" } as const;
  const dispute = (reason: string) => save(tab(), { kind: "dispute", entry: row, reason });
  await dispute(` ${"r".repeat(300)} `);
  await assert.rejects(dispute("r".repeat(301)));
  assert.equal(writes, 2);
});

function unjoined(group_id?: string) {
  return tab({
    group_id,
    unjoined_invitation: true,
    parties: { a: tab().parties.a, b: { label: "", bound: false, joined_at_ms: null } },
  });
}

test("unused invitation cancellation targets its tab or entire group and keeps the original account", async () => {
  for (const group_id of [undefined, GROUP]) {
    const pending = {
      ...unjoined(group_id),
      ...(group_id ? { invitation_declined_at_ms: 8 } : { invitation_expires_at_ms: 8 }),
    };
    const closed = { ...pending, closed_at_ms: 10, closed_by: "a" };
    const period = { tab: closed, entries: [entry], full: true };
    const calls: string[] = [];
    globalThis.fetch = (async (url, init) => {
      if (String(url).endsWith("capabilities"))
        return Response.json({ multi_currency: true, multi_currency_tabs: true });
      calls.push(String(url));
      assert.equal(init?.method, "POST");
      assert.deepEqual(JSON.parse(String(init.body)), {});
      assert.equal(new Headers(init.headers).get("X-Kaata-Party"), "a");
      return Response.json(
        group_id
          ? {
              group: {
                id: group_id,
                recording_mode: "review",
                rev: 5,
                you: "a",
                closed_at_ms: 10,
                currencies: ["AFN", "USD"],
              },
              tabs: [period, { ...period, tab: { ...closed, id: ENTRY, currency: "USD" } }],
            }
          : period,
      );
    }) as typeof fetch;
    assert.equal(canCancelWebInvitation(pending), true);
    await assert.rejects(closeWebSharedAccount(pending));
    await cancelWebInvitation(pending);
    assert.equal(calls.length, 1);
    const target = group_id ? `tab-groups/${GROUP}` : `tabs/${TAB}`;
    assert.ok(calls[0].endsWith(`/v1/${target}/cancel-invitation`));
  }
});

test("unaccepted invitations retain their actual decline or expiry state", () => {
  const pending = unjoined();
  const expiring = { ...pending, invitation_expires_at_ms: 20 };
  const declined = { ...expiring, invitation_declined_at_ms: 10 };
  assert.equal(webInvitationState(pending, 30), "waiting");
  assert.equal(webInvitationState(expiring, 19), "waiting");
  assert.equal(webInvitationState(expiring, 20), "expired");
  assert.equal(webInvitationState(declined, 30), "declined");
  assert.equal(webInvitationState({ ...declined, closed_at_ms: 10 }, 30), null);
  assert.equal(webInvitationState({ ...declined, unjoined_invitation: false }, 30), null);
  assert.deepEqual(parseWebTabResponse({ tab: expiring, entries: [], full: true }).tab, expiring);
  assert.throws(
    () =>
      parseWebTabResponse({
        tab: { ...pending, invitation_expires_at_ms: "20" },
        entries: [],
        full: true,
      }),
    { code: "invalid_shared_response" },
  );
});

test("joined, closed and unauthorized invitations cannot be cancelled or fall back to close", async () => {
  const pending = unjoined();
  const writes: string[] = [];
  globalThis.fetch = (async (url) => {
    if (String(url).endsWith("capabilities")) return Response.json({ multi_currency: true });
    writes.push(String(url));
    return Response.json({ error_code: "invitation_already_joined" }, { status: 409 });
  }) as typeof fetch;
  for (const blocked of [
    tab(),
    tab({ unjoined_invitation: true }),
    { ...pending, you: "b" as const },
    { ...pending, closed_at_ms: 10 },
    { ...pending, access: { ...pending.access!, manage: false } },
  ]) {
    assert.equal(canCancelWebInvitation(blocked), false);
    await assert.rejects(cancelWebInvitation(blocked));
  }
  assert.equal(writes.length, 0);
  await assert.rejects(cancelWebInvitation(pending), { code: "invitation_already_joined" });
  assert.equal(writes.length, 1);
  assert.ok(writes[0].endsWith("/cancel-invitation"));
  globalThis.fetch = (async (url) =>
    String(url).endsWith("capabilities")
      ? Response.json({ multi_currency: true })
      : Response.json({ tab: pending, entries: [], full: true })) as typeof fetch;
  await assert.rejects(cancelWebInvitation(pending), { code: "invalid_shared_response" });
});

test("preparing history withdraws an unused closed opening while ordinary closed management stays disabled", async () => {
  const currentTab = tab({
    closed_at_ms: 9,
    unjoined_invitation: true,
    access: { append: false, review: false, void: false, settle: false, manage: false },
  });
  const opening = { ...entry, kind: "opening", amount: "100.05" };
  const linked: WebPerson = {
    ...person,
    shared: {
      tabs: [
        {
          id: TAB,
          role: "a",
          currency: "AFN",
          history_order: "1",
          linked_at_ms: 5,
          closed_at_ms: 9,
          recording_mode: "review",
          rev: 4,
          unjoined_invitation: true,
        },
      ],
      balances: [
        { currency: "AFN", recorded: "100.05", confirmed: "0", pending: "0", private: "100.05" },
      ],
      pending_for_you: 0,
    },
  };
  let withdrawn = false,
    posts = 0;
  globalThis.fetch = (async (url, init) => {
    if (String(url).endsWith("capabilities")) return Response.json({ multi_currency: true });
    if (init?.method === "POST") {
      posts++;
      assert.equal(JSON.parse(String(init.body)).withdraw_unjoined_opening, true);
      withdrawn = true;
    }
    return Response.json({
      tab: currentTab,
      entries: [{ ...opening, voided_by_entry_id: withdrawn ? GROUP : null }],
      full: true,
    });
  }) as typeof fetch;
  await assert.rejects(closeWebSharedAccount(currentTab));
  assert.equal(posts, 0);
  const currencies = await prepareWebSharedCurrencies({ ...ledger, people: [linked] }, linked);
  assert.equal(posts, 1);
  assert.equal(currencies[0].opening?.amount, "100.05");
});

test("review joins protect a nonzero recipient balance and closed invitations never mutate", async () => {
  const invitation: WebSharedInvitation = {
    kind: "tab",
    tab: tab({ you: "b" }),
    entries: [],
    full: true,
  };
  let requests = 0;
  globalThis.fetch = (async () => {
    requests++;
    return Response.json({});
  }) as typeof fetch;
  const source = {
    id: ENTRY,
    relationship_id: PERSON,
    type: "debt" as const,
    amount_afn: "750",
    currency: "AFN",
    note: null,
    created_at: 1,
    recorded_at_ms: 1,
    updated_at: 1,
    current_event_id: ENTRY,
    is_deleted: false,
    read_only: false,
    settled_at: null,
  };
  await assert.rejects(
    joinWebSharedInvitation(invitation, "opaque", { ...ledger, entries: [source] }, person, "Me"),
    { code: "shared_account_currency_history" },
  );
  await assert.rejects(
    joinWebSharedInvitation(
      { ...invitation, tab: tab({ closed_at_ms: 9 }) },
      "opaque",
      ledger,
      person,
      "Me",
    ),
    { code: "tab_closed" },
  );
  assert.equal(requests, 0);
  const prepared = await prepareWebSharedCurrencies(
    { ...ledger, entries: [{ ...source, disputed_at: 3 }] },
    person,
  );
  assert.equal(prepared[0].opening, null);
});

test("invitation recovery matches its group or tab and the account's exact party", () => {
  const binding = {
    id: TAB,
    group_id: GROUP,
    role: "b" as const,
    currency: "AFN",
    history_order: "1",
    linked_at_ms: 5,
    closed_at_ms: null,
    recording_mode: "review" as const,
    rev: 4,
    unjoined_invitation: false,
  };
  const bound: WebPerson = {
    ...person,
    shared: { tabs: [binding], balances: [], pending_for_you: 0 },
  };
  const current = { ...ledger, people: [bound] };
  const invitation: WebSharedInvitation = {
    kind: "tab",
    tab: tab({ you: "b" }),
    entries: [],
    full: true,
  };
  assert.equal(findWebSharedInvitationContact(current, invitation), bound);
  assert.equal(
    findWebSharedInvitationContact(current, { ...invitation, tab: tab({ you: "a" }) }),
    undefined,
  );
  const group = {
    kind: "group",
    group: { id: GROUP, you: "b" },
    tabs: [],
  } as unknown as WebSharedInvitation;
  assert.equal(findWebSharedInvitationContact(current, group), bound);
  assert.equal(findWebSharedInvitationContact(current, null), undefined);
});
