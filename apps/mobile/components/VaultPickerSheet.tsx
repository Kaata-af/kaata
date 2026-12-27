import { ProtectedModal as Modal } from "./ProtectedModal";
import { DESTRUCTIVE_ARM_MS } from "./ConfirmDialog";
import { LoadingIndicator } from "./LoadingIndicator";
import { SheetBackdrop, useSheetMotionPreference } from "./SheetBackdrop";
import { SheetHandle } from "./SheetHandle";
import { SheetSurface } from "./SheetSurface";
import { useToast } from "./Toast";
import { useOverlayAnimation } from "../lib/use-overlay-animation";
import { useSheetDrag } from "../lib/use-sheet-drag";
import { Ionicons } from "@expo/vector-icons";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import {
  AccessibilityInfo,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutRectangle,
  type ScrollViewInstance,
} from "react-native";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { getCurrencyLabel } from "../lib/currency";
import { healActiveVaultId } from "../lib/db";
import { getSessionBindingVersion } from "../lib/auth";
import { getAccountIdSync, getActiveVaultIdSyncMaybe, getDb, setActiveVaultId } from "../lib/db-tx";
import { bidiIsolate, rowDir, textDir, trackingSafe, useIsRTL } from "../lib/direction";
import { t } from "../lib/i18n";
import { restoreDaysLeft, restoreDeadline } from "../lib/kaata-deletion";
import { syncOnce } from "../lib/sync";
import { gutter, icon, radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { readKaataRights, useKaataRights, type PreparedRights } from "../lib/use-kaata-rights";
import { archiveVaultRouted, unarchiveVault } from "../lib/vault-router";

// The kaata switcher, opened from the kaata's name in every tab's header.
//
// Contents (top to bottom): the kaatas with the open one ticked, "Add a Kaata",
// and the ones I deleted, each with the days left and Restore. Three dots beside
// a kaata open its row in place: Edit and Delete stand where the dots were, and
// Delete asks its one question in the same row. Whoever may do none of these
// gets the row alone, as on the web.
//
// All of it is ONE native window. The dots used to close this sheet and open a
// second and a third window, on a timer that guessed when the first was gone.
// iOS refuses a window while another still stands, and until the busy JS thread
// took the empty one away it covered the app and swallowed every tap.

const OFFSCREEN = 600;
// What leads out of the sheet starts once its window is really gone, plus a
// moment for the phone to take it away. Two windows in one frame leave the
// second one blank on Android. See BottomSheet.tsx for the full write-up.
const WINDOW_GONE_MS = 40;

export type VaultPickerItem = {
  id: string;
  name: string;
  // Enabled ISO codes, with the legacy currency as a fallback for older reads.
  // Codes distinguish currencies that share a symbol, such as USD and CAD.
  currencies?: readonly string[];
  currency?: string;
  archived: boolean;
};

export function VaultPickerSheet(props: {
  visible: boolean;
  activeVaultId: string | null;
  accountId: string | null;
  vaults: VaultPickerItem[];
  /** The kaatas I can still restore. */
  deleted: { id: string; name: string; archived_at: number; localOnly: boolean }[];
  prepared?: PreparedRights | null;
  onSelectVault: (vaultId: string) => void;
  onAddVault: () => void;
  /** Opens this kaata's settings. */
  onEdit: (vaultId: string) => void;
  /** A kaata was deleted or restored. */
  onChanged: () => void;
  onDismiss: () => void;
}) {
  const primary = usePrimary();
  const toast = useToast();
  const isRTL = useIsRTL();
  const reducedMotion = useSheetMotionPreference();
  const { width, fontScale } = useWindowDimensions();
  const host = useRef(props);
  host.current = props;

  // The host hands us the open and the deleted kaatas apart. Still filter
  // defensively in case a stale caller wires an unfiltered list.
  const activeVaults = useMemo(() => props.vaults.filter((v) => !v.archived), [props.vaults]);
  // Read while the sheet is still closed, so the dots are part of its first frame.
  const { rights, refresh, ready } = useKaataRights(
    [...activeVaults, ...props.deleted].map((v) => v.id),
    props.accountId,
    props.prepared,
  );
  const visible = props.visible && ready;
  const { rendered, opacity, position: translateY } = useOverlayAnimation(visible, OFFSCREEN);
  const mounted = useRef(false);
  const binding = getSessionBindingVersion();
  const presentation = useMemo(() => ({ cancelled: false }), [props.visible, props.accountId, binding]);
  const current = useRef<object | null>(presentation);
  current.current = presentation.cancelled ? null : presentation;
  function dismiss() {
    presentation.cancelled = true;
    current.current = null;
    host.current.onDismiss();
  }
  const drag = useSheetDrag(visible, translateY, dismiss);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // The list may have been read before midnight or the 30-day cutoff.
  const [, tick] = useState(0);
  const deleted = props.deleted.filter(v => v.localOnly || restoreDaysLeft(v.archived_at, Date.now()) > 0);
  const day = 86_400_000;
  const nextDay = Math.min(...deleted.map(v => {
    const end = restoreDeadline(v.archived_at);
    return end - (restoreDaysLeft(v.archived_at, Date.now()) - 1) * day;
  }).filter(at => at > Date.now()));
  useEffect(() => {
    if (!visible || !Number.isFinite(nextDay)) return;
    const timer = setTimeout(() => tick(n => n + 1), Math.max(1, nextDay - Date.now()));
    return () => clearTimeout(timer);
  }, [visible, nextDay]);


  // At most one row is open, showing its buttons or its question.
  const [open, setOpen] = useState<{ id: string; step: "menu" | "delete" } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** Why the last tap on this kaata changed nothing, said in its own row. */
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const question = useRef<typeof open>(null);
  const working = useRef(false);
  const opening = useRef(0);

  // `must` is for work that already happened and that Home has to hear about.
  const next = useRef<{ run: () => void; must?: boolean } | null>(null);
  function closeThen(run: () => void, must?: boolean): boolean {
    if (!mounted.current || current.current !== presentation || next.current ||
        !host.current.visible || (working.current && !must)) return false;
    const account = host.current.accountId;
    next.current = { run: () => {
      if (mounted.current && getSessionBindingVersion() === binding && account === getAccountIdSync()) run();
    }, must };
    dismiss();
    return true;
  }
  useEffect(() => {
    if (rendered) return;
    const timer = setTimeout(() => {
      const then = next.current;
      next.current = null;
      then?.run();
    }, WINDOW_GONE_MS);
    return () => clearTimeout(timer);
  }, [rendered]);

  // Start closed each time, without touching the rows while the sheet slides away.
  useEffect(() => {
    if (!props.visible) return;
    opening.current++;
    question.current = null;
    const left = next.current;
    next.current = null;
    if (left?.must) left.run();
    setOpen(null);
    setProblem(null);
    if (!working.current) setBusy(null);
    refresh();
  }, [props.visible, refresh, binding]);
  useEffect(() => {
    setOpen(null);
    setProblem(null);
    question.current = null;
  }, [props.accountId]);

  // The second tap of a double tap lands where the first one opened something.
  // It must not close the row again, and never confirm a question nobody read.
  // The START of the press decides, as in ConfirmDialog.
  const steppedAt = useRef(0);
  const pressedAt = useRef<number | null>(null);
  function step(to: { id: string; step: "menu" | "delete" } | null) {
    steppedAt.current = Date.now();
    pressedAt.current = null;
    openSpot.current = null;
    setProblem(null);
    question.current = to;
    setOpen(to);
  }
  function tooEarly() {
    const passed = (pressedAt.current ?? Date.now()) - steppedAt.current;
    pressedAt.current = null;
    return passed >= 0 && passed < DESTRUCTIVE_ARM_MS;
  }

  async function change(
    id: string,
    work: (valid: () => boolean) => Promise<{ message: string; undo?: () => void } | undefined>,
    texts: { failed: string; denied: string },
    expectedArchive: number | null,
    undoing = false,
  ) {
    const account = host.current.accountId;
    const mine = opening.current;
    const asked = question.current;
    const sameSession = () => mounted.current && getSessionBindingVersion() === binding &&
      account === host.current.accountId && account === getAccountIdSync();
    const here = () => sameSession() && host.current.visible && current.current === presentation &&
      opening.current === mine;
    const valid = () => {
      if (undoing) return sameSession() && !host.current.visible && opening.current === mine;
      if (!here() || asked !== question.current) return false;
      if (expectedArchive === null)
        return asked?.step === "delete" && asked.id === id &&
          host.current.vaults.some(v => v.id === id && !v.archived);
      return host.current.deleted.some(v => v.id === id && v.archived_at === expectedArchive &&
        (v.localOnly || restoreDaysLeft(expectedArchive, Date.now()) > 0));
    };
    if (working.current || !valid()) return;
    working.current = true;
    // A toast would be behind this window, so the row says it while it is open.
    const refuse = (text: string) => {
      if (!sameSession()) return;
      if (!here()) return toast.push(text, "error");
      setProblem({ id, text });
      AccessibilityInfo.announceForAccessibility(text);
    };
    setBusy(id);
    setProblem(null);
    let closing = false;
    try {
      // What was remembered draws the buttons. Only a fresh read allows the act.
      const now = await readKaataRights([id], account);
      if (!valid()) return;
      if (!now[id]?.remove) {
        refresh();
        if (here()) step(null);
        refuse(texts.denied);
        return;
      }
      const row = await (await getDb()).getFirstAsync<{ archived_at: number | null }>(
        "SELECT archived_at FROM vaults WHERE id=?", id,
      );
      if (!valid() || row?.archived_at !== expectedArchive) return;
      const result = await work(sameSession);
      if (!result || !sameSession()) return;
      const { message, undo } = result;
      // Send it now, so that it holds even if the app is closed right after.
      void syncOnce({ vaultId: id }).catch(() => undefined);
      const tell = () => {
        if (!sameSession()) return;
        host.current.onChanged();
        toast.push(message, "success", undo && { label: t("common.undo"), run: undo });
      };
      // Home reads everything again, so only once this window is out of the way.
      closing = here() && closeThen(tell, true);
      if (!closing) tell();
    } catch (err) {
      if (__DEV__) console.warn("[vault-picker] change failed", err);
      refuse(texts.failed);
    } finally {
      working.current = false;
      // A finished one keeps its look while the sheet slides away.
      if (mounted.current && !closing) setBusy(null);
    }
  }
  const remove = (id: string, name: string) =>
    change(
      id,
      async (valid) => {
        const turn = opening.current;
        const wasOpen = getActiveVaultIdSyncMaybe() === id;
        await archiveVaultRouted(id);
        if (!valid()) return;
        const archived = await (await getDb()).getFirstAsync<{ archived_at: number | null }>(
          "SELECT archived_at FROM vaults WHERE id=?", id,
        ).catch(() => null);
        if (!valid()) return;
        let used = false;
        // Leave it before Home reads again. It is deleted either way, and Home
        // also moves on by itself.
        if (wasOpen) await healActiveVaultId().catch(() => undefined);
        if (!valid()) return;
        const now = getActiveVaultIdSyncMaybe();
        const other = wasOpen && activeVaults.find((v) => v.id === now);
        return {
          message:
            other && other.id !== id
              ? t("vaultSettings.archive.successSwitched", {
                  old: bidiIsolate(name),
                  name: bidiIsolate(other.name),
                })
              : t("vaultSettings.archive.success"),
          undo: archived?.archived_at == null ? undefined : () => {
            if (used || !valid() || turn !== opening.current || host.current.visible) return;
            used = true;
            void restore(id, name, archived.archived_at!, true, wasOpen ? now : undefined);
          },
        };
      },
      {
        failed: t("vaultSettings.toast.archiveFailed"),
        denied: t("menu.allKaatas.deleteOwnerOnly"),
      },
      null,
    );
  /** `instead` is the kaata that took its place, for an undo to go back from. */
  const restore = (id: string, name: string, archivedAt: number, undoing = false, instead?: string | null) =>
    change(
      id,
      async (valid) => {
        await unarchiveVault(id);
        if (!valid()) return;
        const now = getActiveVaultIdSyncMaybe();
        if (!now || now === instead) await setActiveVaultId(id);
        return { message: t("vaultArchived.restoredToast", { name: bidiIsolate(name) }) };
      },
      { failed: t("vaultArchived.restoreFailed"), denied: t("menu.allKaatas.restoreOwnerOnly") },
      archivedAt, undoing,
    );

  // The rows keep the same callbacks, so opening one draws one row, not all.
  const stacked = width < 360 * Math.max(1, fontScale);
  const latest = useRef<RowActions>(null as unknown as RowActions);
  latest.current = {
    pressIn: () => {
      pressedAt.current = Date.now();
    },
    // With a row open, a tap elsewhere only closes it, never switches too.
    pick: (id) => {
      if (open && busy !== open.id) return step(null);
      // Tapping the open kaata is an "I'm done".
      if (id === props.activeVaultId) return props.onDismiss();
      closeThen(() => props.onSelectVault(id));
    },
    toggle: (id) => {
      if (open?.id !== id) return step({ id, step: "menu" });
      if (busy !== id && !tooEarly()) step(null);
    },
    edit: (id) => void closeThen(() => props.onEdit(id)),
    ask: (id, name) => {
      // On a narrow phone the buttons open below, right under the finger.
      if (stacked && tooEarly()) return;
      step({ id, step: "delete" });
      AccessibilityInfo.announceForAccessibility(
        `${t("vaultSettings.confirm.archive.titleNamed", { name })} ${t("menu.allKaatas.deleteHint")}`,
      );
    },
    cancel: () => step(null),
    remove: (id, name, token) => {
      if (token && token === question.current && !tooEarly()) void remove(id, name);
    },
    restore: (id, name, at) => {
      if (open) step(null);
      void restore(id, name, at);
    },
    layout: (spot) => {
      openSpot.current = spot;
      reveal();
    },
  };
  const on = useMemo<RowActions>(() => {
    // The sheet still gets a tap or two while it slides away.
    const live =
      <A extends unknown[]>(run: (actions: RowActions) => (...args: A) => void) =>
      (...args: A) => {
        if (mounted.current && !working.current && host.current.visible && current.current === presentation && binding === getSessionBindingVersion()) run(latest.current)(...args);
      };
    return {
      pressIn: live((a) => a.pressIn),
      pick: live((a) => a.pick),
      toggle: live((a) => a.toggle),
      edit: live((a) => a.edit),
      ask: live((a) => a.ask),
      cancel: live((a) => a.cancel),
      remove: live((a) => a.remove),
      restore: live((a) => a.restore),
      layout: live((a) => a.layout),
    };
  }, [presentation, binding]);

  // A row that grows at the end of a long list scrolls into view.
  const openSpot = useRef<LayoutRectangle | null>(null);
  const shown = useRef({ y: 0, height: 0 });
  const scroller = useRef<ScrollViewInstance | null>(null);
  const { scrollProps } = drag;
  const setScroller = useCallback(
    (view: ScrollViewInstance | null) => {
      scroller.current = view;
      if (view) shown.current.y = 0;
      scrollProps.ref(view);
    },
    [scrollProps],
  );
  function reveal() {
    const spot = openSpot.current;
    const { y, height } = shown.current;
    if (!spot || !height) return;
    const end = spot.y + spot.height;
    if (end > y + height) scroller.current?.scrollTo({ y: end - height, animated: !reducedMotion });
    else if (spot.y < y) scroller.current?.scrollTo({ y: spot.y, animated: !reducedMotion });
  }

  if (!rendered) return null;
  const rowProps = (id: string) => ({
    problem: problem?.id === id ? problem.text : undefined,
    busy: busy === id,
    locked: busy !== null,
    primaryColor: primary.color,
    isRTL,
    stacked,
    on,
  });
  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      // Back closes what is on top: the open row first, then the sheet.
      onRequestClose={() => {
        if (open && busy !== open.id) step(null);
        else drag.dismiss();
      }}
    >
      <Animated.View style={[StyleSheet.absoluteFill, { opacity }]}>
        <SheetBackdrop onDismiss={drag.dismiss} />
      </Animated.View>

      <Animated.View
        style={[styles.sheetContainer, { transform: [{ translateY: drag.translateY }] }]}
        pointerEvents={visible ? "box-none" : "none"}
      >
        {/* The surface supplies a concrete height cap so the inner
            ScrollView stays bounded even with many vaults. */}
        <SheetSurface {...drag.surfacePanHandlers} maxHeightRatio={0.75} style={styles.sheetWrap}>
          {/* No onStartShouldSetResponder — it was blocking ScrollView pans
              from gap areas. Modal backdrop already handles outside-taps. */}
          <View style={styles.sheet}>
            <SheetHandle panHandlers={drag.panHandlers} onDismiss={drag.dismiss} />
            <Text accessibilityRole="header" style={[styles.title, textDir(isRTL)]}>
              {t("menu.allKaatas")}
            </Text>

            <ScrollView
              {...scrollProps}
              ref={setScroller}
              onScroll={(event) => {
                shown.current.y = event.nativeEvent.contentOffset.y;
                scrollProps.onScroll(event);
              }}
              onLayout={(event) => {
                shown.current.height = event.nativeEvent.layout.height;
                reveal();
              }}
              showsVerticalScrollIndicator={false}
              bounces={false}
              contentContainerStyle={styles.list}
            >
              {activeVaults.length === 0 ? (
                <Text style={[styles.emptyHint, textDir(isRTL)]}>{t("menu.allKaatas.empty")}</Text>
              ) : (
                activeVaults.map((v) => {
                  const currencies = v.currencies?.length
                    ? v.currencies
                    : v.currency
                      ? [v.currency]
                      : [];
                  return (
                    <KaataRow
                      key={v.id}
                      id={v.id}
                      name={v.name}
                      detail={[...new Set(currencies)].map(getCurrencyLabel).join(" · ")}
                      selected={v.id === props.activeVaultId}
                      canEdit={!!rights[v.id]?.edit}
                      canRemove={!!rights[v.id]?.remove}
                      step={open?.id === v.id ? open.step : undefined}
                        confirmation={open?.id === v.id ? open : undefined}
                      {...rowProps(v.id)}
                    />
                  );
                })
              )}

              <Pressable
                onPress={() => void closeThen(props.onAddVault)}
                accessibilityRole="button"
                accessibilityLabel={t("menu.allKaatas.add")}
                style={({ pressed }) => [styles.row, rowDir(isRTL), pressed && styles.pressed]}
              >
                <Ionicons name="add-circle-outline" size={icon.row} color={colors.textEmphasis} />
                <Text style={[styles.name, styles.strong, styles.words, textDir(isRTL)]}>
                  {t("menu.allKaatas.add")}
                </Text>
              </Pressable>

              {deleted.length ? (
                <>
                  <Text
                    accessibilityRole="header"
                    style={[styles.deletedTitle, textDir(isRTL), trackingSafe(isRTL)]}
                  >
                    {t("vaultArchived.title")}
                  </Text>
                  {deleted.map((v) => {
                    const days = restoreDaysLeft(v.archived_at, Date.now());
                    return (
                      <KaataRow
                        key={v.id}
                        deleted
                        archivedAt={v.archived_at}
                        id={v.id}
                        name={v.name}
                        detail={
                          days > 1
                            ? t("vaultArchived.daysLeft", { n: days })
                            : // Past the 30 days, only a Kaata the server never had is still listed.
                              t(days === 1 ? "vaultArchived.lastDay" : "vaultArchived.onlyHere")
                        }
                        canRemove={!!rights[v.id]?.remove}
                        {...rowProps(v.id)}
                      />
                    );
                  })}
                </>
              ) : null}
            </ScrollView>
          </View>
        </SheetSurface>
      </Animated.View>
    </Modal>
  );
}

