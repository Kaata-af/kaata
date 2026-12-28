import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Platform, StyleSheet, View } from "react-native";
import { colors } from "../lib/colors";
import type { HomeRowLayout } from "../lib/home-memory";
import { formatRelative } from "../lib/format";
import type { PersonWithBalance } from "../lib/types";
import type { personSharedAccountStatus } from "../lib/tabs/link-status";
import type { CreditStatus } from "./CreditStatusBadge";
import { PersonRow, PendingPersonRow } from "./PersonRow";

export function PendingCustomerRows({
  people,
  layout,
  searching,
}: {
  people: readonly { id: string; name: string }[];
  layout?: HomeRowLayout;
  searching: boolean;
}) {
  return (
    <View pointerEvents="none" style={{ paddingTop: (searching ? 0 : layout?.header ?? 0) + 12 }}>
      {people.slice(0, FIRST_ROWS).map((person) => (
        <View key={person.id} style={{ height: layout?.heights.get(person.id) }}>
          <PendingPersonRow name={person.name} />
        </View>
      ))}
    </View>
  );
}

export type CustomerRowsProps = {
  rowLayout?: HomeRowLayout;
  amountsKnown?: boolean;
  people: PersonWithBalance[];
  creditByPerson: Record<string, CreditStatus>;
  sharedStatusByPerson: Record<string, ReturnType<typeof personSharedAccountStatus>>;
  inviteHints?: ReadonlyMap<string, string>;
  friendPersonIds?: ReadonlySet<string>;
  goldPersonIds?: ReadonlySet<string>;
  onKaataPersonIds?: ReadonlySet<string>;
  namesakeIds?: ReadonlySet<string>;
  codes?: ReadonlySet<string>;
  pinnedPersonIds?: ReadonlySet<string>;
  onPersonPress: (person: PersonWithBalance) => void;
  onPersonLongPress?: (person: PersonWithBalance) => void;
  selecting?: boolean;
  selectedIds?: ReadonlySet<string>;
  selectionBusy?: boolean;
  showDirection?: boolean;
  /** When the list was read, to the minute. The time under a name counts from here, so
   *  only a row whose words changed is drawn again. */
  rowLabelsAt?: number;
};

/** A tally written since the list was read is "just now", not a date. */
function whenLabel(at: number | null, readAt: number | undefined) {
  if (!at || readAt === undefined) return undefined;
  return formatRelative(at, at > readAt && at <= Date.now() ? at : readAt);
}

/** More rows than the tallest phone shows. The others follow by themselves in small
 *  steps that give way to every touch, so a book with 2,000 customers opens as fast as
 *  one with 30. Nothing about it happens while the list is scrolled. */
const FIRST_ROWS = 30;
const MORE_ROWS = 40;
/** No row is lower than this, so a place in the list is always covered. */
const LOWEST_ROW = 48;
const firstRows = (startAt = 0) => FIRST_ROWS + Math.ceil(Math.max(0, startAt) / LOWEST_ROW);

type RowLease = { scope: string; ids: string[]; alive: boolean };

/** Android keeps only previously shown rows in this list's current universe.
 * Filtering can then reveal the existing native text views instead of creating
 * the whole list again. Hidden rows take no layout space or input. */
