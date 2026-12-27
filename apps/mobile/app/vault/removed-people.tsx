// Customers who were taken off the list. Their tallies stay on the phone, and this is
// the way back to them: name, what is still open in each currency, how many tallies,
// when, and "Bring back". That clears the archive flag through person_unarchived
// events, so the history and the settled chapters return as they were.
//
// Entered from kaata settings, only while there is somebody. Settings reads the list
// before the page opens (lib/removed-people.ts), so it is complete on its first frame.
//
// Bringing back needs the same role as removing (useActiveVaultWriteCaps). Somebody
// who may only read sees the list without buttons.

import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ScreenHeader } from "../../components/SettingsScreen";
import { useToast } from "../../components/Toast";
import { colors } from "../../lib/colors";
import { belongsToOpenKaata, canRestorePerson, useCustomerScope } from "../../lib/home-scope";
import { SETTINGS_ROW_PADDING_X } from "../../lib/design-tokens";
import { bidiIsolate, rowDir, textDir, useIsRTL } from "../../lib/direction";
import { amountText, editText } from "../../lib/edit-text";
import { EventSigningUnavailableError, RoleGateRejectionError } from "../../lib/event-log";
import { t } from "../../lib/i18n";
import { toMinorUnits } from "../../lib/money";
import {
  currentRemovedList,
  readRemovedList,
  rememberedRemoved,
  restoreRemovedPerson,
  type RemovedList,
  type RemovedPerson,
} from "../../lib/removed-people";
import { space, TOUCH_MIN, typography } from "../../lib/tokens";
import { useActiveVaultWriteCaps } from "../../lib/use-vault-role";

