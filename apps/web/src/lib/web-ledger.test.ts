import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalWebEvent, webBase64ToBytes } from "./web-ledger-protocol.ts";
import type { WebLedger, WebPerson } from "./web-ledger.ts";
import { reviewWebBalanceExchange, reviewWebTransfer } from "./web-transfer.ts";
import { webBillSettings, type WebBillSettings } from "./web-bill-settings.ts";
import {
  defaultBillTemplate,
  KAATA_UUID_NAMESPACE,
  usualHawalaNumbering,
  uuidv5,
  type HawalaNumbering,
} from "./mobile-domain.ts";
import { hawalaNoteKey } from "./web-hawala-notes.ts";
import { applyLedgerChanges } from "./web-projection.ts";

test("browser keeps its signing identity across reopen and safely retries a lost save response without another person", async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalFetch = globalThis.fetch;
  const storage = new Map<string, string>();
  const tabStorage = new Map<string, string>();
  const target = new EventTarget();
  const storageAPI = (values: Map<string, string>) => ({
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  });
  const browser = Object.assign(target, {
    sessionStorage: storageAPI(tabStorage),
    localStorage: storageAPI(storage),
  });
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  const auth = await import("./web-auth.ts");
  let client = await import("./web-ledger.ts");
  auth.clearWebSession();
  const accountID = crypto.randomUUID();
  const inviter = crypto.randomUUID();
  const vaultID = crypto.randomUUID();
  let installID = "";
  let publicKey = "";
  let losePersonResponse = true;
  let personPushCount = 0;
  let loseNoteResponse = true;
  let loseTransferResponse = true;
  let loseExchangeResponse = true;
  let rejectTransfer = "";
  const transferAttempts: string[] = [];
  const exchangeAttempts: string[] = [];
  const hawalaAttempts: string[] = [];
  const changeAttempts: string[] = [];
  const noteEdits: unknown[] = [];
  let hawalaHistory: unknown[] = [];
  let numbering: Record<string, unknown> | undefined;
  let notePushCount = 0;
  let renewDuringRead = false;
  const historyEventID = crypto.randomUUID();
  let historyResponse: unknown = {
    entries: [{ event_id: historyEventID, note: null, at: 100, actor: null }],
    next_cursor: null,
    has_more: false,
  };
  let attemptedCreate:
    | {
        events: { event_type: string; payload: { key?: string; value?: string } }[];
        create: { currency: string };
      }
    | undefined;
  const events = new Set<string>();
  const ledger: WebLedger = {
    vault_id: vaultID,
    name: "Test",
    role: "owner",
    currency: "AFN",
    legacy_currency: "AFN",
    default_entry_currency: "AFN",
    enabled_currencies: ["AFN", "USD"],
    archived_at_ms: null,
    server_seq: 0,
    hlc_last: { pms: Date.now() - 1000, l: 0, did: crypto.randomUUID() },
    device_registered: false,
    device_pubkey: null,
    people: [],
    entries: [],
    incomplete_people: 0,
    observed_lifecycle: true,
  };
  const respond = (value: unknown) =>
    new Response(JSON.stringify(value), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (path === "/v1/auth/google") {
      installID = body.install_id;
      const jwt = `header.${btoa(JSON.stringify({ account_id: accountID, install_id: installID, exp: Math.floor(Date.now() / 1000) + 3600 }))}.signature`;
      return respond({
        session_jwt: jwt,
        account_id: accountID,
        default_vault_id: vaultID,
        user: { name: "Owner", has_password: true },
      });
    }
    if (path === "/v1/sync/ledger") {
      if (renewDuringRead) {
        renewDuringRead = false;
        const previous = auth.getWebSession()!;
        const claims = JSON.parse(
          Buffer.from(previous.session_jwt.split(".")[1], "base64url").toString(),
        );
        const renewed = `header.${Buffer.from(JSON.stringify({ ...claims, exp: claims.exp + 3600 })).toString("base64url")}.renewed`;
        assert.equal(auth.refreshWebSession(previous, renewed), true);
      }
      return respond(ledger);
    }
    if (path === "/v1/devices/register-key") {
      publicKey = body.ed25519_pubkey;
      return respond({ registered: true });
    }
    if (path === "/v1/sync/person-notes") {
      const query = new URL(String(url)).searchParams;
      assert.equal(query.get("vault_id"), vaultID);
      assert.equal(query.get("relationship_id"), ledger.people[0].relationship_id);
      assert.equal(query.get("cursor"), "scoped-cursor");
      return respond(historyResponse);
    }
    if (path === "/v1/vaults" && init?.method === "POST") {
      attemptedCreate = JSON.parse(storage.get("kaata_web_pending_v1")!);
      return new Response(JSON.stringify({ error: "Kaata creation refused" }), { status: 403 });
    }
    if (path === `/v1/vaults/${vaultID}/witness`)
      return respond({
        server_key_id: "primary",
        device_witness: { sig_b64: "witness", issued_at_ms: Date.now() },
        member_witness:
          ledger.member_registered === false
            ? {
                role: ledger.role,
                inviter_account_id: inviter,
                sig_b64: "member",
                issued_at_ms: Date.now(),
              }
            : null,
      });
    if (path.startsWith(`/v1/vaults/${vaultID}/hawalas/`) && path.endsWith("/history")) {
      assert.equal(new Headers(init?.headers).get("X-Kaata-Hawala"), "5");
      return respond({ records: hawalaHistory });
    }
    if (path.startsWith(`/v1/vaults/${vaultID}/hawala-notes/`)) {
      assert.equal(init?.method, "PUT");
      assert.equal(new Headers(init?.headers).get("X-Kaata-Hawala"), "5");
      noteEdits.push([path.split("/").at(-1), body]);
      return respond({ note: body.note });
    }
    if (path === `/v1/vaults/${vaultID}/hawalas`) {
      assert.equal(new Headers(init?.headers).get("X-Kaata-Hawala"), "5");
      return respond({
        records: hawalaHistory.slice(-1),
        has_more: false,
        ...(numbering ? { numbering, can_manage_numbering: true } : {}),
      });
    }
    if (path === `/v1/vaults/${vaultID}/hawala-numbering`) {
      assert.equal(init?.method, "PUT");
      assert.equal(new Headers(init?.headers).get("X-Kaata-Hawala"), "5");
      if (body.revision !== (numbering?.revision ?? 0))
        return Response.json({ error_code: "hawala_numbering_conflict" }, { status: 409 });
      if (body.sent !== "lost") numbering = { ...body, revision: body.revision + 1 };
      return respond(numbering);
    }
    if (
      path === "/v1/sync/push" ||
      path === "/v1/sync/transfer" ||
      path === "/v1/sync/balance-exchange" ||
      path === "/v1/sync/hawala" ||
      path === "/v1/sync/hawala-change"
    ) {
      if (body.hawala) assert.equal(new Headers(init?.headers).get("X-Kaata-Hawala"), "5");
      if (path === "/v1/sync/hawala-change") {
        assert.ok(body.change.id);
        changeAttempts.push(String(init?.body));
        if (body.change.reason === "stale")
          return Response.json({ error_code: "hawala_conflict" }, { status: 409 });
        if (body.change.reason === "upgrade")
          return Response.json({ error_code: "hawala_upgrade_required" }, { status: 426 });
      } else if (path === "/v1/sync/hawala") {
        hawalaAttempts.push(String(init?.body));
        if (body.hawala.number === "taken")
          return Response.json({ error_code: "hawala_number_taken" }, { status: 409 });
        for (const event of body.events) assert.equal(event.payload.hawala_id, body.hawala.id);
      } else assert.equal(body.hawala, undefined);
      const transfer = path === "/v1/sync/transfer";
      const exchange = path === "/v1/sync/balance-exchange";
      if (transfer || exchange) {
        assert.equal(body.events.length, 2);
        assert.ok(body.events[0].payload.transfer_id);
        assert.equal(body.events[0].payload.transfer_id, body.events[1].payload.transfer_id);
        if (exchange) {
          const [replacement, source] = body.events;
          assert.equal(new Headers(init?.headers).get("X-Kaata-Balance-Exchange"), "1");
          assert.equal(replacement.relationship_id, source.relationship_id);
          assert.deepEqual(
            [
              replacement.payload.type,
              replacement.payload.balance_exchange,
              replacement.payload.currency,
              replacement.payload.amount_afn,
            ],
            ["debt", "destination", "AFN", 6500],
          );
          assert.deepEqual(
            [
              source.payload.type,
              source.payload.balance_exchange,
              source.payload.currency,
              source.payload.amount_afn,
            ],
            ["payment", "source", "USD", 200],
          );
          assert.equal(replacement.payload.receipt_method, undefined);
          assert.equal(source.payload.receipt_method, undefined);
          exchangeAttempts.push(String(init?.body));
        } else {
          transferAttempts.push(String(init?.body));
        }
        if (rejectTransfer)
          return respond({
            accepted: [],
            duplicates: [],
            rejected: body.events.map((event: { event_id: string }) => ({
              event_id: event.event_id,
              reason: rejectTransfer,
            })),
          });
      }
      assert.equal(body.device_id, installID);
      assert.equal(body.vault_id, vaultID);
      assert.equal(new Headers(init?.headers).get("X-Kaata-Currencies"), "1");
      assert.equal(new Headers(init?.headers).get("X-Kaata-Tab-Group"), "1");
      const accepted: { event_id: string; server_seq: number }[] = [];
      const duplicates: string[] = [];
      for (const event of body.events) {
        assert.equal(
          !!event.payload.transfer_id,
          transfer || exchange || (!!body.hawala && !body.change && body.events.length === 2),
          "only atomic transfers use the transfer endpoint",
        );
        const key = await crypto.subtle.importKey(
          "raw",
          webBase64ToBytes(publicKey),
          "Ed25519",
          false,
          ["verify"],
        );
        const canonical = canonicalWebEvent({
          event_id: event.event_id,
          event_type: event.event_type,
          vault_id: vaultID,
          target_id: event.target_id,
          relationship_id: event.relationship_id,
          hlc: { pms: event.hlc.physical_ms, l: event.hlc.logical, did: event.hlc.device_id },
          device_id: installID,
          actor_account_id: accountID,
          payload_schema: event.schema_version,
          payload: event.payload,
        });
        assert.equal(
          await crypto.subtle.verify(
            "Ed25519",
            key,
            webBase64ToBytes(event.event_sig_b64),
            canonical as Uint8Array<ArrayBuffer>,
          ),
          true,
        );
        if (event.event_type === "person_added") personPushCount++;
        if (event.event_type === "person_note_set") notePushCount++;
        if (events.has(event.event_id)) {
          duplicates.push(event.event_id);
          continue;
        }
        events.add(event.event_id);
        ledger.hlc_last = {
          pms: event.hlc.physical_ms,
          l: event.hlc.logical,
          did: event.hlc.device_id,
        };
        ledger.server_seq++;
        if (event.event_type === "vault_member_added") {
          assert.equal(event.target_id, accountID);
          assert.equal(event.payload.account_id, accountID);
          assert.equal(event.payload.role, "clerk");
          assert.equal(event.payload.witness.inviter_account_id, inviter);
          assert.equal(event.payload.witness.server_key_id, "primary");
          ledger.member_registered = true;
        }
        if (event.event_type === "vault_device_added") {
          assert.notEqual(ledger.member_registered, false);
          assert.equal(event.payload.device_pubkey, publicKey);
          assert.equal(event.payload.account_id, accountID);
          assert.equal(event.payload.witness.sig_b64, "witness");
          ledger.device_registered = true;
          ledger.device_pubkey = publicKey;
        }
        if (event.event_type === "person_added")
          ledger.people.push({
            relationship_id: event.relationship_id,
            user_id: event.target_id,
            name: event.payload.name,
            phone_e164: event.payload.phone_e164,
            default_entry_currency: null,
            archived_at: null,
            read_only: false,
            read_only_reason: null,
          });
        if (event.event_type === "person_phone_changed")
          ledger.people.find((row) => row.relationship_id === event.relationship_id)!.phone_e164 =
            event.payload.phone_e164;
        if (["person_archived", "person_unarchived", "entry_settled"].includes(event.event_type)) {
          assert.equal(event.payload.expected_server_seq, ledger.server_seq - 1);
          const person = ledger.people.find(
            (row) => row.relationship_id === event.relationship_id,
          )!;
          if (event.event_type === "entry_settled") {
            assert.equal(event.target_id, person.relationship_id);
            (person.settled_through ??= {})[event.payload.currency] = event.payload.settled_at_ms;
            for (const row of [...ledger.entries, ...(ledger.shared_private_entries ?? [])]) {
              if (
                row.relationship_id === person.relationship_id &&
                row.currency === event.payload.currency &&
                (row.recorded_at_ms ?? row.created_at) <= event.payload.settled_at_ms
              ) {
                row.settled_at = event.payload.settled_at_ms;
                row.read_only = true;
              }
            }
          } else {
            assert.equal(event.target_id, person.user_id);
            const archived = event.event_type === "person_archived";
            person.archived_at = archived ? event.hlc.physical_ms : null;
            person.read_only = archived;
            person.read_only_reason = archived ? "archived" : null;
            person.released_phone_e164 = archived ? person.phone_e164 : undefined;
            if (archived) person.phone_e164 = null;
          }
        }
        if (event.event_type === "entry_created") {
          const person = ledger.people.find((row) => row.relationship_id === event.relationship_id);
          const entryRows =
            person?.read_only_reason === "shared_tab"
              ? (ledger.shared_private_entries ??= [])
              : ledger.entries;
          entryRows.push({
            id: event.target_id,
            relationship_id: event.relationship_id,
            type: event.payload.type,
            amount_afn: String(event.payload.amount_afn),
            currency: event.payload.currency,
            note: event.payload.note,
            created_at: event.payload.occurred_at_ms,
            recorded_at_ms: event.payload.recorded_at_ms,
            transfer_id: event.payload.transfer_id,
            hawala_id: event.payload.hawala_id,
            transfer_side: event.payload.transfer_side,
            receipt_method: event.payload.receipt_method,
            updated_at: event.hlc.physical_ms,
            current_event_id: event.event_id,
            is_deleted: false,
            read_only: false,
            settled_at: null,
          });
        }
        if (event.event_type === "entry_amended") {
          const row = [...ledger.entries, ...(ledger.shared_private_entries ?? [])].find(
            (entry) => entry.id === event.target_id,
          )!;
          const changes = event.payload.changes;
          if (changes.amount_afn !== undefined) row.amount_afn = String(changes.amount_afn);
          if (changes.currency !== undefined) row.currency = changes.currency;
          if (changes.type !== undefined) row.type = changes.type;
          if (changes.receipt_method !== undefined) row.receipt_method = changes.receipt_method;
          if (changes.note !== undefined) row.note = changes.note;
          if (changes.occurred_at_ms !== undefined) row.created_at = changes.occurred_at_ms;
          row.current_event_id = event.event_id;
          row.updated_at = event.hlc.physical_ms;
        }
        if (event.event_type === "entry_deleted") {
          const row = [...ledger.entries, ...(ledger.shared_private_entries ?? [])].find(
            (entry) => entry.id === event.target_id,
          )!;
          row.is_deleted = true;
          row.current_event_id = event.event_id;
          row.updated_at = event.hlc.physical_ms;
        }
        if (event.event_type === "person_note_set") {
          const person = ledger.people.find(
            (row) => row.relationship_id === event.relationship_id,
          )!;
          assert.equal(event.target_id, person.relationship_id);
          person.note = event.payload.note;
          person.note_hlc = { ...ledger.hlc_last };
          person.note_event_id = event.event_id;
        }
        if (event.event_type === "vault_setting_set") {
          assert.equal(event.target_id, vaultID);
          assert.equal(event.relationship_id, null);
          if (event.payload.key === "default_entry_currency")
            ledger.default_entry_currency = event.payload.value;
          else if (event.payload.key === "enabled_currencies")
            ledger.enabled_currencies = JSON.parse(event.payload.value);
          else if (event.payload.key === "share_bill_links") {
            assert.ok(["true", "false"].includes(event.payload.value));
            ledger.bill_links_enabled = event.payload.value === "true";
          } else if (event.payload.key === "bill_language") {
            ledger.bill_language = event.payload.value;
          } else if (event.payload.key.startsWith("bill_language:")) {
            const userID = event.payload.key.slice("bill_language:".length);
            const person = ledger.people.find((item) => item.user_id === userID);
            assert.ok(person);
            if (event.payload.value === "default") delete person.bill_language;
            else person.bill_language = event.payload.value;
          } else if (/^bill_message_(en|fa|ps)$/.test(event.payload.key)) {
            const language = event.payload.key.slice(-2) as "en" | "fa" | "ps";
            ledger.bill_messages ??= {};
            if (event.payload.value === "") delete ledger.bill_messages[language];
            else ledger.bill_messages[language] = event.payload.value;
          } else if (event.payload.key === "archived_at") {
            assert.match(event.payload.value, /^\d*$/);
            ledger.archived_at_ms = event.payload.value ? Date.now() : null;
          } else assert.fail("Unexpected book setting");
        }
        accepted.push({ event_id: event.event_id, server_seq: ledger.server_seq });
      }
      if (
        body.events.some((event: { event_type: string }) => event.event_type === "person_added") &&
        losePersonResponse
      ) {
        losePersonResponse = false;
        throw new TypeError("connection lost after commit");
      }
      if (
        body.events.some(
          (event: { event_type: string }) => event.event_type === "person_note_set",
        ) &&
        loseNoteResponse
      ) {
        loseNoteResponse = false;
        throw new TypeError("note response lost after commit");
      }
      if (transfer && loseTransferResponse) {
        loseTransferResponse = false;
        throw new TypeError("transfer response lost after commit");
      }
      if (exchange && loseExchangeResponse) {
        loseExchangeResponse = false;
        throw new TypeError("conversion response lost after commit");
      }
      if (body.hawala) {
        if (body.change) {
          if (changeAttempts.length === 1) throw new TypeError("lost change confirmation");
          return respond({
            accepted,
            duplicates,
            rejected: [],
            hawala: {
              ...body.hawala,
              revision: body.change.expected_revision + 1,
              cancelled: body.change.action === "cancel",
            },
          });
        }
        if (hawalaAttempts.length === 1 || hawalaAttempts.length === 4)
          throw new TypeError("hawala response lost after commit");
        return respond({
          accepted,
          duplicates,
          rejected: [],
          hawala: { ...body.hawala, revision: 1 },
        });
      }
      return respond({ accepted, duplicates, rejected: [] });
    }
    if (path === "/v1/auth/signout") return respond({ signed_out: true });
    throw new Error(`Unexpected request: ${path}`);
  }) as typeof fetch;
  try {
    await auth.signInWithGoogle("fixture-google-token", auth.createWebAuthNonce());
    const initial = structuredClone(ledger);
    const personInput = { name: "Ahmad", phone_e164: "+93701234567" };
    storage.set(
      "kaata_web_pending_v1",
      JSON.stringify({ installID: "expired-browser", accountID: "former-account" }),
    );
    await assert.rejects(client.createWebPerson(initial, personInput), /Cannot reach/);
    assert.equal(client.hasPendingWebWrite(), true);
    assert.equal(ledger.people.length, 1);
    const savedIdentity = storage.get("kaata_web_signing_v1");
    const savedPending = storage.get("kaata_web_pending_v1");
    assert.ok(savedIdentity);
    assert.ok(savedPending);
    const pendingID = ledger.people[0].relationship_id;
    assert.equal(client.pendingWebPersonID(initial, personInput), pendingID);
    assert.equal(client.pendingWebPersonID(initial, { ...personInput, name: "Other" }), null);
    assert.equal(client.pendingWebPersonID(initial, { ...personInput, phone_e164: null }), null);
    assert.equal(
      client.pendingWebPersonID({ ...initial, vault_id: crypto.randomUUID() }, personInput),
      null,
    );
    await assert.rejects(client.retryPendingWebWrite(crypto.randomUUID()), {
      code: "pending_write",
    });
    assert.equal(personPushCount, 1);
    assert.equal(storage.get("kaata_web_pending_v1"), savedPending);
    const batch = JSON.parse(savedPending);
    for (const override of [
      { accountID: crypto.randomUUID() },
      { installID: crypto.randomUUID() },
      { vaultID: crypto.randomUUID() },
      { result: crypto.randomUUID() },
      { events: [{ ...batch.events[0], event_sig_b64: "" }] },
    ]) {
      storage.set("kaata_web_pending_v1", JSON.stringify({ ...batch, ...override }));
      assert.equal(client.pendingWebPersonID(initial, personInput), null);
    }
    storage.set("kaata_web_pending_v1", "{");
    assert.equal(client.pendingWebPersonID(initial, personInput), null);
    storage.set("kaata_web_pending_v1", savedPending);
    // A fresh page has no in-memory signing key or tab storage. It must use
    // the same saved key and retry the exact committed event IDs.
    tabStorage.clear();
    const reopenedModule = "./web-ledger.ts?reopened";
    client = await import(reopenedModule);
    assert.equal(client.hasPendingWebWrite(), true);
    assert.equal(client.pendingWebPersonID(initial, personInput), pendingID);
    assert.equal(storage.get("kaata_web_pending_v1"), savedPending);
    await assert.rejects(client.createWebPerson(initial, { name: "Different" }), /previous save/);
    const relationshipID = await client.createWebPerson(initial, personInput);
    assert.equal(relationshipID, ledger.people[0].relationship_id);
    assert.equal(personPushCount, 2);
    assert.equal(ledger.people.length, 1);
    assert.equal(client.hasPendingWebWrite(), false);
    assert.equal(client.pendingWebPersonID(initial, personInput), null);
    assert.equal(await client.retryPendingWebWrite(pendingID), null);
    assert.equal(personPushCount, 2);

    // A rolling renewal during a save keeps this same credential and key.
    renewDuringRead = true;
    const attachmentTarget = await client.createWebEntry(ledger, ledger.people[0], {
      type: "debt",
      amount: "۱۲٫۵۰",
      currency: "USD",
      note: "دکان",
      occurred_at_ms: Date.now() - 100,
    });
    assert.equal(attachmentTarget, ledger.entries[0].id);
    assert.equal(ledger.entries[0].amount_afn, "12.5");
    assert.equal(ledger.entries[0].currency, "USD");
    assert.equal(storage.get("kaata_web_signing_v1"), savedIdentity);
    assert.equal(tabStorage.size, 0);
    const stale = { ...ledger.entries[0], current_event_id: crypto.randomUUID() };
    await assert.rejects(client.deleteWebEntry(ledger, stale), /Someone changed/);
    const settled = ledger.entries[0];
    settled.read_only = true;
    settled.settled_at = Date.now();
    await assert.rejects(client.deleteWebEntry(ledger, settled), /no longer/);

    // A remotely settled frontier can be ahead of this browser's clock.
    // Business dates remain editable; immutable recording time keeps the
    // backdated new pair in the open chapter instead of stranding a zero.
    const boundary = Date.now() + 60_000;
    ledger.people[0].settled_through = { AFN: boundary };
    const backdatedInput = {
      type: "debt" as const,
      amount: "2660",
      currency: "AFN",
      note: null,
      occurred_at_ms: boundary - 5 * 86_400_000,
    };
    await client.createWebEntry(ledger, ledger.people[0], backdatedInput);
    const backdated = ledger.entries.at(-1)!;
    assert.equal(backdated.created_at, backdatedInput.occurred_at_ms);
    assert.equal(
      backdated.recorded_at_ms,
      boundary + 1,
      "recording advances beyond the settled frontier",
    );
    const payment = { ...backdatedInput, type: "payment" as const, occurred_at_ms: Date.now() };
    await client.createWebEntry(ledger, ledger.people[0], { ...payment, receipt_method: "cash" });
    const posted = ledger.entries.at(-1)!;
    assert.equal(posted.receipt_method, "cash");
    await client.updateWebEntry(ledger, posted, { ...payment, note: "legacy edit" });
    assert.equal(posted.receipt_method, "cash");
    await client.updateWebEntry(ledger, posted, { ...payment, receipt_method: "bank" });
    assert.equal(posted.receipt_method, "bank");
    await client.updateWebEntry(ledger, posted, { ...payment, receipt_method: null });
    assert.equal(posted.receipt_method, null);
    assert.equal(ledger.entries.at(-1)!.recorded_at_ms, boundary + 1);
    assert.equal(
      ledger.entries
        .filter((entry) => entry.currency === "AFN")
        .reduce(
          (total, entry) => total + (entry.type === "debt" ? 1 : -1) * Number(entry.amount_afn),
          0,
        ),
      0,
    );
    await client.updateWebEntry(ledger, backdated, {
      ...backdatedInput,
      note: "Earlier business day",
      occurred_at_ms: boundary - 10 * 86_400_000,
    });
    assert.equal(backdated.created_at, boundary - 10 * 86_400_000);
    assert.equal(
      backdated.recorded_at_ms,
      boundary + 1,
      "date edits never move chapter membership",
    );
    ledger.people[0].settled_through.USD = boundary + 100;
    const beforeCurrencyMove = events.size;
    await assert.rejects(
      client.updateWebEntry(ledger, backdated, { ...backdatedInput, currency: "USD" }),
      {
        code: "entry_read_only",
      },
    );
    assert.equal(
      events.size,
      beforeCurrencyMove,
      "a currency change cannot enter that currency's closed history",
    );
    ledger.people[0].settled_through.AFN = boundary + 1;
    backdated.read_only = true;
    backdated.settled_at = boundary + 1;
    await assert.rejects(
      client.updateWebEntry(ledger, backdated, {
        ...backdatedInput,
        occurred_at_ms: boundary + 1000,
      }),
      { code: "entry_read_only" },
    );

    const linked: WebPerson = {
      ...ledger.people[0],
      read_only: true,
      read_only_reason: "shared_tab",
    };
    ledger.people[0] = linked;
    // Shared financial data stays read-only; private staff instructions do not.
    const noteOriginal = structuredClone(linked);
    await assert.rejects(
      client.updateWebPersonNote(ledger, noteOriginal, "  Call first 💬  "),
      /Cannot reach/,
    );
    assert.equal(linked.note, "Call first 💬");
    assert.equal(client.hasPendingWebWrite(), true);
    // A subsequent batch can have the same result ID as the lost creation.
    assert.equal(client.pendingWebPersonID(initial, personInput), null);
    await assert.rejects(client.retryPendingWebWrite(pendingID), { code: "pending_write" });
    assert.equal(notePushCount, 1);
    await client.updateWebPersonNote(ledger, noteOriginal, "  Call first 💬  ");
    assert.equal(notePushCount, 2);
    assert.equal(client.hasPendingWebWrite(), false);
    await assert.rejects(client.updateWebPersonNote(ledger, noteOriginal, "overwrite"), {
      code: "stale_person_note",
    });
    const sameTextBefore = structuredClone(linked);
    linked.note_hlc = { ...linked.note_hlc!, l: linked.note_hlc!.l + 1 };
    linked.note_event_id = crypto.randomUUID();
    await assert.rejects(client.updateWebPersonNote(ledger, sameTextBefore, "overwrite"), {
      code: "stale_person_note",
    });
    await assert.rejects(
      client.updateWebPersonNote(ledger, structuredClone(linked), "💬".repeat(2001)),
      { code: "invalid_person_note" },
    );
    const beforeNoop = events.size;
    await client.updateWebPersonNote(ledger, structuredClone(linked), "  Call first 💬  ");
    assert.equal(events.size, beforeNoop);
    for (const role of ["clerk", "viewer"] as const) {
      ledger.role = role;
      await assert.rejects(client.updateWebPersonNote(ledger, structuredClone(linked), "blocked"), {
        code: "permission_denied",
      });
    }
    ledger.role = "editor";
    await client.updateWebPersonNote(ledger, structuredClone(linked), "💬".repeat(2000));
    assert.equal(Array.from(linked.note!).length, 2000);
    await client.updateWebPersonNote(ledger, structuredClone(linked), "   ");
    assert.equal(linked.note, null);
    linked.archived_at = Date.now();
    await assert.rejects(client.updateWebPersonNote(ledger, structuredClone(linked), "blocked"), {
      code: "person_read_only",
    });
    linked.archived_at = null;
    linked.read_only_reason = null;
    await assert.rejects(client.updateWebPersonNote(ledger, structuredClone(linked), "blocked"), {
      code: "person_read_only",
    });
    linked.read_only_reason = "shared_tab";
    const history = await client.getWebPersonNoteHistory(ledger, linked, "scoped-cursor");
    assert.deepEqual(history.entries[0], {
      event_id: historyEventID,
      note: null,
      at: 100,
      actor: null,
    });
    const validHistory = structuredClone(history);
    const validRevision = validHistory.entries[0];
    const malformedHistories: [string, unknown][] = [
      ["null page", null],
      ["wrong page shape", { events: [], has_more: false }],
      ["unbounded page", { ...validHistory, entries: Array(51).fill(validRevision) }],
      ["null revision", { ...validHistory, entries: [null] }],
      [
        "invalid event UUID",
        { ...validHistory, entries: [{ ...validRevision, event_id: "not-an-event" }] },
      ],
      ["missing event UUID", { ...validHistory, entries: [{ ...validRevision, event_id: null }] }],
      ["non-text note", { ...validHistory, entries: [{ ...validRevision, note: {} }] }],
      ["missing note", { ...validHistory, entries: [{ ...validRevision, note: undefined }] }],
      [
        "oversized Unicode note",
        { ...validHistory, entries: [{ ...validRevision, note: "💬".repeat(2001) }] },
      ],
      ["negative time", { ...validHistory, entries: [{ ...validRevision, at: -1 }] }],
      ["fractional time", { ...validHistory, entries: [{ ...validRevision, at: 1.5 }] }],
      ["text time", { ...validHistory, entries: [{ ...validRevision, at: "100" }] }],
      [
        "safe integer outside Date range",
        { ...validHistory, entries: [{ ...validRevision, at: 8_640_000_000_000_001 }] },
      ],
      [
        "unsafe integer",
        { ...validHistory, entries: [{ ...validRevision, at: Number.MAX_SAFE_INTEGER + 1 }] },
      ],
      ["nonfinite time", { ...validHistory, entries: [{ ...validRevision, at: Infinity }] }],
      [
        "claimed author",
        { ...validHistory, entries: [{ ...validRevision, actor: { account_id: accountID } }] },
      ],
      [
        "missing author state",
        { ...validHistory, entries: [{ ...validRevision, actor: undefined }] },
      ],
      ["invalid page flag", { ...validHistory, has_more: 1 }],
      ["missing cursor", { ...validHistory, next_cursor: undefined }],
      ["wrong cursor type", { ...validHistory, next_cursor: 1 }],
      ["oversized cursor", { ...validHistory, next_cursor: "a".repeat(1025) }],
      ["more without cursor", { ...validHistory, has_more: true }],
      ["more with empty cursor", { ...validHistory, has_more: true, next_cursor: "" }],
      [
        "cursor does not advance",
        { ...validHistory, has_more: true, next_cursor: "scoped-cursor" },
      ],
      ["empty page with more", { entries: [], has_more: true, next_cursor: "later" }],
    ];
    for (const [label, response] of malformedHistories) {
      historyResponse = response;
      await assert.rejects(
        client.getWebPersonNoteHistory(ledger, linked, "scoped-cursor"),
        { code: "notes_history_unavailable" },
        label,
      );
    }
    historyResponse = {
      entries: Array.from({ length: 50 }, (_, index) => ({
        event_id: crypto.randomUUID(),
        note: "💬".repeat(2000),
        at: index === 0 ? 0 : 8_640_000_000_000_000,
        actor: null,
      })),
      next_cursor: "a".repeat(1024),
      has_more: true,
    };
    const boundedHistory = await client.getWebPersonNoteHistory(ledger, linked, "scoped-cursor");
    assert.equal(boundedHistory.entries.length, 50);
    for (const row of boundedHistory.entries)
      assert.doesNotThrow(() => new Date(row.at).toISOString());
    historyResponse = { entries: [], next_cursor: null, has_more: false };
    assert.deepEqual(
      await client.getWebPersonNoteHistory(ledger, linked, "scoped-cursor"),
      historyResponse,
    );
    historyResponse = validHistory;
    await assert.rejects(
      client.getWebPersonNoteHistory(ledger, { ...linked, relationship_id: crypto.randomUUID() }),
      { code: "person_missing" },
    );

    const currencyChange = {
      default_entry_currency: "EUR",
      enabled_currencies: ["EUR", "USD", "AFN"],
    };
    await assert.rejects(client.updateWebCurrencies(ledger, currencyChange), {
      code: "permission_denied",
    });
    const billChange: WebBillSettings = {
      linksEnabled: true,
      language: "ask",
      messages: { en: "Hello {name}!", fa: "سلام از {kaata}", ps: "مننه" },
    };
    await assert.rejects(client.updateWebBillSettings(ledger, billChange), {
      code: "permission_denied",
    });
    await assert.rejects(
      client.updateWebBillSettings(
        { ...ledger, role: "owner", can_manage_bill_settings: true },
        billChange,
      ),
      { code: "permission_denied" },
    );
    ledger.role = "manager";
    await assert.rejects(client.updateWebBillSettings(ledger, billChange), {
      code: "permission_denied",
    });
    ledger.can_manage_bill_settings = true;
    const originalBills = structuredClone(ledger);
    const beforeBills = events.size;
    await client.updateWebBillSettings(originalBills, billChange);
    assert.deepEqual(webBillSettings(ledger), billChange);
    assert.equal(events.size, beforeBills + 5);
    await client.updateWebBillSettings(ledger, billChange);
    assert.equal(events.size, beforeBills + 5, "unchanged bill settings produce no events");
    await assert.rejects(client.updateWebBillSettings(originalBills, billChange), {
      code: "stale_bills",
    });
    for (const en of ["🙂".repeat(1001), "bad\u0000text", "\uD800"]) {
      await assert.rejects(
        client.updateWebBillSettings(ledger, {
          ...billChange,
          messages: { ...billChange.messages, en },
        }),
        { code: "invalid_bill_settings" },
      );
    }
    await client.updateWebBillSettings(ledger, {
      ...billChange,
      linksEnabled: false,
      messages: { ...billChange.messages, en: defaultBillTemplate("en") },
    });
    assert.equal(events.size, beforeBills + 7);
    assert.equal(ledger.bill_links_enabled, false);
    assert.deepEqual(ledger.bill_messages, { fa: "سلام از {kaata}", ps: "مننه" });
    const currentBills = webBillSettings(ledger);
    await client.updateWebBillSettings(ledger, {
      ...currentBills,
      messages: { ...currentBills.messages, ps: "" },
    });
    assert.deepEqual(ledger.bill_messages, { fa: "سلام از {kaata}" });
    // A customer can override a Kaata that asks every time, including when
    // their shared financial data is read-only. Older servers must opt in.
    const saved = webBillSettings(ledger);
    const customer = ledger.people[0];
    const preference = {
      userID: customer.user_id,
      relationshipID: customer.relationship_id,
      language: "ps",
      previous: "default",
    } as const;
    const update = { ...saved, customerChanges: [preference] };
    await assert.rejects(client.updateWebBillSettings(ledger, update), {
      code: "permission_denied",
    });
    ledger.can_manage_customer_bill_languages = true;
    const beforeLanguage = structuredClone(ledger);
    const beforeCount = events.size;
    await client.updateWebBillSettings(beforeLanguage, update);
    assert.equal(events.size, beforeCount + 1);
    assert.equal(webBillSettings(ledger, customer).language, "ps");
    assert.deepEqual(webBillSettings(ledger), saved);
    await assert.rejects(client.updateWebBillSettings(beforeLanguage, update), {
      code: "stale_bills",
    });
    await assert.rejects(
      client.updateWebBillSettings(ledger, {
        ...saved,
        customerChanges: [{ ...preference, userID: "another" }],
      }),
      { code: "stale_bills" },
    );
    await assert.rejects(
      client.updateWebBillSettings(ledger, {
        ...saved,
        customerChanges: [{ ...preference, language: "auto" as "ps" }],
      }),
      { code: "invalid_bill_settings" },
    );
    await client.updateWebBillSettings(ledger, {
      ...saved,
      customerChanges: [{ ...preference, previous: "ps", language: "default" }],
    });
    assert.equal(events.size, beforeCount + 2);
    assert.equal(customer.bill_language, undefined);
    assert.equal(webBillSettings(ledger, customer).language, "ask");
    delete ledger.can_manage_customer_bill_languages;
    delete ledger.can_manage_bill_settings;
    const originalCurrencies = structuredClone(ledger);
    await client.updateWebCurrencies(originalCurrencies, currencyChange);
    assert.equal(ledger.default_entry_currency, "EUR");
    assert.deepEqual(ledger.enabled_currencies, currencyChange.enabled_currencies);
    assert.equal(ledger.legacy_currency, "AFN");
    assert.equal(ledger.currency, "AFN");
    assert.equal(ledger.entries[0].currency, "USD");
    await assert.rejects(
      client.updateWebCurrencies(originalCurrencies, {
        default_entry_currency: "AFN",
        enabled_currencies: ["AFN"],
      }),
      { code: "stale_currencies" },
    );
    for (const input of [
      { default_entry_currency: "AFN", enabled_currencies: [] },
      { default_entry_currency: "AFN", enabled_currencies: ["USD"] },
      { default_entry_currency: "AFN", enabled_currencies: ["AFN", "AFN"] },
      { default_entry_currency: "afn", enabled_currencies: ["afn"] },
      { default_entry_currency: "AFN", enabled_currencies: ["AFN", "US"] },
      {
        default_entry_currency: "AAA",
        enabled_currencies: Array.from(
          { length: 65 },
          (_, i) =>
            `A${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`,
        ),
      },
    ])
      await assert.rejects(client.updateWebCurrencies(ledger, input), {
        code: "invalid_currencies",
      });
    ledger.archived_at_ms = Date.now();
    await assert.rejects(client.updateWebCurrencies(ledger, currencyChange), {
      code: "permission_denied",
    });
    await assert.rejects(client.updateWebPersonNote(ledger, linked, "blocked"), {
      code: "permission_denied",
    });
    ledger.archived_at_ms = null;
    await assert.rejects(
      client.createWebEntry(ledger, linked, {
        type: "payment",
        amount: "2",
        currency: "AFN",
        note: null,
        occurred_at_ms: Date.now(),
      }),
      { code: "person_read_only" },
    );

    // A closed shared period can release this contact for ordinary private
    // entries. The fresh server flag controls writes, and earlier absorbed
    // history remains frozen even while later private entries are editable.
    const sharedPeriod = {
      id: crypto.randomUUID(),
      group_id: null,
      role: "a" as const,
      currency: "AFN",
      history_order: "1",
      linked_at_ms: Date.now() - 1000,
      closed_at_ms: null as number | null,
      recording_mode: "review" as const,
      rev: 1,
      unjoined_invitation: false,
    };
    linked.shared = {
      tabs: [sharedPeriod],
      balances: [{ currency: "AFN", recorded: "0", confirmed: "0", pending: "0", private: "0" }],
      pending_for_you: 0,
      private_writable: false,
    };
    const privateInput = {
      type: "payment" as const,
      amount: "2",
      currency: "AFN",
      note: "After shared closure",
      occurred_at_ms: Date.now() - 100,
    };
    const beforeActiveSharedWrite = events.size;
    await assert.rejects(client.archiveWebPerson(ledger, linked), { code: "person_shared_active" });
    await assert.rejects(client.createWebEntry(ledger, linked, privateInput), {
      code: "person_read_only",
    });
    assert.equal(
      events.size,
      beforeActiveSharedWrite,
      "an active shared account emits no private tally",
    );

    const frozen = {
      ...ledger.entries[0],
      id: crypto.randomUUID(),
      read_only: true,
      settled_at: null,
    };
    ledger.shared_private_entries = [frozen];
    sharedPeriod.closed_at_ms = Date.now();
    linked.shared.private_writable = true;
    await client.createWebEntry(ledger, linked, privateInput);
    assert.equal(ledger.shared_private_entries.length, 2);
    const privateEntry = ledger.shared_private_entries.at(-1)!;
    assert.equal(privateEntry.note, privateInput.note);
    assert.equal(privateEntry.amount_afn, "2");
    assert.equal(
      ledger.entries.some((row) => row.id === privateEntry.id),
      false,
      "linked contact entries are returned only in shared_private_entries",
    );
    const recordedAt = privateEntry.recorded_at_ms;
    await client.updateWebEntry(ledger, structuredClone(privateEntry), {
      ...privateInput,
      amount: "3.25",
      note: "Updated private tally",
    });
    assert.equal(
      privateEntry.amount_afn,
      "3.25",
      "entry lookup includes writable shared private history",
    );
    assert.equal(privateEntry.note, "Updated private tally");
    assert.equal(privateEntry.recorded_at_ms, recordedAt);

    const beforeFrozenWrites = events.size;
    await assert.rejects(client.updateWebEntry(ledger, frozen, privateInput), {
      code: "entry_read_only",
    });
    await assert.rejects(client.deleteWebEntry(ledger, frozen), {
      code: "entry_read_only",
    });
    assert.equal(
      events.size,
      beforeFrozenWrites,
      "the release flag never unlocks absorbed history",
    );
    await client.deleteWebEntry(ledger, structuredClone(privateEntry));
    assert.equal(privateEntry.is_deleted, true);

    const previouslyReleased = structuredClone(ledger);
    linked.shared.private_writable = false;
    const beforeRevokedRelease = events.size;
    await assert.rejects(
      client.createWebEntry(previouslyReleased, previouslyReleased.people[0], {
        ...privateInput,
        amount: "4",
      }),
      { code: "person_read_only" },
    );
    assert.equal(
      events.size,
      beforeRevokedRelease,
      "a stale release flag cannot bypass the fresh ledger read",
    );
    losePersonResponse = true;
    const lifecycleInput = { name: "Lifecycle test" };
    await assert.rejects(client.createWebPerson(ledger, lifecycleInput), /Cannot reach/);
    const lifecycleID = client.pendingWebPersonID(ledger, lifecycleInput);
    assert.ok(lifecycleID);
    assert.equal(await client.retryPendingWebWrite(lifecycleID), vaultID);
    assert.equal(client.hasPendingWebWrite(), false);
    assert.equal(ledger.people.filter((p) => p.name === lifecycleInput.name).length, 1);
    const lifecycle = ledger.people.find((item) => item.relationship_id === lifecycleID)!;
    const lifecycleEntry = {
      amount: "7.13",
      currency: "AFN",
      note: null,
      occurred_at_ms: Date.now() - 5000,
    };
    await client.createWebEntry(ledger, lifecycle, { ...lifecycleEntry, type: "debt" });
    await assert.rejects(client.settleWebPerson(ledger, lifecycle, "AFN"), {
      code: "settlement_not_zero",
    });
    await client.createWebEntry(ledger, lifecycle, { ...lifecycleEntry, type: "payment" });
    assert.deepEqual(client.privateWebSettlementCurrencies(ledger, lifecycle), ["AFN"]);

    // Somebody added from a profile gets the ids that the phone would give them,
    // so a second time, or a second device, finds the same customer.
    const profileAccount = "7b0cbd1e-0f0a-4c39-9b0c-3f1c5f0b2a11";
    const profileName = "From a profile";
    const discovered = (kind: string) =>
      uuidv5(KAATA_UUID_NAMESPACE, `discovered-${kind}:${vaultID}:${profileAccount}`);
    assert.equal(client.discoveredWebPerson(ledger, profileAccount), undefined);
    for (let times = 0; times < 2; times++)
      assert.equal(
        await client.addDiscoveredWebPerson(ledger, profileAccount, profileName),
        discovered("relationship"),
      );
    const fromProfile = client.discoveredWebPerson(ledger, profileAccount)!;
    assert.equal(fromProfile.user_id, discovered("person"));
    assert.equal(ledger.people.filter((p) => p.name === profileName).length, 1);
    fromProfile.archived_at = Date.now();
    await assert.rejects(client.addDiscoveredWebPerson(ledger, profileAccount, profileName), {
      code: "contact_archived",
    });
    ledger.people.splice(ledger.people.indexOf(fromProfile), 1);

    // An invitation moves this person's private history into the separate
    // ledger list. The same history stays there when the invitation is cancelled.
    const unusedID = await client.createWebPerson(ledger, { name: "Unused invitation" });
    const unused = ledger.people.find((item) => item.relationship_id === unusedID)!;
    await client.createWebEntry(ledger, unused, { ...lifecycleEntry, type: "debt" });
    const beforeInvite = ledger.entries.find((row) => row.relationship_id === unusedID)!;
    assert.equal(beforeInvite.amount_afn, "7.13");
    ledger.entries = ledger.entries.filter((row) => row.relationship_id !== unusedID);
    ledger.shared_private_entries.push(beforeInvite);
    unused.read_only = true;
    unused.read_only_reason = "shared_tab";
    unused.shared = {
      tabs: [{ ...sharedPeriod, id: crypto.randomUUID(), unjoined_invitation: true }],
      balances: [
        { currency: "AFN", recorded: "7.13", confirmed: "0", pending: "0", private: "7.13" },
      ],
      pending_for_you: 0,
      private_writable: true,
      unused_invitations_only: true,
    };
    await assert.rejects(client.settleWebPerson(ledger, unused, "AFN"), {
      code: "settlement_not_zero",
    });
    await client.createWebEntry(ledger, unused, { ...lifecycleEntry, type: "payment" });
    unused.shared.balances[0].recorded = unused.shared.balances[0].private = "0";
    const afterInvite = ledger.shared_private_entries.at(-1)!;
    assert.equal(afterInvite.relationship_id, unusedID);
    assert.deepEqual(client.privateWebSettlementCurrencies(ledger, unused), ["AFN"]);
    const staleRelease = structuredClone(ledger);
    const stalePerson = staleRelease.people.find((item) => item.relationship_id === unusedID)!;
    unused.shared.unused_invitations_only = false;
    assert.deepEqual(client.privateWebSettlementCurrencies(ledger, unused), []);
    await assert.rejects(client.settleWebPerson(staleRelease, stalePerson, "AFN"), {
      code: "shared_tally_required",
    });
    unused.shared.unused_invitations_only = true;
    unused.shared.private_writable = false;
    assert.deepEqual(client.privateWebSettlementCurrencies(ledger, unused), []);
    await assert.rejects(client.settleWebPerson(staleRelease, stalePerson, "AFN"), {
      code: "person_read_only",
    });
    unused.shared.private_writable = true;
    await client.settleWebPerson(ledger, unused, "AFN");
    const through = Math.max(beforeInvite.recorded_at_ms!, afterInvite.recorded_at_ms!);
    assert.equal(unused.settled_through?.AFN, through);
    assert.equal(beforeInvite.settled_at, through);
    assert.equal(afterInvite.settled_at, through);
    assert.deepEqual(client.privateWebSettlementCurrencies(ledger, unused), []);
    assert.deepEqual(client.privateWebSettlementCurrencies(ledger, lifecycle), ["AFN"]);
    const latestRecord = Math.max(
      ...ledger.entries
        .filter((row) => row.relationship_id === lifecycleID)
        .map((row) => row.recorded_at_ms!),
    );
    await client.settleWebPerson(ledger, lifecycle, "AFN");
    assert.equal(lifecycle.settled_through?.AFN, latestRecord);
    assert.deepEqual(client.privateWebSettlementCurrencies(ledger, lifecycle), []);
    await assert.rejects(client.settleWebPerson(ledger, lifecycle, "AFN"), {
      code: "settlement_empty",
    });
    await client.archiveWebPerson(ledger, lifecycle);
    assert.ok(lifecycle.archived_at);
    await client.restoreWebPerson(ledger, lifecycle);
    assert.equal(lifecycle.archived_at, null);
    // A selection is one signed request. The fake server checks that every
    // customer in it counts on from the one before.
    const pickedIDs = [
      await client.createWebPerson(ledger, { name: "First of two", phone_e164: "+93700000071" }),
      await client.createWebPerson(ledger, { name: "Second of two", phone_e164: "+93700000072" }),
    ];
    const picked = ledger.people.filter((row) => pickedIDs.includes(row.relationship_id));
    // Nothing was recorded with them, so one tap removes them and one tap
    // brings them back. A number that somebody else has by now stays theirs.
    assert.ok(picked.every(client.emptyWebPeople(ledger)));
    assert.ok(!client.emptyWebPeople(ledger)(lifecycle));
    assert.ok(!client.emptyWebPeople(ledger)({ ...picked[0], note: "Pays on Friday" }));
    assert.ok(!client.emptyWebPeople(ledger)({ ...picked[0], read_only_reason: "shared_tab" }));
    // A locally queued archive has to remember the same number as a downloaded one.
    const queued = {
      target: picked[0].user_id, relationship: picked[0].relationship_id,
      payload: {}, hlc: { pms: 1000, l: 1, did: "browser" },
    };
    const offline = applyLedgerChanges(ledger, [{ ...queued, type: "person_archived", event_id: "a" }]);
    const queuedPerson = (book: WebLedger) =>
      book.people.find((row) => row.relationship_id === picked[0].relationship_id)!;
    assert.equal(queuedPerson(offline).phone_e164, null);
    assert.equal(queuedPerson(offline).released_phone_e164, "+93700000071");
    const returned = applyLedgerChanges(offline, [{ ...queued, type: "person_unarchived", event_id: "b" }]);
    assert.equal(queuedPerson(returned).released_phone_e164, undefined);
    assert.equal(picked[0].phone_e164, "+93700000071");
    const before = structuredClone(picked);
    await client.archiveWebPeople(ledger, picked);
    assert.ok(picked.every((row) => row.archived_at && row.phone_e164 === null));
    const heir = await client.createWebPerson(ledger, { name: "New", phone_e164: "+93700000072" });
    await client.undoWebArchive(ledger, before);
    assert.deepEqual(
      picked.map((row) => [row.archived_at, row.phone_e164]),
      [
        [null, "+93700000071"],
        [null, null],
      ],
    );
    await client.archiveWebPerson(ledger, picked[0]);
    assert.deepEqual(await client.restoreWebPerson(ledger, picked[0]), { phoneTaken: false });
    assert.equal(picked[0].phone_e164, "+93700000071");
    await client.archiveWebPerson(ledger, picked[0]);
    const other = await client.createWebPerson(ledger, { name: "Other", phone_e164: "+93700000071" });
    assert.deepEqual(await client.restoreWebPerson(ledger, picked[0]), { phoneTaken: true });
    assert.equal(picked[0].archived_at, null);
    assert.equal(picked[0].phone_e164, null);
    assert.equal(ledger.people.find((row) => row.relationship_id === other)?.phone_e164, "+93700000071");
    await client.archiveWebPerson(
      ledger,
      ledger.people.find((row) => row.relationship_id === heir)!,
    );
    for (const type of ["debt", "payment"] as const)
      await client.createWebEntry(ledger, picked[0], { ...lifecycleEntry, type });
    const tallies = ledger.entries.filter((row) => row.relationship_id === pickedIDs[0]);
    assert.equal(tallies.length, 2);
    await assert.rejects(
      client.deleteWebEntries(ledger, [tallies[0], { ...tallies[1], current_event_id: "older" }]),
      /Someone changed/,
    );
    assert.ok(tallies.every((row) => !row.is_deleted));
    await client.deleteWebEntries(ledger, tallies);
    assert.ok(tallies.every((row) => row.is_deleted));
    const beforeRemoval = ledger.server_seq;
    await client.archiveWebPeople(ledger, picked);
    assert.ok(picked.every((row) => row.archived_at));
    assert.equal(ledger.server_seq, beforeRemoval + 2);
    assert.equal(
      ledger.entries.filter(
        (row) => row.relationship_id === lifecycleID && row.settled_at === latestRecord,
      ).length,
      2,
    );
    // Both signatures and the atomic endpoint survive a lost response. The
    // same retry must never add a second pair or degrade to ordinary pushes.
    const recipientID = await client.createWebPerson(ledger, { name: "Recipient" });
    const reviewed = reviewWebTransfer(ledger, {
      fromId: lifecycleID,
      toId: recipientID,
      fromAmount: 685.15,
      toAmount: 10,
      fromCurrency: "AFN",
      toCurrency: "USD",
      occurredAtMs: lifecycleEntry.occurred_at_ms,
      locale: "fa",
      note: "کابل",
    });
    const priorEntries = ledger.entries.length;
    await assert.rejects(client.createWebTransfer(ledger, reviewed), /Cannot reach/);
    assert.equal(client.hasPendingWebWrite(), true);
    assert.equal(await client.retryPendingWebWrite(), vaultID);
    assert.equal(client.hasPendingWebWrite(), false);
    assert.equal(transferAttempts.length, 2);
    assert.equal(transferAttempts[0], transferAttempts[1]);
    assert.equal(ledger.entries.length, priorEntries + 2);
    const [sent, received] = ledger.entries.slice(priorEntries);
    assert.equal(sent.transfer_side, "from");
    assert.equal(sent.relationship_id, lifecycleID);
    assert.equal(sent.amount_afn, "685.15");
    assert.equal(sent.type, "debt");
    assert.equal(sent.currency, "AFN");
    assert.equal(received.transfer_side, "to");
    assert.equal(received.receipt_method, undefined);
    assert.equal(received.relationship_id, recipientID);
    assert.equal(received.amount_afn, "10");
    assert.equal(received.type, "payment");
    assert.equal(received.currency, "USD");
    assert.equal(sent.created_at, lifecycleEntry.occurred_at_ms);
    assert.equal(sent.created_at, received.created_at);
    assert.equal(sent.recorded_at_ms, received.recorded_at_ms);
    assert.ok(sent.recorded_at_ms! > latestRecord);
    assert.ok(sent.transfer_id && sent.transfer_id === received.transfer_id);
    assert.ok(sent.note && received.note);
    assert.ok(sent.note.includes("کابل") && received.note.includes("کابل"));
    const ref = sent.note.match(/#[A-F0-9]{12}/)?.[0];
    assert.ok(ref && received.note.includes(ref));
    assert.doesNotMatch(sent.note + received.note, /Recipient|Lifecycle/);
    await assert.rejects(client.deleteWebEntry(ledger, sent), { code: "entry_read_only" });
    await assert.rejects(
      client.updateWebEntry(ledger, received, { ...lifecycleEntry, type: "debt" }),
      { code: "entry_read_only" },
    );
    await assert.rejects(client.createWebTransfer(ledger, reviewed), { code: "stale_transfer" });
    assert.equal(transferAttempts.length, 2);
    rejectTransfer = "transfer_customer_pending";
    await assert.rejects(
      client.createWebTransfer(ledger, reviewWebTransfer(ledger, reviewed.draft)),
      { code: "pending_write" },
    );
    assert.equal(client.hasPendingWebWrite(), true);
    rejectTransfer = "credit_limit_exceeded";
    await assert.rejects(client.retryPendingWebWrite(), { code: "credit_limit_exceeded" });
    assert.equal(transferAttempts[2], transferAttempts[3]);
    assert.equal(client.hasPendingWebWrite(), false);
    assert.equal(ledger.entries.length, priorEntries + 2);

    rejectTransfer = "";
    const exchangeID = await client.createWebPerson(ledger, { name: "Currency Conversion" });
    const exchangePerson = ledger.people.find((person) => person.relationship_id === exchangeID)!;
    const originalID = await client.createWebEntry(ledger, exchangePerson, {
      ...lifecycleEntry,
      type: "debt",
      amount: "250",
      currency: "USD",
      note: "Original invoice",
    });
    const beforeConversion = ledger.entries.length;
    const originalEntry = { ...ledger.entries.find((row) => row.id === originalID) };
    const conversion = reviewWebBalanceExchange(ledger, {
      fromId: exchangeID,
      fromCurrency: "USD",
      toCurrency: "AFN",
      fromAmount: 200,
      toAmount: 6500,
      occurredAtMs: lifecycleEntry.occurred_at_ms,
      locale: "en",
      note: "",
    });
    await assert.rejects(client.createWebTransfer(ledger, conversion), /Cannot reach/);
    assert.equal(client.hasPendingWebWrite(), true);
    assert.equal(await client.retryPendingWebWrite(), vaultID);
    assert.equal(client.hasPendingWebWrite(), false);
    assert.equal(exchangeAttempts.length, 2);
    assert.equal(exchangeAttempts[0], exchangeAttempts[1]);
    assert.equal(ledger.entries.length, beforeConversion + 2);
    assert.deepEqual(
      ledger.entries.find((row) => row.id === originalID),
      originalEntry,
    );
    for (const leg of ledger.entries.slice(beforeConversion))
      await assert.rejects(client.deleteWebEntry(ledger, leg), { code: "entry_read_only" });
    await assert.rejects(client.createWebTransfer(ledger, conversion), {
      code: "invalid_balance_exchange",
    });
    assert.equal(exchangeAttempts.length, 2);

    // Cash-only writes are real mutations even without an entry to sign.
    const beforeHawala = ledger.entries.length;
    const cash = {
      id: crypto.randomUUID(),
      number: "2107",
      direction: "received" as const,
      origin: "",
      destination: "خوست",
      district: "",
      amount_minor: 2803000,
      currency: "AFN",
      occurred_at_ms: Date.now(),
      sender: { name: "سیلاب", father_name: "عبدالرحیم", phone: "" },
      recipient: { name: "قمرالله", father_name: "حبیب", phone: "" },
    };
    await assert.rejects(client.createWebHawala(ledger, cash), /Cannot reach/);
    assert.equal(await client.retryPendingWebWrite(), vaultID);
    assert.equal(hawalaAttempts[0], hawalaAttempts[1]);
    assert.deepEqual(JSON.parse(hawalaAttempts[1]).hawala, cash);
    assert.equal(ledger.entries.length, beforeHawala);
    const mixed = {
      ...cash,
      id: crypto.randomUUID(),
      number: "2108",
      sender: { ...cash.sender, name: lifecycle.name, relationship_id: lifecycleID },
    };
    assert.equal(await client.createWebHawala(ledger, mixed), mixed.id);
    const debit = ledger.entries.at(-1)!;
    assert.equal(debit.hawala_id, mixed.id);
    assert.doesNotMatch(
      JSON.stringify(JSON.parse(hawalaAttempts[2]).events),
      /father_name|عبدالرحیم|حبیب/,
    );
    assert.equal(debit.transfer_id, undefined);
    assert.equal(debit.type, "debt");
    await assert.rejects(client.deleteWebEntry(ledger, debit), { code: "entry_read_only" });
    const pair = {
      ...mixed,
      id: crypto.randomUUID(),
      number: "2109",
      recipient: { name: "Recipient", phone: "", relationship_id: recipientID },
    };
    await assert.rejects(client.createWebHawala(ledger, pair), /Cannot reach/);
    await client.retryPendingWebWrite();
    assert.equal(hawalaAttempts[3], hawalaAttempts[4]);
    assert.equal(ledger.entries.length, beforeHawala + 3);
    assert.equal(ledger.entries.at(-1)?.type, "payment");
    assert.equal(ledger.entries.at(-1)?.transfer_id, pair.id);
    await assert.rejects(client.createWebHawala(ledger, { ...cash, number: "taken" }), {
      code: "hawala_number_taken",
    });
    assert.equal(client.hasPendingWebWrite(), false);

    // Amendments need a second permission and replay the exact previous
    // revision, reason, signed adjustments and change ID after a lost reply.
    const previous = { ...pair, revision: 1 };
    const correction = {
      id: crypto.randomUUID(),
      action: "edit" as const,
      expected_revision: 1,
      reason: "amount correction",
    };
    const revised = { ...pair, amount_minor: pair.amount_minor - 120 };
    ledger.permissions = ["entry.create"];
    await assert.rejects(client.changeWebHawala(ledger, previous, revised, correction), {
      code: "permission_denied",
    });
    delete ledger.permissions;
    const staleBook = structuredClone(ledger);
    staleBook.entries.pop();
    await assert.rejects(client.changeWebHawala(staleBook, previous, revised, correction), {
      code: "stale_hawala",
    });
    assert.equal(changeAttempts.length, 0);
    await assert.rejects(
      client.changeWebHawala(ledger, previous, revised, correction),
      /Cannot reach/,
    );
    assert.equal(client.hasPendingWebWrite(), true);
    await client.retryPendingWebWrite();
    assert.equal(changeAttempts[0], changeAttempts[1]);
    const edit = JSON.parse(changeAttempts[0]);
    assert.deepEqual(edit.change, correction);
    assert.deepEqual(edit.hawala, revised);
    assert.doesNotMatch(JSON.stringify(edit.events), /father_name|amount correction|transfer_id/);
    assert.equal(ledger.entries.length, beforeHawala + 5);
    assert.deepEqual(
      ledger.entries.slice(-2).map((e) => [e.type, e.amount_afn, e.hawala_id]),
      [
        ["payment", "1.2", pair.id],
        ["debt", "1.2", pair.id],
      ],
    );
    const corrected = { ...revised, revision: 2 };
    const details = { ...revised, district: "متون" };
    const description = {
      ...correction,
      id: crypto.randomUUID(),
      expected_revision: 2,
      reason: "district correction",
    };
    await client.changeWebHawala(ledger, corrected, details, description);
    assert.deepEqual(JSON.parse(changeAttempts.at(-1)!).events, []);
    const cancellation = {
      ...correction,
      id: crypto.randomUUID(),
      action: "cancel" as const,
      expected_revision: 3,
      reason: "duplicate",
    };
    const finalHead = { ...details, revision: 3 };
    for (const [reason, code] of [
      ["stale", "hawala_conflict"],
      ["upgrade", "hawala_upgrade_required"],
    ]) {
      await assert.rejects(
        client.changeWebHawala(ledger, finalHead, details, {
          ...cancellation,
          id: crypto.randomUUID(),
          reason,
        }),
        { code },
      );
      assert.equal(client.hasPendingWebWrite(), false);
    }
    const cancelled = { ...details, revision: 4, cancelled: true };
    let confirmation;
    await client.changeWebHawala(ledger, finalHead, details, cancellation, (record) => {
      confirmation = record;
    });
    assert.deepEqual(confirmation, cancelled);
    assert.deepEqual(JSON.parse(changeAttempts.at(-1)!).hawala, details);
    assert.equal(ledger.entries.length, beforeHawala + 7);
    const metadata = { actor: "Owner", recorded_at_ms: Date.now() };
    hawalaHistory = [
      { ...previous, ...metadata, action: "create", reason: "" },
      { ...corrected, ...metadata, action: "edit", reason: correction.reason },
      { ...finalHead, ...metadata, action: "edit", reason: description.reason },
      { ...cancelled, ...metadata, action: "cancel", reason: cancellation.reason },
    ];
    const historySignal = new AbortController().signal;
    assert.deepEqual(
      await client.readWebHawalaHistory(vaultID, pair.id, historySignal),
      hawalaHistory,
    );
    await assert.rejects(client.readWebHawalaHistory(vaultID, cash.id, historySignal));
    hawalaHistory.reverse();
    await assert.rejects(client.readWebHawalaHistory(vaultID, pair.id, historySignal));

    // Cash can identify a saved customer without a statement entry. Later
    // changes sign only the sides moving into or out of the ledger.
    const savedCash = {
      ...pair,
      id: crypto.randomUUID(),
      number: "2110",
      sender: { ...pair.sender, settlement: "cash" as const },
      recipient: { ...pair.recipient, settlement: "cash" as const },
    };
    const count = ledger.entries.length;
    await client.createWebHawala(ledger, savedCash);
    assert.equal(ledger.entries.length, count);
    assert.deepEqual(JSON.parse(hawalaAttempts.at(-1)!).events, []);
    const onCredit = {
      ...savedCash,
      commission_minor: 10025,
      commission_payer: "sender" as const,
      sender: { ...savedCash.sender, settlement: "ledger" as const },
    };
    await client.changeWebHawala(ledger, { ...savedCash, revision: 1 }, onCredit, {
      ...correction,
      id: crypto.randomUUID(),
      reason: "Sender on credit",
    });
    assert.equal(ledger.entries.length, count + 1);
    const signed = JSON.parse(changeAttempts.at(-1)!).events;
    assert.equal(signed[0].payload.type, "debt");
    assert.equal(signed[0].payload.amount_afn, 28130.25);
    assert.equal(JSON.parse(changeAttempts.at(-1)!).hawala.commission_minor, 10025);
    assert.equal(signed[0].relationship_id, lifecycleID);
    assert.equal(signed[0].payload.bill_balance, true);
    assert.doesNotMatch(JSON.stringify(signed), /settlement|father_name|commission/);
    hawalaHistory = [
      { ...onCredit, revision: 2, ...metadata, action: "edit", reason: "Sender on credit" },
    ];
    const journal = await client.readWebHawalas(vaultID, 1, historySignal);
    const [current] = journal.rows;
    assert.deepEqual(current, { ...onCredit, revision: 2 });
    // A server without the rule leaves the usual numbers and no settings.
    assert.equal(journal.numbering, null);
    assert.equal(journal.managesNumbers, false);

    // The rule is saved whole and comes back with the journal. One made from
    // an older rule is refused, and an answer with the old one is not a save.
    const yearly = { ...usualHawalaNumbering, restart: "year" as const, sent: "KBL-" };
    const saveRule = (rule: HawalaNumbering) =>
      client.saveWebHawalaNumbering(vaultID, rule, historySignal);
    const savedRule = await saveRule(yearly);
    assert.deepEqual(savedRule, { ...yearly, revision: 1 });
    const numbered = await client.readWebHawalas(vaultID, 1, historySignal);
    assert.deepEqual(numbered.numbering, savedRule);
    assert.equal(numbered.managesNumbers, true);
    await assert.rejects(saveRule(yearly), { code: "hawala_numbering_conflict", status: 409 });
    await assert.rejects(saveRule({ ...savedRule, sent: "lost" }), { code: "invalid_response" });
    // A rule only a newer version knows still opens the journal.
    numbering = { ...savedRule, count: "currency" };
    const unknown = await client.readWebHawalas(vaultID, 1, historySignal);
    assert.equal(unknown.rows.length, 1);
    assert.equal(unknown.numbering, null);
    assert.equal(unknown.managesNumbers, false);
    numbering = undefined;
    await client.changeWebHawala(ledger, current, onCredit, {
      ...cancellation,
      id: crypto.randomUUID(),
      expected_revision: 2,
    });
    assert.equal(ledger.entries.length, count + 2);
    assert.equal(ledger.entries.at(-1)?.type, "payment");
    assert.equal(ledger.entries.at(-1)?.amount_afn, "28130.25");
    assert.equal(ledger.entries.at(-1)?.relationship_id, lifecycleID);

    // The shopkeeper's words are signed with the account and currency they
    // were written for. Every other entry keeps the one reference older
    // servers accept.
    const own = { ...pair, id: crypto.randomUUID(), number: "2111" };
    const words = "حواله #2111 برای نادر شاه، هرات";
    const place = hawalaNoteKey(recipientID, own.currency);
    await client.createWebHawala(ledger, own, undefined, { [place]: words });
    assert.deepEqual(
      ledger.entries.slice(-2).map((entry) => [entry.relationship_id, entry.note]),
      [
        [lifecycleID, "حواله #2111"],
        [recipientID, words],
      ],
    );
    await client.changeWebHawala(
      ledger,
      { ...own, revision: 1 },
      own,
      { ...cancellation, id: crypto.randomUUID(), expected_revision: 1 },
      undefined,
      { [place]: "لغو " + words },
    );
    assert.deepEqual(
      ledger.entries.slice(-2).map((entry) => entry.note),
      ["لغو حواله #2111", "لغو " + words],
    );

    // A later wording is not an entry. Nothing is signed and no amount moves.
    const settledEntry = ledger.entries.at(-1)!;
    const signedEvents = events.size;
    await client.saveWebHawalaNote(ledger, settledEntry, "Hawala #2111 for Nadir");
    assert.deepEqual(noteEdits, [
      [settledEntry.id, { note: "Hawala #2111 for Nadir", previous: "لغو " + words }],
    ]);
    assert.equal(events.size, signedEvents);
    assert.equal(client.hasPendingWebWrite(), false);

    // Reuse the signed-event fixture to exercise first use of a newly
    // restricted seat, then revoke its create permission in the fresh read.
    const previousBook = structuredClone(ledger);
    ledger.role = "clerk";
    ledger.visibility = { own_entries_only: true, hide_totals: true, hide_members: true };
    ledger.permissions = ["entry.create"];
    ledger.member_registered = false;
    ledger.device_registered = false;
    const beforeLimited = events.size;
    await assert.rejects(client.createWebPerson(previousBook, { name: "No access" }), {
      code: "permission_denied",
    });
    assert.equal(events.size, beforeLimited);
    await client.createWebEntry(ledger, lifecycle, { ...lifecycleEntry, type: "debt" });
    assert.equal(ledger.member_registered, true);
    assert.equal(ledger.device_registered, true);
    assert.equal(events.size, beforeLimited + 3);
    const priorSeat = structuredClone(ledger);
    ledger.permissions = ["person.add"];
    await assert.rejects(
      client.createWebEntry(priorSeat, lifecycle, { ...lifecycleEntry, type: "payment" }),
      { code: "permission_denied" },
    );
    await client.createWebPerson(ledger, { name: "Limited role customer" });
    assert.equal(events.size, beforeLimited + 4);
    delete ledger.visibility;
    delete ledger.permissions;
    delete ledger.member_registered;
    ledger.role = "viewer";
    await assert.rejects(client.createWebPerson(ledger, { name: "Blocked" }), /permission/);
    ledger.role = "owner";
    ledger.device_pubkey = "different-key";
    await assert.rejects(client.createWebPerson(ledger, { name: "Wrong device key" }), {
      code: "signing_key_missing",
    });
    ledger.device_pubkey = publicKey;

    // Deleting signs one setting that phones know too. A deleted kaata takes
    // nothing but its restoration, and both are up to the owner.
    const beforeDeletion = events.size;
    ledger.role = "manager";
    await assert.rejects(client.deleteWebVault(ledger), { code: "permission_denied" });
    ledger.role = "owner";
    await assert.rejects(client.restoreWebVault(ledger), { code: "permission_denied" });
    await client.deleteWebVault(ledger);
    assert.ok(ledger.archived_at_ms);
    await assert.rejects(client.createWebPerson(ledger, { name: "Too late" }), /permission/);
    await assert.rejects(client.deleteWebVault(ledger), { code: "permission_denied" });
    assert.equal(events.size, beforeDeletion + 1);
    await client.restoreWebVault(ledger);
    assert.equal(ledger.archived_at_ms, null);
    assert.equal(events.size, beforeDeletion + 2);
    assert.equal(client.hasPendingWebWrite(), false);

    await assert.rejects(
      client.createWebVault({
        name: "Refused kaata",
        currency: "AFN",
        enabled_currencies: ["AFN", "USD", "EUR"],
      }),
      {
        status: 403,
      },
    );
    assert.equal(attemptedCreate?.create.currency, "AFN");
    assert.equal(
      attemptedCreate?.events.find((event) => event.payload.key === "enabled_currencies")?.payload
        .value,
      '["AFN","USD","EUR"]',
    );
    assert.equal(client.hasPendingWebWrite(), false);
    assert.equal(storage.has("kaata_web_pending_v1"), false);
    assert.ok(storage.has("kaata_web_signing_v1"));
    const realNow = Date.now;
    const expiredTime = realNow() + 2 * 60 * 60 * 1000;
    try {
      Date.now = () => expiredTime;
      await assert.rejects(client.getWebLedger(vaultID), { code: "session_expired" });
      assert.equal(auth.getWebSession(), null);
    } finally {
      Date.now = realNow;
    }
    assert.equal(storage.has("kaata_web_signing_v1"), false);
    assert.equal(storage.has("kaata_web_pending_v1"), false);
    assert.equal(client.hasPendingWebWrite(), false);
    await auth.signInWithGoogle("fixture-google-token", auth.createWebAuthNonce());
    storage.set("kaata_web_signing_v1", JSON.stringify({ installID }));
    storage.set("kaata_web_pending_v1", JSON.stringify({ installID, accountID }));
    auth.signOut();
    assert.equal(storage.has("kaata_web_signing_v1"), false);
    assert.equal(storage.has("kaata_web_pending_v1"), false);
    assert.equal(auth.getWebSession(), null);
  } finally {
    auth.clearWebSession();
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("a fresh page with expired auth and an orphan pending batch can sign in and save again", async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalFetch = globalThis.fetch;
  const storage = new Map<string, string>();
  const tabStorage = new Map<string, string>();
  const storageAPI = (values: Map<string, string>) => ({
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  const browser = Object.assign(new EventTarget(), {
    localStorage: storageAPI(storage),
    sessionStorage: storageAPI(tabStorage),
  });
  const oldInstall = crypto.randomUUID();
  const oldAccount = crypto.randomUUID();
  const expiredJWT = `header.${Buffer.from(JSON.stringify({ account_id: oldAccount, install_id: oldInstall, exp: Math.floor(Date.now() / 1000) - 60 })).toString("base64url")}.expired`;
  storage.set(
    "kaata_web_session_v2",
    JSON.stringify({
      session_jwt: expiredJWT,
      account_id: oldAccount,
      install_id: oldInstall,
      default_vault_id: null,
      user: { has_password: false },
    }),
  );
  const orphan = JSON.stringify({
    installID: oldInstall,
    accountID: oldAccount,
    fingerprint: "unconfirmed old save",
    events: [],
  });
  storage.set("kaata_web_pending_v1", orphan);
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  const auth = await import("./web-auth.ts");
  const freshModule = "./web-ledger.ts?expired-page";
  const client: typeof import("./web-ledger.ts") = await import(freshModule);
  const accountID = crypto.randomUUID();
  let createdVault = "";
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (path === "/v1/auth/google") {
      const jwt = `header.${Buffer.from(JSON.stringify({ account_id: accountID, install_id: body.install_id, exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.signature`;
      return Response.json({
        session_jwt: jwt,
        account_id: accountID,
        default_vault_id: null,
        user: { has_password: false },
      });
    }
    if (path === "/v1/devices/register-key") return Response.json({ registered: true });
    if (path === "/v1/vaults") {
      createdVault = body.vault_id;
      return Response.json({ vault_id: createdVault });
    }
    if (path === "/v1/sync/push")
      return Response.json({
        accepted: body.events.map((event: { event_id: string }, index: number) => ({
          event_id: event.event_id,
          server_seq: index + 1,
        })),
        duplicates: [],
        rejected: [],
      });
    throw new Error(`Unexpected request: ${path}`);
  }) as typeof fetch;
  try {
    assert.equal(auth.getWebSession(), null);
    await auth.signInWithGoogle("fixture-google-token", auth.createWebAuthNonce());
    assert.equal(storage.get("kaata_web_pending_v1"), orphan);
    assert.equal(await client.retryPendingWebWrite(), null);
    assert.equal(storage.has("kaata_web_pending_v1"), false);
    storage.set("kaata_web_pending_v1", orphan);
    assert.equal(await client.createWebVault({ name: "New kaata", currency: "AFN" }), createdVault);
    assert.ok(createdVault);
    assert.equal(storage.has("kaata_web_pending_v1"), false);
  } finally {
    auth.clearWebSession();
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
