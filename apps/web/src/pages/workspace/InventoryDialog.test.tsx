import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import type { Product } from "../../lib/mobile-domain";
import type { MediaRow } from "../../lib/web-tally-media";
import type { WebLedger } from "../../lib/web-ledger";
import { InventoryDialog, type ProductEditor } from "./InventoryDialog";

const product: Product = {
  kind: "product",
  id: crypto.randomUUID(),
  revision: 1,
  mutation_id: crypto.randomUUID(),
  status: "saved",
  name: "Synthetic product",
  sku: "",
  category: "",
  unit: "kg",
  currency: "AFN",
  price_minor: 100,
  cost_minor: 80,
  opening_milli: 1000,
  low_milli: 0,
  on_hand_milli: 1000,
  archived: false,
};
const photoRow: MediaRow = {
  writable: true,
  supportsPdf: false,
  items: [
    {
      kind: "image",
      scope: "product",
      entry_id: product.id,
      id: crypto.randomUUID(),
      content_type: "image/jpeg",
      byte_size: 10,
      can_delete: true,
    },
  ],
};

function render(editor: ProductEditor, row?: MediaRow, canWrite = true, enabled = ["AFN"]) {
  return renderToStaticMarkup(
    <I18nProvider>
      <InventoryDialog
        editor={editor}
        current={editor.product ?? undefined}
        ledger={{ vault_id: crypto.randomUUID() } as WebLedger}
        online
        session={{
          session_jwt: "synthetic-session",
          account_id: crypto.randomUUID(),
          install_id: crypto.randomUUID(),
          default_vault_id: null,
          user: { has_password: false },
        }}
        canWrite={canWrite}
        enabled={enabled}
        photoRow={row}
        photosFailed={false}
        retryPhotos={() => {}}
        movements={[]}
        onSaved={() => {}}
        onClose={() => {}}
        onRefresh={() => {}}
      />
    </I18nProvider>,
  );
}

test("product price labels identify the sole currency and preserve a saved off-list currency", () => {
  const create: ProductEditor = { action: "create", product: null };
  const single = render(create);
  assert.equal(single.match(/<bdi dir="ltr">\(AFN\)<\/bdi>/g)?.length, 2);
  assert.doesNotMatch(single, /data-slot="select-trigger"/);
  assert.match(render(create, undefined, true, ["AFN", "USD"]), /data-slot="select-trigger"/);
  const historical = render({ action: "edit", product: { ...product, currency: "USD" } });
  assert.match(historical, /data-slot="select-trigger"/);
  assert.match(historical, /data-slot="select-value"[^>]*>USD/);
});

test("product photo editing is limited to writable product forms, separate from stock adjustments", () => {
  const create = render({ action: "create", product: null });
  assert.match(create, /Add photo/);
  assert.match(create, /type="file" accept="image\/jpeg/);
  assert.doesNotMatch(create, /application\/pdf|audio\//);
  const edit = render({ action: "edit", product }, photoRow);
  assert.match(edit, /Replace/);
  assert.match(edit, /Remove/);
  assert.doesNotMatch(edit, /synthetic-session|tally-attachments|src="https?:/);
  const readOnly = render({ action: "edit", product }, { ...photoRow, writable: false });
  assert.doesNotMatch(readOnly, /type="file"|>Replace<|>Remove</);
  const noWriteAccess = render({ action: "edit", product }, photoRow, false);
  assert.doesNotMatch(noWriteAccess, /type="file"|>Replace<|>Remove</);
  for (const action of ["history", "adjust"] as const) {
    const detail = render({ action, product }, photoRow);
    assert.match(detail, /class="inventory-photo"/);
    assert.doesNotMatch(detail, /type="file"/);
  }
});


test("edit offers one list action for the current product state, with no archive checkbox", () => {
  const active = render({ action: "edit", product });
  assert.match(active, /Remove from list/);
  assert.doesNotMatch(active, /Bring back|Archive|type="checkbox"/);
  const removed = render({ action: "edit", product: { ...product, archived: true } });
  assert.match(removed, /Bring back/);
  assert.doesNotMatch(removed, /Remove from list|Archive|type="checkbox"/);
});
