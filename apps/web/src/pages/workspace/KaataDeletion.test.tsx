import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import { restoreDaysLeft, restoreDeadline } from "../../lib/mobile-domain";
import type { WebVault } from "../../lib/web-ledger";
import { deletionCopy } from "./deletion-copy";
import { bookDetail, ConfirmKaataDelete, DeletedKaata, DeleteKaata } from "./KaataDeletion";

const day = 86_400_000;
const book = (vault_id: string, archived_at_ms: number | null, role: WebVault["role"] = "owner") =>
  ({
    vault_id,
    name: vault_id,
    role,
    currency: "AFN",
    legacy_currency: "AFN",
    default_entry_currency: "AFN",
    members_count: 1,
    archived_at_ms,
  }) satisfies WebVault;

test("a deleted kaata counts down from 30 days and never below its last day", () => {
  const deleted = 1_000_000;
  assert.equal(restoreDeadline(deleted) - deleted, 30 * day);
  const left = (passed: number) => restoreDaysLeft(deleted, deleted + passed);
  assert.deepEqual(
    [left(0), left(day - 1), left(day), left(29 * day), left(30 * day - 1), left(30 * day)],
    [30, 30, 29, 1, 1, 0],
  );
  assert.equal(bookDetail(book("open", null), "en"), "Owner");
  assert.equal(bookDetail(book("new", Date.now()), "en"), "30 days left to restore");
  assert.equal(bookDetail(book("late", Date.now() - 29.5 * day), "en"), "Last day to restore");
  assert.equal(bookDetail(book("over", Date.now() - 31 * day), "en"), "Last day to restore");
  const three = book("three days ago", Date.now() - 3 * day - 1);
  assert.match(bookDetail(three, "fa"), /^۲۷ روز/);
  assert.match(bookDetail(three, "ps"), /۲۷ ورځې/);
});

test("deleting asks first, and every language promises the same 30 days", () => {
  const card = (disabled: boolean) =>
    renderToStaticMarkup(
      <I18nProvider>
        <DeleteKaata disabled={disabled} onAsk={() => {}} />
      </I18nProvider>,
    );
  assert.match(card(false), /You can restore it for 30 days/);
  assert.match(card(true), /<button[^>]*disabled=""/);
  const question = renderToStaticMarkup(
    <I18nProvider>
      <ConfirmKaataDelete name="Bazaar" onDelete={async () => {}} onClose={() => {}} />
    </I18nProvider>,
  );
  assert.match(question, /<dialog/);
  assert.match(question, /Delete “Bazaar”\?/);
  for (const copy of Object.values(deletionCopy)) {
    assert.match(copy.help, /30|۳۰/);
    assert.match(copy.deleted, /\{name\}.*(30|۳۰)/);
    assert.ok(copy.title.includes("{name}") && copy.restored.includes("{name}"));
    assert.ok(copy.body.includes("{date}") && copy.notice.includes("{date}"));
    assert.ok(copy.daysLeft.includes("{n}"));
  }
});

test("a deleted kaata shows the last date and its owner's way back", () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <DeletedKaata
        deletedAt={new Date(2026, 11, 25, 12).getTime()}
        disabled={false}
        onRestore={async () => {}}
      />
    </I18nProvider>,
  );
  assert.match(html, /You can restore it until 24 Jan 2027\./);
  assert.match(html, /<button[^>]*>Restore<\/button>/);
});
