import assert from "node:assert/strict";
import { test } from "node:test";
import {
  detectLanguage,
  isRtlLanguage,
  languageForLocale,
  pricingLinkLanguage,
} from "./language.ts";

test("only canonical localized Gold comparison links set a one-visit language", () => {
  for (const lang of ["en", "fa", "ps"])
    assert.equal(pricingLinkLanguage(new URL(`https://kaata.af/?lang=${lang}#pricing`)), lang);
  for (const path of [
    "/",
    "/#pricing",
    "/?lang=ps",
    "/?lang=fa#product",
    "/?lang=fa&lang=ps#pricing",
    "/?lang=de#pricing",
    "/?lang=fa&next=/app#pricing",
    "/app?lang=fa#pricing",
    "/inventory?lang=ps#pricing",
  ])
    assert.equal(pricingLinkLanguage(new URL(path, "https://kaata.af")), undefined, path);
});

test("Pashto, Dari and English locale tags normalize consistently", () => {
  for (const tag of ["ps", "ps-AF", "PS_af", " ps-AF "]) assert.equal(languageForLocale(tag), "ps");
  for (const tag of ["fa", "fa-AF", "prs", "prs-AF"]) assert.equal(languageForLocale(tag), "fa");
  assert.equal(languageForLocale("en-US"), "en");
  for (const tag of ["pseudolocale", "farsi", "de", ""])
    assert.equal(languageForLocale(tag), undefined);
  assert.equal(isRtlLanguage("ps"), true);
  assert.equal(isRtlLanguage("fa"), true);
  assert.equal(isRtlLanguage("en"), false);
});

test("persisted choices win and browser preference order chooses the first supported language", () => {
  assert.equal(detectLanguage("ps", ["en-US", "fa-AF"]), "ps");
  assert.equal(detectLanguage("en", ["ps-AF"]), "en");
  assert.equal(detectLanguage("fa", ["ps-AF"]), "fa");
  assert.equal(detectLanguage(null, ["de-DE", "ps-AF", "fa"]), "ps");
  assert.equal(detectLanguage("unknown", ["prs-AF", "ps"]), "fa");
  assert.equal(detectLanguage(null, ["en-US", "ps"]), "en");
  assert.equal(detectLanguage(null, []), "en");
});
