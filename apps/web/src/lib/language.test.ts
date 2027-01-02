import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canonicalHref,
  detectLanguage,
  inLanguage,
  isRtlLanguage,
  isSitePath,
  languageForLocale,
  pricingLinkLanguage,
  siteAddress,
  visitorLanguage,
} from "./language.ts";

const address = (path: string) => siteAddress(new URL(path, "https://kaata.af"));

test("a public page has one address for each language", () => {
  for (const [typed, base, lang, href] of [
    ["/af", "/af", "fa", "/af"],
    ["/af/", "/af", "fa", "/af"],
    ["/fa/hawala", "/af", "fa", "/af/hawala"],
    ["/ps/hawala#hawala-demo", "/ps", "ps", "/ps/hawala#hawala-demo"],
    ["/PS/inventory?s=fb-shop", "/ps", "ps", "/ps/inventory?s=fb-shop"],
    ["/en", "/en", "en", "/en"],
    // The older way to ask for a language, on any page and beside other details.
    ["/?lang=ps", "/ps", "ps", "/ps"],
    ["/inventory?lang=fa", "/af", "fa", "/af/inventory"],
    ["/hawala?s=fb&lang=EN#hawala-demo", "/en", "en", "/en/hawala?s=fb#hawala-demo"],
  ])
    assert.deepEqual(address(typed), { base, lang, href }, typed);
  for (const path of ["/", "/hawala?s=ad", "/?lang=de", "/affiliate", "/england", "/app?lang=ps"])
    assert.deepEqual(address(path), { base: "", href: path }, path);
  // The links in Gold banners keep the address the phone app gave them.
  for (const lang of ["en", "fa", "ps"])
    assert.deepEqual(address(`/?lang=${lang}#pricing`), {
      base: "",
      href: `/?lang=${lang}#pricing`,
    });
});

test("accounts, bills and invitations lose a language that someone put before them", () => {
  for (const path of [
    "/app",
    "/app/hawala?new=1",
    "/i/token",
    "/t/token",
    "/v/token",
    "/v2/token",
    "/v3/token#entry",
    "/admin",
  ])
    assert.deepEqual(address("/ps" + path), { base: "", href: path, elsewhere: true }, path);
  assert.equal(address("/ps/invite").elsewhere, undefined);
});

test("the addresses people guess for Kaata on a computer lead to the workspace", () => {
  for (const path of ["/web", "/Web/", "/login", "/af/web", "/PS/web/", "/en/login"])
    assert.deepEqual(address(path), { base: "", href: "/app", elsewhere: true }, path);
  assert.equal(address("/af/web?s=wa#x").href, "/app?s=wa#x");
  for (const path of ["/website", "/web/shop", "/app/web", "/af", "/"])
    assert.equal(address(path).elsewhere, undefined, path);
});

test("the plain address is the one search engines keep for Dari and for the legal pages", () => {
  assert.equal(canonicalHref("", "/"), "https://kaata.af/");
  assert.equal(canonicalHref("/af", "/hawala/"), "https://kaata.af/hawala");
  assert.equal(canonicalHref("/ps", "/"), "https://kaata.af/ps");
  assert.equal(canonicalHref("/en", "/Inventory"), "https://kaata.af/en/inventory");
  assert.equal(canonicalHref("/ps", "/terms"), "https://kaata.af/terms");
});

test("picking a language keeps the page, the campaign and the place on the page", () => {
  const at = (path: string) => new URL(path, "https://kaata.af");
  assert.equal(inLanguage("ps", at("/")), "/ps");
  assert.equal(inLanguage("fa", at("/hawala?s=fb&lang=en#journal")), "/af/hawala?s=fb#journal");
  assert.equal(inLanguage("en", at("/?lang=fa#pricing")), "/en#pricing");
  for (const path of ["/", "/Hawala/", "/privacy"]) assert.ok(isSitePath(path), path);
  for (const path of ["/app", "/i/token", "/v3/token", "/unknown"])
    assert.ok(!isSitePath(path), path);
});

test("a new visitor reads Dari, or Pashto when the phone asks for it, but never English", () => {
  assert.equal(visitorLanguage(null, ["en-US", "en"]), "fa");
  assert.equal(visitorLanguage(null, []), "fa");
  assert.equal(visitorLanguage(null, ["de-DE"]), "fa");
  assert.equal(visitorLanguage(null, ["en-US", "ps-AF"]), "ps");
  assert.equal(visitorLanguage(null, ["fa-AF", "ps-AF"]), "fa");
  assert.equal(visitorLanguage("unknown", ["en"]), "fa");
  // Someone who picked English keeps it.
  assert.equal(visitorLanguage("en", ["fa-AF"]), "en");
  assert.equal(visitorLanguage("ps", ["en-US"]), "ps");
});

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
