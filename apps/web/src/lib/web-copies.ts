import type { WebSession } from "./web-auth";
import { loadWebCreditPolicies, type WebCreditPolicy } from "./web-credit";
import { mergeHawalaHeads } from "./mobile-domain";
import { keepJournalCopy, readJournalCopy } from "./web-hawala-copy";
import {
  readWebHawalas,
  rememberWebLedger,
  webLedgerVersion,
  type WebLedger,
  type WebVaultList,
} from "./web-ledger";
import { outboxEnabled } from "./web-outbox";
import type { WebProStatus } from "./web-pro";
import type { WebProfile } from "./web-profile";
import { hawalaSettingsKey, inWebStore, journalKey, limitsKey, stored } from "./web-store";
import { transactionAccess } from "./web-transactions";
import { limitedWebBook, webBookScope } from "./web-visibility";

// The last answers of the server, so the workspace opens and works without
// internet. Every function here may fail quietly: without a copy the page
// waits for the server, as it always did.

/** How long somebody who is not the owner can open a copy without a check. */
const MEMBER_DAYS = 14;
const DAY_MS = 86_400_000;
/** No download takes this long, so an older ledger after it is no late answer. */
const LATE_MS = 60_000;
const LIMITS_EVERY_MS = 5 * 60_000;
const JOURNAL_EVERY_MS = 5 * 60_000;

type ProfileCopy = { key: "profile"; profile: WebProfile };
type GoldCopy = { key: "gold"; status: WebProStatus };
type BooksCopy = { key: "books"; list: WebVaultList };
type LedgerCopy = { key: string; ledger: WebLedger; version?: string };
type CheckedAt = { key: string; at: number; version?: string; seq?: number; scope?: string };
type LimitsCopy = { key: string; policies: WebCreditPolicy[] };

const ledgerKey = (vaultID: string) => `ledger:${vaultID}`;
const checkedKey = (vaultID: string) => `checked:${vaultID}`;

export async function readProfileCopy(session: WebSession): Promise<WebProfile | undefined> {
  if (!outboxEnabled()) return;
  const copy = await inWebStore(session, "copies", "readonly", (store) =>
    stored<ProfileCopy | undefined>(store("copies").get("profile")),
  ).catch(() => undefined);
  return copy?.profile;
}

export async function keepProfileCopy(session: WebSession, profile: WebProfile): Promise<void> {
  if (!outboxEnabled()) return;
  await inWebStore(session, "copies", "readwrite", (store) => {
    store("copies").put({ key: "profile", profile } satisfies ProfileCopy);
  });
}

/** It says when Gold ends, so an old copy cannot extend it. */
export async function readGoldCopy(session: WebSession): Promise<WebProStatus | undefined> {
  if (!outboxEnabled()) return;
  const copy = await inWebStore(session, "copies", "readonly", (store) =>
    stored<GoldCopy | undefined>(store("copies").get("gold")),
  ).catch(() => undefined);
  return copy?.status;
}

export async function keepGoldCopy(session: WebSession, status: WebProStatus): Promise<void> {
  if (!outboxEnabled()) return;
  await inWebStore(session, "copies", "readwrite", (store) => {
    store("copies").put({ key: "gold", status } satisfies GoldCopy);
  });
}

export async function readBooksCopy(session: WebSession): Promise<WebVaultList | undefined> {
  if (!outboxEnabled()) return;
  const copy = await inWebStore(session, "copies", "readonly", (store) =>
    stored<BooksCopy | undefined>(store("copies").get("books")),
  ).catch(() => undefined);
  return copy?.list;
}

/** Keeps the list, and forgets every kaata that this person can no longer open. */
export async function keepBooksCopy(session: WebSession, list: WebVaultList): Promise<void> {
  if (!outboxEnabled()) return;
  const keep = new Set([
    "profile",
    "gold",
    "books",
    ...list.vaults
      // Only its owner can still open a deleted kaata.
      .filter((book) => !limitedWebBook(book) && (!book.archived_at_ms || book.role === "owner"))
      .flatMap((book) => [
        ledgerKey(book.vault_id),
        checkedKey(book.vault_id),
        limitsKey(book.vault_id),
        ...(transactionAccess(book, []).visible
          ? [journalKey(book.vault_id), hawalaSettingsKey(book.vault_id)]
          : []),
      ]),
  ]);
  await inWebStore(session, "copies", "readwrite", async (store) => {
    const copies = store("copies");
    for (const key of await stored(copies.getAllKeys()))
      if (!keep.has(String(key))) copies.delete(key);
    copies.put({ key: "books", list } satisfies BooksCopy);
  });
}

