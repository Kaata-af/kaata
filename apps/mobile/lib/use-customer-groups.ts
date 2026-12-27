import { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { getAccountIdSync } from "./db-tx";
import { readCustomerGroups, type CustomerGroupsState } from "./customer-groups";
import { useLedgerRefresh } from "./ledger-events";

type Scoped = CustomerGroupsState & { vault: string | null; account: string | null };

// The last answer, for the first frame of the next page: a group that is opened
// from the list is there at once. Only for the same kaata and the same account.
let last: Scoped | null = null;
const seen = (vault: string | null, account: string | null) =>
  last && vault && last.vault === vault && last.account === account ? last : null;
const nothing = (vault: string | null, account: string | null): Scoped => ({
  groups: [],
  groupByPerson: {},
  groupsByPerson: {},
  vault,
  account,
});

export function useCustomerGroups(vaultId: string | null) {
  const account = getAccountIdSync();
  const [state, setState] = useState<Scoped>(() => seen(vaultId, account) ?? nothing(null, null));
  const [loaded, setLoaded] = useState(() => !!seen(vaultId, account));
  const [failed, setFailed] = useState(false);
  const generation = useRef(0),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, []);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    if (!vaultId) {
      setState(nothing(null, account));
      setLoaded(true);
      return;
    }
    try {
      const next = await readCustomerGroups(vaultId);
      if (!mounted.current || request !== generation.current || getAccountIdSync() !== account)
        return;
      last = { ...next, vault: vaultId, account };
      setState(last);
      setFailed(false);
      setLoaded(true);
    } catch {
      if (!mounted.current || request !== generation.current || getAccountIdSync() !== account)
        return;
      setFailed(true);
      setLoaded(true);
    }
  }, [vaultId, account]);
  useEffect(() => {
    const before = seen(vaultId, account);
    setLoaded(!!before);
    setFailed(false);
    setState(before ?? nothing(vaultId, account));
    void refresh();
  }, [refresh]);
  useFocusEffect(
    useCallback(() => {
      void refresh();
      return () => {
        generation.current++;
      };
    }, [refresh]),
  );
  useLedgerRefresh(vaultId, () => {
    void refresh();
  });
  const current = state.vault === vaultId && state.account === account;
  return {
    groups: current ? state.groups : [],
    groupByPerson: current ? state.groupByPerson : {},
    groupsByPerson: current ? state.groupsByPerson : {},
    loaded: current && loaded,
    failed: current && failed,
    refresh,
  };
}
