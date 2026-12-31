import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import { attachBookVersion, observeBookVersion } from "../../lib/web-sync-headers";
import type { WebLedger } from "../../lib/web-ledger";
import { CurrencySettings } from "./CurrencySettings";
import { RialPreviewDetails, RialSettings } from "./RialSettings";

const book = {
  vault_id: "book", name: "Shop", has_rial: true, rial_version: 24, role: "owner",
  default_entry_currency: "IRT", enabled_currencies: ["IRT", "USD"],
} as WebLedger;

test("a converted kaata keeps both units in the default and enabled pickers", () => {
  const ui = renderToStaticMarkup(<I18nProvider>
    <RialSettings ledger={book} online refresh={async () => {}} />
    <CurrencySettings ledger={book} inline onSaved={async () => {}} />
  </I18nProvider>);
  assert.match(ui, /Change back to Rial/);
  assert.match(ui, />IRT</);
  assert.equal(ui.match(/>IRR</g)?.length, 2);
});

test("only owners see the change, with both directions when Rial is added again", () => {
  const card = (changes: Partial<WebLedger>) => renderToStaticMarkup(<I18nProvider>
    <RialSettings ledger={{...book, ...changes}} online refresh={async () => {}} />
  </I18nProvider>);
  assert.equal(card({role: "editor"}), "");
  const both = card({enabled_currencies: ["IRT", "IRR"]});
  assert.match(both, /Change back to Rial.*Change to Toman/);
  const first = card({rial_version: 0, enabled_currencies: ["IRR"]});
  assert.equal(first.match(/<button/g)?.length, 1);
  assert.match(first, /Change to Toman/);
});

test("show both exact sums and only the phones that need attention", () => {
  const preview = {
    version: 0, blocks: [], can_undo: false, names: null,
    before: { collect: "4500000010", pay: "480000" }, after: {}, change: { from: "IRR" as const, token: "test" },
  };
  for (const lang of ["fa", "ps", "en"] as const) {
    const ui = renderToStaticMarkup(<RialPreviewDetails lang={lang} preview={preview} vault="book" blocks={[]} />);
    assert.match(ui, /<bdi dir="ltr"><strong>45,000,000\.1<.*4,500,000\.01<.*4,800<.*480</);
    assert.doesNotMatch(ui, /<ul|role="alert"/);
    const phones = renderToStaticMarkup(<RialPreviewDetails lang={lang} vault="book"
      preview={{...preview, phones:[
        {name:"First",model:"A14",status:"update"}, {name:"Second",status:"sync"}, {name:"Third",status:"iphone"},
        {name:"Hidden",status:"signed_out"}, {name:"Hidden",status:"unused"},
        {name:"Hidden",status:"before_switch"}, {name:"Hidden",status:"ready"},
      ]}} blocks={[{id:"book",reason:"phone"}]} />);
    assert.match(phones,/First.*A14.*Second.*Third/);
    assert.doesNotMatch(phones,/Hidden/);
    assert.equal(phones.match(/<li>/g)?.length, 3);
    assert.ok(phones.includes(({en:"don’t count",fa:"در نظر نمی‌گیریم",ps:"نه حسابوو"})[lang]));
    const blocked = renderToStaticMarkup(<RialPreviewDetails lang={lang} vault="book" preview={preview}
      blocks={Array.from({ length: 27 }, (_, i) => ({ id: "entry-" + i, reason: "fraction" }))} />);
    assert.ok(!blocked.includes("entry-20") && blocked.includes("<li>7 "));
  }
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
