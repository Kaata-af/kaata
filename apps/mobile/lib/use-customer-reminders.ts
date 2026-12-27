import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { getInstallIdSync, onAccountIdentityChanged, onLimitedAccessChanged } from "./db-tx";
import {
  listCustomerReminders,
  onCustomerRemindersChanged,
  readReminderCustomer,
  reminderOwnerScope,
  type CustomerReminder,
} from "./customer-reminders";
import { onLedgerApplied } from "./ledger-events";

type State = {
  rows: CustomerReminder[];
  loaded: boolean;
  failed: boolean;
  customer: { name: string } | null;
  owner: string;
  install: string;
  vaultId?: string;
  personId?: string;
};
// What each page showed the last time, for its next first frame. Any change to a
// reminder or a customer empties it, so nothing that is gone is shown again.
const last = new Map<string, State>();
const pageOf = (vaultId?: string, personId?: string) =>
  JSON.stringify([reminderOwnerScope(), getInstallIdSync(), vaultId, personId]);

/** Scoped local reads; never request OS permission during focus or polling. */
export function useCustomerReminders(vaultId?: string, personId?: string, active = true) {
  const [state, setState] = useState<State>(
    () =>
      last.get(pageOf(vaultId, personId)) ?? {
        rows: [],
        loaded: false,
        failed: false,
        customer: null,
        owner: reminderOwnerScope(),
        install: getInstallIdSync(),
        vaultId,
        personId,
      },
  );
  const [now, setNow] = useState(Date.now);
  const generation = useRef(0),
    focused = useRef(false);
  const refresh = useCallback(async () => {
    if (!active || !focused.current) return;
    const request = ++generation.current,
      owner = reminderOwnerScope(),
      install = getInstallIdSync();
    const current = () =>
      focused.current &&
      request === generation.current &&
      owner === reminderOwnerScope() &&
      install === getInstallIdSync();
    try {
      const [rows, customer] = await Promise.all([
        listCustomerReminders(vaultId, personId),
        vaultId && personId ? readReminderCustomer(vaultId, personId) : Promise.resolve(null),
      ]);
      if (current()) {
        const next: State = {
          rows,
          loaded: true,
          failed: false,
          customer,
          owner,
          install,
          vaultId,
          personId,
        };
        if (last.size > 20) last.clear();
        last.set(pageOf(vaultId, personId), next);
        setState(next);
        setNow(Date.now());
      }
    } catch {
      if (current())
        setState({
          rows: [],
          loaded: true,
          failed: true,
          customer: null,
          owner,
          install,
          vaultId,
          personId,
        });
    }
  }, [active, vaultId, personId]);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      void refresh();
      return () => {
        focused.current = false;
        generation.current++;
      };
    }, [refresh]),
  );
  useEffect(() => {
    const update = () => {
      generation.current++;
      void refresh();
    };
    const changed = () => {
      last.clear();
      update();
    };
    const reset = () => {
      last.clear();
      generation.current++;
      setState({
        rows: [],
        loaded: false,
        failed: false,
        customer: null,
        owner: reminderOwnerScope(),
        install: getInstallIdSync(),
        vaultId,
        personId,
      });
      void refresh();
    };
    const identity = onAccountIdentityChanged(reset);
    const access = onLimitedAccessChanged(reset);
    const reminders = onCustomerRemindersChanged(changed),
      ledger = onLedgerApplied(changed);
    const app = AppState.addEventListener("change", (value) => {
      if (value === "active") update();
    });
    const timer = active
      ? setInterval(() => {
          if (focused.current) setNow(Date.now());
        }, 30_000)
      : null;
    return () => {
      generation.current++;
      identity();
      access();
      reminders();
      ledger();
      app.remove();
      if (timer) clearInterval(timer);
    };
  }, [active, refresh]);
  const current =
    state.owner === reminderOwnerScope() &&
    state.install === getInstallIdSync() &&
    state.vaultId === vaultId &&
    state.personId === personId;
  const rows = current && active ? state.rows : [];
  return {
    rows,
    due: rows.filter((row) => row.next_due_at <= now),
    now,
    loaded: current && state.loaded,
    failed: state.failed,
    customer: current ? state.customer : null,
    refresh,
  };
}
