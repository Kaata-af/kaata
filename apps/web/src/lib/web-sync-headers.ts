// Every web ledger reader and writer understands these formats. Keep policy
// requests aligned with ledger requests so the same book passes upgrade guards.
export const WEB_SYNC_HEADERS = {
  "X-Kaata-Rial-Toman": "1",
  "X-Kaata-Hawala": "2",
  // "2" promises that this page shows and returns every line in its own size.
  "X-Kaata-Inventory-Units": "2",
  "X-Kaata-Currencies": "1",
  "X-Kaata-Entry-Currency-Edit": "1",
  "X-Kaata-Balance-Exchange": "1",
  "X-Kaata-Tab-Group": "1",
} as const;

// Never learn a write version from a vault listing. A browser must have
// downloaded the corresponding ledger before it can write in the new unit.
const versions = new Map<string, number>();
export function observeBookVersion(vault: string, version: number) {
  const previous = versions.get(vault);
  if (previous !== undefined && version < previous) throw new Error("Older book response");
  versions.set(vault, version);
}
export function bookVersion(vault: string) {
  return versions.get(vault) ?? 0;
}
export function attachBookVersion(headers: Headers, path: string, body?: BodyInit | null) {
  headers.set("X-Kaata-Rial-Toman", "1");
  const url = new URL(path, "https://kaata.invalid");
  let vault = url.searchParams.get("vault_id") ?? url.pathname.match(/^\/v1\/vaults\/([^/]+)/)?.[1];
  if (!vault && path.startsWith("/v1/sync/") && typeof body === "string") {
    try { vault = JSON.parse(body)?.vault_id; } catch { return; }
  }
  const current = vault && bookVersion(vault);
  if (current && !headers.has("X-Kaata-Book-Version"))
    headers.set("X-Kaata-Book-Version", String(current));
}
