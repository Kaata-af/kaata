// The parts of Home that take customers off the list, for the tests that run the real
// page. Taking off and bringing back is the real lib/quick-removal.ts; only what it
// writes to is recorded here.
import * as money from "../money";
import { compileUI } from "./ui-fixture";

export type RemovalMessage = {
  text: string;
  undo: { run: () => Promise<boolean> };
  restored?: string;
};

export function homeListMocks(lib: {
  db: Record<string, unknown>;
  dbTx: Record<string, unknown>;
  currency: Record<string, unknown>;
  direction: Record<string, unknown>;
  i18n: Record<string, unknown>;
  /** Somebody has a note or a tally that the list doesn't know about yet. */
  notEmpty?: (ids: string[]) => boolean;
  onEmptied?: (ids: string[]) => void;
  canArchive?: (ids: string[]) => boolean;
}) {
  const choices = { hidden: new Set<string>(), keep: new Set<string>() };
  const listeners = new Set<() => void>();
  const emptied: string[][] = [];
  const restored: string[][] = [];
  const unarchived: string[] = [];
  const said: RemovalMessage[] = [];
  const remembered: { id: string }[] = [];
  const changeChoice = (kind: "hidden" | "keep", id: string, on: boolean) => {
    const next = new Set(choices[kind]);
    if (on) next.add(id);
    else next.delete(id);
    choices[kind] = next;
    for (const listener of [...listeners]) listener();
  };
  const editText = {
    editText: (key: string, values?: Record<string, unknown>) =>
      values ? `${key}(${Object.values(values).join(", ")})` : key,
    amountText: (minor: number, code: string) => `${minor / 100} ${code}`,
  };
  const listChoices = {
    noChoices: { hidden: new Set(), keep: new Set() },
    readListChoices: async () => ({ ...choices }),
    onListChoicesChanged: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    relationshipsOf: async (_vault: string, ids: string[]) => new Map(ids.map((id) => [id, [id]])),
  };
  const tx = lib.dbTx as any;
  let epoch = 0;
  // An entry arrived and Home hasn't read it yet.
  let outdated = false;
  tx.onAccountIdentityChanged?.(() => epoch++);
  const customerScope = (vaultId = tx.getActiveVaultIdSyncMaybe()) =>
    vaultId && vaultId === tx.getActiveVaultIdSyncMaybe() && !tx.isLimitedVault?.(vaultId)
      ? { vaultId, accountId: tx.getAccountIdSync(), epoch }
      : null;
  const belongsToOpenKaata = (scope: ReturnType<typeof customerScope>) => {
    const live = customerScope();
    return (
      !!scope &&
      !!live &&
      scope.accountId === live.accountId &&
      scope.vaultId === live.vaultId &&
      scope.epoch === live.epoch
    );
  };
  const scopes = {
    customerScope,
    currentAmounts: (scope: ReturnType<typeof customerScope>) =>
      belongsToOpenKaata(scope) && !outdated,
    useCustomerScope: () => customerScope(),
    belongsToOpenKaata,
  };
  let targets: import("../types").PersonWithBalance[] = [];
  let changedAmount: number | null = null;
  const removal = compileUI("../quick-removal", {
    "./currency": lib.currency,
    "./db": {
      ...lib.db,
      unarchivePerson: async (id: string) => void unarchived.push(id),
    },
    "./db-tx": lib.dbTx,
    "./home-scope": scopes,
    "./deletions": { sayDeleted: (message: RemovalMessage) => said.push(message) },
    "./direction": lib.direction,
    "./edit-text": editText,
    "./customer-removal": {
      prepareRemoval: async (_ids: string[], scope: any) => {
        const people = targets.map((p) => ({
          ...p,
          shared: removal.isSharedCustomer(p),
          relationships: [
            {
              open: require("../multi-currency-view")
                .personCurrencyRows(p)
                .filter((r: any) => r.balance)
                .map((r: any) => ({ currency: r.currency ?? "AFN", balance: r.balance })),
            },
          ],
        }));
        return {
          ok: true,
          review: {
            scope,
            people,
            missing: [],
            needsConfirmation:
              removal.needsQuestion(targets) ||
              lib.notEmpty?.(people.filter((p) => !p.shared).map((p) => p.id)),
          },
        };
      },
      confirmRemoval: async ({ people, scope }: any, current: () => boolean) => {
        if (changedAmount !== null) {
          const amount = changedAmount;
          changedAmount = null;
          return {
            ok: false,
            reason: "changed",
            review: {
              scope,
              missing: [],
              needsConfirmation: true,
              people: people.map((person: any, index: number) =>
                index
                  ? person
                  : {
                      ...person,
                      relationships: [{ open: [{ balance: amount, currency: "AFN" }] }],
                    },
              ),
            },
          };
        }
        const token = { empty: [] as string[], archived: [] as string[], hidden: [] as string[] };
        for (const p of people) {
          if (removal.isSharedCustomer(p)) token.hidden.push(p.id);
          else if (removal.needsQuestion([p])) token.archived.push(p.id);
          else token.empty.push(p.id);
        }
        if (token.empty.length && lib.notEmpty?.(token.empty))
          token.archived.push(...token.empty.splice(0));
        if (current() === false) return { ok: false, reason: "scope_changed" };
        if (lib.canArchive?.(token.archived) === false) return { ok: false, reason: "unavailable" };
        try {
          for (const id of token.archived) {
            if (current() === false) return { ok: false, reason: "scope_changed" };
            await (lib.db.archivePerson as Function)(id, {
              vaultId: scope.vaultId,
              accountId: scope.accountId,
            });
          }
        } catch {
          return { ok: false, reason: "unavailable" };
        }
        if (token.empty.length) {
          emptied.push(token.empty);
          lib.onEmptied?.(token.empty);
        }
        for (const id of token.hidden) changeChoice("hidden", id, true);
        return {
          ok: true,
          token: {
            ...token,
            changes: people.map((p: any) => ({ ...p, hidden: p.shared ? [p.id] : [] })),
          },
        };
      },
      undoRemoval: async (token: { empty: string[]; archived: string[]; hidden: string[] }) => {
        if (token.empty.length) restored.push(token.empty);
        unarchived.push(...token.archived);
        for (const id of token.hidden) changeChoice("hidden", id, false);
        return { status: "done" };
      },
    },
    "./hidden-shared-customers": {
      hideSharedCustomer: async (_vault: string, id: string) => changeChoice("hidden", id, true),
      showSharedCustomer: async (_vault: string, id: string) => changeChoice("hidden", id, false),
    },
    "./i18n": lib.i18n,
    "./list-choices": listChoices,
    "./money": money,
    "./multi-currency-view": require("../multi-currency-view"),
    "./settled-customers": require("../settled-customers"),
  });
  const memory = compileUI("../home-memory", {
    "./currency": lib.currency,
    "./db-tx": lib.dbTx,
    "./home-scope": scopes,
  });
  return {
    choices,
    changeChoice,
    changeReview: (amount: number) => { changedAmount = amount; },
    memory,
    /** A phone that was just started. */
    forget() {
      memory.homePicture.forget();
      choices.hidden = new Set();
      choices.keep = new Set();
      for (const record of [emptied, restored, unarchived, said, remembered]) record.length = 0;
    },
    emptied,
    restored,
    unarchived,
    said,
    remembered,
    setOutdated: (value: boolean) => void (outdated = value),
    modules: {
      "../lib/keep-same": require("../keep-same"),
      "../lib/credit-alert-observation": require("../credit-alert-observation"),
      "../lib/start-picture": {holdCustomerStartPicture:require("../start-picture").holdStartPicture},
      "../lib/home-scope": scopes,
      "../lib/edit-text": editText,
      "../lib/first-frame": {
        rememberPerson: (person: { id: string }) => void remembered.push(person),
      },
      "../lib/home-memory": memory,
      "../lib/list-choices": listChoices,
      "../lib/quick-removal": {...removal,removeReviewed:(people:any[],scope:any,options:any)=>{targets=people;return removal.removeReviewed(people,scope,options);}},
      "../components/HiddenCustomersSection": { HiddenCustomersSection: "HiddenCustomersSection" },
      // Its own test covers what stays mounted. Here a page is there while it is chosen.
      "../components/KeptTab": { KeptTab: "KeptTab" },
    } as Record<string, any>,
  };
}
