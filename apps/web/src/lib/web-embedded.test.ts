import assert from "node:assert/strict";
import { test } from "node:test";
import { chromeIntent, detectEmbeddedBrowser } from "./web-embedded";

const android =
  "Mozilla/5.0 (Linux; Android 13; SM-A135F Build/TP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36";
const chrome =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const webkit =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";

test("finds the browsers inside other apps, where Google refuses to sign in", () => {
  assert.equal(
    detectEmbeddedBrowser({ userAgent: `${android} [FB_IAB/FB4A;FBAV/490.0.0.0;]` }),
    "android",
  );
  assert.equal(detectEmbeddedBrowser({ userAgent: android }), "android");
  assert.equal(
    detectEmbeddedBrowser({ userAgent: `${chrome} Instagram 360.0.0 Android` }),
    "android",
  );
  assert.equal(
    detectEmbeddedBrowser({ userAgent: `${webkit} Mobile/22B83 [FBAN/FBIOS;FBAV/490.0]` }),
    "ios",
  );
  assert.equal(detectEmbeddedBrowser({ userAgent: `${webkit} Mobile/22B83` }), "ios");
});

test("leaves real browsers, computers and the installed web app alone", () => {
  assert.equal(detectEmbeddedBrowser({ userAgent: chrome }), null);
  assert.equal(
    detectEmbeddedBrowser({ userAgent: `${webkit} Version/18.1 Mobile/22B83 Safari/604.1` }),
    null,
  );
  assert.equal(
    detectEmbeddedBrowser({ userAgent: `${webkit} CriOS/131.0 Mobile/22B83 Safari/604.1` }),
    null,
  );
  assert.equal(
    detectEmbeddedBrowser({ userAgent: `${webkit} Mobile/22B83`, standalone: true }),
    null,
  );
  assert.equal(
    detectEmbeddedBrowser({
      userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0 Safari/537.36",
    }),
    null,
  );
  assert.equal(detectEmbeddedBrowser({}), null);
});

test("opens the same page in Chrome, with where to go after signing in", () => {
  const link = chromeIntent("https://kaata.af/app?return=%2Fapp%2Fsubscription");
  assert.ok(
    link.startsWith(
      "intent://kaata.af/app?return=%2Fapp%2Fsubscription#Intent;scheme=https;package=com.android.chrome;",
    ),
  );
  assert.ok(link.includes(encodeURIComponent("https://kaata.af/app?return=%2Fapp%2Fsubscription")));
});
