import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../../lib/i18n";
import { WorkspaceSidebar } from "./WorkspaceSidebar";

function render(plan?: "trial" | "active") {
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
        />
      </MemoryRouter>
    </I18nProvider>,
  );
}

test("Kaata Pro stays reachable while plan status loads and shows confirmed status inline", () => {
  for (const [plan, expected] of [
    [undefined, "Kaata Pro"],
    ["trial", "Kaata Pro<small>Free trial</small>"],
    ["active", "Kaata Pro<small>Active</small>"],
  ] as const) {
    const html = render(plan);
    const links = html.match(/<a [^>]*href="\/app\/subscription"[^>]*>.*?<\/a>/g);
    assert.equal(links?.length, 1);
    assert.ok(links[0].endsWith(`${expected}</a>`));
  }
});
