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
  assert.match(ui, /Preview changes/);
  assert.match(ui, />IRT</);
  assert.equal(ui.match(/>IRR</g)?.length, 2);
});

test("preview isolates English money in all languages and warns before confirmation", () => {
  const preview = {
    version: 0, entries: 312, customers: 48, records: 0, blocks: [], can_undo: false, names: null,
    before: { collect: "4500000010" }, after: {}, change: { from: "IRR" as const, token: "test" },
  };
  for (const lang of ["fa", "ps", "en"] as const) {
    const render = (count: number) => renderToStaticMarkup(<RialPreviewDetails
      lang={lang} preview={preview} vault="book" undo={false}
      blocks={Array.from({ length: count }, (_, i) => ({ id: "entry-" + i, reason: "fraction" }))} />);
    const ui = render(0);
    assert.match(ui, /<strong dir="ltr"><bdi dir="ltr">45,000,000\.1 /);
    assert.match(ui, /<bdi dir="ltr">4,500,000\.01 /);
    assert.ok(ui.includes(({en:"only on the web",fa:"فقط در وب",ps:"یوازې په وېب"})[lang]));
    const closed = renderToStaticMarkup(<RialPreviewDetails lang={lang} vault="book" undo={false}
      preview={{...preview, phones_closed:true, phones:[{name:"Hidden",version:"3.3.2",status:"update",last_sync:null}]}}
      blocks={[{id:"book",reason:"phone"}]} />);
    assert.match(closed,/role="status"/);
    assert.doesNotMatch(closed,/Hidden|3\.3\.|role="alert"/);
    const phones = renderToStaticMarkup(<RialPreviewDetails lang={lang} vault="book" undo={false}
      preview={{...preview, minimum_phone:"3.3.3", phones_enabled:true, phones:[
        {name:"Owner",model:"Android",version:"3.3.1",status:"update",last_sync:"2026-12-01T10:00:00Z"},
        {name:"Editor",model:"iOS",version:"3.3.3",status:"sync",last_sync:null},
        {name:"Former",model:"Android",version:"3.3.2",status:"signed_out",last_sync:null},
        {name:"Held",model:"Android",version:"3.3.3",status:"before_switch",last_sync:null},
      ]}} blocks={[{id:"book",reason:"phone"}]} />);
    assert.match(phones,/Owner.*Android.*3\.3\.1.*2026.*3\.3\.3.*Editor.*iOS/);
    assert.ok(phones.includes(({en:"Signed out",fa:"از حساب خارج شده",ps:"له حسابه وتلی"})[lang]));
    assert.ok(phones.includes(({en:"Still using the previous currency.",fa:"تلفون هنوز واحد قبلی را دارد.",ps:"موبایل لا پخوانی واحد کاروي."})[lang]));
    if (lang === "ps") {
      assert.match(phones, /کاټه/);
      assert.doesNotMatch(phones, /کاتا|کاټا|کاته/);
    } else assert.doesNotMatch(phones, /کاته|کاټه|کاټې/);
    const blocked = render(27);
    assert.equal(blocked.match(/<li>/g)?.length, 20);
    assert.ok(!blocked.includes("entry-20"));
    assert.ok(blocked.includes("<p>" + (7).toLocaleString("en-US") + " "));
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
