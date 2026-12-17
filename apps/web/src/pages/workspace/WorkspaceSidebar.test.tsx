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

test("free accounts get one upgrade button above the account menu, outside book navigation", () => {
  const html = render("free", false, false);
  const [nav, footer] = html.split("</nav>");
  assert.doesNotMatch(nav, /subscription|Kaata Gold/);
  assert.equal(html.match(/href="\/app\/subscription"/g)?.length, 1);
  assert.match(
    footer,
    /workspace-sidebar-footer.*workspace-upgrade.*Upgrade to Kaata Gold.*Get Gold.*workspace-sidebar-account/,
  );
  assert.doesNotMatch(footer, /Optional|Manage subscription/);
});

test("active or unknown membership keeps billing inside Account with no upgrade prompt", () => {
  for (const plan of ["active", undefined] as const) {
    const html = render(plan);
    assert.doesNotMatch(html, /workspace-upgrade|Kaata Gold|Get Gold|Optional|Active/);
    assert.equal(html.match(/href="\/app\/subscription"/g)?.length, 1);
    assert.match(
      html,
      /workspace-sidebar-account.*<\/summary>.*href="\/app\/subscription".*Manage subscription.*<\/details>/,
    );
  }
});
