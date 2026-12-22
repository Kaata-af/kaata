import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import type { WebLedger } from "../../lib/web-ledger";
import { CreditPanel } from "./CreditPanel";
import { CurrencySettings } from "./CurrencySettings";
import { SharedInvitation } from "./SharedInvitation";
import { vaultSettingsSections, WebVaultSettings } from "./WebVaultSettings";

const book: WebLedger = {
  vault_id: "sample-shop",
  name: "Sample shop",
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
  people: [],
  entries: [],
};

function render(child: ReactNode) {
  return renderToStaticMarkup(<I18nProvider>{child}</I18nProvider>);
}

test("opening book credit defaults starts the editor without an extra launcher or customer panel", () => {
  const html = render(<CreditPanel ledger={book} canConfigure onClose={() => {}} />);
  assert.match(html, /<dialog.*Kaata credit defaults/);
  assert.match(html, /Loading credit limits/);
  assert.doesNotMatch(html, /web-credit-panel|>Manage</);
  assert.equal(html.match(/<button /g)?.length, 1);
  assert.match(html, /aria-label="Close"/);
});

test("book settings select the first available section and hide team activity without access", () => {
  function settings(role: WebLedger["role"]) {
    return render(
      <WebVaultSettings
        ledger={{ ...book, role }}
        vault={{ ...book, role, members_count: 1 }}
        online
        onClose={() => {}}
        onRename={async () => {}}
      />,
    );
  }
  assert.match(settings("owner"), /aria-pressed="true">General/);
  const editor = settings("editor");
  assert.match(editor, /aria-pressed="true">Members/);
  assert.match(editor, /Team activity/);
  assert.doesNotMatch(editor, /Save name/);
  const viewer = settings("viewer");
  assert.match(viewer, /Members/);
  assert.doesNotMatch(viewer, /Team activity|Save name|General/);
});

test("routed kaata settings expose only the sections available to the current seat", () => {
  const owner = { ...book, can_manage_bill_settings: true };
  const vault = { ...owner, members_count: 1 };
  assert.deepEqual(vaultSettingsSections(vault, owner), [
    "general",
    "members",
    "bills",
    "activity",
  ]);
  assert.deepEqual(vaultSettingsSections(vault, { ...owner, vault_id: "another-book" }), []);

  const restricted = {
    ...owner,
    visibility: { hide_members: true, own_entries_only: false, hide_totals: false },
  };
  assert.deepEqual(vaultSettingsSections({ ...vault, ...restricted }, restricted), []);

  const editor = { ...owner, role: "editor" as const };
  assert.deepEqual(vaultSettingsSections({ ...vault, ...editor }, editor), [
    "general",
    "members",
    "activity",
  ]);
  const viewer = { ...owner, role: "viewer" as const };
  const readOnly = render(
    <WebVaultSettings
      ledger={viewer}
      vault={{ ...vault, ...viewer }}
      section="bills"
      online
      onRename={async () => {}}
    />,
  );
  assert.doesNotMatch(readOnly, /<dialog|Save (?:name|bill settings)|Team activity/);
  assert.match(readOnly, /Kaata name<\/h2>.*?<bdi>Sample shop<\/bdi>/);
});

test("book tools identify the current kaata and protect the default currency", () => {
  const currencies = render(
    <CurrencySettings ledger={book} onClose={() => {}} onSaved={async () => {}} />,
  );
  assert.match(currencies, /<h2[^>]+>Currencies<\/h2>.*<bdi>Sample shop<\/bdi>/);
  assert.match(currencies, /type="checkbox"[^>]*disabled=""[^>]*checked=""[^>]*\/><bdi>AFN<\/bdi>/);
  assert.match(currencies, /type="checkbox" checked=""\/><bdi>USD<\/bdi>/);
  const invitation = render(
    <SharedInvitation ledger={book} online={false} onClose={() => {}} onJoined={async () => {}} />,
  );
  assert.match(invitation, /<h2[^>]+>Join a shared account<\/h2>.*<bdi>Sample shop<\/bdi>/);
  assert.match(invitation, /type="submit"[^>]*disabled/);
});
