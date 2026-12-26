import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import { savedAppearance, saveAppearance } from "../../lib/appearance";
import { AppearanceCards, AppearanceRow } from "./AppearanceChoice";

const words = {
  en: ["Appearance", "Light", "Dark", "Auto"],
  fa: ["رنگ صفحه", "روشن", "تاریک", "خودکار"],
  ps: ["د پاڼې رنګ", "روښانه", "تیاره", "اتومات"],
};

function inBrowser(run: (values: Map<string, string>, changes: () => number) => void) {
  const originals = ["window", "localStorage"].map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  const values = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
  let changes = 0;
  const window = Object.assign(new EventTarget(), { localStorage, sessionStorage: localStorage });
  window.addEventListener("kaata:appearance", () => changes++);
  Object.defineProperty(globalThis, "window", { configurable: true, value: window });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: localStorage });
  try {
    run(values, () => changes);
  } finally {
    for (const [name, original] of originals)
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
  }
}

test("the menu and the preferences offer the same three looks in each language", () => {
  inBrowser((values) => {
    for (const [lang, [label, ...looks]] of Object.entries(words)) {
      values.set("kaata_lang", lang);
      for (const choice of [<AppearanceRow />, <AppearanceCards />]) {
        const html = renderToStaticMarkup(<I18nProvider>{choice}</I18nProvider>);
        assert.ok(html.includes(`role="group" aria-label="${label}"`), html);
        const buttons = html.match(/<button.*?<\/button>/g)!;
        assert.deepEqual(
          buttons.map((button) => button.replace(/<[^>]*>/g, "")),
          looks,
        );
        assert.deepEqual(
          buttons.map((button) => button.includes('aria-pressed="true"')),
          [true, false, false],
          "Kaata starts in the light look",
        );
      }
    }
  });
});

test("a choice stays in this browser, and light leaves nothing behind", () => {
  inBrowser((values, changes) => {
    assert.equal(savedAppearance(), "light");
    saveAppearance("dark");
    assert.equal(savedAppearance(), "dark");
    saveAppearance("system");
    assert.equal(savedAppearance(), "system");
    values.set("kaata_web_appearance", "purple");
    assert.equal(savedAppearance(), "light");
    saveAppearance("light");
    assert.equal(values.size, 0);
    assert.equal(changes(), 3, "every choice is announced to the open page");
  });
});
