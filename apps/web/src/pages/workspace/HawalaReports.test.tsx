import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import { hawalaCommissionCopy, hawalaCopy, type HawalaRecord } from "../../lib/mobile-domain";
import { HawalaCashRows } from "./HawalaCash";
import { HawalaHistory } from "./HawalaHistory";
import { allHawalas, daybookHawalaCash, journalView } from "./hawala-journal-model";

const row: HawalaRecord = {
  id: crypto.randomUUID(),
  revision: 1,
  direction: "sent",
  number: "2107",
  origin: "کابل",
  destination: "خوست",
  district: "",
  occurred_at_ms: Date.now(),
  currency: "AFN",
  amount_minor: 123450,
  sender: { name: "سیلاب", phone: "0700123456", father_name: "احمد" },
  recipient: { name: "قمرالله", phone: "" },
};

function reports(rows: HawalaRecord[]) {
  const journal = renderToStaticMarkup(
    <I18nProvider>
      <HawalaHistory
        view={journalView(rows, allHawalas, "", "")}
        route=""
        limit={10}
        settings={null}
        onRoute={() => {}}
        onOpen={() => {}}
        more={() => {}}
        reset={() => {}}
      />
    </I18nProvider>,
  );
  const cash = renderToStaticMarkup(
    <I18nProvider>
      <HawalaCashRows view={daybookHawalaCash(rows, allHawalas, "")} limit={10} />
    </I18nProvider>,
  );
  return { journal, cash };
}

test("journal roles stay with Latin names even on a cancelled hawala", () => {
  const { journal } = reports([{
    ...row,
    cancelled: true,
    sender: { ...row.sender, name: "Aziz" },
    recipient: { ...row.recipient, name: "Omar" },
  }]);
  assert.match(journal, /Sender · <bdi>Aziz<\/bdi>.*Recipient · <bdi>Omar<\/bdi>/s);
});

test("the journal marks what has not arrived, what was refused and a number used twice", () => {
  const unsent = { id: crypto.randomUUID(), state: "waiting", deferred: false };
  const html = (more: object) => reports([{ ...row, ...more } as HawalaRecord]).journal;
  assert.doesNotMatch(html({}), /Not sent yet|Not accepted/);
  assert.match(html({ unsent }), /Not sent yet/);
  assert.match(html({ unsent: { ...unsent, state: "refused" } }), /Not accepted/);
  const view = journalView([row], allHawalas, "", "");
  const twice = renderToStaticMarkup(
    <I18nProvider>
      <HawalaHistory
        view={view}
        route=""
        limit={10}
        settings={null}
        repeated={new Set([row.id])}
        onRoute={() => {}}
        onOpen={() => {}}
        more={() => {}}
        reset={() => {}}
      />
    </I18nProvider>,
  );
  assert.match(twice, /Number used twice/);
});

test("the journal shows what the accounts say about a hawala, once for the same words", () => {
  const list = (words: [string, string][]) =>
    renderToStaticMarkup(
      <I18nProvider>
        <HawalaHistory
          view={journalView([row], allHawalas, "", "")}
          notes={new Map([[row.id, new Map(words)]])}
          route=""
          limit={10}
          settings={null}
          onRoute={() => {}}
          onOpen={() => {}}
          more={() => {}}
          reset={() => {}}
        />
      </I18nProvider>,
    );
  const own = "برای نادر شاه";
  assert.equal(list([["a", own]]).split(own).length, 2);
  assert.equal(
    list([
      ["a", own],
      ["b", own],
    ]).split(own).length,
    2,
  );
  assert.match(
    list([
      ["a", own],
      ["b", "Herat"],
    ]),
    /نادر شاه<\/bdi> · <bdi>Herat/,
  );
  assert.doesNotMatch(list([]), /hawala-row-note/);
});

test("the journal and Daybook explain the commission method, principal and actual amounts in all languages", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  try {
    for (const lang of ["en", "fa", "ps"] as const) {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: { localStorage: { getItem: () => lang } },
      });
      const fee = hawalaCommissionCopy[lang],
        t = hawalaCopy[lang];
      for (const payer of ["sender", "recipient"] as const) {
        const active = { ...row, commission_minor: 10050, commission_payer: payer };
        const cancelled = {
          ...active,
          id: crypto.randomUUID(),
          revision: 2,
          number: "111",
          commission_minor: 7890,
          cancelled: true,
        };
        const { journal, cash } = reports([active, cancelled]);
        for (const html of [journal, cash]) {
          assert.ok(html.includes(fee.commission));
          assert.ok(html.includes(payer === "recipient" ? fee.deducted : fee.separate));
          assert.ok(html.includes("1,234.50 AFN"));
          assert.ok(html.includes(payer === "recipient" ? "1,134 AFN" : "1,335 AFN"));
          assert.ok(html.includes("100.50 AFN"));
          assert.doesNotMatch(html, /78\.90|179\.40/);
        }
        assert.ok(journal.includes(t.cancelled));
        assert.match(journal, /hawala-commission-total/);
        assert.doesNotMatch(cash, /hawala-commission-total/);
        assert.ok(cash.includes(t.cashIn) && cash.includes(t.cashOut));
        assert.match(cash, /\+100\.50/);
        assert.doesNotMatch(cash, /0700123456|احمد|#111/);
      }
      const legacy = reports([row]);
      assert.ok(!legacy.journal.includes(fee.commission) && !legacy.cash.includes(fee.commission));
    }
  } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
