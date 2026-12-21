import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider, type Lang } from "../../lib/i18n";
import { readWebEntryPreset, setWebEntryPreset } from "../../lib/web-entry-action-labels";
import { WebEntryActionSetting } from "./WebEntryActionSetting";
import { WorkspaceModal } from "./WorkspaceModal";
import { workspaceCopy } from "./copy";

test("tally labels persist locally and keep payments incoming and debts outgoing", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const values = new Map([["kaata_lang", "fa"]]);
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  const browser = Object.assign(new EventTarget(), { localStorage, sessionStorage: localStorage });
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  const setting = (lang: Lang) =>
    renderToStaticMarkup(<WebEntryActionSetting lang={lang} disabled={false} />);
  const editor = (direction: "payment" | "debt") =>
    renderToStaticMarkup(
      <I18nProvider>
        <WorkspaceModal
          ledger={null}
          modal={{
            kind: "entry",
            person: {
              relationship_id: "customer",
              user_id: "user",
              name: "Customer",
              phone_e164: null,
              default_entry_currency: null,
              archived_at: null,
              read_only: false,
              read_only_reason: null,
            },
            direction,
          }}
          c={workspaceCopy.fa}
          onClose={() => {}}
          onSaved={async () => {}}
        />
      </I18nProvider>,
    );
  try {
    assert.match(setting("en"), /↓ I received \/ ↑ I gave \(Default\)/);
    for (const [preset, incoming, outgoing] of [
      ["customer", "طلب", "گرفت"],
      ["account", "بنام", "گرفت"],
      ["role", "طلبکار", "بدهکار"],
    ] as const) {
      setWebEntryPreset(preset);
      assert.equal(readWebEntryPreset(), preset);
      assert.ok(setting("fa").includes(`↓ ${incoming} / ↑ ${outgoing}`));
      for (const [direction, label, actionClass] of [
        ["payment", incoming, "received"],
        ["debt", outgoing, "gave"],
      ] as const) {
        const html = editor(direction);
        assert.ok(html.includes(`<h2 id="workspace-modal-title">${label}</h2>`));
        assert.match(
          html,
          new RegExp(`aria-pressed="true" class="${actionClass}">.*?</svg> ${label}</button>`),
        );
      }
    }
    assert.ok(setting("ps").includes("↓ پور ورکوونکی / ↑ پوروړی"));
    assert.ok(setting("en").includes("↓ Creditor / ↑ Debtor"));
    localStorage.setItem("kaata_entry_action_preset", "unknown");
    assert.equal(readWebEntryPreset(), "default");
    assert.match(editor("payment"), /<h2 id="workspace-modal-title">گرفتم<\/h2>/);
    localStorage.setItem = () => {
      throw new Error("Storage unavailable");
    };
    assert.throws(() => setWebEntryPreset("customer"), /Storage unavailable/);
    assert.equal(readWebEntryPreset(), "default");
  } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
