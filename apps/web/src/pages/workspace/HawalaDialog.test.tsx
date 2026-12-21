import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import { hawalaCopy, hawalaMessage, type HawalaRecord } from "../../lib/mobile-domain";
import type { WebLedger } from "../../lib/web-ledger";
import { HawalaActions } from "./HawalaActions";
import { HawalaDialog, recentCashContacts } from "./HawalaDialog";

const row: HawalaRecord = {
  id: crypto.randomUUID(),
  revision: 2,
  direction: "sent",
  number: "2107",
  origin: "کابل",
  destination: "خوست",
  district: "",
  occurred_at_ms: Date.now(),
  currency: "AFN",
  amount_minor: 2803000,
  sender: {
    name: "سیلاب",
    father_name: "رحیم",
    phone: "0700 100 100",
    relationship_id: crypto.randomUUID(),
  },
  recipient: { name: "قمرالله", father_name: "حبیب", phone: "0700 200 200" },
};
const book: WebLedger = {
  vault_id: crypto.randomUUID(),
  name: "Shop",
  role: "owner",
  currency: "AFN",
  legacy_currency: "AFN",
  default_entry_currency: "AFN",
  enabled_currencies: ["AFN"],
  archived_at_ms: null,
  server_seq: 0,
  hlc_last: { pms: 1, l: 0, did: "device" },
  device_registered: true,
  incomplete_people: 0,
  people: [],
  entries: [],
};

function render(existing: HawalaRecord | null, origin = row.origin) {
  return renderToStaticMarkup(
    <I18nProvider>
      <HawalaDialog
        existing={existing}
        ledger={book}
        rows={[row]}
        initialDirection="sent"
        initialRoute={{ origin, destination: row.destination }}
        canWrite
        onClose={() => {}}
        onSettled={() => {}}
      />
    </I18nProvider>,
  );
}

test("cash lookup uses either party, folds Dari spellings and keeps distinct namesakes without account IDs", () => {
  const namesake = { name: "سیلاب", father_name: "کریم", phone: "0700100100" };
  const older = {
    ...row,
    revision: 1,
    sender: { name: "سيلاب", father_name: "رحيم", phone: "۰۷۰۰۱۰۰۱۰۰" },
    recipient: namesake,
  };
  const rows = [row, older];
  assert.deepEqual(recentCashContacts(rows, "  "), []);
  assert.deepEqual(recentCashContacts(rows, "سيل"), [
    { name: "سیلاب", father_name: "رحیم", phone: "0700 100 100" },
    namesake,
  ]);
  assert.deepEqual(recentCashContacts(rows, "قمر"), [row.recipient]);
  assert.deepEqual(recentCashContacts(rows, "missing"), []);
  assert.ok(row.sender.relationship_id);
});

test("new drafts prefill just the chosen route with optional fathers and no previous contacts", () => {
  const html = render(null);
  assert.match(html, /value="کابل"/);
  assert.match(html, /required=""[^>]*value="خوست"/);
  assert.match(html, /aria-label="Swap origin and destination"/);
  assert.ok(html.includes(hawalaCopy.en.whatsappPhone));
  assert.match(html, /aria-describedby="hawala-phone-recipient"/);
  assert.doesNotMatch(html, /aria-describedby="hawala-phone-sender"/);
  assert.match(render(null, ""), /aria-label="Swap origin and destination" disabled=""/);
  assert.equal(
    html.match(/Father’s name<input(?![^>]*required)[^>]*placeholder="Optional"/g)?.length,
    2,
  );
  assert.doesNotMatch(html, /سیلاب|قمرالله|رحیم|حبیب|0700|Recent contacts/);
});

function whatsappLinks(html: string) {
  return Array.from(
    html.matchAll(/href="(https:\/\/wa\.me\/[^"]+)"/g),
    (match) => new URL(match[1]),
  );
}

test("the journal goes to the recipient, while the receipt offers distinct chat shortcuts", () => {
  function journal(entry: HawalaRecord) {
    return renderToStaticMarkup(
      <I18nProvider>
        <HawalaActions row={entry} compact />
      </I18nProvider>,
    );
  }
  const paths = (html: string) => whatsappLinks(html).map((url) => url.pathname);
  assert.deepEqual(paths(journal(row)), ["/93700200200"]);
  assert.deepEqual(paths(journal({ ...row, direction: "received" })), ["/93700200200"]);
  assert.deepEqual(paths(render(row)), ["/93700200200", "/93700100100", "/"]);
  const missing = { ...row, recipient: { ...row.recipient, phone: "" } };
  assert.deepEqual(paths(journal(missing)), ["/"]);
  assert.deepEqual(paths(render(missing)), ["/", "/93700100100"]);
  assert.deepEqual(paths(render({ ...missing, sender: { ...row.sender, phone: "123" } })), ["/"]);
  const same = { ...row, sender: { ...row.sender, phone: "+93 700 200 200" } };
  assert.deepEqual(paths(render(same)), ["/93700200200", "/"]);
});

test("addressed WhatsApp links keep both fathers and phone numbers out of the message in all languages", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  try {
    for (const lang of ["en", "fa", "ps"] as const) {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: { localStorage: { getItem: () => lang } },
      });
      const [detail, share] = render(row).split('class="hawala-message"');
      assert.ok(detail.includes(hawalaCopy[lang].fatherName));
      assert.match(detail, /رحیم/);
      assert.match(detail, /حبیب/);
      assert.match(detail, /0700 100 100/);
      assert.ok(share.includes(hawalaMessage(row)));
      assert.ok(share.includes(hawalaCopy[lang].whatsappTo));
      assert.ok(share.includes(hawalaCopy[lang].chooseChat));
      assert.ok(share.includes(hawalaCopy[lang].whatsappHint));
      for (const link of whatsappLinks(share)) {
        assert.equal(link.searchParams.get("text"), hawalaMessage(row));
      }
      assert.doesNotMatch(decodeURIComponent(share), /رحیم|حبیب|0700/);
      assert.ok(!share.includes(row.sender.relationship_id!));
    }
  } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
