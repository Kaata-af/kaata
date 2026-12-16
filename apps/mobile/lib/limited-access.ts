import { applyForCurrentSession, captureCurrentSession, type SessionSnapshot } from "./auth";
import {
  ACTIVE_VAULT_META_KEY,
  LIMITED_STATE_KEY,
  cacheLimitedState,
  getActiveVaultIdSyncMaybe,
  getDb,
  getLimitedState,
  isLimitedVault,
  setAppMetaInTx,
  type LimitedBook,
  type LimitedState,
} from "./db-tx";
import type { VaultListing, VaultVisibility } from "./vault-api";

export function restrictedVisibility(visibility?: VaultVisibility): boolean {
  return (
    !!visibility &&
    (visibility.own_entries_only !== false ||
      visibility.hide_totals !== false ||
      visibility.hide_members !== false)
  );
}

function policyKey(value?: VaultVisibility) {
  return value && JSON.stringify([value.own_entries_only, value.hide_totals, value.hide_members]);
}

/** Omission means the seat disappeared or an older server replied. Neither
 * proves the user regained access to the history cached on this phone. */
export function nextLimitedState(
  previous: LimitedState,
  listings: VaultListing[],
  account: string,
): LimitedState {
  const books = new Map<string, LimitedBook>(
    previous.books.map(
      (book) =>
        [
          book.id,
          book.owner === account
            ? { ...book, active: false }
            : book.fullReader === account
              ? { ...book, fullReader: undefined }
              : book,
        ] as const,
    ),
  );
  const noMesh = new Set(previous.noMesh);
  for (const row of listings) {
    const id = row.vault_id;
    if (row.limited_access_active === true) noMesh.add(id);
    else if (row.limited_access_active === false) noMesh.delete(id);
    if (restrictedVisibility(row.visibility)) {
      books.set(id, {
        id,
        owner: account,
        name: row.name,
        currency: row.currency ?? "AFN",
        active: row.archived_at_ms == null,
        policy: policyKey(row.visibility),
      });
    } else if (row.visibility) {
      const prior = books.get(id);
      if (prior?.owner === account) books.delete(id);
      // Retain the first account's quarantine across sign-out and switches.
      else if (prior) books.set(id, { ...prior, fullReader: account });
    }
  }
  return { books: [...books.values()], noMesh: [...noMesh] };
}

async function store(state: LimitedState): Promise<void> {
  const value = JSON.stringify(state);
  if (JSON.stringify(getLimitedState()) === value) return;
  const active = getActiveVaultIdSyncMaybe();
  const db = await getDb();
  // Gate the in-memory cache before waiting for I/O. If storage fails,
  // keep the restriction active for this session rather than exposing data.
  cacheLimitedState(state);
  await setAppMetaInTx(db, LIMITED_STATE_KEY, value);
  if (active && isLimitedVault(active))
    await db.runAsync(
      "DELETE FROM app_meta WHERE key=? AND value=?",
      ACTIVE_VAULT_META_KEY,
      active,
    );
}

// A delayed listing must not reopen the old offline replica after a more
// recent listing, acceptance, or sync denial has quarantined that book.
let issued = 0;
let applied = 0;
export function beginLimitedCheck() {
  return ++issued;
}

export async function updateLimitedListings(
  rows: VaultListing[],
  expected?: SessionSnapshot,
  request = beginLimitedCheck(),
) {
  const session = expected ?? (await captureCurrentSession());
  if (!session.accountId || !session.jwt) return;
  await applyForCurrentSession(session, async () => {
    const current = getLimitedState();
    const next = nextLimitedState(current, rows, session.accountId!);
    if (request < applied) {
      // The foreground check and the screen's own refresh often overlap.
      if (JSON.stringify(next) !== JSON.stringify(current))
        throw new Error("Vault access changed during refresh");
      return;
    }
    applied = request;
    await store(next);
  });
}

export async function markLimitedVault(
  id: string,
  session: SessionSnapshot,
  name?: string,
  currency?: string,
  visibility?: VaultVisibility,
) {
  if (!session.accountId) return;
  await applyForCurrentSession(session, async () => {
    applied = beginLimitedCheck();
    const previous = getLimitedState();
    const old = previous.books.find((item) => item.id === id && item.owner === session.accountId);
    if (old && !name) return;
    const row: LimitedBook = {
      id,
      owner: session.accountId!,
      name: name ?? "",
      currency: currency ?? "AFN",
      active: !!name,
      policy: policyKey(visibility),
    };
    await store({
      books: [...previous.books.filter((book) => book.id !== id), row],
      noMesh: [...new Set([...previous.noMesh, id])],
    });
  });
}