export function CustomerRows({
  leadingRow,
  retained,
  separated,
  startAt,
  ...props
}: CustomerRowsProps & {
  /** Where the list opens, in points from its top: a place that was remembered. */
  startAt?: number;
  leadingRow?: ReactNode;
  separated?: boolean;
  /** Home passes the complete, current active-account set, before filtering. */
  retained?: { scope: string; people: readonly PersonWithBalance[] };
}) {
  const reuse = Platform.OS === "android" && retained !== undefined;
  const scope = reuse ? retained.scope : "";
  const owner = useRef<RowLease>({ scope, ids: [], alive: true });
  if (owner.current.scope !== scope) owner.current = { scope, ids: [], alive: true };
  const lease = owner.current;
  useEffect(() => {
    lease.alive = true;
    return () => {
      lease.alive = false;
    };
  }, [lease]);

  const [drawn, setDrawn] = useState(() => ({ lease, rows: firstRows(startAt) }));
  const limit = drawn.lease === lease ? drawn.rows : firstRows(startAt);
  const more = props.people.length > limit;
  useEffect(() => {
    if (more) startTransition(() => setDrawn({ lease, rows: limit + MORE_ROWS }));
  }, [more, limit, lease]);
  const people = useMemo(
    () => (more ? props.people.slice(0, limit) : props.people),
    [props.people, more, limit],
  );

  const rows = useMemo(() => {
    if (!reuse) return people.map((person) => ({ person, hidden: false }));
    // The universe is authoritative for deletion and active/settled movement.
    // Visible rows retain their currency-filter projection; hidden rows always
    // read the latest complete record, never a previous ledger snapshot.
    const universe = new Map(retained.people.map((person) => [person.id, person]));
    const visible = new Map(
      people.filter((person) => universe.has(person.id)).map((person) => [person.id, person]),
    );
    const ids = [
      ...visible.keys(),
      ...lease.ids.filter((id) => !visible.has(id) && universe.has(id)),
    ];
    lease.ids = ids;
    return ids.map((id) => ({
      person: visible.get(id) ?? universe.get(id)!,
      hidden: !visible.has(id),
    }));
  }, [people, retained?.people, reuse, lease]);
  const visiblePeople = useMemo(
    () => new Map(rows.filter((row) => !row.hidden).map((row) => [row.person.id, row.person])),
    [rows],
  );
  const latest = useRef({ lease, visiblePeople, props });
  latest.current = { lease, visiblePeople, props };
  const press = useCallback(
    (person: PersonWithBalance) => {
      const current = latest.current;
      if (!lease.alive || current.lease !== lease || current.props.selectionBusy) return;
      const visible = current.visiblePeople.get(person.id);
      if (visible) current.props.onPersonPress(visible);
    },
    [lease],
  );
  const longPress = useCallback(
    (person: PersonWithBalance) => {
      const current = latest.current;
      if (!lease.alive || current.lease !== lease || current.props.selectionBusy) return;
      const visible = current.visiblePeople.get(person.id);
      if (visible) current.props.onPersonLongPress?.(visible);
    },
    [lease],
  );
  // The element of a row is kept until something about that row changes. React skips the
  // same element, so each step above, a filter and one new tally cost only their own rows.
  const made = useMemo(
    () => new Map<string, { person: PersonWithBalance; look: string; element: ReactNode }>(),
    // Everything below that belongs to all rows at once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      props.amountsKnown,
      props.rowLayout,
      props.creditByPerson,
      props.sharedStatusByPerson,
      props.inviteHints,
      props.friendPersonIds,
      props.goldPersonIds,
      props.onKaataPersonIds,
      props.namesakeIds,
      props.codes,
      props.pinnedPersonIds,
      props.onPersonPress,
      props.onPersonLongPress,
      props.selecting,
      props.selectedIds,
      props.selectionBusy,
      props.showDirection,
      props.rowLabelsAt,
      reuse,
      press,
      longPress,
    ],
  );
  const content = useMemo(() => {
    let visibleIndex = 0;
    return rows.map(({ person, hidden }) => {
      const divider = !hidden && visibleIndex++ > 0;
      const look = `${hidden}${divider}`;
      const before = made.get(person.id);
      if (before?.person === person && before.look === look) return before.element;
      // Visibility belongs to this wrapper and the live callback lease. Keep
      // it out of PersonRow's props so a filter can hide/reveal an unchanged
      // memoized row without rebuilding its text and currency descendants.
      const element = (
        <View
          collapsable={false}
          key={person.id}
          testID={`home-customer-row-${person.id}`}
          onLayout={
            !hidden && visibleIndex <= FIRST_ROWS && props.rowLayout && props.amountsKnown
              ? ({ nativeEvent }) => {
                  props.rowLayout?.heights.set(person.id, nativeEvent.layout.height);
                }
              : undefined
          }
          style={hidden ? styles.hidden : props.amountsKnown === false
            ? { height: props.rowLayout?.heights.get(person.id) } : undefined}
          pointerEvents={hidden ? "none" : "auto"}
          accessibilityElementsHidden={hidden}
          importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
        >
          {divider ? <View style={styles.divider} /> : null}
          <PersonRow
            amountsKnown={props.amountsKnown}
            person={person}
            creditStatus={props.creditByPerson[person.id] ?? "none"}
            codes={props.codes?.has(person.id) ? props.codes : undefined}
            sharedStatus={props.sharedStatusByPerson[person.id]}
            inviteHint={props.inviteHints?.get(person.id)}
            isFriend={props.friendPersonIds?.has(person.id) || undefined}
            gold={props.goldPersonIds?.has(person.id) || undefined}
            showReference={
              props.onKaataPersonIds !== undefined || props.namesakeIds?.has(person.id)
            }
            onKaata={
              (props.onKaataPersonIds &&
                (props.onKaataPersonIds.has(person.id) ||
                  props.sharedStatusByPerson[person.id] === "joined")) ||
              undefined
            }
            pinned={props.pinnedPersonIds?.has(person.id) || undefined}
            onPress={reuse ? press : props.onPersonPress}
            onLongPress={
              props.onPersonLongPress ? (reuse ? longPress : props.onPersonLongPress) : undefined
            }
            selecting={props.selecting}
            selected={props.selecting && props.selectedIds?.has(person.id)}
            disabled={props.selectionBusy}
            showDirection={props.showDirection}
            when={whenLabel(person.last_entry_at, props.rowLabelsAt)}
          />
        </View>
      );
      made.set(person.id, { person, look, element });
      return element;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, made]);
  const hidden = reuse && visiblePeople.size === 0 && !leadingRow;
  const leadingRowOnly = visiblePeople.size === 0 && Boolean(leadingRow);
  return (
    <View
      testID={retained ? "home-active-customer-rows" : undefined}
      style={[
        styles.peopleCard,
        separated && styles.separatedPeopleCard,
        leadingRowOnly && styles.leadingRowOnly,
        hidden && styles.hidden,
      ]}
      pointerEvents={hidden ? "none" : "auto"}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
    >
      {leadingRow ? [leadingRow, ...content] : content}
    </View>
  );
}

const styles = StyleSheet.create({
  peopleCard: {
    marginHorizontal: 16,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: colors.bgDefault,
  },
  separatedPeopleCard: { marginTop: 16 },
  leadingRowOnly: { borderWidth: 0 },
  divider: { height: 1, backgroundColor: colors.borderDefault },
  hidden: { display: "none" },
});
