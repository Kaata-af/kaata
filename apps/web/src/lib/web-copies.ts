import type { WebSession } from "./web-auth";
import {
  rememberWebLedger,
  webLedgerVersion,
  type WebLedger,
  type WebVaultList,
} from "./web-ledger";
import { outboxEnabled } from "./web-outbox";
import type { WebProStatus } from "./web-pro";
import type { WebProfile } from "./web-profile";
import { inWebStore, stored } from "./web-store";
import { limitedWebBook, webBookScope } from "./web-visibility";

// The last answers of the server, so the workspace opens and works without
// internet. Every function here may fail quietly: without a copy the page
// waits for the server, as it always did.

/** How long somebody who is not the owner can open a copy without a check. */
const MEMBER_DAYS = 14;
const DAY_MS = 86_400_000;

type ProfileCopy = { key: "profile"; profile: WebProfile };
type GoldCopy = { key: "gold"; status: WebProStatus };
type BooksCopy = { key: "books"; list: WebVaultList };
type LedgerCopy = { key: string; ledger: WebLedger; version?: string };
type CheckedAt = { key: string; at: number };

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
      .filter((book) => !limitedWebBook(book))
      .flatMap((book) => [ledgerKey(book.vault_id), checkedKey(book.vault_id)]),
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

const keptVersions = new Map<string, string>();

export async function keepLedgerCopy(session: WebSession, ledger: WebLedger): Promise<void> {
  if (!outboxEnabled()) return;
  if (limitedWebBook(ledger)) return forgetLedgerCopy(session, ledger.vault_id);
  const version = webLedgerVersion(ledger);
  const key = `${session.install_id}:${ledger.vault_id}`;
  const same = !!version && keptVersions.get(key) === version;
  await inWebStore(session, "copies", "readwrite", (store) => {
    const copies = store("copies");
    if (!same)
      copies.put({ key: ledgerKey(ledger.vault_id), ledger, version } satisfies LedgerCopy);
    copies.put({ key: checkedKey(ledger.vault_id), at: Date.now() } satisfies CheckedAt);
  });
  if (version) keptVersions.set(key, version);
  else keptVersions.delete(key);
}

/** The server said that this person may no longer read it. */
export async function forgetLedgerCopy(session: WebSession, vaultID: string): Promise<void> {
  keptVersions.delete(`${session.install_id}:${vaultID}`);
  await inWebStore(session, "copies", "readwrite", (store) => {
    store("copies").delete(ledgerKey(vaultID));
    store("copies").delete(checkedKey(vaultID));
  }).catch(() => {});
}

/** For when somebody turns offline work off. Unsent work stays. */
export async function forgetCopies(session: WebSession): Promise<void> {
  keptVersions.clear();
  await inWebStore(session, "copies", "readwrite", (store) => {
    store("copies").clear();
  }).catch(() => {});
}
