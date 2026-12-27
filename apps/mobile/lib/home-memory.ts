// What Home showed last, for the first frame of the next page that shows the same
// list: the search page opens with the customers on it, not with grey blocks. The
// page still reads everything itself.
//
// Only in memory, and only for the same kaata, account and currency.
import type { CreditStatus } from "../components/CreditStatusBadge";
import type { VaultPickerItem } from "../components/VaultPickerSheet";
import type { SessionUser } from "./auth";
import { getCurrentCurrencyCode } from "./currency";
import type { CustomerGroup } from "./customer-groups";
import type { CustomerListPreference } from "./customer-list";
import { belongsToOpenKaata, currentAmounts, type CustomerScope } from "./home-scope";
import type { ListChoices } from "./list-choices";
import type { currencyBalances } from "./multi-currency-view";
import type { PersonWithBalance, Self } from "./types";

function scopedMemory<Picture>() {
  let last: { scope: CustomerScope; currency: string; picture: Picture } | null = null;
  const peek = () =>
    last && belongsToOpenKaata(last.scope) && last.currency === getCurrentCurrencyCode()
      ? last
      : null;
  return {
    remember(scope: CustomerScope, currency: string, picture: Picture) {
      if (!currentAmounts(scope) || currency !== getCurrentCurrencyCode()) return false;
      last = { scope, currency, picture };
      return true;
    },
    read(): Picture | null {
      const held = peek();
      return held && currentAmounts(held.scope) ? held.picture : null;
    },
    peek,
    forget() {
      last = null;
    },
  };
}

export function createHomeMemory<Picture>() {
  const { remember, read, forget } = scopedMemory<Picture>();
  return { remember, read, forget };
}

/** Every part of the list that Home and the search page share. */
/** Dimensions of the first screen, with no ledger values. */
export type HomeRowLayout = { header: number; heights: Map<string, number> };
export type HomePicture = {
  firstRows?: readonly Pick<PersonWithBalance, "id" | "name">[];
  rowLayout?: HomeRowLayout;
  self: Self | null;
  people: PersonWithBalance[];
  peopleScope: {
    vaultId: string | null;
    accountId: string | null;
    currency: string;
    currencies: string[];
  } | null;
  summary: {
    vaultId: string | null;
    accountId: string | null;
    balances: ReturnType<typeof currencyBalances>;
  } | null;
  groups: CustomerGroup[];
  groupByPerson: Record<string, string[]>;
  credit: Record<string, Record<string, CreditStatus>>;
  preference: CustomerListPreference;
  pins: ReadonlySet<string> | null;
  hiddenSettled: ReadonlySet<string>;
  choices: ListChoices;
  user: SessionUser | null;
  bound: boolean;
  vaults: VaultPickerItem[];
};
const memory = scopedMemory<HomePicture>();
export const homePicture = { read: memory.read, forget: memory.forget };
/** Capture the scope and currency before starting the list read. */
export function rememberHome(scope: CustomerScope, currency: string, picture: HomePicture) {
  return memory.remember(scope, currency, picture);
}

export type RememberedHome =
  | { scope: CustomerScope; amounts: "current"; picture: HomePicture }
  | {
      scope: CustomerScope;
      amounts: "unknown";
      people: readonly Pick<PersonWithBalance, "id" | "name">[];
      rowLayout?: HomeRowLayout;
    };

/** Never return a stale summary, credit limit, selection total or nested currency row. */
export function rememberedHome(): RememberedHome | null {
  const held = memory.peek();
  if (!held) return null;
  const { scope, picture } = held;
  return currentAmounts(scope)
    ? { scope, amounts: "current", picture }
    : {
        scope,
        amounts: "unknown",
        people: picture.firstRows ?? picture.people.map(({ id, name }) => ({ id, name })),
        rowLayout: picture.rowLayout,
      };
}
