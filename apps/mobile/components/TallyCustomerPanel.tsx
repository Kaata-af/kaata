// Whose tally is it? The list takes the place of the form inside the same page, so
// nothing is closed and nothing that was typed is lost. One tap chooses.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { billCustomers } from "../lib/bill-book";
import { billBookCopy } from "../lib/bill-book-copy";
import { colors } from "../lib/colors";
import { textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { getLocale, t } from "../lib/i18n";
import { useLedgerRefresh } from "../lib/ledger-events";
import { balanceIn, isShared, readCustomers } from "../lib/tally-account";
import { space, typography } from "../lib/tokens";
import { transferCopy } from "../lib/transfer-copy";
import type { PersonWithBalance } from "../lib/types";
import { BillAddCustomer, useBillCustomerAccess } from "./BillAddCustomer";
import { Button } from "./Button";
import { CustomerList, type ListedCustomer } from "./CustomerList";
import { LoadingIndicator } from "./LoadingIndicator";
import { AndroidKeyboardFrame } from "./SearchKeyboardMotion";

export type Customers = {
  list: readonly PersonWithBalance[] | null;
  failed: boolean;
  /** Read them now, if they weren't. */
  load: () => void;
};

/** Read a moment after the form stands, so the list is there when it is asked for. */
export function useCustomers(vaultId: string, currency: string, wanted: boolean): Customers {
  const [list, setList] = useState<readonly PersonWithBalance[] | null>(null);
  const [failed, setFailed] = useState(false);
  const run = useRef(0);
  const asked = useRef(false);
  const read = useCallback(() => {
    const mine = ++run.current;
    asked.current = true;
    readCustomers(vaultId, currency).then(
      (people) => {
        if (mine !== run.current) return;
        setList(people);
        setFailed(false);
      },
      () => {
        if (mine !== run.current) return;
        asked.current = false;
        setFailed(true);
      },
    );
  }, [vaultId, currency]);
  useEffect(() => {
    if (!wanted) return;
    const timer = setTimeout(read, 600);
    return () => {
      clearTimeout(timer);
    };
  }, [wanted, read]);
  useEffect(() => () => void run.current++, []);
  useLedgerRefresh(vaultId, () => {
    if (asked.current) read();
  });
  const load = useCallback(() => {
    if (!asked.current) read();
  }, [read]);
  return { list, failed, load };
}

type Choice = ListedCustomer & { person: PersonWithBalance };

export function TallyCustomerPanel({
  vaultId,
  currency,
  customers,
  originalId,
  selectedId,
  allowShared,
  adding,
  onAdding,
  onSaving,
  onPick,
}: {
  vaultId: string;
  currency: string;
  customers: Customers;
  /** Whom the tally stands with now. Always to choose, that is where it came from. */
  originalId: string;
  selectedId: string;
  /** A new tally can go to a shared account. A saved one can't be moved there. */
  allowShared: boolean;
  /** Somebody who isn't in the list yet, with what was searched for. */
  adding: string | null;
  onAdding: (query: string | null) => void;
  onSaving: (saving: boolean) => void;
  onPick: (person: { id: string; name: string }) => void;
}) {
  const isRTL = useIsRTL();
  const canAdd = useBillCustomerAccess(vaultId);
  const { list, failed, load } = customers;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    load();
    // A list that is there in a moment needs no sign that it is coming.
    const timer = setTimeout(() => setSlow(true), 300);
    return () => clearTimeout(timer);
  }, [load]);
  const choices = useMemo<Choice[]>(
    () =>
      (list ?? [])
        .filter((person) => person.id !== originalId || selectedId !== originalId)
        .map((person) => ({
          id: person.id,
          name: person.name,
          phone: person.phone,
          customer_number: person.customer_number,
          balance: balanceIn(person, currency),
          currency,
          shared: !allowShared && person.id !== originalId && isShared(person),
          person,
        })),
    [list, currency, originalId, selectedId, allowShared],
  );
  const known = useMemo(() => billCustomers(list ?? []), [list]);
  const pick = useCallback(
    (choice: Choice) => onPick({ id: choice.id, name: choice.name }),
    [onPick],
  );

  if (adding !== null)
    return (
      <BillAddCustomer
        vault={vaultId}
        query={adding}
        customers={known}
        due={!allowShared}
        allowed={canAdd}
        setSaving={onSaving}
        select={(customer) => onPick({ id: customer.id, name: customer.name })}
      />
    );
  if (!list)
    return (
      <View style={styles.wait}>
        {failed ? (
          <>
            <Text style={[styles.text, textDir(isRTL)]}>{transferCopy[getLocale()].failed}</Text>
            <Button label={t("common.retry")} variant="secondary" onPress={load} />
          </>
        ) : slow ? (
          <LoadingIndicator color={colors.textDefault} />
        ) : null}
      </View>
    );
  const Frame = Platform.OS === "android" ? AndroidKeyboardFrame : View;
  return (
    <Frame style={styles.fill}>
      <CustomerList
        customers={choices}
        selectedId={selectedId}
        placeholder={editText("pickSearch")}
        onPick={pick}
        empty={(query) => (
          <>
            <Text style={[styles.text, textDir(isRTL)]}>{editText("pickNone")}</Text>
            {canAdd ? (
              <Button
                label={billBookCopy[getLocale()].addCustomer}
                icon="person-add-outline"
                variant="secondary"
                onPress={() => onAdding(query)}
                fullWidth
              />
            ) : null}
          </>
        )}
      />
    </Frame>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  wait: { flex: 1, padding: space.xl, gap: space.md },
  text: { ...typography.bodySm, color: colors.textSubtle },
});