// --------------------------------------------------------------------------
// Sub-components
// --------------------------------------------------------------------------

type RowActions = {
  pressIn: () => void;
  pick: (id: string) => void;
  toggle: (id: string) => void;
  edit: (id: string) => void;
  ask: (id: string, name: string) => void;
  cancel: () => void;
  remove: (id: string, name: string, token?: object) => void;
  restore: (id: string, name: string, at: number) => void;
  layout: (spot: LayoutRectangle) => void;
};

const KaataRow = memo(function KaataRow(props: {
  id: string;
  name: string;
  /** The second line: its currencies, or the days left. */
  detail: string;
  /** Instead of the second line, in red. */
  problem?: string;
  deleted?: boolean;
  archivedAt?: number;
  confirmation?: object;
  selected?: boolean;
  canEdit?: boolean;
  canRemove: boolean;
  step?: "menu" | "delete";
  busy: boolean;
  /** One change at a time. */
  locked: boolean;
  primaryColor: string;
  isRTL: boolean;
  /** The buttons go below the name when there is no room beside it. */
  stacked: boolean;
  on: RowActions;
}) {
  const { id, name, selected, isRTL, on, step } = props;
  const mayDo = !props.deleted && (props.canEdit || props.canRemove);
  // The rights can go away under an open row, on another phone.
  if (step === "delete" && props.canRemove)
    return (
      <View
        style={[styles.question, styles.divider, styles.opened]}
        onLayout={(event) => on.layout(event.nativeEvent.layout)}
      >
        <Appear>
          <Text style={[styles.name, styles.strong, textDir(isRTL)]} numberOfLines={3}>
            {t("vaultSettings.confirm.archive.titleNamed", { name: bidiIsolate(name) })}
          </Text>
          <Text style={[styles.detail, textDir(isRTL), props.problem ? styles.problem : null]}>
            {props.problem ?? t("menu.allKaatas.deleteHint")}
          </Text>
          <View style={[styles.answers, rowDir(isRTL)]}>
            <RowButton
              label={t("common.cancel")}
              onPress={on.cancel}
              disabled={props.busy}
              isRTL={isRTL}
              wide
            />
            <RowButton
              label={t("vaultSettings.confirm.archive.cta")}
              icon="trash-outline"
              tone="danger"
              onPressIn={on.pressIn}
              onPress={() => on.remove(id, name, props.confirmation)}
              busy={props.busy}
              disabled={props.locked}
              isRTL={isRTL}
              wide
            />
          </View>
        </Appear>
      </View>
    );

  const opened = step != null && mayDo;
  const below = opened && props.stacked;
  const detail =
    props.problem ??
    (opened && !props.canRemove ? t("menu.allKaatas.deleteOwnerOnly") : props.detail);
  const words = (
    <>
      <Ionicons
        name={props.deleted ? "trash-outline" : selected ? "checkmark-circle" : "ellipse-outline"}
        size={icon.row}
        color={selected ? props.primaryColor : colors.textMuted}
      />
      <View style={styles.words}>
        <Text style={[styles.name, selected && styles.strong, textDir(isRTL)]} numberOfLines={1}>
          {name}
        </Text>
        {detail ? (
          <Text
            style={[styles.detail, textDir(isRTL), props.problem ? styles.problem : null]}
            numberOfLines={props.problem || opened ? 2 : 1}
          >
            {detail}
          </Text>
        ) : null}
      </View>
    </>
  );
  // The dots and the buttons bring their own space.
  const beside = props.canRemove || mayDo ? (isRTL ? styles.besideRTL : styles.besideLTR) : null;
  const buttons = opened ? (
    <Appear style={[styles.buttons, rowDir(isRTL), below && styles.buttonsBelow]}>
      {props.canEdit ? (
        <RowButton
          label={t("person.sheet.edit")}
          name={name}
          icon="create-outline"
          onPress={() => on.edit(id)}
          isRTL={isRTL}
          wide={below}
        />
      ) : null}
      {props.canRemove ? (
        <RowButton
          label={t("vaultSettings.confirm.archive.cta")}
          name={name}
          icon="trash-outline"
          tone="red"
          onPressIn={on.pressIn}
          onPress={() => on.ask(id, name)}
          isRTL={isRTL}
          wide={below}
        />
      ) : null}
    </Appear>
  ) : null;

  return (
    <View
      style={[styles.divider, opened && styles.opened]}
      onLayout={opened ? (event) => on.layout(event.nativeEvent.layout) : undefined}
    >
      <View style={rowDir(isRTL)}>
        {props.deleted ? (
          // It can't be opened. All there is to do stands beside it.
          <View style={[styles.row, styles.main, rowDir(isRTL), beside]}>{words}</View>
        ) : (
          <Pressable
            onPress={() => on.pick(id)}
            accessibilityRole="button"
            accessibilityLabel={detail ? `${name}, ${detail}` : name}
            accessibilityState={{ selected: !!selected }}
            style={({ pressed }) => [
              styles.row,
              styles.main,
              rowDir(isRTL),
              beside,
              pressed && styles.pressed,
            ]}
          >
            {words}
          </Pressable>
        )}
        {props.deleted && props.canRemove ? (
          <View style={[styles.buttons, styles.restore, isRTL ? styles.edgeRTL : styles.edgeLTR]}>
            <RowButton
              label={t("vaultArchived.restoreButton")}
              name={name}
              icon="arrow-undo-outline"
              onPress={() => on.restore(id, name, props.archivedAt!)}
              busy={props.busy}
              disabled={props.locked}
              isRTL={isRTL}
            />
          </View>
        ) : null}
        {below ? null : buttons}
        {mayDo ? (
          // Its own button beside the row, so that a tap on it never switches
          // the kaata and TalkBack reads both. It closes from the same place.
          <Pressable
            onPressIn={on.pressIn}
            onPress={() => on.toggle(id)}
            accessibilityRole="button"
            accessibilityLabel={t("menu.allKaatas.options", { name })}
            accessibilityState={{ expanded: opened }}
            style={({ pressed }) => [styles.dots, pressed && styles.pressed]}
          >
            <Ionicons
              name={opened ? "close" : "ellipsis-horizontal"}
              size={icon.row}
              color={colors.textSubtle}
            />
          </Pressable>
        ) : null}
      </View>
      {below ? buttons : null}
    </View>
  );
});

