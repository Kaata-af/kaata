import assert from "node:assert/strict";
import { test } from "node:test";
import { WebApiError } from "./web-auth";
import { parseWebDevices } from "./web-devices";

const row = {
  platform: "web",
  provider: "google",
  current: true,
  last_seen_at_ms: 2_000,
  last_sign_in_at_ms: 1_000,
};

test("the list keeps what the server says about each device, and counts one by default", () => {
  assert.deepEqual(
    parseWebDevices({
      devices: [
        { ...row, browser: "chrome", system: "windows" },
        {
          ...row,
          id: "phone",
          current: false,
          platform: "android",
          app_version: "3.1.1",
          model: "M",
        },
        { ...row, id: "old", current: false, sessions: 9 },
      ],
    }),
    [
      {
        id: undefined,
        platform: "web",
        provider: "google",
        current: true,
        lastSeen: 2_000,
        lastSignIn: 1_000,
        appVersion: undefined,
        browser: "chrome",
        system: "windows",
        model: undefined,
        sessions: 1,
      },
      {
        id: "phone",
        platform: "android",
        provider: "google",
        current: false,
        lastSeen: 2_000,
        lastSignIn: 1_000,
        appVersion: "3.1.1",
        browser: undefined,
        system: undefined,
        model: "M",
        sessions: 1,
      },
      {
        id: "old",
        platform: "web",
        provider: "google",
        current: false,
        lastSeen: 2_000,
        lastSignIn: 1_000,
        appVersion: undefined,
        browser: undefined,
        system: undefined,
        model: undefined,
        sessions: 9,
      },
    ],
  );
});

test("a list that cannot be trusted is refused as a whole", () => {
  for (const value of [
    null,
    {},
    { devices: {} },
    { devices: [] },
    { devices: [null] },
    { devices: [row, row] },
    { devices: [{ ...row, current: false, id: "only" }] },
    // Every row but this one can be signed out, so it needs its name.
    { devices: [row, { ...row, current: false }] },
    { devices: [{ ...row, platform: "toaster" }] },
    { devices: [{ ...row, provider: "facebook" }] },
    { devices: [{ ...row, last_seen_at_ms: 0 }] },
    { devices: [{ ...row, last_sign_in_at_ms: "1000" }] },
    { devices: [{ ...row, model: "x".repeat(81) }] },
    { devices: [{ ...row, sessions: 0 }] },
  ])
    assert.throws(
      () => parseWebDevices(value),
      (error: unknown) => error instanceof WebApiError && error.code === "invalid_response",
      JSON.stringify(value),
    );
});
