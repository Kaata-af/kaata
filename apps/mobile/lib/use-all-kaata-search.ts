import { useFocusEffect, useIsFocused } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  allKaataQuery,
  currentSearchScope,
  matchAllKaataCustomers,
  readAllKaataCustomers,
  type AllKaataScope,
  type AllKaataSearchResult,
} from "./all-kaata-search";
import { isLimitedVault, onAccountIdentityChanged, onLimitedAccessChanged } from "./db-tx";
import { useLedgerRefresh } from "./ledger-events";
import { usePro } from "./pro";

type Snapshot = Awaited<ReturnType<typeof readAllKaataCustomers>>;
type Options = AllKaataScope & { enabled: boolean; query: string };

export function useAllKaataSearch({ enabled, query, accountId, activeVaultId }: Options) {
  const focused = useIsFocused();
  const gold = usePro();
  const parsed = useMemo(() => allKaataQuery(query), [query]);
  const searching = enabled && focused && gold.active && !!parsed;
  const scope = useMemo(
    () => (searching ? { accountId, activeVaultId } : null),
    [accountId, activeVaultId, searching],
  );
  const [state, setState] = useState<{
    scope: AllKaataScope;
    data: Snapshot | null;
    request: number;
  }>();
  const generation = useRef(0);
  const reload = useRef<(membership: boolean) => void>(() => {});
  const refresh = useCallback(() => reload.current(true), []);
  useLedgerRefresh(null, () => reload.current(false));

  useFocusEffect(
    useCallback(() => {
      if (!scope) {
        setState(undefined);
        return;
      }
      const read = async (membership: boolean) => {
        const request = ++generation.current;
        setState(undefined);
        const data = await readAllKaataCustomers(scope, membership).catch(() => null);
        if (request === generation.current) setState({ scope, data, request });
      };
      reload.current = read;
      const stopIdentity = onAccountIdentityChanged(refresh);
      const stopAccess = onLimitedAccessChanged(() => reload.current(false));
      const subscription = AppState.addEventListener("change", (status) => {
        if (status === "active") refresh();
      });
      refresh();
      return () => {
        generation.current++;
        reload.current = () => {};
        stopIdentity();
        stopAccess();
        subscription.remove();
      };
    }, [scope, refresh]),
  );

  const current = !!scope && currentSearchScope(scope);
  const data = current && state?.scope === scope ? state.data : undefined;
  const results = useMemo(() => (data ? matchAllKaataCustomers(data, parsed) : []), [data, parsed]);
  const latest = useRef(results);
  latest.current = results;

  // A row may have been pressed while focus, login, query or permissions
  // changed. Require the same presentation both before and after the read.
  const revalidate = useCallback(
    async (result: AllKaataSearchResult) => {
      const valid = () =>
        state?.request === generation.current &&
        latest.current === results &&
        !!scope &&
        currentSearchScope(scope) &&
        !isLimitedVault(result.vaultId);
      if (!scope || !data || !valid() || !results.includes(result)) return false;
      const fresh = await readAllKaataCustomers(scope, true, {
        binding: data.binding,
        result,
      }).catch(() => null);
      if (!valid()) return false;
      if (
        fresh?.customers.some(
          (row) =>
            row.key === result.key &&
            row.name === result.name &&
            row.phone === result.phone &&
            row.vaultName === result.vaultName,
        )
      )
        return true;
      refresh();
      return false;
    },
    [scope, state, data, results, refresh],
  );

  return {
    results,
    revalidate,
    refresh,
    loading: current && data === undefined,
    failed: !!scope && (!current || data === null),
  };
}
