// A deleted kaata can be restored for 30 days. After that the server erases it
// for good (archiveGrace in archive_purge.go). In code, deleting is archiving.
const DAY_MS = 86_400_000;
const WINDOW_MS = 30 * DAY_MS;

export function restoreDeadline(deletedAt: number): number {
  return deletedAt + WINDOW_MS;
}

/** A kaata deleted after this moment can still be restored. */
export function restorableSince(now = Date.now()): number {
  return now - WINDOW_MS;
}

/** Days left to restore it, today included. 0 once the time is over. */
export function restoreDaysLeft(deletedAt: number, now = Date.now()): number {
  return Math.max(0, Math.ceil((restoreDeadline(deletedAt) - now) / DAY_MS));
}