export default function RemovedPeopleScreen() {
  const router = useRouter();
  const isRTL = useIsRTL();
  const toast = useToast();
  const scope = useCustomerScope();
  const caps = useActiveVaultWriteCaps(scope?.vaultId ?? null);
  const capsRef = useRef(caps);
  capsRef.current = caps;
  const [list, setList] = useState<RemovedList | null>(() => {
    const first = rememberedRemoved(scope?.vaultId ?? null);
    return first?.amounts === "current" ? first : null;
  });
  const [failed, setFailed] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const restoring = useRef(false);
  const generation = useRef(0);
  const shown = scope && list && currentRemovedList(list) ? list : null;
  const warm = !shown && scope ? rememberedRemoved(scope.vaultId) : null;
  const visible = shown ?? (warm?.amounts === "current" ? warm : null);
  const rows: (Pick<RemovedPerson, "name" | "id"> & { lines?: number })[] | undefined =
    visible?.people ?? (warm?.amounts === "unknown" ? warm.people : undefined);

  useEffect(() => {
    const ticket = ++generation.current;
    restoring.current = false;
    setRestoringId(null);
    setFailed(false);
    if (!scope) return;
    void readRemovedList(scope)
      .then((next) => {
        if (ticket === generation.current && next && currentRemovedList(next)) setList(next);
      })
      .catch(() => {
        if (ticket === generation.current && belongsToOpenKaata(scope)) setFailed(true);
      });
    return () => {
      generation.current++;
    };
  }, [scope]);

  async function onRestore(row: Pick<RemovedPerson, "name" | "id">) {
    if (
      restoring.current ||
      !visible ||
      !currentRemovedList(visible) ||
      !canRestorePerson(visible.scope, capsRef.current)
    )
      return;
    const ticket = ++generation.current;
    restoring.current = true;
    setRestoringId(row.id);
    try {
      const result = await restoreRemovedPerson(visible, row.id);
      if (!belongsToOpenKaata(visible.scope)) return;
      if (result.ok) {
        toast.push(
          result.phoneTaken
            ? editText("restoredWithoutPhone", { name: row.name })
            : t("peopleRemoved.restoredToast", { name: bidiIsolate(row.name) }),
          "success",
        );
        if (result.list && currentRemovedList(result.list)) setList(result.list);
        else if (!result.list && ticket === generation.current) {
          // The write committed. A failed or superseded read cannot turn it into a failed restore.
          const fresh = await readRemovedList().catch(() => null);
          if (fresh && currentRemovedList(fresh)) setList(fresh);
          else if (ticket === generation.current) setFailed(true);
        }
      } else {
        toast.push(
          t(
            result.reason === "not_allowed"
              ? "projectionConflicts.toast.roleGate"
              : "peopleRemoved.restoreFailed",
          ),
          "error",
        );
        const refreshed = await readRemovedList(visible.scope);
        if (refreshed && currentRemovedList(refreshed)) setList(refreshed);
      }
    } catch (err) {
      if (!belongsToOpenKaata(visible.scope)) return;
      toast.push(
        t(
          err instanceof RoleGateRejectionError
            ? "projectionConflicts.toast.roleGate"
            : err instanceof EventSigningUnavailableError
              ? "entry.signingUnavailable"
              : "peopleRemoved.restoreFailed",
        ),
        "error",
      );
    } finally {
      if (ticket === generation.current) {
        restoring.current = false;
        setRestoringId(null);
      }
    }
  }

  return (
    <SafeAreaView style={styles.container} edges={["top", "bottom"]}>
      <ScreenHeader
        title={editText("removedList")}
        onBack={() => router.back()}
        isRTL={isRTL}
        backLabel={t("common.back")}
      />
      {rows?.length ? (
        <FlatList
          key={scope?.epoch}
          data={rows}
          keyExtractor={(row) => row.id}
          contentContainerStyle={styles.listContent}
          renderItem={({ item, index }) => (
            <RemovedPersonRow
              row={item}
              details={visible?.people[index]}
              pendingLines={item.lines}
              isRTL={isRTL}
              busy={restoringId === item.id}
              anyBusy={restoringId !== null}
              canRestore={!!visible && canRestorePerson(visible.scope, caps)}
              onRestore={() => void onRestore(item)}
            />
          )}
        />
      ) : rows || failed ? (
        <View style={styles.emptyWrap}>
          <EmptyState
            title={failed && !rows ? t("home.loadFailed") : t("peopleRemoved.empty")}
            action={
              <Button
                label={t("peopleRemoved.emptyCta")}
                onPress={() => router.back()}
                size="pill"
              />
            }
            isRTL={isRTL}
            icon="people-outline"
          />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function RemovedPersonRow(props: {
  row: Pick<RemovedPerson, "name" | "id">;
  details?: RemovedPerson;
  pendingLines?: number;
  isRTL: boolean;
  busy: boolean;
  anyBusy: boolean;
  canRestore: boolean;
  onRestore: () => void;
}) {
  const { row, isRTL, busy, anyBusy, canRestore, onRestore } = props;
  const info = props.details;
  const facts = info
    ? [t("peopleRemoved.removedAt", { relative: formatRelative(info.archivedAt) })]
    : [" "];
  if (info?.entries === 1) facts.push(t("peopleRemoved.entryCount.one"));
  else if (info && info.entries > 1) facts.push(t("peopleRemoved.entryCount", { n: info.entries }));
  return (
    <View testID={`removed-person-${row.id}`} style={[styles.row, rowDir(isRTL)]}>
      <View style={styles.rowTextCol} accessible>
        <Text style={[styles.rowName, textDir(isRTL)]}>{row.name}</Text>
        {!info && Array.from({ length: props.pendingLines ?? 0 }, (_, i) => (
          <Text key={i} style={styles.rowOpen} accessible={false}> </Text>
        ))}
        {info?.open.map(({ currency, balance }) => (
          <Text
            key={currency}
            style={[
              styles.rowOpen,
              textDir(isRTL),
              { color: balance > 0 ? colors.collectStrong : colors.payStrong },
            ]}
          >
            {`${t(balance > 0 ? "home.tab.collect" : "home.tab.pay")} ${amountText(toMinorUnits(Math.abs(balance)), currency)}`}
          </Text>
        ))}
        <Text style={[styles.rowSub, textDir(isRTL)]}>{facts.join(" · ")}</Text>
      </View>
      {canRestore ? (
        <Button
          label={editText("bringBack")}
          accessibilityLabel={`${editText("bringBack")}, ${row.name}`}
          onPress={onRestore}
          variant="muted"
          size="pill"
          disabled={anyBusy}
          loading={busy}
        />
      ) : null}
    </View>
  );
}

// Same local relative formatter pattern as vault/archived.tsx — per-screen
// key namespace by design, sharing would shove a key-prefix parameter
// through a helper.
function formatRelative(epochMs: number): string {
  const diff = Date.now() - epochMs;
  if (diff < 60_000) return t("peopleRemoved.relative.justNow");
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return t("peopleRemoved.relative.minutesAgo", { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("peopleRemoved.relative.hoursAgo", { n: hours });
  const days = Math.floor(hours / 24);
  if (days < 30) return t("peopleRemoved.relative.daysAgo", { n: days });
  const months = Math.floor(days / 30);
  return t("peopleRemoved.relative.monthsAgo", { n: months });
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgDefault },
  listContent: { paddingBottom: 32 },
  row: {
    alignItems: "center",
    // Name and button share a line where both fit, and take one each where they don't.
    flexWrap: "wrap",
    columnGap: 12,
    rowGap: space.sm,
    paddingHorizontal: SETTINGS_ROW_PADDING_X,
    paddingVertical: 12,
    minHeight: TOUCH_MIN + 20,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  rowTextCol: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 150 },
  rowName: { ...typography.label, color: colors.textDefault },
  rowOpen: { ...typography.bodySm, marginTop: 2 },
  rowSub: { ...typography.hint, color: colors.textSubtle, marginTop: 2 },
  emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center" },
});
