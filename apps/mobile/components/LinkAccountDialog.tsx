import { ProtectedModal as Modal } from "./ProtectedModal";
import { SheetBackdrop } from "./SheetBackdrop";
import { SheetHandle } from "./SheetHandle";
import { SheetSurface } from "./SheetSurface";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { Button } from "./Button";
import { useToast } from "./Toast";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, resolveShareLang, t, tIn, type LocaleCode } from "../lib/i18n";
import { getBillLanguage } from "../lib/bill-link-settings";
import { listOpenTabLinksForPerson } from "../lib/tabs/db";
import {
  cancelContactInvitation,
  cancelPendingContactInvitation,
  getPendingContactGroupSettings,
  linkContactGroup,
  shareTabLinkOnWhatsApp,
} from "../lib/tabs/link";
import {
  TabAlreadyLinkedError,
  TabApiError,
  TabAuthUnavailableError,
  TabPermissionError,
} from "../lib/tabs/errors";
import {
  canCancelInvitation,
  invitationFailureKey,
  sharedAccountLinkStatus,
} from "../lib/tabs/link-status";
import type { TabLink, TabRecordingMode } from "../lib/tabs/types";
import { radius, TOUCH_MIN, typography } from "../lib/tokens";
import { getCurrentCurrencyCode, getCurrencyLabel } from "../lib/currency";
import { proCopy } from "../lib/pro-copy";
import { getAccountIdSync, getActiveVaultIdSyncMaybe } from "../lib/db-tx";
import { getDiscoveredPersonIds, sendPeopleRequest } from "../lib/people-connections";
import { applyForCurrentSession, captureCurrentSession, type SessionSnapshot } from "../lib/auth";
import { useOverlayAnimation } from "../lib/use-overlay-animation";
import { useSheetDrag } from "../lib/use-sheet-drag";

const recordingModeLabel = {
  notify: "tab.recordingMode.notify",
  review: "tab.recordingMode.review",
  notify_one_way: "tab.recordingMode.oneWay",
} as const;
const recordingModeHint = {
  notify: "tab.recordingMode.notifyHint",
  review: "tab.recordingMode.reviewHint",
  notify_one_way: "tab.recordingMode.oneWayHint",
} as const;
const recordingModeIcon = {
  notify: "people-outline",
  notify_one_way: "notifications-outline",
} as const;

/** One surface from confirmation through creation/sharing, including retries.
 * A saved phone goes straight to its WhatsApp compose window, never a chooser. */
