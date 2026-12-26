// What to call a row of the active sessions. The web has the same words in
// sessions-copy.ts.

import type { AccountDevice } from "./auth";
import { type LocaleCode, tIn } from "./i18n";
import { faDigits } from "./jalali";

// The words the server chooses from (internal/auth/browser_label.go). In Dari
// and Pashto they use the same letters as the text around them, so a line
// never turns its direction halfway.
const names: Record<string, [en: string, fa: string, ps: string]> = {
  chrome: ["Chrome", "کروم", "کروم"],
  safari: ["Safari", "سفاری", "سفاري"],
  firefox: ["Firefox", "فایرفاکس", "فایرفاکس"],
  edge: ["Edge", "ایج", "اېج"],
  opera: ["Opera", "اوپرا", "اوپرا"],
  samsung: ["Samsung Internet", "مرورگر سامسونگ", "د سامسنګ براوزر"],
  mi: ["Mi Browser", "مرورگر شیائومی", "د شیاومي براوزر"],
  uc: ["UC Browser", "مرورگر یوسی", "یو سي براوزر"],
  yandex: ["Yandex", "یاندکس", "یانډکس"],
  vivaldi: ["Vivaldi", "ویوالدی", "ویوالډي"],
  duckduckgo: ["DuckDuckGo", "داک‌داک‌گو", "ډک‌ډک‌ګو"],
  instagram: ["Instagram", "انستاگرام", "انسټاګرام"],
  messenger: ["Messenger", "مسنجر", "مسنجر"],
  facebook: ["Facebook", "فیسبوک", "فېسبوک"],
  tiktok: ["TikTok", "تیک‌تاک", "ټيک‌ټاک"],
  telegram: ["Telegram", "تلگرام", "ټیلیګرام"],
  windows: ["Windows", "ویندوز", "وینډوز"],
  mac: ["Mac", "مک", "مک"],
  linux: ["Linux", "لینوکس", "لینکس"],
  chromeos: ["Chromebook", "کروم‌بوک", "کروم‌بوک"],
  android: ["Android", "اندروید", "انډرایډ"],
  iphone: ["iPhone", "آیفون", "آیفون"],
  ipad: ["iPad", "آیپد", "آیپېډ"],
};

const COLUMN = { en: 0, fa: 1, ps: 2 };

function named(word: string | null, locale: LocaleCode): string | undefined {
  return word === null ? undefined : names[word.toLowerCase()]?.[COLUMN[locale]];
}

export function deviceName(device: AccountDevice, locale: LocaleCode): string {
  if (device.platform === "unknown") return tIn(locale, "account.devices.unknown");
  if (device.platform !== "web") {
    return (
      named(device.model, locale) ??
      device.model ??
      tIn(locale, `security.sessions.${device.platform}`)
    );
  }
  const browser = named(device.browser, locale);
  const system = named(device.system, locale);
  if (browser && system) return tIn(locale, "security.sessions.in", { browser, system });
  if (browser) return browser;
  if (system) return tIn(locale, "security.sessions.browserIn", { system });
  if (device.sessions === 1) return tIn(locale, "account.devices.web");
  const n = locale === "en" ? device.sessions : faDigits(device.sessions);
  return tIn(locale, "security.sessions.browsers", { n });
}
