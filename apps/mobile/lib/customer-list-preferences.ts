export function keepSettledCustomersKey(accountId: string | null, vaultId: string): string {
  return `keep_settled_customers:${accountId ?? "local"}:${vaultId}`;
}

export function parseCustomerIds(raw: string | null): ReadonlySet<string> {
  try {
    const ids: unknown = raw && JSON.parse(raw);
    if (Array.isArray(ids)) {
      return new Set(ids.filter((id) => typeof id === "string" && id.length > 0));
    }
  } catch {
    // A damaged preference must never prevent Home from opening.
  }
  return new Set();
}
