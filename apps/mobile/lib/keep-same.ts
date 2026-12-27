// A list that is read again is mostly the same list. Giving the old objects back for
// what did not change lets React leave those rows alone: with 2,000 customers a
// return to Home draws the one row that changed, not all of them.

function isPlain(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** `before` if nothing in it changed, otherwise `next` with the unchanged parts of `before`. */
export function keepSame<T>(before: T, next: T): T {
  if (Object.is(before, next)) return before;
  if (Array.isArray(before) && Array.isArray(next)) {
    let same = before.length === next.length;
    const out = next.map((value, index) => {
      const kept = index < before.length ? keepSame(before[index], value) : value;
      if (index >= before.length || !Object.is(kept, before[index])) same = false;
      return kept;
    });
    return (same ? before : out) as T;
  }
  if (before instanceof Set && next instanceof Set)
    return before.size === next.size && [...next].every((value) => before.has(value))
      ? before
      : next;
  if (!isPlain(before) || !isPlain(next)) return next;
  const keys = Object.keys(next);
  let same = keys.length === Object.keys(before).length;
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const had = Object.prototype.hasOwnProperty.call(before, key);
    const kept = had ? keepSame(before[key], next[key]) : next[key];
    if (!had || !Object.is(kept, before[key])) same = false;
    out[key] = kept;
  }
  return (same ? before : out) as T;
}

/** The same for rows with an id, wherever they stand in the new order. */
export function keepSameRows<T extends { id: string }>(before: readonly T[], next: readonly T[]) {
  if (before === next || before.length === 0) return next as T[];
  const old = new Map(before.map((row) => [row.id, row]));
  let same = before.length === next.length;
  const rows = next.map((row, index) => {
    const had = old.get(row.id);
    const kept = had ? keepSame(had, row) : row;
    if (kept !== before[index]) same = false;
    return kept;
  });
  return same ? (before as T[]) : rows;
}
