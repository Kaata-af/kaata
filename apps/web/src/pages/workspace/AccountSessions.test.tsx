import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import type { WebDevice } from "../../lib/web-devices";
import { DeviceList, timeAgo } from "./AccountSessions";
import { deviceName, sessionsCopy } from "./sessions-copy";

const now = Date.UTC(2026, 11, 26, 12);
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const device = (rest: Partial<WebDevice>): WebDevice => ({
  id: "one",
  platform: "web",
  provider: "google",
  current: false,
  lastSeen: now - 5 * minute,
  lastSignIn: now - day,
  sessions: 1,
  ...rest,
});

test("the last use reads as an age, and as a date after a week", () => {
  const ages = [0, 59_999, minute, 5 * minute, hour, 23 * hour, day, 6 * day];
  assert.deepEqual(
    ages.map((age) => timeAgo(now - age, now, "en")),
    [
      "just now",
      "just now",
      "1 minute ago",
      "5 minutes ago",
      "1 hour ago",
      "23 hours ago",
      "yesterday",
      "6 days ago",
    ],
  );
  // A clock that runs a little behind the server is no reason for nonsense.
  assert.equal(timeAgo(now + hour, now, "en"), "just now");
  assert.equal(timeAgo(now - 9 * day, now, "en"), "on 17 Dec 2026");
  assert.equal(timeAgo(now - 5 * hour, now, "fa"), "۵ ساعت پیش");
  assert.equal(timeAgo(now - 5 * hour, now, "ps"), "۵ ساعته مخکې");
  assert.equal(timeAgo(now - hour, now, "ps"), "۱ ساعت مخکې");
});

test("a row is called what its owner would call it", () => {
  assert.equal(
    deviceName(device({ browser: "chrome", system: "windows" }), "en"),
    "Chrome on Windows",
  );
  assert.equal(deviceName(device({ browser: "safari", system: "iphone" }), "fa"), "سفاری در آیفون");
  assert.equal(
    deviceName(device({ browser: "safari", system: "iphone" }), "ps"),
    "سفاري په آیفون کې",
  );
  assert.equal(deviceName(device({ system: "android" }), "en"), "Browser on Android");
  assert.equal(deviceName(device({ browser: "firefox" }), "en"), "Firefox");
  assert.equal(deviceName(device({}), "en"), "Web browser");
  assert.equal(deviceName(device({ sessions: 12 }), "en"), "Other browsers (12)");
  assert.equal(deviceName(device({ sessions: 12 }), "fa"), "مرورگرهای دیگر (۱۲)");
  assert.equal(deviceName(device({ platform: "android" }), "en"), "Android phone");
  assert.equal(
    deviceName(device({ platform: "android", model: "Xiaomi 2201117TG" }), "fa"),
    "Xiaomi 2201117TG",
  );
  assert.equal(deviceName(device({ platform: "ios", model: "iPad" }), "fa"), "آیپد");
  assert.equal(deviceName(device({ platform: "ios" }), "en"), "iPhone or iPad");
  assert.equal(deviceName(device({ platform: "unknown" }), "en"), "Unknown device");
  // A word this page does not know is no reason to print it.
  assert.equal(
    deviceName(device({ browser: "constructor", system: "toaster" }), "en"),
    "Web browser",
  );
});

test("every name the server can send is written in all three languages", () => {
  const source = readFileSync(
    new URL("../../../../backend/internal/auth/browser_label.go", import.meta.url),
    "utf8",
  );
  const words = new Set([...source.matchAll(/\{"[^"]+", "([a-z]+)"\}/g)].map((match) => match[1]));
  assert.ok(words.size > 20);
  for (const word of words)
    for (const lang of ["en", "fa", "ps"] as const) {
      const name = deviceName(device({ browser: word }), lang);
      assert.notEqual(name, sessionsCopy[lang].browser, `${word} in ${lang}`);
      if (lang !== "en") assert.doesNotMatch(name, /[a-z]/i);
    }
});

test("only other devices can be signed out, and not without a connection", () => {
  const list = (online: boolean) =>
    renderToStaticMarkup(
      <I18nProvider>
        <DeviceList
          online={online}
          now={now}
          onSignOut={() => {}}
          devices={[
            device({ id: undefined, current: true, browser: "chrome", system: "windows" }),
            device({ id: "phone", platform: "android", model: "Pixel 9", appVersion: "3.1.1" }),
            device({ id: "old", sessions: 4 }),
          ]}
        />
      </I18nProvider>,
    );
  const html = list(true);
  assert.equal(html.match(/<button/g)?.length, 2);
  assert.match(html, /This device/);
  assert.match(html, /Active now/);
  assert.match(html, /Kaata app <bdi dir="ltr">3\.1\.1<\/bdi>/);
  assert.match(html, /Last active 5 minutes ago/);
  assert.match(html, /30 days after its last use/);
  assert.equal(list(false).match(/disabled=""/g)?.length, 2);
});
