import type { TextInputInstance } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { EntrySaveBar } from "../../../components/EntrySaveBar";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { CountryPickerSheet } from "../../../components/CountryPickerSheet";
import { CustomerNumberField } from "../../../components/CustomerNumberField";
import { OptionSheet } from "../../../components/OptionSheet";
import { RecordActions } from "../../../components/RecordActions";
import { ScreenLoading } from "../../../components/ScreenLoading";
import { NavRow, ScreenHeader } from "../../../components/SettingsScreen";
import { useToast } from "../../../components/Toast";
import { colors } from "../../../lib/colors";
import { SETTINGS_DISABLED_OPACITY } from "../../../lib/design-tokens";
import { splitName } from "../../../lib/contacts-sync";
import { belongsToOpenKaata, useCustomerScope } from "../../../lib/home-scope";
import type { CustomerConflict } from "../../../lib/customer-edit";
import { getPerson, updatePerson } from "../../../lib/db";
import { findTwin, readCustomerForEdit, type Twin } from "../../../lib/edit-customer-first";
import { editText } from "../../../lib/edit-text";
import { rememberPerson } from "../../../lib/first-frame";
import {
  readHiddenSharedCustomers,
  subscribeHiddenSharedCustomers,
} from "../../../lib/hidden-shared-customers";
import { homePicture } from "../../../lib/home-memory";
import { keepSame } from "../../../lib/keep-same";
import {
  readKeepSettledCustomers,
  setKeepSettledCustomer,
} from "../../../lib/keep-settled-customers";
import {
  isSharedCustomer,
  reviewQuestion,
  type RemovalPrompt,
  showInList,
  removeReviewed,
} from "../../../lib/quick-removal";
import type { PersonWithBalance } from "../../../lib/types";
import {
  CUSTOMER_NOTE_MAX_LENGTH,
  CustomerNoteChangedError,
  normalizeCustomerNote,
} from "../../../lib/customer-note";
import { numberText } from "../../../lib/customer-number-copy";
import { setCustomerNumber } from "../../../lib/customer-numbers";
import { getPersonNote } from "../../../lib/person-note";
import { captureCurrentSession, SessionChangedError } from "../../../lib/auth";
import {
  getCurrencyLabel,
  getCurrencyName,
  getDefaultEntryCurrency,
  getEnabledCurrencies,
} from "../../../lib/currency";
import { getPersonDefaultCurrency } from "../../../lib/person-currency";
import { toAsciiDigits } from "../../../lib/digits";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../../../lib/direction";
import { EventSigningUnavailableError, RoleGateRejectionError } from "../../../lib/event-log";
import { fonts } from "../../../lib/fonts";
import { getLocale, t } from "../../../lib/i18n";
import { metalHint } from "../../../lib/metal-weight";
import { getCountry, getCurrentDefaultCountryCode, inferCountryFromE164 } from "../../../lib/phone";
import { usePrimary } from "../../../lib/primary-theme";
import { icon, radius, space, TOUCH_MIN, typography } from "../../../lib/tokens";
import { getAccountIdSync, getActiveVaultIdSyncMaybe, getInstallIdSync } from "../../../lib/db-tx";
import { useCustomerGroups } from "../../../lib/use-customer-groups";
import { useCustomerNumber } from "../../../lib/use-customer-number";
import { useActiveVaultWriteCaps } from "../../../lib/use-vault-role";

// presentation:"modal" screen: the loaded branch is a bare <SafeAreaView>,
// which insets all four edges. ScreenLoading defaults to ["top"] (the pushed-
// screen case), so the pre-content branches have to spell this out or the
// header shifts the moment the read resolves.
const MODAL_EDGES = ["top", "bottom", "left", "right"] as const;
const INHERIT_CURRENCY = "kaata-default";

/** What the form shows for a stored name and number. */
function fieldsOf(name: string, phone: string | null) {
  const parts = splitName(name);
  const countryCode = phone ? inferCountryFromE164(phone) : getCurrentDefaultCountryCode();
  const dial = getCountry(countryCode).dialCode;
  return {
    firstName: parts.firstName,
    lastName: parts.lastName ?? "",
    phone: phone?.startsWith(dial) ? phone.slice(dial.length) : (phone ?? ""),
    countryCode,
  };
}
type EditScope = {
  id: string;
  vaultId: string | null;
  accountId: string | null;
  installId: string;
};
type EditAttempt = EditScope & { focus: number };