export function LinkAccountDialog(props: {
  visible: boolean;
  person: { id: string; name: string; phone: string | null };
  myLabel: string;
  link: TabLink | null;
  currency?: string;
  currencies?: readonly string[];
  onLinked: (link: TabLink) => void;
  onCancelled?: () => void;
  onDismiss: () => void;
  onAuthRequired: () => void;
  /** Discovery uses this same confirmation and recording-mode choice. */
  recipientAccountId?: string;
  recipientUsername?: string;
  preparePerson?: () => Promise<string>;
  onDelivered?: () => void;
  contactChoice?: (busy: boolean) => ReactNode;
  expectedSession?: SessionSnapshot;
  isCurrent?: () => boolean;
}) {
  const primary = usePrimary();
  const rtl = useIsRTL();
  const selectedStyle = [styles.selected, primary.border];
  const toast = useToast();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shareFailed, setShareFailed] = useState(false);
  const [joinedWhileOpen, setJoinedWhileOpen] = useState(false);
  const [language, setLanguage] = useState<LocaleCode>(getLocale);
  const [askLanguage, setAskLanguage] = useState(false);
  const [languageReady, setLanguageReady] = useState(false);
  const [pendingSettingsReady, setPendingSettingsReady] = useState(false);
  const defaultRecordingMode = props.recipientAccountId ? "review" : "notify_one_way";
  const [recordingMode, setRecordingMode] = useState<TabRecordingMode>(defaultRecordingMode);
  const [sharedCurrencies, setSharedCurrencies] = useState<readonly string[]>([]);
  const [savedRecipient, setSavedRecipient] = useState<string | undefined>();
  const [deliveryReady, setDeliveryReady] = useState(false);
  const recipientAccountId = props.recipientAccountId || savedRecipient;
  const target = useRef<TabLink | null>(null);
  const declined =
    sharedAccountLinkStatus(props.link) === "declined" ||
    sharedAccountLinkStatus(target.current) === "declined";
  const preparedPerson = useRef<string | null>(null);
  const modeVersion = useRef(0);
  const pendingMode = useRef<TabRecordingMode | null>(null);
  const pendingRequest = useRef<string | null>(null);
  const busyRef = useRef(false);
  const generation = useRef(0);
  const authTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasPhone = !!props.person.phone?.trim();
  const currency = props.currency ?? getCurrentCurrencyCode();
  const groupMode = !props.link || !!props.link.group_id;
  const vaultId = getActiveVaultIdSyncMaybe(),
    accountId = getAccountIdSync();
  const context = JSON.stringify([
    vaultId,
    accountId,
    props.person.id,
    props.recipientAccountId,
    props.expectedSession?.bindingVersion,
    groupMode ? "group" : currency,
  ]);
  const currentContext = useRef(context);
  currentContext.current = context;

  useEffect(
    () => () => {
      if (authTimer.current) clearTimeout(authTimer.current);
    },
    [],
  );
  useEffect(() => {
    const run = ++generation.current;
    if (!props.visible) return;
    if (authTimer.current) clearTimeout(authTimer.current);
    target.current = props.link;
    preparedPerson.current = null;
    busyRef.current = false;
    setBusy(false);
    setReady(!!props.link && (!!props.link.invite_url || !!props.recipientAccountId));
    setError(null);
    setShareFailed(false);
    setJoinedWhileOpen(false);
    setSavedRecipient(undefined);
    setDeliveryReady(!!props.recipientAccountId);
    if (!props.recipientAccountId && vaultId) {
      void getDiscoveredPersonIds(vaultId)
        .then((identities) => {
          if (generation.current !== run || currentContext.current !== context) return;
          const recipient = Object.entries(identities).find(
            ([, id]) => id === props.person.id,
          )?.[0];
          setSavedRecipient(recipient);
          if (recipient && props.link) setReady(true);
          setDeliveryReady(true);
        })
        .catch(() => {
          if (generation.current === run && currentContext.current === context)
            setDeliveryReady(true);
        });
    }
    setLanguageReady(false);
    setLanguage(getLocale());
    setAskLanguage(false);
    setRecordingMode(props.link ? (props.link.recording_mode ?? "review") : defaultRecordingMode);
    const modeRead = ++modeVersion.current;
    pendingMode.current = null;
    pendingRequest.current = null;
    setPendingSettingsReady(!!props.link);
    if (!props.link) {
      void getPendingContactGroupSettings(props.person.id)
        .then((pending) => {
          if (generation.current !== run || currentContext.current !== context) return;
          pendingMode.current = pending?.recordingMode ?? null;
          pendingRequest.current = pending?.requestId ?? null;
          if (pending && modeVersion.current === modeRead) setRecordingMode(pending.recordingMode);
          setPendingSettingsReady(true);
        })
        .catch(() => {
          if (generation.current === run && currentContext.current === context)
            setPendingSettingsReady(true);
        });
    }
    setSharedCurrencies(props.currencies ?? (props.link ? [props.link.currency] : []));
    void (vaultId ? getBillLanguage(vaultId) : Promise.resolve("auto" as const))
      .then((pref) => {
        if (generation.current !== run) return;
        setAskLanguage(pref === "ask");
        setLanguage(pref === "ask" ? getLocale() : resolveShareLang(pref));
        setLanguageReady(true);
      })
      .catch(() => {
        if (generation.current === run) setLanguageReady(true);
      });
    return () => {
      generation.current++;
    };
    // Snapshot the link when OPENED. onLinked changes the parent prop, but must
    // not reset this same dialog (or clear its in-flight sharing guard).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.visible, context]);

  const dismiss = () => {
    if (!busyRef.current) props.onDismiss();
  };
  async function run(action: "create" | "whatsapp" | "copy" | "cancel", pendingId?: string) {
    const cancelling = action === "cancel";
    if (
      busyRef.current ||
      joinedWhileOpen ||
      (!cancelling && (!languageReady || !pendingSettingsReady || !deliveryReady || declined)) ||
      !props.visible ||
      !(props.isCurrent?.() ?? true) ||
      currentContext.current !== context ||
      getActiveVaultIdSyncMaybe() !== vaultId ||
      getAccountIdSync() !== accountId
    )
      return;
    if (
      !cancelling &&
      !target.current &&
      pendingMode.current &&
      pendingMode.current !== recordingMode
    ) {
      setError(t("tab.group.pendingMode", { mode: t(recordingModeLabel[pendingMode.current]) }));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    const session = generation.current;
    const active = () =>
      session === generation.current &&
      (props.isCurrent?.() ?? true) &&
      currentContext.current === context &&
      getActiveVaultIdSyncMaybe() === vaultId &&
      getAccountIdSync() === accountId;
    try {
      const sendingSession = props.expectedSession ?? (await captureCurrentSession());
      if (props.expectedSession) await applyForCurrentSession(sendingSession, async () => {});
      if (!active()) return;
      if (cancelling) {
        const link = target.current;
        let cancelled = false;
        if (canCancelInvitation(link)) {
          await cancelContactInvitation(link, sendingSession);
          cancelled = true;
        } else if (!link && pendingId && pendingRequest.current === pendingId) {
          cancelled = await cancelPendingContactInvitation(
            preparedPerson.current || props.person.id,
            sendingSession,
            pendingId,
          );
        } else return;
        if (!active()) return;
        props.onDismiss();
        props.onCancelled?.();
        if (cancelled) toast.push(t("tab.invite.cancelled"), "success");
        return;
      }
      if (props.preparePerson && !preparedPerson.current) {
        const prepared = await props.preparePerson();
        if (!active()) return;
        preparedPerson.current = prepared;
      }
      const personId = preparedPerson.current || props.person.id;
      let fresh = target.current;
      if (!fresh) {
        try {
          const created = await linkContactGroup(personId, {
            myLabel: props.myLabel,
            recordingMode,
            ...(props.expectedSession ? { expectedSession: sendingSession } : {}),
          });
          fresh = created.link;
          if (!active()) return;
          setSharedCurrencies(created.group.currencies);
        } catch (err) {
          if (!(err instanceof TabAlreadyLinkedError)) throw err;
          // A new invitation covers the whole contact. A legacy currency link
          // cannot stand in for that agreement or silently absorb its history.
          const recovered = await listOpenTabLinksForPerson(personId);
          if (!active()) return;
          fresh = recovered.find((link) => link.group_id) ?? null;
          if (!fresh) throw err;
          setSharedCurrencies(
            recovered
              .filter((link) => link.group_id === fresh!.group_id)
              .map((link) => link.currency),
          );
          if (recipientAccountId && fresh.recording_mode !== recordingMode) {
            // Another phone may have created the agreement during confirmation.
            // Show its immutable rules before offering to send that invitation.
            target.current = fresh;
            setReady(true);
            props.onLinked(fresh);
            return;
          }
        }
        if (!active()) return;
        target.current = fresh;
        setReady(!!fresh.invite_url || !!recipientAccountId);
        props.onLinked(fresh);
      }
      if (sharedAccountLinkStatus(fresh) === "declined") {
        setReady(true);
        return;
      }
      if (recipientAccountId) {
        if (!fresh.group_id)
          throw new TabApiError(409, "group_required", "A shared account is required");
        await sendPeopleRequest(fresh.group_id, recipientAccountId, sendingSession, () => {
          if (!active()) throw new TabAuthUnavailableError();
        });
        if (!active()) return;
        toast.push(t("peopleSearch.sent"), "success");
        if (props.onDelivered) props.onDelivered();
        else props.onDismiss();
        return;
      }
      if (!fresh.invite_url) {
        setError(t("tab.link.inviteUnavailable"));
        return;
      }
      if (action === "create" && !hasPhone) return; // same modal now shows delivery choices
      if (action === "copy") {
        await Clipboard.setStringAsync(fresh.invite_url);
        if (!active()) return;
        props.onDismiss();
        toast.push(t("tab.copied"), "success");
      } else {
        // Use the object returned by creation, not the parent's stale link state.
        const text = tIn(
          language,
          fresh.recording_mode === "notify_one_way"
            ? "tab.invite.oneWayMessage"
            : fresh.recording_mode === "notify"
              ? "tab.invite.notifyMessage"
              : "tab.invite.message",
          {
            name: fresh.my_label || props.myLabel,
            url: fresh.invite_url,
          },
        );
        const opened = await shareTabLinkOnWhatsApp(fresh, props.person, text);
        if (!active()) return;
        if (opened)
          props.onDismiss(); // composed, not automatically sent
        else {
          setShareFailed(true);
          setError(t("share.whatsappUnavailable"));
        }
      }
    } catch (err) {
      if (!active()) return;
      if (!cancelling && !target.current && (preparedPerson.current || !props.preparePerson)) {
        // A request can be saved locally even if its network response was lost.
        const pending = await getPendingContactGroupSettings(
          preparedPerson.current || props.person.id,
        ).catch(() => null);
        if (!active()) return;
        pendingMode.current = pending?.recordingMode ?? null;
        pendingRequest.current = pending?.requestId ?? null;
      }
      if (cancelling) {
        if (err instanceof TabApiError && err.code === "invitation_already_joined") {
          setJoinedWhileOpen(true);
        }
        setError(
          t(
            err instanceof TabPermissionError
              ? "entry.roleDenied"
              : invitationFailureKey(err instanceof TabApiError ? err.code : undefined),
          ),
        );
      } else if (err instanceof TabApiError && err.code === "pro_required") {
        setError(proCopy().metalRequired);
      } else if (err instanceof TabAuthUnavailableError) {
        props.onDismiss();
        // Let this native Modal disappear before presenting the sign-in route.
        authTimer.current = setTimeout(props.onAuthRequired, 220);
      } else {
        if (recipientAccountId && err instanceof TabApiError) {
          const deliveryHint =
            err.code === "people_request_cooldown"
              ? "peopleSearch.requestCooldown"
              : err.code === "people_request_pending"
                ? "peopleSearch.requestPending"
                : err.code === "people_request_ended"
                  ? "peopleSearch.requestEnded"
                  : null;
          if (deliveryHint) {
            setError(t(deliveryHint));
            return;
          }
        }
        if (target.current?.invite_url && action !== "copy" && !recipientAccountId)
          setShareFailed(true);
        setError(
          recipientAccountId && err instanceof TabApiError && err.code === "contact_archived"
            ? t("peopleSearch.archived")
            : recipientAccountId && err instanceof TabApiError && err.status === 404
              ? t("peopleSearch.unavailable")
              : err instanceof TabApiError &&
                  (err.code === "shared_account_unsupported" ||
                    err.code === "multi_currency_tabs_unsupported" ||
                    err.code === "notification_only_unsupported" ||
                    err.code === "one_way_tallies_unsupported")
                ? t("tab.link.serverUpdate")
                : err instanceof TabApiError &&
                    (err.code === "recording_upgrade_required" ||
                      err.code === "shared_account_upgrade_required")
                  ? t("tab.link.clientUpdate")
                  : err instanceof TabAlreadyLinkedError ||
                      (err instanceof TabApiError &&
                        [
                          "group_binding_conflict",
                          "group_legacy_conflict",
                          "group_conflict",
                          "shared_account_conflict",
                        ].includes(err.code))
                    ? t("tab.group.conflict")
                    : err instanceof TabApiError && err.code === "shared_account_pending"
                      ? t("tab.group.pending")
                      : err instanceof TabApiError && err.code === "shared_account_source_unsynced"
                        ? t("tab.group.syncFirst")
                        : err instanceof TabApiError && err.code === "shared_history_pending"
                          ? t("tab.history.pending")
                          : err instanceof TabApiError && err.code === "shared_history_changed"
                            ? t("tab.history.changed")
                            : err instanceof TabApiError &&
                                err.code === "shared_history_opening_required"
                              ? t("tab.history.openingRequired")
                              : err instanceof TabPermissionError
                                ? t("entry.roleDenied")
                                : recipientAccountId
                                  ? t("peopleSearch.sendFailed")
                                  : target.current?.invite_url
                                    ? t(
                                        action === "copy"
                                          ? "entry.saveFailed"
                                          : "share.whatsappUnavailable",
                                      )
                                    : t("tab.link.failed"),
        );
      }
    } finally {
      if (active()) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  const { rendered, opacity, position } = useOverlayAnimation(props.visible);
  const drag = useSheetDrag(props.visible && !busy, position, dismiss);
  const unfinishedId = target.current ? null : pendingRequest.current;
  const unfinishedSetup = !!unfinishedId;
  const canKeepPrivate =
    !joinedWhileOpen && (canCancelInvitation(target.current) || unfinishedSetup);
  if (!rendered) return null;
  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={drag.dismiss}
    >
      <View style={styles.overlay}>
        <Animated.View style={[StyleSheet.absoluteFill, { opacity }]}>
          <SheetBackdrop onDismiss={drag.dismiss} />
        </Animated.View>
        <KeyboardAvoidingView
          style={styles.keyboard}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          pointerEvents="box-none"
        >
          <Animated.View
            style={[styles.panel, { transform: [{ translateY: drag.translateY }] }]}
            pointerEvents={props.visible ? "auto" : "none"}
          >
            <SheetSurface
              {...drag.surfacePanHandlers}
              style={styles.card}
              maxHeightRatio={0.9}
              accessibilityViewIsModal
            >
              <SheetHandle panHandlers={drag.panHandlers} onDismiss={drag.dismiss} />
              <View style={styles.header}>
                <Text accessibilityRole="header" style={[styles.title, textDir(rtl)]}>
                  {declined
                    ? t("tab.chip.declined")
                    : t(
                        unfinishedSetup
                          ? "tab.invite.unfinished"
                          : ready
                            ? "tab.link.ready"
                            : "tab.link.title",
                      )}
                </Text>
                <View style={[styles.recipient, rowDir(rtl)]}>
                  <Text style={[styles.recipientName, textDir(rtl)]}>{props.person.name}</Text>
                  {props.recipientUsername ? (
                    <Text style={styles.description}>
                      {ltrIsolate(`@${props.recipientUsername}`)}
                    </Text>
                  ) : null}
                </View>
              </View>
              <ScrollView
                {...drag.scrollProps}
                bounces={false}
                style={styles.scroll}
                contentContainerStyle={styles.content}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
              >
                <Text style={[styles.description, textDir(rtl)]}>
                  {t(
                    declined
                      ? "tab.invite.declinedHint"
                      : groupMode
                        ? "tab.link.groupScope"
                        : ready
                          ? "tab.link.readyBody"
                          : "tab.link.confirm.body",
                    {
                      name: props.person.name,
                    },
                  )}
                </Text>
                {!declined && props.contactChoice?.(busy || ready || unfinishedSetup)}
                {groupMode && sharedCurrencies.length > 0 ? (
                  <Text
                    testID="shared-account-currencies"
                    style={[styles.description, textDir(rtl)]}
                  >
                    {t("tab.group.currencies", {
                      currencies: [...new Set(sharedCurrencies)].map(getCurrencyLabel).join(" · "),
                    })}
                  </Text>
                ) : null}
                {declined ? null : ready ? (
                  <Text style={[styles.description, textDir(rtl)]}>
                    {target.current?.recording_mode_known === 0
                      ? t("tab.recordingMode.unknown")
                      : t("tab.recordingMode.fixed", {
                          mode: t(
                            target.current?.recording_mode === "notify_one_way"
                              ? "tab.recordingMode.oneWayFixed"
                              : recordingModeLabel[target.current?.recording_mode ?? "review"],
                          ),
                        })}
                  </Text>
                ) : (
                  <View style={styles.section}>
                    <Text style={[styles.sectionLabel, textDir(rtl)]}>
                      {t("tab.recordingMode.label")}
                    </Text>
                    <View style={styles.modeList} accessibilityRole="radiogroup">
                      {(["notify_one_way", "notify", "review"] as const).map((mode) => (
                        <Pressable
                          key={mode}
                          disabled={busy}
                          accessibilityRole="radio"
                          accessibilityLabel={t(recordingModeLabel[mode])}
                          accessibilityHint={t(recordingModeHint[mode])}
                          accessibilityState={{ checked: recordingMode === mode, disabled: busy }}
                          onPress={() => {
                            if (!busyRef.current) {
                              modeVersion.current++;
                              setRecordingMode(mode);
                            }
                          }}
                          style={({ pressed }) => [
                            styles.modeOption,
                            mode !== "notify_one_way" && styles.modeDivider,
                            (pressed || recordingMode === mode) && styles.selected,
                          ]}
                        >
                          <View style={[styles.modeHeading, rowDir(rtl)]}>
                            <View
                              style={styles.modeIcon}
                              accessible={false}
                              accessibilityElementsHidden
                              importantForAccessibility="no-hide-descendants"
                            >
                              {mode === "review" ? (
                                <MaterialCommunityIcons
                                  name="handshake-outline"
                                  size={20}
                                  color={
                                    recordingMode === mode ? colors.textEmphasis : colors.textSubtle
                                  }
                                />
                              ) : (
                                <Ionicons
                                  name={recordingModeIcon[mode]}
                                  size={20}
                                  color={
                                    recordingMode === mode ? colors.textEmphasis : colors.textSubtle
                                  }
                                />
                              )}
                            </View>
                            <Text style={[styles.modeLabel, textDir(rtl)]}>
                              {t(recordingModeLabel[mode])}
                            </Text>
                            <Ionicons
                              name={recordingMode === mode ? "radio-button-on" : "radio-button-off"}
                              size={20}
                              color={recordingMode === mode ? primary.color : colors.textMuted}
                              accessible={false}
                              accessibilityElementsHidden
                              importantForAccessibility="no-hide-descendants"
                            />
                          </View>
                          {recordingMode === mode ? (
                            <Text style={[styles.modeHint, textDir(rtl)]}>
                              {t(recordingModeHint[mode])}
                            </Text>
                          ) : null}
                        </Pressable>
                      ))}
                    </View>
                  </View>
                )}
                {askLanguage && !recipientAccountId && !declined ? (
                  <View style={styles.language}>
                    <Text style={[styles.hint, textDir(rtl)]}>{t("share.askLang.title")}</Text>
                    <View style={[styles.languageOptions, rowDir(rtl)]}>
                      {(["fa", "ps", "en"] as const).map((lang) => (
                        <Pressable
                          key={lang}
                          disabled={busy}
                          accessibilityRole="radio"
                          accessibilityLabel={t(`settings.language.option.${lang}`)}
                          accessibilityState={{ checked: language === lang, disabled: busy }}
                          onPress={() => setLanguage(lang)}
                          style={[styles.languageOption, language === lang && selectedStyle]}
                        >
                          <Text style={styles.optionText}>
                            {t(`settings.language.option.${lang}`)}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ) : null}
                {error ? (
                  <Text accessibilityRole="alert" style={[styles.error, textDir(rtl)]}>
                    {error}
                  </Text>
                ) : null}
                {canKeepPrivate && !declined ? (
                  <Text style={[styles.hint, textDir(rtl)]}>{t("tab.invite.privateHint")}</Text>
                ) : null}
              </ScrollView>
              <View style={styles.actions}>
                {!declined && !joinedWhileOpen ? (
                  <Button
                    fullWidth
                    loading={busy}
                    disabled={!languageReady || !pendingSettingsReady || !deliveryReady}
                    label={t(
                      recipientAccountId
                        ? "peopleSearch.send"
                        : ready
                          ? "tab.share.whatsapp"
                          : hasPhone
                            ? "tab.link.whatsapp"
                            : "tab.link.action",
                    )}
                    icon={
                      recipientAccountId
                        ? "person-add-outline"
                        : hasPhone || ready
                          ? "logo-whatsapp"
                          : "link-outline"
                    }
                    onPress={() => void run(ready ? "whatsapp" : "create")}
                  />
                ) : null}
                {!declined &&
                !joinedWhileOpen &&
                !recipientAccountId &&
                ready &&
                (!hasPhone || shareFailed) ? (
                  <Button
                    fullWidth
                    variant="secondary"
                    disabled={busy}
                    label={t("tab.share.copy")}
                    icon="copy-outline"
                    onPress={() => void run("copy")}
                  />
                ) : null}
                {canKeepPrivate && (
                  <Button
                    fullWidth
                    variant="secondary"
                    disabled={busy}
                    label={t("tab.invite.private")}
                    icon="lock-closed-outline"
                    onPress={() => void run("cancel", unfinishedId ?? undefined)}
                  />
                )}
                <Pressable
                  onPress={drag.dismiss}
                  disabled={busy}
                  accessibilityRole="button"
                  style={styles.cancel}
                >
                  <Text style={styles.optionText}>
                    {t(target.current || declined ? "common.close" : "common.cancel")}
                  </Text>
                </Pressable>
              </View>
            </SheetSurface>
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1 },
  keyboard: { flex: 1, justifyContent: "flex-end" },
  panel: { width: "100%", maxWidth: 560, alignSelf: "center", minHeight: 0, flexShrink: 1 },
  card: {
    backgroundColor: colors.bgDefault,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingTop: 6,
    overflow: "hidden",
  },
  header: { paddingHorizontal: 20, marginBottom: 12 },
  title: { ...typography.title, color: colors.textEmphasis },
  recipient: { alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 2 },
  recipientName: { ...typography.body, color: colors.textEmphasis, maxWidth: "100%" },
  scroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  content: { paddingHorizontal: 20, paddingBottom: 16, gap: 10 },
  description: { ...typography.bodySm, color: colors.textSubtle },
  section: { gap: 6 },
  sectionLabel: { ...typography.label, color: colors.textEmphasis },
  hint: { ...typography.hint, color: colors.textSubtle },
  language: { gap: 8 },
  languageOptions: { gap: 8 },
  languageOption: {
    flex: 1,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  selected: { backgroundColor: colors.bgMuted },
  modeList: {
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    overflow: "hidden",
  },
  modeOption: { minHeight: TOUCH_MIN, paddingHorizontal: 12, paddingVertical: 8, gap: 2 },
  modeDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle },
  modeHeading: { alignItems: "center", gap: 10 },
  modeIcon: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  modeLabel: { ...typography.body, color: colors.textEmphasis, flex: 1 },
  modeHint: { ...typography.hint, color: colors.textSubtle, marginHorizontal: 6 },
  optionText: { ...typography.body, color: colors.textEmphasis, textAlign: "center" },
  error: { ...typography.bodySm, color: colors.danger },
  actions: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    paddingHorizontal: 20,
    paddingTop: 12,
    gap: 6,
  },
  cancel: { minHeight: TOUCH_MIN, justifyContent: "center", alignItems: "center" },
});
