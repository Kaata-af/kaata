import type { TextInputInstance } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ActivityIndicator,
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../../components/Button";
import { CountryPickerSheet } from "../../components/CountryPickerSheet";
import { EmptyState } from "../../components/EmptyState";
import { ScreenHeader } from "../../components/SettingsScreen";
import { useToast } from "../../components/Toast";
import { colors } from "../../lib/colors";
import { mergeContactSections, splitSearchQuery, type MergedRow } from "../../lib/contacts-merge";
import { joinName, type DeviceContact } from "../../lib/contacts-sync";
import { getCurrentCurrencySymbol } from "../../lib/currency";
import { CUSTOMER_NOTE_MAX_LENGTH, normalizeCustomerNote } from "../../lib/customer-note";
import { createPerson, getActiveVaultArchivedState, listAllPeopleForSearch } from "../../lib/db";
import {
  getActiveVaultIdSyncMaybe,
  getSessionAccountIdSync,
  onAccountIdentityChanged,
} from "../../lib/db-tx";
import { toAsciiDigits } from "../../lib/digits";
import {
  bidiIsolate,
  ltrIsolate,
  rowDir,
  textDir,
  trackingSafe,
  useIsRTL,
} from "../../lib/direction";
import { EventSigningUnavailableError, RoleGateRejectionError } from "../../lib/event-log";
import { fonts } from "../../lib/fonts";
import { formatAmount } from "../../lib/format";
import { t } from "../../lib/i18n";
import { useLedgerRefresh } from "../../lib/ledger-events";
import { getCountry, getCurrentDefaultCountryCode, inferCountryFromE164 } from "../../lib/phone";
import { clearPersonDraft, getPersonDraft } from "../../lib/person-draft";
import {
  classifyPersonSaveError,
  recordPersonSaveError,
  type PersonSaveStage,
} from "../../lib/person-save-error";
import { PHONE_SEARCH_MIN_DIGITS } from "../../lib/search";
import { icon, radius, TOUCH_MIN } from "../../lib/tokens";
import type { PersonWithBalance } from "../../lib/types";
import { SharedAccountBadge } from "../../components/SharedAccountBadge";
import { PeopleSearchSection } from "../../components/PeopleSearchSection";
import { usePeopleSearch } from "../../lib/people-search";
import { personSharedAccountStatus } from "../../lib/tabs/link-status";
import { useDeviceContacts } from "../../lib/use-device-contacts";
import { useActiveVaultWriteCaps } from "../../lib/use-vault-role";

// One row in the merged contacts list. App people open on tap; device contacts
// are created (and added to the ledger) on tap. The merge itself (dedup by
// phoneKey, the 80-row device cap, the section titles) is lib/contacts-merge.ts,
// shared with the shared-account join screen so the two lists cannot drift;
// selftest:tab-join pins it against this screen's original memo pair.
type Row = MergedRow<PersonWithBalance, DeviceContact>;

// Choose the matching picker flag, but keep the input verbatim for normalizePhone.
// In particular, stripping a leading zero can corrupt a 00 international prefix.
function contactCountry(c: Pick<DeviceContact, "phone" | "countryCode">, fallback: string) {
  const phone = toAsciiDigits((c.phone ?? "").trim());
  if (phone.startsWith("+") || phone.startsWith("00"))
    return inferCountryFromE164(phone.replace(/^00/, "+"));
  const native = c.countryCode?.toUpperCase();
  return native && getCountry(native).code === native ? native : fallback;
}

