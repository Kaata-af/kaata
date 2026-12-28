import { readFileSync } from "node:fs";

const registry = new URL("./release-sources.json", import.meta.url);
export const releaseSources = JSON.parse(readFileSync(registry, "utf8"));

// A source is registered before building. Add artifact identities from verified
// build receipts as they become available. Store APIs don't expose Git hashes.
export function releaseSource(app, records = releaseSources) {
  const matches = records.filter((r) => r.version === app.version);
  if (matches.length !== 1)
    throw new Error("Release restricted to one registered source per version.");
  const row = matches[0];
  if (
    !/^[0-9a-f]{40}$/.test(row.commit) ||
    app.android?.package !== "af.kaata.app" ||
    app.ios?.bundleIdentifier !== "af.kaata.app" ||
    app.android.versionCode !== row.androidCode ||
    app.ios.buildNumber !== row.iosBuild ||
    records.some(
      (r) => r !== row && (r.androidCode === row.androidCode || r.iosBuild === row.iosBuild),
    )
  )
    throw new Error("Release restricted to the registered Kaata version and unique native builds.");
  for (const build of [row.android, row.ios]) {
    if (build && build.commit !== row.commit) {
      throw new Error("Both platform builds must come from the registered commit.");
    }
  }
  return row;
}

export function checkSource(app, sourceCommit, records) {
  const row = releaseSource(app, records);
  if (sourceCommit !== row.commit)
    throw new Error("Build source differs from the registered commit.");
  return row;
}

export function checkBundle(app, sha256, records) {
  const row = releaseSource(app, records);
  if (!/^[a-f0-9]{64}$/.test(sha256) || row.android?.sha256 !== sha256)
    throw new Error("AAB differs from the registered Android build.");
}

export function checkAppleBuild(app, id, records) {
  const row = releaseSource(app, records);
  if (!id || row.ios?.ascBuildId !== id)
    throw new Error("App Store Connect build differs from the registered iOS build.");
}