export default function EditPersonScreen() {
  const router = useRouter();
  const isRTL = useIsRTL();
  const toast = useToast();
  const { id } = useLocalSearchParams<{ id: string }>();
  const live = useCustomerScope();
  const vaultId = live?.vaultId ?? null;
  const accountId = getAccountIdSync();
  const installId = getInstallIdSync();
  const groupState = useCustomerGroups(vaultId);
  const caps = useActiveVaultWriteCaps(vaultId);
  const scopeKey = JSON.stringify([id, vaultId, accountId, installId, live?.epoch]);
  // Everything this page shows is read before it is drawn. What follows only checks it.
  const [first] = useState(() => {
    const customer = id && vaultId ? readCustomerForEdit(vaultId, id) : null;
    return {
      scopeKey,
      customer,
      fields: customer ? fieldsOf(customer.name, customer.phone) : null,
    };
  });
  const known = first.scopeKey === scopeKey ? first.customer : null;
  const personGroupIds = groupState.groupsByPerson[id] ?? [];
  const groupName = groupState.loaded
    ? groupState.groups
        .filter((g) => personGroupIds.includes(g.id))
        .map((g) => g.name)
        .join(" · ")
    : (known?.groups ?? "");
  const [loaded, setLoaded] = useState(first.customer !== null);
  // A null getPerson (stale id, archived remotely via mesh) used to fall
  // through to a blank editable form that saved into nothing. Mirrors
  // entry/[id]/edit.tsx's `found`.
  const [found, setFound] = useState(first.customer !== null);
  // Distinguishes "this person isn't there" from "the read failed". Telling a
  // shopkeeper their contact was not found because a storage read blipped is a
  // false data-loss signal — the worst lie a ledger can tell. app/person/[id].tsx
  // already splits these two; this screen now matches it.
  const [loadFailed, setLoadFailed] = useState(false);
  const [firstName, setFirstName] = useState(first.fields?.firstName ?? "");
  const [lastName, setLastName] = useState(first.fields?.lastName ?? "");
  const [phone, setPhone] = useState(first.fields?.phone ?? "");
  const [note, setNote] = useState(first.customer?.note ?? "");
  const originalNote = useRef<string | null>(first.customer?.note ?? null);
  // Defaults to the user's preferred country for somebody without a number.
  const [countryCode, setCountryCode] = useState(
    () => first.fields?.countryCode ?? getCurrentDefaultCountryCode(),
  );
  // What is stored, to know whether anything was changed here.
  const [stored, setStored] = useState(first.fields);
  const seenName = useRef(first.customer?.name ?? "");
  const seenPhone = useRef(first.customer?.phone ?? null);
  const [conflicts, setConflicts] = useState<CustomerConflict[]>([]);
  const [storedNote, setStoredNote] = useState(first.customer?.note ?? "");
  const [storedNumber, setStoredNumber] = useState(first.customer?.number ?? null);
  // The whole customer, for the question and for what taking them off the list means.
  const [customer, setCustomer] = useState<PersonWithBalance | null>(
    first.customer?.person ?? null,
  );
  const [twin, setTwin] = useState<Twin | null>(() =>
    first.customer && vaultId
      ? findTwin(vaultId, id, first.customer.name, first.customer.phone)
      : null,
  );
  const [relationshipId, setRelationshipId] = useState(first.customer?.relationshipId ?? null);
  const [storedKeep, setStoredKeep] = useState(
    () => !!vaultId && readKeepSettledCustomers(vaultId).has(id),
  );
  const [keepSettled, setKeepSettled] = useState(storedKeep);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const firstCurrency = first.customer?.defaultCurrency ?? null;
  const [defaultCurrency, setDefaultCurrency] = useState<string | null>(firstCurrency);
  const defaultCurrencyRef = useRef<string | null>(firstCurrency);
  const originalDefaultCurrency = useRef<string | null>(firstCurrency);
  const [enabledCurrencies, setEnabledCurrencies] = useState<readonly string[]>(
    first.customer?.currencies ?? [],
  );
  const enabledCurrenciesRef = useRef<readonly string[]>(enabledCurrencies);
  const [kaataDefault, setKaataDefault] = useState(first.customer?.kaataDefault ?? "");
  const [currencyPickerVisible, setCurrencyPickerVisible] = useState(false);
  const currencyPickerAttempt = useRef<EditAttempt | null>(null);
  // Inline errors — modal screen, toasts can't render above it (Toast.tsx).
  const [nameError, setNameError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const firstNameRef = useRef<TextInputInstance>(null);
  const lastNameRef = useRef<TextInputInstance>(null);
  const phoneRef = useRef<TextInputInstance>(null);
  // Synchronous re-entry guard — `busy` state can't stop a same-frame
  // double-tap (setState is async); see entry/new.tsx.
  const savingRef = useRef(false);
  const country = getCountry(countryCode);
  // The question keeps its words while it closes.
  const [prompt, setPrompt] = useState<RemovalPrompt | null>(null);
  const question = reviewQuestion(prompt);
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const removingRef = useRef(false);
  const primary = usePrimary();
  const mounted = useRef(true);
  const focused = useRef(false);
  const focusGeneration = useRef(0);
  const [, setFocusVersion] = useState(0);
  const loadedScope = useRef<string | null>(first.customer ? first.scopeKey : null);
  const checkedScope = useRef<string | null>(null);
  const scope = { id, vaultId, accountId, installId };
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const capsRef = useRef(caps);
  capsRef.current = caps;
  const hasScope = (attempt: EditAttempt) =>
    mounted.current &&
    belongsToOpenKaata(live) &&
    scopeRef.current.id === attempt.id &&
    getActiveVaultIdSyncMaybe() === attempt.vaultId &&
    getAccountIdSync() === attempt.accountId &&
    getInstallIdSync() === attempt.installId;
  const isCurrent = (attempt: EditAttempt) =>
    hasScope(attempt) && focused.current && attempt.focus === focusGeneration.current;
  const canEdit = (attempt: EditAttempt) =>
    isCurrent(attempt) &&
    !!attempt.vaultId &&
    capsRef.current.resolved &&
    capsRef.current.canEditPerson;
  // An editor changes names and phones. The numbers belong to the settings of the kaata.
  const canNumber = caps.resolved && caps.canEditPerson && caps.canChangeSettings;
  const number = useCustomerNumber({
    vaultId,
    personId: id,
    stored: storedNumber,
    enabled: !!id && (canNumber || !!storedNumber),
  });
  const canManageGroups = (attempt: EditAttempt) =>
    isCurrent(attempt) &&
    !!attempt.vaultId &&
    capsRef.current.resolved &&
    capsRef.current.canManageGroups;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      const attempt: EditAttempt = {
        id,
        vaultId,
        accountId,
        installId,
        focus: ++focusGeneration.current,
      };
      setFocusVersion(attempt.focus);
      const alreadyLoaded = loadedScope.current === scopeKey;
      currencyPickerAttempt.current = null;
      setCurrencyPickerVisible(false);
      setPickerVisible(false);
      if (!alreadyLoaded) {
        setConflicts([]);
        setAsking(false);
        setPrompt(null);
        setLoaded(false);
        setFound(false);
        setLoadFailed(false);
        setBusy(false);
        setSaveError(null);
        setNameError(null);
        setPhoneError(null);
      }
      void (async () => {
        try {
          if (!attempt.id || !attempt.vaultId) {
            if (isCurrent(attempt)) setLoaded(true);
            return;
          }
          const [p, rawDefault, enabled, bookDefault, customerNote] = await Promise.all([
            getPerson(attempt.id, undefined, { allCurrencies: true }),
            alreadyLoaded ? null : getPersonDefaultCurrency(attempt.vaultId, attempt.id),
            getEnabledCurrencies(attempt.vaultId),
            getDefaultEntryCurrency(attempt.vaultId),
            alreadyLoaded ? null : getPersonNote(attempt.vaultId, attempt.id),
          ]);
          if (!isCurrent(attempt)) return;
          enabledCurrenciesRef.current = enabled;
          setEnabledCurrencies((old) => keepSame(old, enabled));
          setKaataDefault(bookDefault);
          // Taken off the list on another phone while this page was opening.
          if (alreadyLoaded && !p && checkedScope.current !== scopeKey) setFound(false);
          checkedScope.current = scopeKey;
          setCustomer((old) => keepSame(old, p));
          if (alreadyLoaded) return;
          if (p) {
            const fields = fieldsOf(p.name, p.phone);
            setFirstName(fields.firstName);
            setLastName(fields.lastName);
            setPhone(fields.phone);
            setCountryCode(fields.countryCode);
            seenName.current = p.name;
            seenPhone.current = p.phone;
            setStored(fields);
            originalNote.current = customerNote;
            setNote(customerNote ?? "");
            setStoredNote(customerNote ?? "");
            setStoredNumber(p.customer_number ?? null);
            number.reset();
            setTwin(findTwin(attempt.vaultId, attempt.id, p.name, p.phone));
            setRelationshipId(
              readCustomerForEdit(attempt.vaultId, attempt.id)?.relationshipId ?? null,
            );
            const keep = readKeepSettledCustomers(attempt.vaultId).has(attempt.id);
            setStoredKeep(keep);
            setKeepSettled(keep);
            originalDefaultCurrency.current = rawDefault;
            defaultCurrencyRef.current = rawDefault;
            setDefaultCurrency(rawDefault);
            setFound(true);
            loadedScope.current = scopeKey;
          }
          setLoaded(true);
        } catch (err) {
          if (!isCurrent(attempt)) return;
          console.warn("[person/edit] load failed", err);
          if (alreadyLoaded) setSaveError(t("home.loadFailed"));
          else {
            setLoadFailed(true);
            setLoaded(true);
          }
        }
      })();
      return () => {
        focused.current = false;
        focusGeneration.current++;
        currencyPickerAttempt.current = null;
        if (mounted.current) {
          setCurrencyPickerVisible(false);
          setPickerVisible(false);
          setAsking(false);
        }
      };
      // Live refs validate retained handlers; a new scope must load its own draft.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id, vaultId, accountId, installId, scopeKey]),
  );

  const renderAttempt: EditAttempt = { ...scope, focus: focusGeneration.current };
  const currentDraft = !!live && loadedScope.current === scopeKey;
  const editable = currentDraft && canEdit(renderAttempt) && !busy;
  const currencySelectable =
    enabledCurrencies.length > 1 ||
    (defaultCurrency !== null && defaultCurrency !== kaataDefault) ||
    (enabledCurrencies.length === 1 && enabledCurrencies[0] !== kaataDefault);
  const unavailableDefault =
    defaultCurrency !== null && !enabledCurrencies.includes(defaultCurrency);
  const inheritedLabel = t("personEdit.currency.inherit", {
    currency: getCurrencyLabel(kaataDefault),
  });
  const pickerAttempt = currencyPickerAttempt.current;
  const currencyOptions = [
    { key: INHERIT_CURRENCY, label: inheritedLabel },
    ...enabledCurrencies.map((code) => ({
      key: code,
      label: getCurrencyName(code),
      hint: metalHint(code, getLocale()) ?? ltrIsolate(getCurrencyLabel(code)),
      metal: code,
    })),
  ];

  const fullName = [firstName, lastName].filter(Boolean).join(" ");
  const shared = customer ? isSharedCustomer(customer) : !!known?.shared;
  const hidden = useSyncExternalStore(
    subscribeHiddenSharedCustomers,
    () => shared && !!vaultId && !!relationshipId && readHiddenSharedCustomers(vaultId).has(relationshipId),
  );
  const fieldsChanged =
    !!stored &&
    (firstName !== stored.firstName ||
      lastName !== stored.lastName ||
      phone !== stored.phone ||
      (countryCode !== stored.countryCode && !!phone.trim()) ||
      note !== storedNote ||
      defaultCurrency !== originalDefaultCurrency.current);
  const numberChanged = canNumber && number.changed;
  const changed = fieldsChanged || numberChanged || keepSettled !== storedKeep;

  // Off the list, or out of it for a shared customer. Undo is in the message.
  async function takeOff(asked: boolean) {
    const attempt = renderAttempt;
    if (!canEdit(attempt) || savingRef.current || removingRef.current) return;
    removingRef.current = true;
    setSaveError(null);
    try {
      if (!live || (asked && !prompt)) return;
      setRemoving(true);
      const result = await removeReviewed([{ id: attempt.id, name: seenName.current }], live, {
        prompt: asked ? prompt : null,
        expectPrivate: !shared,
        current: () => canEdit(attempt),
      });
      if (!isCurrent(attempt)) return;
      if (result.prompt) {
        Keyboard.dismiss();
        setPrompt(result.prompt);
        setAsking(true);
      } else if (result.gone.length) {
        setAsking(false);
        // Home shows the list without them, and the message over it. Back to the
        // Home that is open: a new one on top of it would leave both reading the
        // whole list after every change.
        homePicture.forget();
        router.dismissTo("/");
      } else {
        setAsking(false);
        setSaveError(result.problem ?? editText("failed"));
      }
    } catch (err) {
      console.warn("[person/edit] removing failed", err);
      if (isCurrent(attempt)) setSaveError(editText("failed"));
    } finally {
      removingRef.current = false;
      if (mounted.current) setRemoving(false);
    }
  }

  async function showAgain() {
    const attempt = renderAttempt;
    if (!canEdit(attempt) || savingRef.current || removingRef.current) return;
    removingRef.current = true;
    setRemoving(true);
    setSaveError(null);
    const shown = await showInList(attempt.vaultId!, attempt.id);
    removingRef.current = false;
    if (mounted.current) setRemoving(false);
    if (!shown && isCurrent(attempt)) setSaveError(editText("failed"));
  }

  async function onSave() {
    const attempt = renderAttempt;
    if (savingRef.current || removingRef.current || !currentDraft || !canEdit(attempt)) return;
    if (!changed) return;
    const fn = firstName.trim();
    if (!fn) {
      setNameError(t("onboarding.nameRequired"));
      return;
    }
    savingRef.current = true;
    currencyPickerAttempt.current = null;
    setCurrencyPickerVisible(false);
    setPickerVisible(false);
    setBusy(true);
    setSaveError(null);
    try {
      const session = await captureCurrentSession();
      if (!canEdit(attempt) || session.accountId !== attempt.accountId) return;
      const chosenDefault = defaultCurrencyRef.current;
      const originalDefault = originalDefaultCurrency.current;
      const chosenNote = normalizeCustomerNote(note);
      if (!live || !stored || !relationshipId) return setSaveError(t("entry.saveFailed"));
      if (numberChanged && !(await number.check())) return;
      if (!canEdit(attempt)) return;
      if (keepSettled !== storedKeep) {
        const kept = await setKeepSettledCustomer(
          attempt.vaultId!,
          attempt.id,
          keepSettled,
          session,
        );
        if (!isCurrent(attempt)) return;
        if (!kept.ok) {
          setSaveError(kept.reason === "forbidden" ? t("entry.roleDenied") : t("entry.saveFailed"));
          return;
        }
        setStoredKeep(keepSettled);
      }
      if (numberChanged) {
        await setCustomerNumber(attempt.vaultId!, relationshipId, number.value ?? null);
        if (!isCurrent(attempt)) return;
        setStoredNumber(number.value ?? null);
        number.reset();
      }
      if (fieldsChanged) {
        const result = await updatePerson(attempt.id, {
          scope: live,
          relationshipId,
          session,
          shouldContinue: () => canEdit(attempt),
          ...(firstName !== stored.firstName || lastName !== stored.lastName
            ? {
                name: {
                  seen: seenName.current,
                  value: [fn, lastName.trim()].filter(Boolean).join(" "),
                },
              }
            : {}),
          ...(phone !== stored.phone || (countryCode !== stored.countryCode && !!phone.trim())
            ? { phone: { seen: seenPhone.current, value: phone.trim() || null, countryCode } }
            : {}),
          ...(chosenDefault !== originalDefault
            ? { defaultCurrency: { seen: originalDefault, value: chosenDefault } }
            : {}),
          ...(chosenNote !== originalNote.current
            ? { note: { seen: originalNote.current, value: chosenNote } }
            : {}),
        });
        if (!isCurrent(attempt)) return;
        if (!result.ok) {
          if (result.reason === "conflict") setConflicts(result.conflicts);
          else if (result.reason === "phone_invalid") setPhoneError(t("personAdd.phone.invalid"));
          else if (result.reason === "phone_is_self") setPhoneError(t("personAdd.phone.isSelf"));
          else if (result.reason === "phone_conflict")
            setPhoneError(t("personAdd.phone.conflict", { name: result.existing.name }));
          else if (result.reason !== "scope_changed")
            setSaveError(
              t(result.reason === "not_allowed" ? "entry.roleDenied" : "entry.saveFailed"),
            );
          return;
        }
      }
      toast.push(t("settings.saved"), "success");
      router.back();
    } catch (err) {
      if (!isCurrent(attempt) || err instanceof SessionChangedError) return;
      // Without this catch a thrown updatePerson (role demotion landing
      // via mesh, signing unavailable, storage error) was a completely
      // silent failure — spinner stopped, nothing saved, no feedback.
      if (err instanceof RoleGateRejectionError) {
        setSaveError(t("entry.roleDenied"));
      } else if (err instanceof EventSigningUnavailableError) {
        setSaveError(t("entry.signingUnavailable"));
      } else if (err instanceof CustomerNoteChangedError) {
        setSaveError(t("customerNote.changed"));
      } else {
        setSaveError(t("entry.saveFailed"));
      }
    } finally {
      savingRef.current = false;
      if (hasScope(attempt)) setBusy(false);
    }
  }

  const conflict = conflicts[0];
  function resolveConflict(mine: boolean) {
    if (!stored || !conflict || !canEdit(renderAttempt)) return;
    const value = conflict.current;
    if (conflict.field === "name") {
      const { firstName, lastName } = fieldsOf(value ?? "", null);
      seenName.current = value ?? "";
      setStored({ ...stored, firstName, lastName });
      if (!mine) {
        setFirstName(firstName);
        setLastName(lastName);
      }
    } else if (conflict.field === "phone") {
      const { phone, countryCode } = fieldsOf("", value);
      seenPhone.current = value;
      setStored({ ...stored, phone, countryCode });
      if (!mine) {
        setPhone(phone);
        setCountryCode(countryCode);
      }
    } else if (conflict.field === "note") {
      originalNote.current = value;
      setStoredNote(value ?? "");
      if (!mine) setNote(value ?? "");
    } else {
      originalDefaultCurrency.current = value;
      if (!mine) {
        defaultCurrencyRef.current = value;
        setDefaultCurrency(value);
      }
    }
    setConflicts(conflicts.slice(1));
  }
  if (!live || !loaded || (found && !currentDraft)) {
    return (
      <ScreenLoading
        title={editText("editCustomer")}
        onBack={() => router.back()}
        isRTL={isRTL}
        edges={MODAL_EDGES}
      />
    );
  }

  if (!found) {
    // Same two-way split app/person/[id].tsx makes: a transient read failure
    // says "couldn't load", only a genuinely absent row says "not found".
    return (
      <ScreenLoading
        title={editText("editCustomer")}
        onBack={() => router.back()}
        isRTL={isRTL}
        message={loadFailed ? t("home.loadFailed") : t("personAdd.personNotFound")}
        edges={MODAL_EDGES}
      />
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScreenHeader
        title={editText("editCustomer")}
        onBack={() => {
          if (isCurrent(renderAttempt) && !savingRef.current && !removingRef.current) router.back();
        }}
        isRTL={isRTL}
        backLabel={editText("close")}
      />
      <KeyboardAvoidingView
        style={styles.keyboardBody}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <View style={styles.field}>
            <Text style={[styles.label, textDir(isRTL)]}>
              {t("personEdit.name.label")} <Text style={styles.required}>*</Text>
            </Text>
            <View style={[styles.nameRow, rowDir(isRTL)]}>
              <TextInput
                ref={firstNameRef}
                style={[
                  styles.nameInput,
                  textDir(isRTL),
                  nameError ? styles.inputError : null,
                  !editable && styles.inputDisabled,
                ]}
                value={firstName}
                editable={editable}
                accessibilityState={{ disabled: !editable }}
                onChangeText={(v) => {
                  if (!canEdit(renderAttempt) || savingRef.current) return;
                  setNameError(null);
                  setFirstName(v);
                }}
                placeholder={t("personAdd.firstName.placeholder")}
                placeholderTextColor={colors.textMuted}
                accessibilityLabel={t("personEdit.firstName.label")}
                autoCapitalize="words"
                autoCorrect={false}
                maxLength={40}
                returnKeyType="next"
                onSubmitEditing={() => lastNameRef.current?.focus()}
                submitBehavior="submit"
              />
              <TextInput
                ref={lastNameRef}
                style={[styles.nameInput, textDir(isRTL), !editable && styles.inputDisabled]}
                value={lastName}
                editable={editable}
                accessibilityState={{ disabled: !editable }}
                onChangeText={(v) => {
                  if (canEdit(renderAttempt) && !savingRef.current) setLastName(v);
                }}
                placeholder={t("personAdd.lastName.placeholder")}
                placeholderTextColor={colors.textMuted}
                accessibilityLabel={t("personEdit.lastName.label")}
                autoCapitalize="words"
                autoCorrect={false}
                maxLength={40}
                returnKeyType="next"
                onSubmitEditing={() => phoneRef.current?.focus()}
                submitBehavior="submit"
              />
            </View>
            {nameError ? (
              <Text style={[styles.fieldError, textDir(isRTL)]} accessibilityLiveRegion="polite">
                {nameError}
              </Text>
            ) : null}
          </View>
          <View style={styles.field}>
            <Text style={[styles.label, textDir(isRTL)]}>{t("personEdit.phone.label")}</Text>
            {/* Phone row stays physical-LTR; numbers are LTR-natural via
              Unicode bidi. See the matching comment in person/new.tsx. */}
            <View style={styles.phoneRow}>
              <Pressable
                disabled={!editable}
                accessibilityRole="button"
                accessibilityState={{ disabled: !editable }}
                onPress={() => {
                  if (canEdit(renderAttempt) && !savingRef.current) setPickerVisible(true);
                }}
                style={({ pressed }) => [
                  styles.countryBtn,
                  pressed && editable && { backgroundColor: colors.bgMuted },
                  !editable && styles.countryDisabled,
                ]}
              >
                <Text style={styles.countryFlag}>{country.flag}</Text>
                <Text style={styles.countryDial}>{ltrIsolate(country.dialCode)}</Text>
                <Ionicons name="chevron-down" size={icon.trailing} color={colors.textMuted} />
              </Pressable>
              <TextInput
                ref={phoneRef}
                style={[
                  styles.phoneInput,
                  phoneError ? styles.inputError : null,
                  !editable && styles.inputDisabled,
                ]}
                value={phone}
                editable={editable}
                accessibilityState={{ disabled: !editable }}
                onChangeText={(v) => {
                  if (!canEdit(renderAttempt) || savingRef.current) return;
                  setPhoneError(null);
                  setPhone(toAsciiDigits(v));
                }}
                placeholder={
                  country.code === "AF" ? "70 123 4567" : t("personAdd.phone.placeholderGeneric")
                }
                placeholderTextColor={colors.textMuted}
                accessibilityLabel={t("personEdit.phone.label")}
                keyboardType="phone-pad"
                returnKeyType="done"
                onSubmitEditing={onSave}
              />
            </View>
            {phoneError ? (
              <Text style={[styles.fieldError, textDir(isRTL)]} accessibilityLiveRegion="polite">
                {phoneError}
              </Text>
            ) : null}
          </View>
          {number.active ? (
            <View style={styles.field}>
              <CustomerNumberField
                number={number}
                editable={editable}
                readOnly={!canNumber}
                onSubmit={() => {
                  if (!number.holders.length) void onSave();
                }}
              />
            </View>
          ) : null}
          <View style={styles.field}>
            <Text style={[styles.label, textDir(isRTL)]}>{t("customerNote.label")}</Text>
            <TextInput
              testID="person-note-input"
              value={note}
              editable={editable}
              accessibilityState={{ disabled: !editable }}
              onChangeText={(value) => {
                if (canEdit(renderAttempt) && !savingRef.current)
                  setNote(Array.from(value).slice(0, CUSTOMER_NOTE_MAX_LENGTH).join(""));
              }}
              style={[
                styles.input,
                styles.noteInput,
                textDir(isRTL),
                !editable && styles.inputDisabled,
              ]}
              accessibilityLabel={t("customerNote.label")}
              placeholder={t("customerNote.placeholder")}
              placeholderTextColor={colors.textMuted}
              multiline
              maxLength={CUSTOMER_NOTE_MAX_LENGTH * 2}
              scrollEnabled
              textAlignVertical="top"
            />
            <Text style={[styles.noteHint, textDir(isRTL)]}>{t("customerNote.visibility")}</Text>
          </View>
          {currencySelectable ? (
            <NavRow
              icon="cash-outline"
              label={t("personEdit.currency.label")}
              hint={
                unavailableDefault
                  ? t("personEdit.currency.unavailable", {
                      currency: getCurrencyLabel(defaultCurrency!),
                    })
                  : undefined
              }
              trailing={
                defaultCurrency === null
                  ? t("personEdit.currency.inherited")
                  : getCurrencyLabel(defaultCurrency)
              }
              accessibilityLabel={`${t("personEdit.currency.label")}, ${defaultCurrency === null ? inheritedLabel : getCurrencyLabel(defaultCurrency)}`}
              accessibilityHint={
                unavailableDefault
                  ? t("personEdit.currency.unavailable", {
                      currency: getCurrencyLabel(defaultCurrency!),
                    })
                  : t("personEdit.currency.hint")
              }
              isRTL={isRTL}
              disabled={!editable}
              onPress={() => {
                if (!canEdit(renderAttempt) || savingRef.current || !currencySelectable) return;
                Keyboard.dismiss();
                currencyPickerAttempt.current = { ...renderAttempt };
                setCurrencyPickerVisible(true);
              }}
            />
          ) : null}
          {caps.resolved && caps.canManageGroups && vaultId ? (
            <NavRow
              icon="pricetags-outline"
              label={t("groups.personAction")}
              trailing={groupName || t("groups.none")}
              isRTL={isRTL}
              disabled={!currentDraft || !canManageGroups(renderAttempt) || busy}
              onPress={() => {
                if (
                  currentDraft &&
                  canManageGroups(renderAttempt) &&
                  !savingRef.current &&
                  !removingRef.current
                )
                  router.push({ pathname: "/person/[id]/group", params: { id, vaultId } });
              }}
            />
          ) : null}
          {twin ? (
            <View style={[styles.box, rowDir(isRTL)]}>
              <View style={styles.boxIcon}>
                <Ionicons
                  name="people-outline"
                  size={icon.trailing}
                  color={colors.textSubtle}
                  accessible={false}
                />
              </View>
              <Text style={[styles.boxText, textDir(isRTL)]}>
                {editText("twice", { name: fullName })}
              </Text>
              <Pressable
                testID="edit-customer-twin"
                accessibilityRole="button"
                accessibilityLabel={editText("openPerson", { name: twin.name })}
                disabled={busy || removing}
                onPress={() => {
                  if (!isCurrent(renderAttempt) || savingRef.current || removingRef.current) return;
                  Keyboard.dismiss();
                  const other = homePicture.read()?.people.find((one) => one.id === twin.id);
                  if (other) rememberPerson(other);
                  router.push({ pathname: "/person/[id]", params: { id: twin.id } });
                }}
                style={({ pressed }) => [styles.boxButton, pressed && styles.boxButtonPressed]}
              >
                <Text style={styles.boxButtonText}>
                  {editText("openPerson", { name: twin.name })}
                </Text>
              </Pressable>
            </View>
          ) : null}
          {hidden ? null : (
            <View style={[styles.keepRow, rowDir(isRTL)]}>
              <Text style={[styles.keepText, textDir(isRTL)]}>{editText("keepSettled")}</Text>
              <Switch
                testID="edit-customer-keep"
                accessibilityLabel={editText("keepSettled")}
                value={keepSettled}
                disabled={!editable || removing}
                onValueChange={(value) => {
                  if (!canEdit(renderAttempt) || savingRef.current || removingRef.current) return;
                  setKeepSettled(value);
                  setSaveError(null);
                }}
                trackColor={{ false: colors.borderDefault, true: primary.color }}
              />
            </View>
          )}
          {shared ? (
            <View style={[styles.box, styles.sharedBox, rowDir(isRTL)]}>
              <View style={styles.boxIcon}>
                <Ionicons
                  name="people-outline"
                  size={icon.trailing}
                  color={colors.textSubtle}
                  accessible={false}
                />
              </View>
              <Text style={[styles.boxText, textDir(isRTL)]}>
                {editText("whyShared", { name: fullName })}
              </Text>
            </View>
          ) : null}
          <RecordActions
            testID="edit-customer-actions"
            place="form"
            end={
              hidden
                ? {
                    label: editText("showAgain"),
                    icon: "eye-outline",
                    onPress: () => void showAgain(),
                    busy: removing,
                    disabled: !editable,
                  }
                : {
                    label: editText(shared ? "hide" : "removeFromList"),
                    icon: shared ? "eye-off-outline" : "archive-outline",
                    onPress: () => void takeOff(false),
                    busy: removing,
                    disabled: !editable,
                  }
            }
          />
        </ScrollView>
        <EntrySaveBar
          action={{
            label:
              numberChanged && number.holders.length > 0
                ? numberText("saveSame")
                : editText("save"),
            onPress: onSave,
            loading: busy,
            disabled: !editable || !changed || removing,
          }}
        >
          {saveError ? (
            <Text style={[styles.saveError, textDir(isRTL)]} accessibilityLiveRegion="polite">
              {saveError}
            </Text>
          ) : null}
        </EntrySaveBar>
      </KeyboardAvoidingView>

      <ConfirmDialog
        guarded
        visible={asking && belongsToOpenKaata(prompt?.review.scope)}
        scrollable
        confirmDisabled={removing || !!prompt?.review.missing.length}
        {...question}
        onConfirm={() => void takeOff(true)}
        onCancel={() => {
          if (!removingRef.current) setAsking(false);
        }}
      />
      {conflict && editable ? (
        <ConfirmDialog
          visible
          guarded
          scrollable
          stacked
          title={editText("editConflict", {
            field:
              conflict.field === "phone"
                ? t("personAdd.phone.placeholderGeneric")
                : conflict.field === "name"
                  ? t("personEdit.name.label")
                  : conflict.field === "note"
                    ? editText("note")
                    : t("personEdit.currency.label"),
          })}
          description={[
            editText("latestValue", { value: conflict.current ?? "—" }),
            editText("myValue", { value: conflict.proposed ?? "—" }),
          ].join("\n")}
          confirmLabel={editText("useLatest")}
          cancelLabel={editText("useMine")}
          onDismiss={() => resolveConflict(false)}
          onConfirm={() => resolveConflict(false)}
          onCancel={() => resolveConflict(true)}
        />
      ) : null}

      <CountryPickerSheet
        visible={pickerVisible && editable}
        selectedCode={countryCode}
        onSelect={(c) => {
          if (pickerVisible && canEdit(renderAttempt) && !savingRef.current) setCountryCode(c);
        }}
        onDismiss={() => {
          if (isCurrent(renderAttempt)) setPickerVisible(false);
        }}
      />
      <OptionSheet
        visible={currencyPickerVisible && editable && currencySelectable}
        title={t("personEdit.currency.label")}
        options={currencyOptions}
        selected={defaultCurrency ?? INHERIT_CURRENCY}
        isRTL={isRTL}
        onSelect={(code) => {
          if (
            !pickerAttempt ||
            currencyPickerAttempt.current !== pickerAttempt ||
            !canEdit(pickerAttempt) ||
            savingRef.current ||
            (code !== INHERIT_CURRENCY && !enabledCurrenciesRef.current.includes(code))
          )
            return;
          currencyPickerAttempt.current = null;
          const next = code === INHERIT_CURRENCY ? null : code;
          defaultCurrencyRef.current = next;
          setDefaultCurrency(next);
          setCurrencyPickerVisible(false);
          setSaveError(null);
        }}
        onDismiss={() => {
          if (
            !pickerAttempt ||
            currencyPickerAttempt.current !== pickerAttempt ||
            !isCurrent(pickerAttempt)
          )
            return;
          currencyPickerAttempt.current = null;
          setCurrencyPickerVisible(false);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgDefault },
  keyboardBody: { flex: 1 },
  body: { padding: 16, paddingTop: 24 },
  field: { marginBottom: 20 },
  noteInput: { minHeight: 104, paddingVertical: 12 },
  noteHint: { marginTop: 6, fontSize: 12, color: colors.textSubtle, fontFamily: fonts.sansRegular },
  label: {
    fontSize: 13,
    fontFamily: fonts.sansMedium,
    color: colors.textDefault,
    marginBottom: 8,
  },
  required: { color: colors.danger },
  input: {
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
  // First + last name, side by side (matches the phone Contacts app).
  nameRow: { flexDirection: "row", gap: 10 },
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
  countryDial: {
    fontSize: 14,
    fontFamily: fonts.monoMedium,
    color: colors.textEmphasis,
  },
  phoneInput: {
    flex: 1,
    writingDirection: "ltr",
    textAlign: "left",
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
  inputDisabled: {
    backgroundColor: colors.bgMuted,
    borderColor: colors.borderSubtle,
    color: colors.textMuted,
  },
  countryDisabled: {
    backgroundColor: colors.bgMuted,
    borderColor: colors.borderSubtle,
    opacity: SETTINGS_DISABLED_OPACITY,
  },
  // Mirrors FormField's error treatment — see entry/new.tsx.
  inputError: {
    borderColor: colors.danger,
    backgroundColor: "rgba(220, 38, 38, 0.04)",
  },
  fieldError: {
    fontSize: 12,
    fontFamily: fonts.sansMedium,
    color: colors.danger,
    marginTop: 6,
  },
  box: {
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.sm,
    marginTop: space.md,
    paddingHorizontal: 12,
    paddingVertical: 4,
    minHeight: TOUCH_MIN + 8,
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
  sharedBox: {
    flexWrap: "nowrap",
    alignItems: "flex-start",
    marginBottom: 12,
    paddingVertical: 12,
  },
  boxIcon: { minHeight: 20, justifyContent: "center" },
  boxText: { ...typography.bodySm, flex: 1, minWidth: 140, color: colors.textDefault },
  boxButton: {
    minHeight: TOUCH_MIN,
    justifyContent: "center",
    paddingHorizontal: space.xs,
    borderRadius: radius.sm,
  },
  boxButtonPressed: { opacity: 0.6 },
  boxButtonText: { ...typography.labelBold, color: colors.textEmphasis },
  keepRow: {
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    minHeight: 52,
    marginVertical: space.sm,
  },
  keepText: { ...typography.label, flex: 1, color: colors.textEmphasis },
  saveError: { ...typography.hint, color: colors.danger },
});
