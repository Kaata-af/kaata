import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import type { BillMediaReview } from "../../lib/web-bill";
import { BillMediaChoice } from "./BillMediaChoice";

function render(result: BillMediaReview | null | "failed", include = true) {
  return renderToStaticMarkup(
    <I18nProvider>
      <BillMediaChoice result={result} include={include} onChange={() => {}} onRetry={() => {}} />
    </I18nProvider>,
  );
}

test("the two bill senders disclose permanent sharing and offer a one-off opt-out", () => {
  const review: BillMediaReview = {
    customerID: "private-customer",
    entryIDs: ["private-row"],
    files: [
      { id: "private-photo", entry_id: "private-row", scope: "private", kind: "image" },
      { id: "private-voice", entry_id: "private-row", scope: "private", kind: "voice" },
    ],
  };
  const included = render(review);
  assert.match(included, /checkbox[^>]+checked/);
  assert.match(included, /Photos 1 · Voice notes 1/);
  assert.match(included, /Anyone with this link.+permanently/);
  assert.doesNotMatch(included, /private-/);
  assert.doesNotMatch(render(review, false), /checked/);
  assert.match(render(review, false), /leave out all attachments/);
  assert.equal(render({ ...review, files: [] }), "");
  assert.match(render(null), /Checking for photos/);
  assert.match(render("failed"), /Continue without attachments/);
  assert.match(render("failed", false), /leave out all attachments/);
});
