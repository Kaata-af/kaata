import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider, type Lang } from "../../lib/i18n";
import { customerNumberCopy } from "../../lib/mobile-domain";
import { webCustomerNumbersAvailable } from "../../lib/web-customer-numbers";
import type { WebLedger } from "../../lib/web-ledger";
import { workspaceCopy } from "./copy";
import { CustomerEditor } from "./CustomerEditor";
import { customerContact } from "./CustomerNumber";
import { peopleInView } from "./model";
import { book as sampleBook, customer } from "./tally-fixture";
import { WebVaultSettings } from "./WebVaultSettings";
import { WorkspaceModal } from "./WorkspaceModal";

const person = customer({ customer_number: "25" });
const book = sampleBook({ people: [person], customer_numbers_supported: true });
const noop = async () => {};

function screen(ledger: WebLedger, mode: "add" | "edit" | "settings", lang: Lang = "en") {
  return renderToStaticMarkup(
    <I18nProvider initial={lang}>
      {mode === "add" ? (
        <WorkspaceModal ledger={ledger} modal={{ kind: "person" }} c={workspaceCopy[lang]}
          onClose={noop} onSaved={noop} />
      ) : mode === "edit" ? (
        <CustomerEditor ledger={ledger} person={person} canEdit leave={null} question={null}
          keepSettled={false} onLeave={noop} onSaved={noop} onUnsure={noop} onClose={noop} />
      ) : (
        <WebVaultSettings ledger={ledger} vault={{ ...ledger, members_count: 1 }} section="general"
          online={false} onRename={noop} onAutoNumbers={noop} />
      )}
    </I18nProvider>,
  );
}

test("the optional field and switch use the phone's words and LTR digits", () => {
  for (const lang of ["en", "fa", "ps"] as const) {
    const words = customerNumberCopy[lang];
    const enabled = { ...book, auto_customer_numbers: true };
    const add = screen(enabled, "add", lang);
    assert.ok(add.includes(words.label) && add.includes(words.hint));
    assert.match(add, /dir="ltr" inputMode="numeric"[^>]+value="26"/i);
    const edit = screen(enabled, "edit", lang);
    assert.match(edit, /dir="ltr" inputMode="numeric"[^>]+value="25"/i);
    assert.ok(!edit.includes(words.saveSame));
    assert.ok(screen(book, "settings", lang).includes(words.autoLabel));
    assert.match(screen(enabled, "settings", lang), /role="switch"[^>]*checked/);
  }
  assert.match(screen(book, "add"), /inputMode="numeric"[^>]+value=""/i);
  assert.doesNotMatch(screen(book, "settings"), /role="switch"[^>]*checked/);
  assert.ok(screen({ ...book, auto_customer_numbers: true, max_customer_number: 999999 }, "add")
    .includes(customerNumberCopy.en.full));
});

test("the editor identifies another holder even if removed, excluding the current customer", () => {
  const removed = customer({
    relationship_id: "former", user_id: "another", name: "Former", phone_e164: "+93000000000",
    customer_number: "25", archived_at: 42,
  });
  const edit = screen({ ...book, people: [person, removed] }, "edit");
  assert.ok(edit.includes(customerNumberCopy.en.takenHow) && edit.includes(customerNumberCopy.en.removed));
  assert.match(edit, /<bdi>Former<\/bdi> · <bdi dir="ltr">\+93000000000<\/bdi>/);
  assert.ok(!edit.includes(customerNumberCopy.en.saveSame));
});

test("old servers and limited seats expose no number in fields, settings or search", () => {
  for (const ledger of [
    { ...book, customer_numbers_supported: undefined },
    { ...book, visibility: { hide_members: true, hide_totals: false, own_entries_only: false } },
  ]) {
    for (const mode of ["add", "edit", "settings"] as const) {
      assert.doesNotMatch(screen(ledger, mode), /customer-number-field|Give new customers a number/);
    }
    const showNumbers = webCustomerNumbersAvailable(ledger);
    assert.equal(customerContact(person, showNumbers), "");
    const nameMatch = { ...person, name: "Shop 25", customer_number: undefined };
    assert.deepEqual(peopleInView([person, nameMatch], new Map(), "۲۵", "all", "fa", { showNumbers }), [nameMatch]);
  }
});

test("an editor can give an initial number but changing it requires settings rights", () => {
  const editor = { ...book, role: "editor" as const };
  assert.ok(screen(editor, "add").includes(customerNumberCopy.en.label));
  assert.ok(!screen(editor, "edit").includes(customerNumberCopy.en.label));
  assert.ok(!screen(editor, "settings").includes(customerNumberCopy.en.autoLabel));
  assert.ok(!screen({ ...book, role: "viewer" }, "add").includes(customerNumberCopy.en.label));
});

test("preferred picker rows cannot outrank a number, and an absent phone needs no code", () => {
  const other = { ...person, name: "Shop 25", customer_number: undefined };
  assert.equal(customerContact(other, true), "");
  assert.equal(customerContact(person, true), "#25");
  assert.equal(customerContact({ ...person, phone_e164: "+93000000000" }, true), "#25 · +93000000000");
  const rows = peopleInView([other, person], new Map(), "۲۵", "all", "fa", {
    showNumbers: true, prefer: (row) => row === other,
  });
  assert.deepEqual(rows, [person, other]);
});
