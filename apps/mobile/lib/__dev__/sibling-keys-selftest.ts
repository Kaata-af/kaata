// Two neighbours with the same React key are mixed up when one of them goes away: it is
// never removed, so it stays on the screen without reacting. That is how the balance
// comparison could not be closed in 3.2.0 to 3.3.3. React only warns about it in development.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

type Element = ts.JsxElement | ts.JsxSelfClosingElement;

function keyOf(element: Element): string | null {
  const opening = ts.isJsxElement(element) ? element.openingElement : element;
  for (const attribute of opening.attributes.properties)
    if (ts.isJsxAttribute(attribute) && attribute.name.getText() === "key")
      return attribute.initializer?.getText().replace(/\s+/g, " ") ?? null;
  return null;
}

/** What one place among the children can become. Its branches exclude each other. */
function branches(node: ts.Node | undefined): Element[] {
  if (!node) return [];
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) return [node];
  if (ts.isJsxExpression(node) || ts.isParenthesizedExpression(node)) return branches(node.expression);
  if (ts.isConditionalExpression(node)) return [...branches(node.whenTrue), ...branches(node.whenFalse)];
  if (ts.isBinaryExpression(node)) return branches(node.right);
  return [];
}

function sharedKeys(name: string, source: string): string[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node) || ts.isJsxFragment(node) || ts.isArrayLiteralExpression(node)) {
      const seen = new Set<string>();
      for (const child of ts.isArrayLiteralExpression(node) ? node.elements : node.children) {
        const keys = new Set(branches(child).map(keyOf).filter((key) => key !== null));
        const line = file.getLineAndCharacterOfPosition(child.getStart()).line + 1;
        for (const key of keys) {
          if (seen.has(key)) found.push(`${name}:${line} ${key}`);
          seen.add(key);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

// The page as it was, the same with a key of its own, and two branches of one place.
assert.equal(sharedKeys("a", "<>{open && x && (<A key={id} />)}<B key={id} /></>").length, 1);
assert.equal(sharedKeys("a", "<>{open && <A key={`a:${id}`} />}<B key={id} /></>").length, 0);
assert.equal(sharedKeys("a", "<>{open ? <A key={id} /> : <B key={id} />}</>").length, 0);

const root = path.resolve(__dirname, "../../..");
const files: string[] = [];
const walk = (dir: string) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) entry.name !== "node_modules" && entry.name !== "__dev__" && walk(full);
    else if (entry.name.endsWith(".tsx")) files.push(full);
  }
};
for (const dir of ["mobile/app", "mobile/components", "mobile/lib", "web/src"]) walk(path.join(root, dir));
assert.ok(files.length > 300, "the app's and the website's screens were read");
assert.deepEqual(
  files.flatMap((file) =>
    sharedKeys(path.relative(root, file).replace(/\\/g, "/"), fs.readFileSync(file, "utf8")),
  ),
  [],
  "neighbours need keys of their own",
);
console.log("sibling keys: ok", files.length, "files");
