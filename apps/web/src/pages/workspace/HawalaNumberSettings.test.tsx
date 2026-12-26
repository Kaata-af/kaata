import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ToastProvider } from "../../components/Toast";
import { I18nProvider } from "../../lib/i18n";
import {
  usualHawalaNumbering,
  type HawalaNumbering,
  type HawalaRecord,
} from "../../lib/mobile-domain";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import { HawalaNumberField, hawalaNumberCopy, HawalaNumberSettings } from "./HawalaNumberSettings";

const partner = { name: "صابر صراف", phone: "", relationship_id: crypto.randomUUID() };
const guest = { name: "Ahmad", phone: "" };
// The newest one first: the next number goes on from the newest hawala.
const now = Date.now();
let earlier = 0;
const row = (number: string, direction: HawalaRecord["direction"], sender = guest) =>
  ({
    id: crypto.randomUUID(),
    revision: 1,
    number,
    direction,
    origin: "",
    destination: "هرات",
    district: "",
    sender,
    recipient: sender === guest ? partner : guest,
    amount_minor: 100,
    currency: "AFN",
    occurred_at_ms: now - 1000 * earlier++,
  }) as HawalaRecord;
const rows = [row("HRT-12", "sent"), row("7", "received", partner), row("41", "sent")];
const ledger = {
  vault_id: crypto.randomUUID(),
  people: [{ relationship_id: partner.relationship_id, name: "Sabir Exchange" } as WebPerson],
} as WebLedger;

function render(change: Partial<HawalaNumbering>, inline = true, journal = rows) {
  return renderToStaticMarkup(
    <I18nProvider>
      <ToastProvider>
        <HawalaNumberSettings
          inline={inline}
          ledger={ledger}
          rows={journal}
          numbering={{ ...usualHawalaNumbering, ...change }}
          online
          onSaved={() => {}}
          onStale={() => {}}
          onDenied={() => {}}
          onClose={() => {}}
        />
      </ToastProvider>
    </I18nProvider>,
  );
}
const nextNumbers = (html: string) =>
  [...html.matchAll(/<strong><bdi>([^<]*)<\/bdi><\/strong>/g)].map(([, number]) => number);

test("the usual numbers stay one short card until somebody wants their own system", () => {
  const html = render({});
  const c = hawalaNumberCopy.en;
  for (const text of [c.title, c.intro, c.usual, c.own, c.usualHint, c.paper])
    assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /type="radio"/);
  assert.ok(!html.includes(c.restart));
  assert.deepEqual(nextNumbers(html), ["42", "8"]);
  // Nothing has changed, so nothing can be saved.
  assert.match(html, /type="submit"[^>]*disabled/);
  assert.match(render({}, false), /<dialog[^>]*hawala-settings-dialog/);
});

test("a saved system opens with its choices and what comes next", () => {
  const html = render({ revision: 2, sent: "KBL-", restart: "month", digits: 4 });
  assert.match(html, /type="radio"[^>]*checked=""[^>]*\/><span>Sent and received separately/);
  assert.match(html, /value="KBL-"/);
  assert.match(html, /aria-pressed="true">Every month/);
  assert.match(html, /aria-pressed="true">Shamsi/);
  assert.match(html, /aria-pressed="true">0001/);
  const [sent, received] = nextNumbers(html);
  assert.match(sent, /^KBL-14\d\d\/\d\d\/0001$/);
  assert.equal(received, sent.slice(4));
  // The calendar only matters for a count that starts again.
  assert.doesNotMatch(render({ digits: 3 }), /Shamsi/);
});

test("separate counts show the partners by name", () => {
  const html = render({ count: "partner" });
  assert.ok(html.includes("Sabir Exchange"));
  assert.deepEqual(nextNumbers(html), ["HRT-13", "8"]);
  assert.ok(html.includes("After HRT-12"));
  assert.doesNotMatch(html, /placeholder="KBL-"/);
  assert.ok(render({ count: "partner" }, true, []).includes(hawalaNumberCopy.en.noPartners));
});

test("a used number offers the next free one", () => {
  const field = (used: string, hint = "") =>
    renderToStaticMarkup(
      <I18nProvider>
        <HawalaNumberField
          value="41"
          wide={false}
          hint={hint}
          used={used}
          next="42"
          onChange={() => {}}
        />
      </I18nProvider>,
    );
  assert.match(field("Already used."), /role="alert">Already used\.<button[^>]*>Use 42/);
  assert.match(field("Already used."), /aria-invalid="true"/);
  assert.match(field("", "Next number with Sabir"), /hawala-number-hint">Next number with Sabir</);
  assert.doesNotMatch(field(""), /<small/);
});

test("every language has every word", () => {
  const shape = (value: unknown): unknown =>
    value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shape(inner)]))
      : typeof value;
  assert.deepEqual(shape(hawalaNumberCopy.fa), shape(hawalaNumberCopy.en));
  assert.deepEqual(shape(hawalaNumberCopy.ps), shape(hawalaNumberCopy.en));
});