export async function readLedgerCopy(
  session: WebSession,
  book: WebVaultList["vaults"][number],
): Promise<{ ledger: WebLedger; checkedAt: number } | undefined> {
  if (!outboxEnabled() || limitedWebBook(book)) return;
  try {
    const [copy, checked] = await inWebStore(session, "copies", "readonly", async (store) => {
      const ledger = stored<LedgerCopy | undefined>(store("copies").get(ledgerKey(book.vault_id)));
      const at = stored<CheckedAt | undefined>(store("copies").get(checkedKey(book.vault_id)));
      return [await ledger, await at] as const;
    });
    // A copy belongs to one seat. The next answer replaces it.
    if (!copy || !checked || webBookScope(copy.ledger) !== webBookScope(book)) return;
    if (book.role !== "owner" && Math.abs(Date.now() - checked.at) > MEMBER_DAYS * DAY_MS) return;
    if (copy.version) rememberWebLedger(session, copy.ledger, copy.version);
    return { ledger: copy.ledger, checkedAt: checked.at };
  } catch {
    return;
  }
}

export async function keepLedgerCopy(session: WebSession, ledger: WebLedger): Promise<void> {
  if (!outboxEnabled()) return;
  if (limitedWebBook(ledger)) return forgetLedgerCopy(session, ledger.vault_id);
  const key = checkedKey(ledger.vault_id);
  const version = webLedgerVersion(ledger);
  const next: CheckedAt = {
    key,
    at: Date.now(),
    version,
    seq: ledger.server_seq,
    scope: webBookScope(ledger),
  };
  await inWebStore(session, "copies", "readwrite", async (store) => {
    const copies = store("copies");
    // Every tab writes here, and a slow download can end after a newer one.
    const kept = await stored<CheckedAt | undefined>(copies.get(key));
    const same = kept?.scope === next.scope ? kept : undefined;
    if (same && same.seq! > ledger.server_seq && Math.abs(next.at - same.at) < LATE_MS) return;
    if (!version || same?.version !== version)
      copies.put({ key: ledgerKey(ledger.vault_id), ledger, version } satisfies LedgerCopy);
    copies.put(next);
  });
}

const limitsRead = new Map<string, number>();

/** For whoever a strict credit limit can stop. Without it, the server's word comes later. */
export async function keepLimitsCopy(session: WebSession, ledger: WebLedger): Promise<void> {
  if (!outboxEnabled() || limitedWebBook(ledger) || !["clerk", "editor"].includes(ledger.role))
    return;
  const key = `${session.install_id}:${ledger.vault_id}`;
  if (Date.now() - (limitsRead.get(key) ?? 0) < LIMITS_EVERY_MS) return;
  const policies = await loadWebCreditPolicies(ledger.vault_id);
  await inWebStore(session, "copies", "readwrite", (store) => {
    store("copies").put({ key: limitsKey(ledger.vault_id), policies } satisfies LimitsCopy);
  });
  limitsRead.set(key, Date.now());
}

export async function readLimitsCopy(
  session: WebSession,
  vaultID: string,
): Promise<WebCreditPolicy[] | undefined> {
  const copy = await inWebStore(session, "copies", "readonly", (store) =>
    stored<LimitsCopy | undefined>(store("copies").get(limitsKey(vaultID))),
  ).catch(() => undefined);
  return copy?.policies;
}

const journalsRead = new Map<string, number>();

/** Whoever uses hawalas can open the journal offline, also without a look at it before. */
export async function refreshJournalCopy(session: WebSession, vaultID: string): Promise<void> {
  if (!outboxEnabled()) return;
  const key = `${session.install_id}:${vaultID}`;
  if (Date.now() - (journalsRead.get(key) ?? 0) < JOURNAL_EVERY_MS) return;
  journalsRead.set(key, Date.now());
  try {
    const copy = await readJournalCopy(session, vaultID);
    const { rows, numbering, managesNumbers } = await readWebHawalas(vaultID, copy?.after ?? 0);
    await keepJournalCopy(session, vaultID, {
      rows: copy ? mergeHawalaHeads(copy.rows, rows) : rows,
      after: rows.at(-1)?.revision ?? copy?.after ?? 0,
      numbering: numbering ?? undefined,
      managesNumbers,
    });
  } catch (error) {
    journalsRead.delete(key);
    throw error;
  }
}

/** The server said that this person may no longer read it. */
export async function forgetLedgerCopy(session: WebSession, vaultID: string): Promise<void> {
  limitsRead.delete(`${session.install_id}:${vaultID}`);
  await inWebStore(session, "copies", "readwrite", (store) => {
    for (const key of [ledgerKey, checkedKey, limitsKey, journalKey, hawalaSettingsKey])
      store("copies").delete(key(vaultID));
  }).catch(() => {});
}

/** For when somebody turns offline work off. Unsent work stays. */
export async function forgetCopies(session: WebSession): Promise<void> {
  limitsRead.clear();
  journalsRead.clear();
  await inWebStore(session, "copies", "readwrite", (store) => {
    store("copies").clear();
  }).catch(() => {});
}
