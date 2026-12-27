// Tallies for the tests of the row, its words and its facts.
import type { WebEntry, WebLedger, WebPerson } from "../../lib/web-ledger";
import type { WebTab, WebTabEntry, WebTabRecordingMode } from "../../lib/web-tabs";

export const DAY = new Date(2026, 11, 27, 14, 5).getTime();
export const EARLIER = new Date(2026, 11, 20, 9, 5).getTime();

export const customer = (change: Partial<WebPerson> = {}): WebPerson => ({
  relationship_id: "karim",
  user_id: "karim-user",
  name: "Karim Ahmadi",
  phone_e164: null,
  default_entry_currency: null,
  note: null,
  archived_at: null,
  read_only: false,
  read_only_reason: null,
  ...change,
});

export const privateRow = (change: Partial<WebEntry> = {}): WebEntry => ({
  id: "e1",
  relationship_id: "karim",
  type: "debt",
  amount_afn: "5000",
  currency: "AFN",
  note: "2 bags of rice",
  created_at: DAY,
  updated_at: DAY,
  current_event_id: "event",
  is_deleted: false,
  read_only: false,
  settled_at: null,
  ...change,
});

export const book = (change: Partial<WebLedger> = {}): WebLedger => ({
  vault_id: "book",
  name: "Shop",
  role: "owner",
  currency: "AFN",
  legacy_currency: "AFN",
  default_entry_currency: "AFN",
  enabled_currencies: ["AFN", "USD"],
  archived_at_ms: null,
  server_seq: 0,
  hlc_last: { pms: 1, l: 0, did: "device" },
  device_registered: true,
  incomplete_people: 0,
  people: [customer()],
  entries: [],
  ...change,
});

export const access = {
  append: true,
  amend: true,
  review: true,
  void: true,
  settle: true,
  manage: true,
};
export const sharedTab = (
  recording_mode: WebTabRecordingMode = "review",
  change: Partial<WebTab> = {},
): WebTab => ({
  id: `tab-${recording_mode}`,
  recording_mode,
  currency: "AFN",
  rev: 9,
  created_at_ms: 1,
  closed_at_ms: null,
  closed_by: null,
  you: "a",
  parties: {
    a: { label: "My shop" },
    b: { label: "Karim", account_name: "Karim Ahmadi" },
  } as WebTab["parties"],
  balance: { a: "0", b: "0" },
  recorded_balance: { a: "0", b: "0" },
  confirmed_balance: { a: "0", b: "0" },
  pending_for_you: 0,
  unjoined_invitation: false,
  access,
  ...change,
});

export const sharedRow = (change: Partial<WebTabEntry> = {}): WebTabEntry => ({
  id: "s1",
  seq: 4,
  rev: 2,
  created_by: "a",
  direction: "a_to_b",
  amount: "5000",
  kind: "entry",
  note: "2 bags of rice",
  occurred_at_ms: DAY,
  created_at_ms: DAY,
  status: "accepted",
  status_at_ms: DAY,
  dispute_reason: null,
  voids_entry_id: null,
  voided_by_entry_id: null,
  ...change,
});

/** A correction to 500, asked for by "a" or "b". */
export const correction = (by: "a" | "b"): WebTabEntry["proposal"] => ({
  request_id: "q1",
  requested_by: by,
  requester_account_id: "x",
  waiting_for: by === "a" ? "b" : "a",
  kind: "correction",
  replacement: { amount: "500", direction: "a_to_b", occurred_at_ms: DAY, note: "2 bags of rice" },
});
