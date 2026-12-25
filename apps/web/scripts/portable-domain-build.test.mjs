import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

test("web production packages each shared mobile domain module", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  // Any page may import one directly, so read all of them and not just the shared list.
  const source = fileURLToPath(new URL("../src", import.meta.url));
  const domain = globSync("**/*.{ts,tsx}", { cwd: source })
    .filter((path) => !/\.test\.tsx?$/.test(path))
    .map((path) => read("../src/" + path.replaceAll("\\", "/")))
    .join("\n");
  const copyInputs = read("../Dockerfile").replace(/\\\r?\n/g, " ");
  const allowed = new Set(read("../Dockerfile.dockerignore").split(/\r?\n/));
  const copies = new Set(
    copyInputs
      .split(/\r?\n/)
      .filter((line) => line.startsWith("COPY "))
      .flatMap((line) => line.split(/\s+/)),
  );
  const modules = [...domain.matchAll(/from "(?:\.\.\/)+mobile\/lib\/([^"\n]+)"/g)];
  assert.ok(modules.length, "Expected portable mobile imports");
  // The production typecheck also needs indirect imports (including import type).
  // A Set lets us visit each module only once, even for cyclic dependencies.
  const files = new Set(modules.map(([, name]) => `apps/mobile/lib/${name}.ts`));
  for (const path of files) {
    assert.ok(allowed.has(`!${path}`), `${path} must enter the Docker build context`);
    assert.ok(copies.has(path), `${path} must be copied into the web builder`);
    const { importedFiles } = ts.preProcessFile(read(`../../../${path}`));
    for (const { fileName } of importedFiles) {
      if (!fileName.startsWith(".")) continue;
      const dependency = posix.join(posix.dirname(path), fileName);
      files.add(dependency.endsWith(".ts") ? dependency : `${dependency}.ts`);
    }
  }
});
