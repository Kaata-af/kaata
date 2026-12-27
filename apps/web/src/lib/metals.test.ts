import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MetalMark } from "../components/MetalMark";
import {
  CURRENCIES,
  getCurrencyNameForLocale,
  metalHint,
  metalOf,
  metalUnitLabel,
  searchCurrencies,
} from "./mobile-domain";
import { billCurrencyLabel } from "./shared-ledger";

const metals = ["AUM", "XAU", "AGM", "XAG"];
const languages = ["en", "fa", "ps"] as const;

// A customer opens one bill in the app, on kaata.af and on the server's page.
// The app and the website share a list; the server has a copy.
test("gold and silver have the same names and sign in the app, on the website and on the server", () => {
  const server = readFileSync(
    new URL("../../../backend/internal/metal/metal.go", import.meta.url),
    "utf8",
  );
  // It spells the invisible mark in front of "mg" out.
  const spelled = (text: string) => text.replace("\u200f", "\\u200f");
  const own = CURRENCIES.filter(({ unit }) => unit);
  assert.deepEqual(
    own.map(({ code }) => code),
    metals,
  );
  for (const { code, unit } of own) {
    const words = Object.values(unit!).map((text) => `"${spelled(text)}"`);
    assert.ok(server.includes(`"${code}": {${words.join(", ")}},`), code);
    for (const lang of languages) {
      assert.equal(metalUnitLabel(code, lang), unit![lang]);
      assert.equal(billCurrencyLabel(code, "AUM", lang), unit![lang]);
    }
    const drawing = renderToStaticMarkup(createElement(MetalMark, { code, size: 32 }));
    const parts = [...drawing.matchAll(/ (?:d|fill|stroke)="([^"]+)"/g)].map(([, value]) => value);
    assert.equal(parts.length, 5);
    for (const part of parts) assert.ok(server.includes(`"${part}"`), `${code}: ${part}`);
  }
  assert.equal(renderToStaticMarkup(createElement(MetalMark, { code: "USD" })), "");
});

test("a metal is found by the words of a bazaar, and no name shows its code", () => {
  const first = (words: string, lang: (typeof languages)[number]) =>
    searchCurrencies(words, lang)
      .slice(0, 2)
      .map(({ code }) => code);
  for (const lang of languages) {
    const [gold, silver] = { en: ["gold", "silver"], fa: ["طلا", "نقره"], ps: ["سره زر", "سپین زر"] }[lang];
    assert.deepEqual(first(gold, lang), ["AUM", "XAU"], gold);
    assert.deepEqual(first(silver, lang), ["AGM", "XAG"], silver);
    for (const code of metals) {
      const metal = metalOf(code) === "gold" ? gold : silver;
      const name = getCurrencyNameForLocale(code, lang);
      assert.ok(name.toLowerCase().includes(metal), name);
      assert.ok(metalUnitLabel(code, lang).includes(metal), name);
      assert.ok(metalHint(code, lang), name);
      assert.doesNotMatch(name + metalUnitLabel(code, lang), new RegExp(code));
    }
  }
  assert.equal(metalOf("AFN"), null);
  assert.equal(metalHint("AFN", "fa"), null);
  assert.equal(metalUnitLabel("AFN", "fa"), "AFN");
});
