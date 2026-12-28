import { WebApiError, type WebSession } from "./web-auth";
import { inventorySeatAccess } from "./web-inventory-access";
import { loadWebCreditPolicies, type WebCreditPolicy } from "./web-credit";
import { dropFeedCopy, FEEDS, feedCopyKey, forgetFeedTimes, type FeedName } from "./web-feeds";
import {
  rememberWebLedger,
  webLedgerVersion,
  type WebLedger,
  type WebPerson,
  type WebVaultList,
} from "./web-ledger";
import { outboxEnabled } from "./web-outbox";
import type { WebProStatus } from "./web-pro";
import type { WebProfile } from "./web-profile";
import type { ExchangeRates } from "./web-rates";
import { mergeWebTab, tabRevisions, type TabCopy, type TabRevisions } from "./web-shared-work";
import {
  checkedKey,
  hawalaSettingsKey,
  inWebStore,
  limitsKey,
  ratesKey,
  stored,
  tabKey,
} from "./web-store";
import { fetchWebTab, sortWebTabs, type WebTabResponse } from "./web-tabs";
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

type ProfileCopy = { key: "profile"; profile: WebProfile };
type GoldCopy = { key: "gold"; status: WebProStatus };
type BooksCopy = { key: "books"; list: WebVaultList };
type LedgerCopy = { key: string; ledger: WebLedger; version?: string };
type CheckedAt = {
  key: string;
  at: number;
  version?: string;
  seq?: number;
  scope?: string;
  tabs?: TabRevisions;
};
type LimitsCopy = { key: string; policies: WebCreditPolicy[] };
type RatesCopy = { key: string; rates: ExchangeRates };

const ledgerKey = (vaultID: string) => `ledger:${vaultID}`;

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

/** The lists beside the ledger that this person may read. */
function readableFeeds(book: WebVaultList["vaults"][number]): FeedName[] {
  const daybook = transactionAccess(book, []).visible;
  // Without Gold the server says so, and then the page forgets the stock itself.
  const stock = inventorySeatAccess(book.inventory_access, true).read;
  return FEEDS.filter((feed) => (feed === "stock" ? stock : daybook));
}