// Add-or-find screen. One scrolling page holds the form, Add button and the
// merged list of people in this kaata and the device's phone book. Typing in
// EITHER the name fields or the number field filters both (Matee: "list all
// contacts below the recents", "the phone field should act like the name field
// too"). The app's contacts are kept "one with" the phone book: creating a
// person here also writes them to the device Contacts app (see contacts-sync).
export default function PersonAddOrFindScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string; returnTo?: string; draft?: string }>();
  const toast = useToast();
  // Subscribes to locale changes — flipping language in Settings live-updates
  // this screen if it happens to be focused.
  const isRTL = useIsRTL();
  const identityRevision = useRef(0);
  const subscribeIdentity = useCallback(
    (notify: () => void) =>
      onAccountIdentityChanged(() => {
        identityRevision.current++;
        notify();
      }),
    [],
  );
  const identitySnapshot = useCallback(
    () => `${identityRevision.current}:${getSessionAccountIdSync() ?? ""}`,
    [],
  );
  const identity = useSyncExternalStore(subscribeIdentity, identitySnapshot, identitySnapshot);
  const account = getSessionAccountIdSync();
  const focused = useRef(false);
  const qrOpening = useRef(false);
  const activeVaultId = getActiveVaultIdSyncMaybe();
  const caps = useActiveVaultWriteCaps(activeVaultId);
  const draftId = params.mode === "add" && typeof params.draft === "string" ? params.draft : null;
  const [draft] = useState(() => {
    const fields = draftId ? getPersonDraft(draftId) : null;
    return fields && { ...fields, draftId, activeVaultId, identity };
  });
  const draftCurrent =
    !draft ||
    (draft.identity === identity &&
      draft.activeVaultId === activeVaultId &&
      draft.draftId === draftId);
  useEffect(() => {
    if (draftId) clearPersonDraft(draftId);
  }, [draftId]);
  // Search works during role lookup; creation and phone-book access wait for
  // the current vault's role so a viewer never briefly sees the add flow.
  const canCreate = draftCurrent && caps.resolved && caps.canAddPerson;
  // Home now searches in place. Its plus opens creation only; old links still
  // retain the combined picker, and a viewer always falls back to read-only find.
  const addOnly = params.mode === "add" && canCreate;
  const reviewingDraft = !!draft && canCreate;
  const canCreateRef = useRef(canCreate);
  canCreateRef.current = canCreate;
  const canWriteNote = caps.resolved && caps.canEditPerson;
  const canWriteNoteRef = useRef(canWriteNote);
  canWriteNoteRef.current = canWriteNote;
  const [findQuery, setFindQuery] = useState("");
  const [firstName, setFirstName] = useState(draft?.firstName ?? "");
  const [lastName, setLastName] = useState(draft?.lastName ?? "");
  const [phone, setPhone] = useState(draft?.phone ?? "");
  const [noteDraft, setNoteDraft] = useState({ vaultId: activeVaultId, value: "" });
  const note = noteDraft.vaultId === activeVaultId ? noteDraft.value : "";
  const [noteVisible, setNoteVisible] = useState(false);
  // Initial country defaults to the user's preference (set in Preferences).
  const [countryCode, setCountryCode] = useState(() => {
    const fallback = getCurrentDefaultCountryCode();
    return draft ? contactCountry(draft, fallback) : fallback;
  });
  const [pickerVisible, setPickerVisible] = useState(false);
  const [loadedPeople, setLoadedPeople] = useState<{
    vaultId: string | null;
    rows: PersonWithBalance[];
  } | null>(null);
  // Never display the previous kaata's people while the next scoped read is
  // pending, even if a role refresh caused this render before the list reload.
  const people = loadedPeople?.vaultId === activeVaultId ? loadedPeople.rows : null;
  const mounted = useRef(false);
  const loadGeneration = useRef(0);
  // Device phone book + its permission state (null = still loading).
  const {
    access: contactsAccess,
    busy: contactsBusy,
    failed: contactsFailed,
    requestAccess,
  } = useDeviceContacts(canCreate && !draft);
  const deviceContacts = canCreate && !draft ? (contactsAccess?.contacts ?? []) : [];
  const [busy, setBusy] = useState(false);
  // Inline errors — modal screen, toasts can't render above it (Toast.tsx).
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const firstNameRef = useRef<TextInputInstance>(null);
  const findRef = useRef<TextInputInstance>(null);
  const lastNameRef = useRef<TextInputInstance>(null);
  const phoneRef = useRef<TextInputInstance>(null);
  // Synchronous re-entry guard — `busy` state can't stop a same-frame
  // double-tap (setState is async); see entry/new.tsx.
  const savingRef = useRef(false);
  const country = getCountry(countryCode);

  // D-DEFENSIVE-ARCHIVED-GUARD: see entry/new.tsx. A mesh-sourced archive can
  // land between home's load() and this screen's mount; bail before any write.
  const reload = useCallback(() => {
    const vaultId = getActiveVaultIdSyncMaybe();
    const run = ++loadGeneration.current;
    setLoadedPeople((previous) => (previous?.vaultId === vaultId ? previous : null));
    const current = () =>
      mounted.current && run === loadGeneration.current && getActiveVaultIdSyncMaybe() === vaultId;
    void (async () => {
      const guard = await getActiveVaultArchivedState();
      if (!current()) return;
      if (guard.state === "none") {
        toast.push(t("entry.noActiveVault"), "error");
        router.replace("/");
        return;
      }
      if (guard.state === "archived") {
        toast.push(t("entry.vaultArchived"), "error");
        router.replace("/vault/archived");
        return;
      }
      // Search/add must find people with ZERO tallies too (home hides them).
      const list = await listAllPeopleForSearch(vaultId, undefined, { allCurrencies: true });
      if (!current()) return;
      setLoadedPeople({ vaultId, rows: list });
    })().catch((err) => {
      if (__DEV__) console.warn("[person/find] reload failed", err);
    });
    return () => {
      if (run === loadGeneration.current) loadGeneration.current++;
    };
  }, [router, toast]);
  useEffect(() => {
    mounted.current = true;
    let previous = AppState.currentState;
    const sub = AppState.addEventListener("change", (next) => {
      const resumed = previous !== "active" && next === "active";
      previous = next;
      if (resumed) reload();
    });
    return () => {
      mounted.current = false;
      canCreateRef.current = false;
      loadGeneration.current++;
      sub.remove();
    };
  }, [reload]);
  useFocusEffect(
    useCallback(() => {
      if (!draftCurrent) {
        if (router.canGoBack()) router.back();
        else router.replace("/");
        return;
      }
      focused.current = true;
      qrOpening.current = false;
      const cleanup = reload();
      return () => {
        focused.current = false;
        cleanup();
      };
    }, [reload, draftCurrent, router]),
  );
  // Any applied event may also accompany a change of active kaata. The helper
  // coalesces bursts and catches up events applied while the phone was locked.
  useLedgerRefresh(null, reload);

  // Focus the first-name field via ref + delay, NOT autoFocus: on a stack-modal
  // screen autoFocus fires before the slide-in finishes, so focus succeeds but
  // the soft keyboard never opens on Android. 280ms clears the animation.
  useEffect(() => {
    const tmr = setTimeout(() => (canCreate ? firstNameRef : findRef).current?.focus(), 280);
    return () => clearTimeout(tmr);
  }, [canCreate]);

  const nameQuery = joinName(firstName, lastName);
  const phoneDigits = toAsciiDigits(phone).replace(/\D/g, "");
  const phoneFilter = phoneDigits.length >= PHONE_SEARCH_MIN_DIGITS ? phoneDigits : "";
  const fields = canCreate
    ? { first: firstName, last: lastName, phoneDigits: phoneFilter }
    : splitSearchQuery(findQuery);
  const querying = canCreate
    ? nameQuery.length > 0 || phoneFilter.length > 0
    : findQuery.trim().length > 0;
  // Home has already shown matching customers. A picked phone-book card must
  // never become a directory lookup or an instant-create shortcut here.
  const peopleSearch = usePeopleSearch(
    reviewingDraft ? "" : canCreate ? (account && phone.trim()) || nameQuery : findQuery,
    !reviewingDraft && !busy && !noteVisible,
    { country: countryCode, allowPreview: true },
  );

  // Defer the values the (potentially large) phone-book filter runs on, so each
  // keystroke stays responsive while the list catches up (React concurrent).
  // First + last are deferred SEPARATELY so the search can rank by field (a
  // last-name query ranks last-name matches above first-name ones).
  const dFirst = useDeferredValue(fields.first.trim());
  const dLast = useDeferredValue(fields.last.trim());
  const dPhone = useDeferredValue(fields.phoneDigits);

  // Each section renders as ONE bordered card (no virtualization), so the
  // helper caps the device list when not searching — a full phone book
  // (hundreds/thousands of rows) mounted at once would jank. Typing narrows it
  // well under the cap; `deviceTruncated` drives the hint under the card.
  const { sections, deviceTruncated } = useMemo(
    () =>
      reviewingDraft
        ? { sections: [], deviceTruncated: false }
        : mergeContactSections({
            people: people ?? [],
            deviceContacts,
            first: dFirst,
            last: dLast,
            phoneDigits: dPhone,
          }),
    [people, deviceContacts, dFirst, dLast, dPhone, reviewingDraft],
  );
  // Merge against every kaata person before hiding the existing-person section:
  // phone-book shortcuts must not offer duplicates just because they're hidden.
  // Add-only mode still shows people already in this kaata once something is
  // typed, flagged as such, so a second "Ahmad" is a choice, not an accident.
  // Deferred like the sections themselves, so the heading never sits on the
  // unfiltered Recent list for a frame while the query catches up.
  const deferredQuerying = dFirst.length > 0 || dLast.length > 0 || dPhone.length > 0;
  const visibleSections = addOnly
    ? sections.flatMap((section) =>
        section.key === "device"
          ? [section]
          : deferredQuerying
            ? [{ ...section, titleKey: "personAdd.section.existing" as const }]
            : [],
      )
    : sections;

  function openPerson(id: string) {
    if (!mounted.current || getActiveVaultIdSyncMaybe() !== activeVaultId) return;
    router.replace({ pathname: "/person/[id]", params: { id } });
  }

  // Shared create path for both the form's Add button and a tapped device
  // contact. Best-effort phone-book write happens inside createPerson.
  async function runCreate(
    first: string,
    last: string | null,
    phoneInput: string,
    cc: string,
    customerNote?: string,
  ) {
    if (
      !canCreateRef.current ||
      identitySnapshot() !== identity ||
      savingRef.current ||
      people === null ||
      getActiveVaultIdSyncMaybe() !== activeVaultId
    )
      return;
    const fn = first.trim();
    if (!fn) return; // first name is required to create
    savingRef.current = true;
    setBusy(true);
    setPhoneError(null);
    setSaveError(null);
    let saveStage: PersonSaveStage = "vault_check";
    try {
      // Re-check at submit time in case a mesh archive landed mid-screen.
      const guard = await getActiveVaultArchivedState();
      if (guard.state === "none") {
        toast.push(t("entry.noActiveVault"), "error");
        router.replace("/");
        return;
      }
      if (guard.state === "archived") {
        toast.push(t("entry.vaultArchived"), "error");
        router.replace("/vault/archived");
        return;
      }
      // A role downgrade can arrive while the archive check is in flight.
      // The event-log role gate remains the final authority for the write.
      if (
        !canCreateRef.current ||
        identitySnapshot() !== identity ||
        !mounted.current ||
        getActiveVaultIdSyncMaybe() !== activeVaultId
      )
        return;
      saveStage = "create_person";
      const normalizedNote = normalizeCustomerNote(customerNote ?? null);
      if (normalizedNote && !canWriteNoteRef.current) {
        setSaveError(t("entry.roleDenied"));
        return;
      }
      const result = normalizedNote
        ? await createPerson(fn, last?.trim() || null, phoneInput.trim() || null, cc, {
            note: normalizedNote,
          })
        : await createPerson(fn, last?.trim() || null, phoneInput.trim() || null, cc);
      if (!result.ok) {
        if (result.error === "phone_invalid") {
          setPhoneError(t("personAdd.phone.invalid"));
        } else if (result.error === "phone_is_self") {
          setPhoneError(t("personAdd.phone.isSelf"));
        } else if (result.error === "phone_conflict") {
          setPhoneError(t("personAdd.phone.conflict", { name: result.existing.name }));
        }
        return;
      }
      saveStage = "open_person";
      if (addOnly && params.returnTo === "transfer") {
        if (!mounted.current || !focused.current || getActiveVaultIdSyncMaybe() !== activeVaultId)
          return;
        if (router.canGoBack()) {
          router.back();
          return;
        }
      }
      openPerson(result.id);
    } catch (err) {
      if (err instanceof EventSigningUnavailableError) {
        // Recorded too: "which device can't sign" is the question the App
        // health report answers for a restored phone (lib/mesh/device-key.ts).
        void recordPersonSaveError("signing_unavailable", saveStage);
        setSaveError(t("entry.signingUnavailable"));
      } else if (err instanceof RoleGateRejectionError) {
        setSaveError(t("entry.roleDenied"));
      } else {
        const code = classifyPersonSaveError(err);
        void recordPersonSaveError(code, saveStage);
        setSaveError(
          t(
            code === "storage_full"
              ? "personAdd.save.storageFull"
              : code === "storage_busy"
                ? "personAdd.save.storageBusy"
                : "personAdd.save.failed",
          ),
        );
      }
    } finally {
      savingRef.current = false;
      setBusy(false);
    }
  }

  function onAddPressed() {
    void runCreate(firstName, lastName, phone, countryCode, canWriteNote ? note : undefined);
  }

  // Tapping a phone contact creates it directly (its name + number) and opens
  // the new person — the fastest path from "browse my phone" to "in the ledger".
  // The form above stays for people who AREN'T in the phone book yet.
  function onDeviceContactTap(c: DeviceContact) {
    void runCreate(c.firstName, c.lastName, c.phone ?? "", contactCountry(c, countryCode));
  }

  const addLabel =
    nameQuery.length > 0
      ? t("personAdd.add", { name: nameQuery })
      : t(addOnly ? "personAdd.new" : "personAdd.title");
  const canAdd = firstName.trim().length > 0;

  function renderItem({ item }: { item: Row }) {
    if (item.kind === "app") {
      const p = item.person;
      const sharedStatus = personSharedAccountStatus(p);
      const amountPerson = p.currency_balances?.find((row) => row.currency === p.currency) ?? p;
      const isFriend = peopleSearch.visible && peopleSearch.friendPersonIds?.has(p.id);
      const phoneLabel = p.phone ? ltrIsolate(p.phone) : t("contacts.noPhone");
      return (
        <Pressable
          onPress={() => openPerson(p.id)}
          accessibilityRole="button"
          style={({ pressed }) => [styles.row, rowDir(isRTL), pressed && styles.rowPressed]}
        >
          <View style={[styles.rowLeft, isRTL && styles.rowLeftRTL]}>
            <View style={[rowDir(isRTL), { alignItems: "center", gap: 5 }]}>
              <Text style={[styles.rowName, textDir(isRTL), { flexShrink: 1 }]} numberOfLines={1}>
                {p.name}
              </Text>
              {sharedStatus === "joined" ? (
                <SharedAccountBadge name={p.name} fontSize={styles.rowName.fontSize} />
              ) : null}
            </View>
            <Text style={[styles.rowSub, textDir(isRTL)]} numberOfLines={1}>
              {isFriend ? `${t("peopleSearch.friend")} · ${phoneLabel}` : phoneLabel}
            </Text>
            {sharedStatus === "waiting" || sharedStatus === "declined" ? (
              <Text style={[styles.rowSub, textDir(isRTL)]}>
                {t(sharedStatus === "declined" ? "tab.chip.declined" : "tab.chip.waiting")}
              </Text>
            ) : null}
          </View>
          <RightAmount
            balance={amountPerson.balance}
            hasEntries={amountPerson.last_entry_at != null}
          />
        </Pressable>
      );
    }
    const c = item.contact;
    return (
      <Pressable
        onPress={() => onDeviceContactTap(c)}
        accessibilityRole="button"
        disabled={busy}
        style={({ pressed }) => [styles.row, rowDir(isRTL), pressed && styles.rowPressed]}
      >
        <View style={styles.rowLeft}>
          <Text style={[styles.rowName, textDir(isRTL)]} numberOfLines={1}>
            {c.name}
          </Text>
          <Text style={[styles.rowSub, textDir(isRTL)]} numberOfLines={1}>
            {c.phone ? ltrIsolate(c.phone) : t("contacts.noPhone")}
          </Text>
        </View>
        <Ionicons name="add-circle-outline" size={icon.row} color={colors.textMuted} />
      </Pressable>
    );
  }

  function renderEmpty() {
    if (people === null) {
      return (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.textDefault} />
        </View>
      );
    }
    if (querying) {
      return (
        <View style={styles.noMatchSection}>
          <Text style={[styles.noMatchText, textDir(isRTL)]}>
            {t("personAdd.noMatch", { query: canCreate ? nameQuery || phone : findQuery })}
          </Text>
        </View>
      );
    }
    // inline, not page: the add form above this list is always populated, so
    // the page variant's 56px of air would push the copy under the fold.
    return (
      <EmptyState
        title={t("personAdd.empty.title")}
        subtitle={t(canCreate ? "personAdd.empty.subtitle" : "personFind.empty.subtitle")}
        size="inline"
        isRTL={isRTL}
      />
    );
  }

  // Before the list, never buried below the user's existing kaata contacts.
  function renderContactsAccess() {
    if (!canCreate || !contactsAccess || (contactsAccess.granted && !contactsAccess.limited))
      return null;
    const label = contactsAccess.limited
      ? t("personAdd.contacts.manage")
      : contactsAccess.canAskAgain
        ? t("personAdd.contacts.allow")
        : t("personAdd.contacts.openSettings");
    return (
      <View style={styles.permCard}>
        <Pressable
          onPress={() => void requestAccess()}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ disabled: contactsBusy }}
          disabled={contactsBusy}
          style={({ pressed }) => [styles.permRow, rowDir(isRTL), pressed && styles.rowPressed]}
        >
          {contactsBusy ? (
            <ActivityIndicator size="small" color={colors.textSubtle} />
          ) : (
            <Ionicons name="people-outline" size={icon.row} color={colors.textSubtle} />
          )}
          <Text style={[styles.permText, textDir(isRTL)]}>{label}</Text>
          <Ionicons
            name={isRTL ? "chevron-back" : "chevron-forward"}
            size={icon.trailing}
            color={colors.textMuted}
          />
        </Pressable>
        {contactsFailed ? (
          <Text style={[styles.permError, textDir(isRTL)]}>{t("personAdd.contacts.failed")}</Text>
        ) : null}
      </View>
    );
  }

  function renderContactSection(section: (typeof visibleSections)[number]) {
    return (
      <View key={section.key} style={styles.section}>
        <Text style={[styles.sectionLabel, textDir(isRTL), trackingSafe(isRTL)]}>
          {t(section.titleKey)}
        </Text>
        <View style={styles.peopleCard}>
          {section.data.map((item, index) => (
            <View key={item.kind === "app" ? `app-${item.person.id}` : `dev-${item.contact.id}`}>
              {index > 0 ? <View style={styles.divider} /> : null}
              {renderItem({ item })}
            </View>
          ))}
        </View>
        {section.key === "device" && deviceTruncated ? (
          <Text style={[styles.moreHint, textDir(isRTL)]}>{t("personAdd.moreContacts")}</Text>
        ) : null}
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* The "Cancel" word becomes the shared chevron; it survives as the a11y
          label so TalkBack still announces "Cancel", not "Back". */}
      <ScreenHeader
        title={t(canCreate ? (addOnly ? "personAdd.new" : "personAdd.title") : "personFind.title")}
        onBack={() => router.back()}
        isRTL={isRTL}
        backLabel={t("common.cancel")}
        trailing={
          account ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("peopleQr.scanCode")}
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={() => {
                if (
                  savingRef.current ||
                  !mounted.current ||
                  !focused.current ||
                  qrOpening.current ||
                  identitySnapshot() !== identity ||
                  getActiveVaultIdSyncMaybe() !== activeVaultId
                )
                  return;
                qrOpening.current = true;
                firstNameRef.current?.blur();
                lastNameRef.current?.blur();
                phoneRef.current?.blur();
                findRef.current?.blur();
                Keyboard.dismiss();
                router.push({ pathname: "/people/qr", params: { mode: "scan" } });
              }}
              style={({ pressed }) => [styles.headerAction, (pressed || busy) && { opacity: 0.5 }]}
            >
              <Ionicons name="qr-code-outline" size={icon.header} color={colors.textEmphasis} />
            </Pressable>
          ) : null
        }
      />

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        {!canCreate ? (
          <View style={[styles.form, styles.findForm]}>
            <TextInput
              ref={findRef}
              style={[styles.findInput, textDir(isRTL)]}
              value={findQuery}
              onChangeText={setFindQuery}
              placeholder={t("personFind.placeholder")}
              placeholderTextColor={colors.textMuted}
              accessibilityLabel={t("personFind.placeholder")}
              autoCorrect={false}
              returnKeyType="search"
              onSubmitEditing={() => findRef.current?.blur()}
            />
          </View>
        ) : null}
        <ScrollView
          testID="person-add-scroll"
          style={styles.scroll}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        >
          {canCreate ? (
            <>
              <View testID="person-add-form" style={styles.form}>
                {/* Fields stay mounted above the filtered contact sections. */}
                {/* In Dari the two name fields mirror: first name sits at the start
              (right) edge, last name to its left. rowDir flips the pair; each
              input's own textDir right-aligns what's typed. */}
                <View style={[styles.nameRow, rowDir(isRTL)]}>
                  <TextInput
                    ref={firstNameRef}
                    style={[styles.nameInput, textDir(isRTL)]}
                    value={firstName}
                    onChangeText={setFirstName}
                    placeholder={t("personAdd.firstName.placeholder")}
                    placeholderTextColor={colors.textMuted}
                    accessibilityLabel={t("personEdit.firstName.label")}
                    autoCorrect={false}
                    autoCapitalize="words"
                    maxLength={40}
                    returnKeyType="next"
                    onSubmitEditing={() => lastNameRef.current?.focus()}
                    submitBehavior="submit"
                  />
                  <TextInput
                    ref={lastNameRef}
                    style={[styles.nameInput, textDir(isRTL)]}
                    value={lastName}
                    onChangeText={setLastName}
                    placeholder={t("personAdd.lastName.placeholder")}
                    placeholderTextColor={colors.textMuted}
                    accessibilityLabel={t("personEdit.lastName.label")}
                    autoCorrect={false}
                    autoCapitalize="words"
                    maxLength={40}
                    returnKeyType="next"
                    onSubmitEditing={() => phoneRef.current?.focus()}
                    submitBehavior="submit"
                  />
                </View>

                {/* Phone row stays physical-LTR even in Persian: Western digits render
              LTR via Unicode bidi and are entered left-to-right. */}
                <View style={styles.phoneRow}>
                  <Pressable
                    onPress={() => setPickerVisible(true)}
                    style={({ pressed }) => [
                      styles.countryBtn,
                      pressed && { backgroundColor: colors.bgMuted },
                    ]}
                  >
                    <Text style={styles.countryFlag}>{country.flag}</Text>
                    <Text style={styles.countryDial}>{ltrIsolate(country.dialCode)}</Text>
                    <Ionicons name="chevron-down" size={icon.trailing} color={colors.textMuted} />
                  </Pressable>
                  <TextInput
                    ref={phoneRef}
                    style={[styles.phoneInput, phoneError ? styles.inputError : null]}
                    value={phone}
                    onChangeText={(v) => {
                      setPhoneError(null);
                      setPhone(v);
                    }}
                    placeholder={
                      country.code === "AF"
                        ? "70 123 4567"
                        : t("personAdd.phone.placeholderGeneric")
                    }
                    placeholderTextColor={colors.textMuted}
                    accessibilityLabel={t("personEdit.phone.label")}
                    keyboardType="phone-pad"
                    returnKeyType="done"
                    onSubmitEditing={onAddPressed}
                  />
                </View>

                {phoneError ? (
                  <Text
                    style={[styles.fieldError, textDir(isRTL)]}
                    accessibilityLiveRegion="polite"
                  >
                    {phoneError}
                  </Text>
                ) : null}
                {canWriteNote ? (
                  <Pressable
                    testID="person-note-toggle"
                    accessibilityRole="button"
                    accessibilityState={{ expanded: noteVisible, disabled: busy }}
                    disabled={busy}
                    onPress={() => setNoteVisible((visible) => !visible)}
                    style={[styles.noteToggle, rowDir(isRTL)]}
                  >
                    <Ionicons name="document-text-outline" size={16} color={colors.textSubtle} />
                    <Text style={[styles.noteToggleLabel, textDir(isRTL)]}>
                      {t(
                        noteVisible || note.length > 0 ? "customerNote.label" : "customerNote.add",
                      )}
                    </Text>
                    <Ionicons
                      name={noteVisible ? "chevron-up" : "chevron-down"}
                      size={14}
                      color={colors.textSubtle}
                    />
                  </Pressable>
                ) : null}
                {noteVisible && canWriteNote ? (
                  <View>
                    <TextInput
                      testID="person-note-input"
                      value={note}
                      editable={!busy}
                      accessibilityState={{ disabled: busy }}
                      onChangeText={(value) => {
                        if (
                          !savingRef.current &&
                          canWriteNoteRef.current &&
                          getActiveVaultIdSyncMaybe() === activeVaultId
                        )
                          setNoteDraft({
                            vaultId: activeVaultId,
                            value: Array.from(value).slice(0, CUSTOMER_NOTE_MAX_LENGTH).join(""),
                          });
                      }}
                      style={[styles.noteInput, textDir(isRTL)]}
                      accessibilityLabel={t("customerNote.label")}
                      placeholder={t("customerNote.placeholder")}
                      placeholderTextColor={colors.textMuted}
                      multiline
                      maxLength={CUSTOMER_NOTE_MAX_LENGTH * 2}
                      scrollEnabled
                      textAlignVertical="top"
                    />
                    <Text style={[styles.noteHint, textDir(isRTL)]}>
                      {t("customerNote.visibility")}
                    </Text>
                  </View>
                ) : null}
              </View>
              <View testID="person-add-actions" style={styles.formActions}>
                {saveError ? (
                  <Text
                    style={[styles.fieldError, styles.actionError, textDir(isRTL)]}
                    accessibilityLiveRegion="polite"
                  >
                    {saveError}
                  </Text>
                ) : null}
                <Button label={addLabel} onPress={onAddPressed} loading={busy} disabled={!canAdd} />
              </View>
            </>
          ) : null}

          {/* Each section is its OWN bordered card (Recent / All contacts), like
            the home people list (Matee). A single card container per section
            avoids the Android per-row asymmetric-border bug. */}
          {reviewingDraft || (noteVisible && canWriteNote) ? null : (
            <View testID="person-contact-list" style={styles.listContent}>
              {renderContactsAccess()}
              {people === null
                ? renderEmpty()
                : visibleSections.length === 0
                  ? addOnly
                    ? null
                    : renderEmpty()
                  : visibleSections.map(renderContactSection)}
              <PeopleSearchSection
                search={peopleSearch}
                localPeople={people ?? []}
                visiblePeople={visibleSections.flatMap((section) =>
                  section.data.flatMap((item) => (item.kind === "app" ? [item.person] : [])),
                )}
                disabled={busy || people === null}
                actionLabel={t("peopleProfile.view")}
                opensProfile
                onSelect={(person) => {
                  if (
                    savingRef.current ||
                    !mounted.current ||
                    getActiveVaultIdSyncMaybe() !== activeVaultId
                  )
                    return;
                  firstNameRef.current?.blur();
                  lastNameRef.current?.blur();
                  phoneRef.current?.blur();
                  router.push({
                    pathname: "/people/[accountId]",
                    params: { accountId: person.account_id },
                  });
                }}
              />
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      {canCreate ? (
        <CountryPickerSheet
          visible={pickerVisible}
          selectedCode={countryCode}
          onSelect={(c) => setCountryCode(c)}
          onDismiss={() => setPickerVisible(false)}
        />
      ) : null}
    </SafeAreaView>
  );
}