/** Shown at once and brought to full strength on the native thread. */
function Appear(props: {
  style?: ComponentProps<typeof Animated.View>["style"];
  children: ReactNode;
}) {
  const reducedMotion = useSheetMotionPreference();
  const [opacity] = useState(() => new Animated.Value(reducedMotion ? 1 : 0.35));
  useEffect(() => {
    if (reducedMotion) {
      opacity.setValue(1);
      return;
    }
    const motion = Animated.timing(opacity, { toValue: 1, duration: 140, useNativeDriver: true });
    motion.start();
    return () => motion.stop();
  }, [reducedMotion, opacity]);
  return <Animated.View style={[props.style, { opacity }]}>{props.children}</Animated.View>;
}

function RowButton(props: {
  label: string;
  /** The kaata it is about, for a screen reader. */
  name?: string;
  icon?: ComponentProps<typeof Ionicons>["name"];
  tone?: "red" | "danger";
  onPress: () => void;
  onPressIn?: () => void;
  disabled?: boolean;
  busy?: boolean;
  /** Shares the width with the button beside it. */
  wide?: boolean;
  isRTL: boolean;
}) {
  const ink =
    props.tone === "danger"
      ? colors.textInverted
      : props.tone === "red"
        ? colors.danger
        : colors.textEmphasis;
  const off = !!(props.disabled || props.busy);
  return (
    <Pressable
      onPressIn={props.onPressIn}
      onPress={props.onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={props.name ? `${props.label}, ${props.name}` : props.label}
      accessibilityState={{ disabled: off, busy: !!props.busy }}
      style={({ pressed }) => [
        styles.button,
        rowDir(props.isRTL),
        props.wide && styles.wide,
        props.tone === "danger" && styles.danger,
        pressed && (props.tone === "danger" ? styles.dangerPressed : styles.buttonPressed),
        off && !props.busy && styles.off,
      ]}
    >
      {props.icon ? (
        <View style={styles.buttonIcon}>
          {props.busy ? (
            <LoadingIndicator size={icon.trailing} color={ink} decorative />
          ) : (
            <Ionicons name={props.icon} size={icon.trailing} color={ink} />
          )}
        </View>
      ) : null}
      <Text style={[styles.buttonLabel, { color: ink }]}>{props.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sheetContainer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  sheetWrap: {
    backgroundColor: colors.bgDefault,
    // Screen-anchored sheet top — radius.sheet (18). Same value as before.
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderTopWidth: 1,
    borderTopColor: colors.borderDefault,
  },
  // flexShrink so SheetSurface's height cap propagates to the ScrollView.
  sheet: { paddingBottom: 0, flexShrink: 1 },
  title: {
    ...typography.title,
    color: colors.textEmphasis,
    paddingHorizontal: gutter.settings,
    paddingBottom: space.sm,
  },
  list: { paddingBottom: space.md },
  deletedTitle: {
    ...typography.caption,
    color: colors.textSubtle,
    paddingHorizontal: gutter.settings,
    paddingTop: space.xl,
    paddingBottom: space.xs,
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  // Every row is as tall as two lines of text and as a 44 px button with air
  // around it, so opening one moves nothing.
  row: {
    minHeight: 60,
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: gutter.settings,
    paddingVertical: space.sm,
  },
  main: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  besideLTR: { paddingRight: space.sm },
  besideRTL: { paddingLeft: space.sm },
  words: { flex: 1, minWidth: 0 },
  divider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  pressed: { backgroundColor: colors.bgSubtle },
  opened: { backgroundColor: colors.bgMuted },
  name: { ...typography.label, color: colors.textDefault },
  strong: { fontFamily: typography.labelBold.fontFamily, color: colors.textEmphasis },
  detail: { ...typography.hint, color: colors.textSubtle },
  problem: { color: colors.danger },
  // Wide and as tall as the row, without a hitSlop that would reach into it.
  dots: { width: 52, alignItems: "center", justifyContent: "center" },
  buttons: { flexShrink: 0, alignItems: "center", gap: space.sm },
  buttonsBelow: { paddingHorizontal: gutter.settings, paddingBottom: space.md },
  restore: { maxWidth: "50%", justifyContent: "center" },
  edgeLTR: { paddingRight: gutter.settings },
  edgeRTL: { paddingLeft: gutter.settings },
  question: { paddingHorizontal: gutter.settings, paddingVertical: space.md },
  answers: { gap: space.sm, marginTop: space.md },
  button: {
    minHeight: TOUCH_MIN,
    minWidth: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
  },
  wide: { flex: 1 },
  danger: { backgroundColor: colors.danger, borderColor: colors.danger },
  buttonPressed: { backgroundColor: colors.bgSubtle },
  dangerPressed: { opacity: 0.85 },
  off: { opacity: 0.5 },
  buttonIcon: { width: 18, alignItems: "center" },
  buttonLabel: {
    ...typography.bodySm,
    fontFamily: typography.labelBold.fontFamily,
    flexShrink: 1,
    textAlign: "center",
  },
  emptyHint: {
    ...typography.bodySm,
    color: colors.textSubtle,
    paddingHorizontal: gutter.settings,
    paddingVertical: space.md,
  },
});
