// The optional history pass shares one SQLite writer with every book.
// Announce ordinary work synchronously, even before its first session read.
// A pull ending must not cancel another pull's or push's claim.
let foreground = 0;

export function ordinarySyncActive(): boolean {
  return foreground > 0;
}

export async function withSyncPriority<T>(work: () => Promise<T>): Promise<T> {
  foreground++;
  try {
    return await work();
  } finally {
    foreground--;
  }
}
