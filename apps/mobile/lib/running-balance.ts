/** What was left after each entry of one account in one currency, in cents.
 *
 *  `rows` start with the newest and follow the order on the screen. `change` is
 *  what an entry does to the balance, or null when it does not count, and such
 *  an entry gets no figure. Entries that do not add up to `balance` are only a
 *  part of the account. No figure at all is better than a wrong one then. */
export function leftAfterEach<Row extends { id: string }>(
  rows: readonly Row[],
  balance: number,
  change: (row: Row) => number | null,
): Map<string, number> {
  const after = new Map<string, number>();
  let left = balance;
  for (const row of rows) {
    const moved = change(row);
    if (moved === null) continue;
    after.set(row.id, left);
    left -= moved;
  }
  return left === 0 ? after : new Map();
}
