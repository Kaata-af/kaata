import assert from "node:assert/strict";
import test from "node:test";
import { checkAppleBuild, checkBundle, checkSource, releaseSources } from "./release-source.mjs";

const row = releaseSources.find((r) => r.version === "3.2.1");
const app = {
  version: "3.2.1",
  android: { package: "af.kaata.app", versionCode: 117 },
  ios: { bundleIdentifier: "af.kaata.app", buildNumber: "78" },
};
const other = "d".repeat(40);

test("both checked artifacts belong to the same registered source", () => {
  checkSource(app, row.commit);
  checkAppleBuild(app, row.ios.ascBuildId);
  checkBundle(app, row.android.sha256);
});
test("a version cannot be registered again for different code", () => {
  assert.throws(
    () => checkSource(app, row.commit, [row, { ...row, commit: other }]),
    /one registered/,
  );
});
test("wrong build source is refused", () => {
  assert.throws(() => checkSource(app, other), /differs/);
});
test("a split between platforms blocks either platform", () => {
  for (const key of ["android", "ios"]) {
    const rows = [{ ...row, [key]: { ...row[key], commit: other } }];
    assert.throws(() => checkAppleBuild(app, row.ios.ascBuildId, rows), /Both platform/);
    assert.throws(() => checkBundle(app, row.android.sha256, rows), /Both platform/);
  }
});
test("an unknown version, artifact or native build is refused", () => {
  assert.throws(() => checkSource({ ...app, version: "0.0.0" }, row.commit));
  assert.throws(() => checkAppleBuild(app, "unknown"));
  assert.throws(() => checkBundle(app, "a".repeat(64)));
  assert.throws(() => checkSource({ ...app, ios: { ...app.ios, buildNumber: "77" } }, row.commit));
});