// Right-aligned amount cell — + / − prefix conveys direction in a monochrome UI.
function RightAmount(props: { balance: number; hasEntries: boolean }) {
  if (!props.hasEntries) {
    return <Text style={styles.rightMuted}>{t("personAdd.rightAmount.new")}</Text>;
  }
  if (props.balance === 0) {
    return <Text style={styles.rightMuted}>{t("personAdd.rightAmount.settled")}</Text>;
  }
  const sign = props.balance > 0 ? "+" : "−";
  return (
    <View style={styles.rightAmountRow}>
      <Text style={styles.rightSign}>{sign}</Text>
      <Text style={styles.rightAmount}>{formatAmount(props.balance)}</Text>
      <Text style={styles.rightAfn}>{getCurrentCurrencySymbol()}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgDefault },
  headerAction: {
    width: TOUCH_MIN,
    height: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
  },

  scroll: { flex: 1 },
  form: {
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  findForm: {
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderDefault,
  },
  formActions: {
    flexShrink: 0,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
  },
  actionError: { marginTop: 0, marginBottom: 8 },
  nameRow: { flexDirection: "row", gap: 10, marginBottom: 10 },
  noteToggle: { minHeight: TOUCH_MIN, flexDirection: "row", alignItems: "center", gap: 6 },
  noteToggleLabel: {
    flex: 1,
    color: colors.textSubtle,
    fontFamily: fonts.sansMedium,
    fontSize: 13,
  },
  noteInput: {
    height: 84,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 15,
    fontFamily: fonts.sansRegular,
    color: colors.textEmphasis,
    backgroundColor: colors.bgDefault,
  },
  noteHint: { marginTop: 6, fontSize: 12, color: colors.textSubtle, fontFamily: fonts.sansRegular },
  findInput: {
    minHeight: TOUCH_MIN,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    fontSize: 15,
    fontFamily: fonts.sansRegular,
    color: colors.textEmphasis,
    backgroundColor: colors.bgDefault,
  },
  nameInput: {
    flex: 1,
    minHeight: TOUCH_MIN,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    fontSize: 15,
    fontFamily: fonts.sansRegular,
    color: colors.textEmphasis,
    backgroundColor: colors.bgDefault,
  },
  phoneRow: { flexDirection: "row", gap: 8 },
  countryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: TOUCH_MIN,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    backgroundColor: colors.bgDefault,
  },
  countryFlag: { fontSize: 18 },
  countryDial: { fontSize: 14, fontFamily: fonts.monoMedium, color: colors.textEmphasis },
  phoneInput: {
    flex: 1,
    minHeight: TOUCH_MIN,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    fontSize: 15,
    fontFamily: fonts.sansRegular,
    color: colors.textEmphasis,
    backgroundColor: colors.bgDefault,
  },
  inputError: { borderColor: colors.danger, backgroundColor: "rgba(220, 38, 38, 0.04)" },
  fieldError: {
    fontSize: 12,
    fontFamily: fonts.sansMedium,
    color: colors.danger,
    marginTop: 8,
  },

  // Merged contacts list — each section is its own bordered card.
  listContent: { paddingBottom: 32 },
  section: { marginBottom: 4 },
  sectionLabel: {
    fontSize: 11,
    fontFamily: fonts.sansSemi,
    color: colors.textSubtle,
    textTransform: "uppercase",
    letterSpacing: 0.6,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 6,
  },
  peopleCard: {
    marginHorizontal: 16,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    overflow: "hidden",
    backgroundColor: colors.bgDefault,
  },
  divider: { height: 1, backgroundColor: colors.borderDefault },
  moreHint: {
    fontSize: 12,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.bgDefault,
  },
  rowPressed: { backgroundColor: colors.bgMuted },
  rowLeft: { flex: 1, marginRight: 12 },
  // RTL: the row is row-reversed, so the name block sits on the right and the
  // amount/add icon on the left — the gap belongs on the left edge instead.
  rowLeftRTL: { marginRight: 0, marginLeft: 12 },
  rowName: { fontSize: 15, fontFamily: fonts.sansSemi, color: colors.textEmphasis },
  rowSub: { fontSize: 12, fontFamily: fonts.sansRegular, color: colors.textSubtle, marginTop: 2 },

  rightAmountRow: { flexDirection: "row", alignItems: "baseline", gap: 2 },
  rightSign: {
    fontSize: 14,
    fontFamily: fonts.monoMedium,
    color: colors.textDefault,
    marginRight: 2,
  },
  rightAmount: { fontSize: 14, fontFamily: fonts.monoSemi, color: colors.textEmphasis },
  rightAfn: { fontSize: 11, fontFamily: fonts.sansMedium, color: colors.textMuted, marginLeft: 2 },
  rightMuted: { fontSize: 12, fontFamily: fonts.sansMedium, color: colors.textMuted },

  centered: { alignItems: "center", paddingVertical: 24 },
  noMatchSection: { paddingVertical: 16, paddingHorizontal: 16 },
  noMatchText: { fontSize: 13, fontFamily: fonts.sansRegular, color: colors.textSubtle },

  permCard: {
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    marginHorizontal: 16,
    marginTop: 16,
    marginBottom: 16,
    overflow: "hidden",
  },
  permError: {
    fontFamily: fonts.sansRegular,
    fontSize: 13,
    color: colors.danger,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  permRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: TOUCH_MIN,
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  permText: { flex: 1, fontSize: 13, fontFamily: fonts.sansMedium, color: colors.textSubtle },
});
