import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

test("web production packages each shared mobile domain module", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  // The builder typechecks tests too, so include every source in its tsconfig.
  const source = fileURLToPath(new URL("../src", import.meta.url));
  const imports = (text) => ts.preProcessFile(text, true, true).importedFiles.map(({ fileName }) => fileName);
  const domain = [
    ...imports(read("../vite.config.ts")),
    ...globSync("**/*.{ts,tsx}", { cwd: source })
      .flatMap((path) => imports(read("../src/" + path.replaceAll("\\", "/")))),
  ];
  const copyInputs = read("../Dockerfile").replace(/\\\r?\n/g, " ");
  const prefix = "apps/mobile/lib/";
  // A stray word between two paths is a file that Docker cannot find, and a
  // file in the wrong folder is one that the build cannot find.
  for (const line of copyInputs.split(/\r?\n/)) {
    const [command, ...paths] = line.trim().split(/\s+/);
    const target = paths.pop();
    if (command !== "COPY" || !paths.some((path) => path.startsWith(prefix))) continue;
    for (const path of paths) {
      assert.match(path, /^apps\/mobile\/lib\/[\w./-]+\.tsx?$/, `Dockerfile copies "${path}"`);
      assert.equal(`${target}${posix.basename(path)}`, `/app/${path}`, "Dockerfile target folder");
    }
  }
  const mobileFiles = (values) => values.filter((file) => file.startsWith(prefix) && /\.tsx?$/.test(file)).sort();
  const allowed = mobileFiles(read("../Dockerfile.dockerignore").split(/\r?\n/)
    .filter((line) => line.startsWith("!")).map((line) => line.slice(1)));
  const copies = mobileFiles(
    copyInputs
      .split(/\r?\n/)
      .filter((line) => line.startsWith("COPY "))
      .flatMap((line) => line.split(/\s+/)),
  );
  const direct = /^(?:\.\.\/)+mobile\/lib\/(.+)$/;
  const modules = domain.map((name) => direct.exec(name)?.[1]).filter(Boolean);
  assert.ok(modules.length, "Expected portable mobile imports");
  // The production typecheck also needs indirect imports (including import type).
  // A Set lets us visit each module only once, even for cyclic dependencies.
  const tsPath = (path) => /\.tsx?$/.test(path) ? path : `${path}.ts`;
  const files = new Set(modules.map((name) => tsPath(prefix + name)));
  for (const path of files) {
    for (const fileName of imports(read(`../../../${path}`))) {
      if (!fileName.startsWith(".")) continue;
      const dependency = posix.join(posix.dirname(path), fileName);
      assert.ok(dependency.startsWith(prefix), `${path} imports ${dependency} outside the portable library`);
      files.add(tsPath(dependency));
    }
  }
  const missing = [...files].filter((path) => !allowed.includes(path) || !copies.includes(path));
  const extra = [...new Set([...copies, ...allowed])].filter((path) => !files.has(path));
  assert.deepEqual({ missing, extra }, { missing: [], extra: [] });
  assert.deepEqual(copies, [...files].sort(), "Dockerfile portable copy inputs");
  assert.deepEqual(allowed, [...files].sort(), "Docker context portable allowlist");
});
