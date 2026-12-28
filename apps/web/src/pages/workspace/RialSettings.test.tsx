import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import { attachBookVersion, observeBookVersion } from "../../lib/web-sync-headers";
import type { WebLedger } from "../../lib/web-ledger";
import { CurrencySettings } from "./CurrencySettings";
import { RialSettings } from "./RialSettings";

const book = {
  vault_id: "book", name: "Shop", has_rial: true, rial_version: 24, role: "owner",
  default_entry_currency: "IRT", enabled_currencies: ["IRT", "USD"],
} as WebLedger;

test("a converted kaata retains Toman and hides Rial in both pickers", () => {
  const ui = renderToStaticMarkup(<I18nProvider>
    <RialSettings ledger={book} online refresh={async () => {}} />
    <CurrencySettings ledger={book} inline onSaved={async () => {}} />
  </I18nProvider>);
  assert.match(ui, /Preview changes/);
  assert.match(ui, />IRT</);
  assert.doesNotMatch(ui, />IRR</);
});

test("body, query and path writes carry only their own reviewed version", () => {
  observeBookVersion("A", 12);
  for (const [path, body] of [["/v1/sync/push", '{"vault_id":"A"}'], ["/v1/vaults/A/inventory"], ["/v1/sync/credit-limits?vault_id=A"]]) {
    const headers = new Headers();
    attachBookVersion(headers, path, body);
    assert.equal(headers.get("X-Kaata-Book-Version"), "12");
  }
  const other = new Headers();
  attachBookVersion(other, "/v1/vaults/B/inventory");
  assert.equal(other.get("X-Kaata-Book-Version"), null);
  assert.throws(() => observeBookVersion("A", 11));
});
