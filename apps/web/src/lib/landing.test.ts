import assert from "node:assert/strict";
import { test } from "node:test";
import { landingWorkspace, startingPoint, type LandingPage } from "./landing";

const pages: LandingPage[] = ["home", "personal", "inventory", "hawala"];

test("a phone goes straight to its own store, from every page an ad can open", () => {
  for (const page of pages) assert.equal(startingPoint(page, "android"), "play", page);
  for (const page of ["home", "personal", "inventory"] as const)
    assert.equal(startingPoint(page, "ios"), "appstore", page);
  // Kaata for iPhone has no hawalas yet. Until it does, the web journal opens.
  assert.equal(startingPoint("hawala", "ios"), "web");
  assert.equal(startingPoint("home", "other"), "download");
});

test("a computer opens the counter tools, and shows the code for the phone app", () => {
  assert.deepEqual(
    pages.map((page) => startingPoint(page, null)),
    ["download", "download", "web", "web"],
  );
  assert.deepEqual(pages.map(landingWorkspace), ["/app", "/app", "/app/inventory", "/app/hawala"]);
});