/** Keeps the list, and forgets every kaata that this person can no longer open. */
export async function keepBooksCopy(session: WebSession, list: WebVaultList): Promise<void> {
  if (!outboxEnabled()) return;
  // Only its owner can still open a deleted kaata.
  const open = list.vaults.filter(
    (book) => !limitedWebBook(book) && (!book.archived_at_ms || book.role === "owner"),
  );
  const openIDs = new Set(open.map((book) => book.vault_id));
  const keep = new Set([
    "profile",
    "gold",
    "books",
    ...open.flatMap((book) => [
      ledgerKey(book.vault_id),
      checkedKey(book.vault_id),
      limitsKey(book.vault_id),
      ratesKey(book.vault_id),
      ...readableFeeds(book).map((feed) => feedCopyKey(feed, book.vault_id)),
      ...(transactionAccess(book, []).visible ? [hawalaSettingsKey(book.vault_id)] : []),
    ]),
  ]);
  await inWebStore(session, ["copies", "rows"], "readwrite", async (store) => {
    const copies = store("copies");
    for (const key of await stored(copies.getAllKeys())) {
      if (keep.has(String(key))) continue;
      const [kind, feed, vaultID] = String(key).split(":");
      // Which of its shared accounts are still there is in the ledger.
      if (kind === "tab" && openIDs.has(feed)) continue;
      if (kind === "feed") dropFeedCopy(store, vaultID, feed as FeedName);
      else copies.delete(key);
    }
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
    if (!copy || !checked || webBookScope(copy.ledger) !== webBookScope(book) ||
        (copy.ledger.rial_version ?? 0) !== (book.rial_version ?? 0)) return;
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
    tabs: tabRevisions(ledger),
  };
  await inWebStore(session, "copies", "readwrite", async (store) => {
    const copies = store("copies");
    // Every tab writes here, and a slow download can end after a newer one.
    const kept = await stored<CheckedAt | undefined>(copies.get(key));
    const same = kept?.scope === next.scope ? kept : undefined;
    const older =
      !!same &&
      (same.seq! > ledger.server_seq ||
        Object.entries(same.tabs ?? {}).some(([id, rev]) => rev > (next.tabs![id] ?? rev)));
    if (older && Math.abs(next.at - same.at) < LATE_MS) return;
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

// ---- Shared accounts ----------------------------------------------------------

const TABS_AT_ONCE = 40;
/** The last revision of each saved copy, so that most looks need no storage. */
const savedTabs = new Map<string, number>();
/** Each copy also says what this seat may do there. */
const tabScope = (ledger: WebLedger) =>
  [webBookScope(ledger), ...(ledger.permissions ?? [])].join(" ");
const everyTab = (vaultID: string) =>
  IDBKeyRange.bound(tabKey(vaultID, ""), tabKey(vaultID, "\uffff"));

export async function keepTabCopies(
  session: WebSession,
  ledger: WebLedger,
  periods: readonly WebTabResponse[],
): Promise<void> {
  if (!outboxEnabled()) return;
  const { vault_id: vaultID } = ledger;
  const scope = tabScope(ledger);
  const revisions = new Map<string, number>();
  await inWebStore(session, "copies", "readwrite", async (store) => {
    const copies = store("copies");
    for (const next of periods) {
      const key = tabKey(vaultID, next.tab.id);
      const kept = await stored<TabCopy | undefined>(copies.get(key));
      // It also says what this seat may do there, and another seat may do less.
      const known = kept?.scope === scope ? kept.period : undefined;
      const period = mergeWebTab(known, next);
      if (period !== known) copies.put({ key, period, scope } satisfies TabCopy);
      revisions.set(`${session.install_id}:${scope}:${key}`, period.tab.rev);
    }
  });
  for (const [name, rev] of revisions) savedTabs.set(name, rev);
}

/** Every period of this customer, or nothing if one is missing here. */
export async function readTabCopies(
  session: WebSession,
  ledger: WebLedger,
  person: WebPerson,
): Promise<WebTabResponse[] | undefined> {
  const bindings = person.shared?.tabs ?? [];
  if (!outboxEnabled() || !bindings.length) return;
  const copies = await inWebStore(session, "copies", "readonly", (store) =>
    Promise.all(
      bindings.map(({ id }) =>
        stored<TabCopy | undefined>(store("copies").get(tabKey(ledger.vault_id, id))),
      ),
    ),
  ).catch(() => []);
  const periods = bindings.flatMap(({ role }, index) => {
    const copy = copies[index];
    return copy?.scope === tabScope(ledger) && copy.period.tab.you === role ? [copy.period] : [];
  });
  return periods.length === bindings.length ? sortWebTabs(periods) : undefined;
}

/** The server said that this person may no longer read them. */
export async function forgetTabCopies(session: WebSession, vaultID: string, ids: string[]) {
  await inWebStore(session, "copies", "readwrite", (store) => {
    for (const id of ids) store("copies").delete(tabKey(vaultID, id));
  }).catch(() => {});
}

let refreshing = false;
/**
 * Downloads the shared accounts that changed since their copy was made. The
 * ledger names the last revision of each one. The latest customers come first,
 * and what is left over follows with the next ledger.
 */
export async function refreshTabCopies(session: WebSession, ledger: WebLedger): Promise<void> {
  if (refreshing || !outboxEnabled() || limitedWebBook(ledger)) return;
  refreshing = true;
  try {
    await downloadTabs(session, ledger);
  } finally {
    refreshing = false;
  }
}

async function downloadTabs(session: WebSession, ledger: WebLedger) {
  const { vault_id: vaultID } = ledger;
  const scope = tabScope(ledger);
  const name = (key: string) => `${session.install_id}:${scope}:${key}`;
  const bindings = ledger.people
    .filter((person) => person.shared?.tabs.length)
    .sort((a, b) => (b.last_entry_at ?? 0) - (a.last_entry_at ?? 0))
    .flatMap((person) => person.shared!.tabs);
  const known = new Set(bindings.map(({ id }) => tabKey(vaultID, id)));
  await inWebStore(session, "copies", "readwrite", async (store) => {
    const copies = store("copies");
    for (const key of await stored(copies.getAllKeys(everyTab(vaultID))))
      if (!known.has(String(key))) copies.delete(key);
      else if (!savedTabs.has(name(String(key)))) {
        const copy = await stored<TabCopy>(copies.get(key));
        if (copy.scope === scope) savedTabs.set(name(String(key)), copy.period.tab.rev);
      }
  });
  const changed = bindings.filter(
    ({ id, rev }) => (savedTabs.get(name(tabKey(vaultID, id))) ?? -1) < rev,
  );
  for (const { id, role } of changed.slice(0, TABS_AT_ONCE))
    try {
      await keepTabCopies(session, ledger, [await fetchWebTab(id, role)]);
    } catch (error) {
      if (!(error instanceof WebApiError) || ![403, 404, 410].includes(error.status)) throw error;
      // This person may no longer read it. The others are not affected.
      savedTabs.set(name(tabKey(vaultID, id)), Infinity);
      await forgetTabCopies(session, vaultID, [id]);
    }
}

/** Each price has its own time, so old ones never look new. */
export async function readRatesCopy(
  session: WebSession,
  vaultID: string,
): Promise<ExchangeRates | undefined> {
  if (!outboxEnabled()) return;
  const copy = await inWebStore(session, "copies", "readonly", (store) =>
    stored<RatesCopy | undefined>(store("copies").get(ratesKey(vaultID))),
  ).catch(() => undefined);
  return copy?.rates;
}

export async function keepRatesCopy(
  session: WebSession,
  vaultID: string,
  rates: ExchangeRates,
): Promise<void> {
  if (!outboxEnabled()) return;
  await inWebStore(session, "copies", "readwrite", (store) => {
    store("copies").put({ key: ratesKey(vaultID), rates } satisfies RatesCopy);
  });
}

/** The server said that this person may no longer read it. */
export async function forgetLedgerCopy(session: WebSession, vaultID: string): Promise<void> {
  limitsRead.delete(`${session.install_id}:${vaultID}`);
  savedTabs.clear();
  await inWebStore(session, ["copies", "rows"], "readwrite", (store) => {
    for (const key of [ledgerKey, checkedKey, limitsKey, ratesKey, hawalaSettingsKey])
      store("copies").delete(key(vaultID));
    store("copies").delete(everyTab(vaultID));
    for (const feed of FEEDS) dropFeedCopy(store, vaultID, feed);
  }).catch(() => {});
}

/** For when somebody turns offline work off. Unsent work stays. */
export async function forgetCopies(session: WebSession): Promise<void> {
  limitsRead.clear();
  savedTabs.clear();
  forgetFeedTimes();
  await inWebStore(session, ["copies", "rows"], "readwrite", (store) => {
    store("copies").clear();
    store("rows").clear();
  }).catch(() => {});
}
