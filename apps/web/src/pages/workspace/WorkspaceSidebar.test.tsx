import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../../lib/i18n";
import { WorkspaceSidebar } from "./WorkspaceSidebar";

function render(
  plan?: "free" | "active",
  transactions?: boolean,
  inventory?: boolean,
  read?: boolean,
) {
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
          onLedger={() => {}}
          dashboard={{ active: false, onOpen: () => {} }}
          onNewVault={() => {}}
          onSignOut={() => {}}
          accountTools={null}
          plan={plan}
          transactions={
            transactions == null ? undefined : { active: transactions, onOpen: () => {} }
          }
          inventory={inventory == null ? undefined : { active: inventory, read, onOpen: () => {} }}
        />
      </MemoryRouter>
    </I18nProvider>,
  );
}

test("transactions appear beside the ledger only when the book allows them", () => {
  assert.doesNotMatch(render(), /Income &amp; expenses/);
  assert.match(render(undefined, false), /Income &amp; expenses/);
  const current = render(undefined, true).match(/<a [^>]*aria-current="page"[^>]*>.*?<\/a>/g);
  assert.equal(current?.length, 1);
  assert.match(current[0], /Income &amp; expenses/);
});

test("inventory stays hidden without access and is the only active link when selected", () => {
  assert.doesNotMatch(render(), /Inventory/);
  const current = render("active", false, true).match(/<a [^>]*aria-current="page"[^>]*>.*?<\/a>/g);
  assert.equal(current?.length, 1);
  assert.match(current[0], /Inventory/);
});

test("the free dashboard and authorized income stay available, transfer is never on Home", () => {
  for (const plan of [undefined, "free", "active"] as const) {
    const html = render(plan, false, false);
    assert.match(html, /Income &amp; expenses/);
    assert.match(html, /Dashboard/);
    assert.doesNotMatch(html, /Transfer/);
    const link = html.match(/<a [^>]*>.*?<\/a>/g)?.find((tag) => tag.includes("Inventory"));
    if (plan === "active") assert.match(link ?? "", /href="#workspace-main"/);
    else if (plan === "free") assert.match(link ?? "", /href="\/app\/subscription"/);
    else assert.equal(link, undefined);
  }
});

test("free accounts get the upgrade prompt above the account menu and a labeled inventory link", () => {
  const html = render("free", false, false);
  const [nav, footer] = html.split("</nav>");
  assert.match(nav, /Inventory.*Kaata Gold/);
  assert.equal(footer.match(/href="\/app\/subscription"/g)?.length, 1);
  assert.match(
    footer,
    /workspace-sidebar-footer.*workspace-upgrade.*Upgrade to Kaata Gold.*Get Gold.*workspace-sidebar-account/,
  );
  assert.doesNotMatch(footer, /Optional|Manage subscription/);
});

test("a Free seat with stock visibility opens the real inventory", () => {
  const html = render("free", false, true, true);
  assert.match(html, /href="#workspace-main"[^>]*aria-current="page"[^>]*>.*?Inventory/);
  assert.doesNotMatch(html.split("</nav>")[0], /Inventory.*Kaata Gold/);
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
