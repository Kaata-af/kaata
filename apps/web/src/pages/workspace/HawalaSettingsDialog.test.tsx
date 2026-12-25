import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import { hawalaCopy, hawalaSettings, type HawalaSettings } from "../../lib/mobile-domain";
import { HawalaSettingsDialog } from "./HawalaSettingsDialog";

function render(initial: HawalaSettings) {
  return renderToStaticMarkup(
    <I18nProvider>
      <HawalaSettingsDialog
        vault="00000000-0000-4000-8000-000000000001"
        initial={initial}
        online
        onClose={() => {}}
        onDenied={() => {}}
        onUpdate={() => {}}
      />
    </I18nProvider>,
  );
}

test("hawala settings default to commission entry and restore both amount modes in each language", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  try {
    for (const lang of ["en", "fa", "ps"] as const) {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: { localStorage: { getItem: () => lang } },
      });
      const legacy: HawalaSettings = {
        ...hawalaSettings({ revision: 0 }, "shamsi"),
        format: "text",
        company: "My Exchange",
        revision: 2,
      };
      delete legacy.amount_mode;
      const [commission, sides] = {
        en: ["Amount + commission", "Sender + recipient amounts"],
        fa: ["مبلغ + کمیشن", "مبلغ فرستنده و گیرنده"],
        ps: ["مبلغ + کمېشن", "د لېږونکي او اخیستونکي مبلغونه"],
      }[lang];
      for (const mode of [undefined, "commission", "sides"] as const) {
        const initial = mode ? hawalaSettings({ ...legacy, amount_mode: mode }, "shamsi") : legacy;
        const html = render(initial);
        const [choice] = html.split('class="hawala-calendar-choice"');
        assert.ok(choice.includes(hawalaCopy[lang].settings));
        assert.ok(choice.includes('aria-describedby="hawala-amount-hint"'));
        assert.ok(
          choice.includes('aria-pressed="' + (mode !== "sides") + '">' + commission + "</button>"),
        );
        assert.ok(
          choice.includes('aria-pressed="' + (mode === "sides") + '">' + sides + "</button>"),
        );
        assert.equal(choice.includes(lang === "en" ? "15,100" : "۱۵٬۱۰۰"), mode === "sides");
        assert.match(html, /hawala-message/);
        assert.match(html, /My Exchange/);
        assert.doesNotMatch(html, /whatsapp:|wa\.me|t\.me|role="alert"/);
      }
    }
  } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
