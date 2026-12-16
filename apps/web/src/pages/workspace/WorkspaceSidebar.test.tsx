import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../../lib/i18n";
import { WorkspaceSidebar } from "./WorkspaceSidebar";

function render(plan?: "free" | "active", transactions?: boolean, inventory?: boolean) {
  return renderToStaticMarkup(
    <I18nProvider>
      <MemoryRouter>
        <WorkspaceSidebar
          user={{ name: "Sample Operator", has_password: true }}
          vaults={[]}
          vaultID=""
          switchDisabled={false}
          createDisabled={false}
          signOutDisabled={false}
          onSelectVault={() => {}}
          onNewVault={() => {}}
          onSignOut={() => {}}
          accountTools={null}
          plan={plan}
          transactions={
            transactions == null ? undefined : { active: transactions, onChange: () => {} }
          }
          inventory={inventory == null ? undefined : { active: inventory, onOpen: () => {} }}
        />
      </MemoryRouter>
    </I18nProvider>,
  );
}

test("transactions appear beside the ledger only when the book allows them", () => {
  assert.doesNotMatch(render(), /Transactions/);
  assert.match(render(undefined, false), /Transactions/);
  const current = render(undefined, true).match(/<a [^>]*aria-current="page"[^>]*>.*?<\/a>/g);
  assert.equal(current?.length, 1);
  assert.match(current[0], /Transactions/);
});

test("inventory stays hidden without access and is the only active link when selected", () => {
  assert.doesNotMatch(render(), /Inventory/);
  const current = render(undefined, false, true).match(
    /<a [^>]*aria-current="page"[^>]*>.*?<\/a>/g,
  );
  assert.equal(current?.length, 1);
  assert.match(current[0], /Inventory/);
});

test("allowed transactions and inventory are available regardless of membership", () => {
  for (const plan of [undefined, "free", "active"] as const) {
    const html = render(plan, false, false);
    assert.match(html, /Transactions/);
    assert.match(html, /Inventory/);
  }
});

test("Kaata Pro stays reachable while plan status loads and shows confirmed status inline", () => {
  for (const [plan, expected] of [
    [undefined, "Kaata Pro"],
    ["free", "Kaata Pro<small>Optional</small>"],
    ["active", "Kaata Pro<small>Active</small>"],
  ] as const) {
    const html = render(plan);
    const links = html.match(/<a [^>]*href="\/app\/subscription"[^>]*>.*?<\/a>/g);
    assert.equal(links?.length, 1);
    assert.ok(links[0].endsWith(`${expected}</a>`));
  }
});
