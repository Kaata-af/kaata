/** Integer hundredths only. Keep in sync with internal/redenomination via rial-toman-vectors.json. */
export type Atom = { id: string; unit: string; minor: number; side?: string; group?: string };
export function otherUnit(code: string) {
  return code === "IRR" ? "IRT" : code === "IRT" ? "IRR" : "";
}
export function scaleMinor(from: string, minor: number) {
  if (!otherUnit(from)) throw new Error("currency");
  if (!Number.isSafeInteger(minor) || minor < 0 || minor > (from === "IRT" ? 99999999999 : 999999999999))
    throw new Error("range");
  if (from === "IRR" && minor % 10) throw new Error("fraction");
  return from === "IRT" ? minor * 10 : minor / 10;
}

export function rialTotals(rows: Atom[]) {
  const sums = new Map<string, bigint>();
  const add = (key: string, n: bigint) => sums.set(key, (sums.get(key) ?? 0n) + n);
  const nets = new Map<string, bigint>();
  const days = new Set<string>();
  for (const { minor, unit, side, group = "" } of rows) {
    if (!otherUnit(unit) || !side) continue;
    const v = BigInt(minor) * (unit === "IRT" ? 10n : 1n);
    add(side + "/" + group, v);
    if (side === "give" || side === "receive") {
      const key = unit + group;
      const signed = side === "give" ? v : -v;
      nets.set(key, (nets.get(key) ?? 0n) + signed);
      add("net/" + group, signed);
    } else if (["in", "out", "opening", "counted"].includes(side)) days.add(group);
  }
  for (const v of nets.values()) if (v) add(v > 0n ? "collect" : "pay", v > 0n ? v : -v);
  let carry = 0n;
  for (const day of [...days].sort()) {
    const d = "/" + day;
    const opening = sums.get("opening" + d) ?? carry;
    sums.set("opening" + d, opening);
    const expected = opening + (sums.get("in" + d) ?? 0n) - (sums.get("out" + d) ?? 0n);
    const count = sums.get("counted" + d);
    sums.set("expected" + d, expected);
    if (count !== undefined) sums.set("difference" + d, count - expected);
    carry = count ?? expected;
    sums.set("carry" + d, carry);
  }
  return Object.fromEntries([...sums].map(([k, v]) => [k, String(v)]));
}

export function convertAtoms(from: string, rows: Atom[]) {
  const blocks: { id: string; reason: string }[] = [];
  if (!otherUnit(from)) blocks.push({ id: "book", reason: "currency" });
  const after = rows.map(row => {
    if (row.unit !== from) return row;
    try {
      return { ...row, unit: otherUnit(from), minor: scaleMinor(from, row.minor) };
    } catch (error) {
      blocks.push({ id: row.id, reason: (error as Error).message });
      return row;
    }
  });
  const beforeTotals = rialTotals(rows);
  const afterTotals = rialTotals(after);
  if (beforeTotals.collect !== afterTotals.collect || beforeTotals.pay !== afterTotals.pay) {
    const a = rialTotals(rows.filter(r => r.unit === from));
    const b = rialTotals(rows.filter(r => r.unit === otherUnit(from)));
    for (const key of Object.keys(a)) if (key.startsWith("net/") && BigInt(a[key]) * BigInt(b[key] ?? 0) < 0n)
      blocks.push({ id: key.slice(4), reason: "opposite" });
  }
  for (const [id, value] of Object.entries(beforeTotals))
    if (id !== "collect" && id !== "pay" && afterTotals[id] !== value) blocks.push({ id, reason: "proof" });
  return { after, blocks, beforeTotals, afterTotals };
}
