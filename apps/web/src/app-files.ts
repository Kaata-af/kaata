// Which built files the workspace needs without internet. The list goes into the
// worker (src/app-sw.js) at the end of the build.

type Chunk = {
  file: string;
  name?: string;
  css?: string[];
  assets?: string[];
  imports?: string[];
  dynamicImports?: string[];
};
export type BuiltChunks = Record<string, Chunk>;

const START = "index.html";
/** src/pages/workspace/WorkspaceRoutes.tsx. Its key changes with its contents. */
const WORKSPACE = "WorkspaceRoutes";
/** The browser asks for exactly this address: src/components/BrandLogo.tsx. */
const LOGO = "/logo.png?v=original";

// Our three languages need these. Other letters fall back to the computer's font.
const isFont = (file: string) => /\.woff2?$/.test(file);
const isNeededFont = (file: string) => /-(arabic|latin)-\d+-normal-[^/]+\.woff2$/.test(file);

export function appFiles(chunks: BuiltChunks): string[] {
  const files = new Set<string>();
  function add(name: string, seen: Set<string>, workspace: boolean) {
    if (seen.has(name)) return;
    seen.add(name);
    const chunk = chunks[name];
    if (!chunk) throw new Error(`The build has no ${name}`);
    files.add(chunk.file);
    for (const file of chunk.css ?? []) files.add(file);
    for (const file of chunk.assets ?? [])
      // The pictures of the public pages are in the first file as well.
      if (isFont(file) ? isNeededFont(file) : workspace || file.endsWith(".svg")) files.add(file);
    for (const next of chunk.imports ?? []) add(next, seen, workspace);
    // Signing in, the Security page and Gold load only when somebody opens them.
    if (workspace) for (const next of chunk.dynamicImports ?? []) add(next, seen, workspace);
  }
  const [workspace, ...more] = Object.keys(chunks).filter((key) => chunks[key].name === WORKSPACE);
  if (!workspace || more.length) throw new Error(`The build needs one ${WORKSPACE}`);
  const start = new Set<string>();
  add(START, start, false);
  // What the first page loads anyway must not bring its other pages along.
  add(workspace, new Set(start), true);
  return [...[...files].sort().map((file) => `/${file}`), LOGO];
}
