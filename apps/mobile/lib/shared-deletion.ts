// Delete on a shared tally that may be deleted without asking.
import { removeTallyDirect } from "./tabs/link";
import type { TabLink } from "./tabs/types";
import type { Entry } from "./types";

/**
 * There is no Undo for this once it was sent: the other side sees it. "waiting": it
 * is saved on this phone, and the tally counts until the account has it. The row then
 * says so and can take it back. A refusal is thrown (sharedRefusal says what it means).
 */
export async function deleteSharedTally(
  link: TabLink,
  entry: Entry,
  rev: number = entry.tab?.rev ?? 0,
): Promise<"done" | "waiting"> {
  return (await removeTallyDirect(link, entry.id, rev)).status;
}
