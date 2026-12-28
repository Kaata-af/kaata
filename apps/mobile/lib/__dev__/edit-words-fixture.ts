// The real sentences of editing and deleting in one language, without a phone
// around them. For every test that wants to read what a person would read.
import { getCurrencyUnitForLocale } from "../currency-catalog";
import { compileUI } from "./ui-fixture";
import type { LocaleCode } from "../i18n";

const loaded = new Map<LocaleCode, typeof import("../edit-text")>();

export function editWords(locale: LocaleCode): typeof import("../edit-text") {
  const known = loaded.get(locale);
  if (known) return known;
  const i18n = compileUI("../i18n", {
    "expo-localization": { getLocales: () => [{ languageCode: locale }] },
    "./db": { getAppMeta: async () => null, setAppMeta: async () => {} },
  }) as typeof import("../i18n");
  const money = require("../money");
  const format = compileUI("../format", {
    "./calendar": { getEffectiveCalendar: () => (locale === "en" ? "gregorian" : "jalali") },
    "./currency": { getCurrentCurrencySymbol: () => "AFN" },
    "./i18n": i18n,
    "./jalali": require("../jalali"),
    "./money": money,
  });
  const words = compileUI("../edit-text", {
    "./bidi": require("../bidi"),
    "./currency": { getCurrencyLabel: (code: string) => getCurrencyUnitForLocale(code, locale) },
    "./edit-copy": require("../edit-copy"),
    "./entry-action-labels": {
      getEntryActionPreset: () => "default",
      getEntryActionLabels: () => ({
        incoming: i18n.t("person.action.iReceived"),
        outgoing: i18n.t("person.action.iGave"),
      }),
    },
    "./format": format,
    "./i18n": i18n,
    "./money": money,
  }) as typeof import("../edit-text");
  loaded.set(locale, words);
  return words;
}

/** Without the invisible marks that keep a name or a number in its own direction. */
export const plain = (text: string) => text.replace(/[\u200e\u200f\u2066-\u2069]/g, "").replace(/\u00a0/g, " ");
