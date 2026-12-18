import { applyForCurrentSession, captureCurrentSession } from "./auth";
import { getAppMetaInTx, getDb, isLimitedVault } from "./db-tx";
import { countsTowardBalance } from "./export/shared-record";
import type { WhatsAppCurrencyStatement, WhatsAppShareOptions } from "./share";
import {
  BILL_MEDIA_BATCH,
  flushTallyMedia,
  mediaTargetKey,
  queryTallyMedia,
  queuedTallyMedia,
  type MediaTarget,
} from "./tally-media";
import type { Entry } from "./types";

export type ApprovedBillMedia = NonNullable<WhatsAppShareOptions["billMedia"]>;
export type BillMediaReview =
  | { state: "ready"; count: number; approve: ApprovedBillMedia }
  | { state: "pending" | "signIn" }
  | null;

// Mirror the published rows, including earlier books. The visible list may
// have a search/date filter and the row buttons may still be loading.
function billTargets(statements: readonly WhatsAppCurrencyStatement[]): MediaTarget[] {
  const targets = new Map<string, MediaTarget>();
  function add(entries: readonly Entry[]) {
    for (const entry of entries) {
      if (!countsTowardBalance(entry) || (entry.tab && entry.tab.kind !== "entry")) continue;
      const target: MediaTarget = { scope: entry.tab ? "shared" : "private", entry_id: entry.id };
      targets.set(mediaTargetKey(target), target);
    }
  }
  for (const statement of statements) {
    add(statement.entries);
    for (const group of statement.history ?? []) add(group.entries);
  }
  return [...targets.values()];
}

/** Check metadata while the sender edits. Never read or re-upload the file
 * contents here. Only a confirmed review can release the exact references. */
export async function reviewBillMedia(
  vaultId: string,
  statements: readonly WhatsAppCurrencyStatement[],
  current: () => boolean,
  retryPending: boolean,
): Promise<BillMediaReview> {
  const targets = billTargets(statements);
  if (!targets.length) return null;
  function check() {
    if (!current() || isLimitedVault(vaultId)) throw new Error("Bill scope changed");
  }
  check();
  const session = await captureCurrentSession();
  check();
  if (retryPending && session.jwt && session.accountId) {
    await flushTallyMedia();
    check();
  }
  // PDF receipts stay in the tally, including while waiting for sync.
  const pending = (await queuedTallyMedia(session, vaultId, targets)).filter(
    (file) => file.kind !== "pdf",
  );
  check();
  if (!session.jwt || !session.accountId) {
    // Signing out clears the active account cache but keeps the binding in
    // app_meta. Those books can have files that are only available online.
    const account = session.accountId ?? (await getAppMetaInTx(await getDb(), "account_id"));
    check();
    return account || pending.length ? { state: "signIn" } : null;
  }

  const attachments: Array<{ scope: "private" | "shared"; entry_id: string; id: string }> = [];
  const uploaded = new Set<string>();
  for (let i = 0; i < targets.length; i += BILL_MEDIA_BATCH) {
    const batch = targets.slice(i, i + BILL_MEDIA_BATCH);
    const catalog = await queryTallyMedia(session, vaultId, batch, "bill");
    check();
    for (const { id, scope, entry_id, kind } of catalog.attachments) {
      if (scope === "bill" || scope === "product" || kind === "pdf") continue;
      if (uploaded.has(id)) throw new Error("Duplicate bill attachment");
      uploaded.add(id);
      attachments.push({ id, scope, entry_id });
    }
  }
  // A successful upload can briefly coexist with its local copy. If any
  // file is still waiting, never present the server subset as a complete bill.
  if (pending.some((file) => !uploaded.has(file.id))) return { state: "pending" };
  if (!attachments.length) return null;
  return {
    state: "ready",
    count: attachments.length,
    approve: () =>
      applyForCurrentSession(session, async () => {
        check();
        return { vaultId, session, attachments };
      }),
  };
}
