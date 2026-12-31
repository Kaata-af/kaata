// Vault settings — "Manage this Kaata". Phase 7 design language shared across
// ProfileSettingsSheet + the other vault/* surfaces. Settings are split into
// three: Account (ProfileSettingsSheet) + USER preferences (/preferences:
// language, default country, app health) + Kaata (THIS screen: name, currency
// (per-kaata), members, danger zone). Language/country/diagnostics are NOT here.
// Owner-only writes; editors/viewers see read-only surface with
// inline "View only" hints rather than hidden controls.
//
// Permission gates: every action consults useVaultPermission(). Non-owners
// see the surfaces but the actionable rows are disabled with an inline
// "View only" hint instead of being hidden, because hiding actions would
// mislead a member into thinking the vault has no owner-level affordances
// at all.
//
// Currency defaults and enabled choices use signed vault_setting_set events
// for both local and server-backed books. Existing tally currencies stay
// immutable; the enabled list only controls future choices.

import { KAATA_DEFAULT_ROUTE_ID } from "../../lib/credit-policy";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadingIndicator } from "../../components/LoadingIndicator";
import { ExportSheet } from "../../components/ExportSheet";
import { BillMessageEditor } from "../../components/BillMessageEditor";
import { CustomerBillLanguages } from "../../components/CustomerBillLanguages";
import { OptionSheet } from "../../components/OptionSheet";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FormField } from "../../components/FormField";
import { RialSettings } from "../../components/RialSettings";
import { EnabledCurrenciesSheet } from "../../components/EnabledCurrenciesSheet";
import { ScreenLoading } from "../../components/ScreenLoading";
import {
  EmptyHint,
  NavRow,
  ScreenHeader,
  SectionGap,
  SectionHeader,
} from "../../components/SettingsScreen";
import { queuePendingToast, useToast } from "../../components/Toast";
import {
  archiveVaultRouted,
  changeVaultCurrencySettings,
  CurrencySettingsChangedError,
  changeVaultName,
  unarchiveVault,
} from "../../lib/vault-router";
import { colors } from "../../lib/colors";
import {
  clearActiveVaultId,
  getActiveVaultId,
  getActiveVaultIdSyncMaybe,
  getAccountIdSync,
  getDb,
  setActiveVaultId,
} from "../../lib/db-tx";
import {
  CURRENCIES,
  currencyNeedsPrecisionHint,
  getCurrencyName,
  getCurrencyLabel,
  getDefaultEntryCurrency,
  getEnabledCurrencies,
} from "../../lib/currency";
import { captureCurrentSession, type SessionSnapshot } from "../../lib/auth";
import {
  changeBillLanguage,
  changeBillLinksEnabled,
  changeBillMessage,
  changeCustomerBillLanguage,
  getBillLinksEnabled,
  getBillPreferences,
  type BillPreferences,
  type BillCustomer,
  type CustomerBillLanguage,
} from "../../lib/bill-link-settings";
import type { BillLanguage } from "../../lib/bill-template";
import { numberText } from "../../lib/customer-number-copy";
import { nextCustomerNumber, setAutoCustomerNumbers } from "../../lib/customer-numbers";
import {
  countArchivedPeople,
  getAppMeta,
  listActiveVaults,
  listRestorableVaults,
  setAppMeta,
} from "../../lib/db";
import {
  exportVaultReport,
  savedMessage,
  type ExportDestination,
  type ExportFormat,
  type ExportOptions,
} from "../../lib/export";
import { bidiIsolate, rowDir, textDir, useIsRTL } from "../../lib/direction";
import { exportFailureMessage } from "../../lib/export-feedback";
import { fonts } from "../../lib/fonts";
import { useRates } from "../../lib/exchange-rates-store";
import { getLocale, t, type LocaleCode } from "../../lib/i18n";
import { ratesCopy, sourceName } from "../../lib/rates-copy";
import { customerScope } from "../../lib/home-scope";
import { readRemovedList } from "../../lib/removed-people";
import { warmMembers } from "../../lib/members-store";
import { icon } from "../../lib/tokens";
import { useLeaveKaata } from "../../lib/use-leave-kaata";
import { readVaultAction, readVaultRole, useVaultPermission, useVaultRole } from "../../lib/use-vault-role";
import { SOLO_STORE_MODE } from "../../constants/env";
import type { VaultRole } from "../../lib/events";
import { SETTINGS_DISABLED_OPACITY } from "../../lib/design-tokens";

type VaultRow = {
  id: string;
  name: string;
  currency: string;
  archived_at: number | null;
};

type CurrencyChoicesDraft = {
  id: number;
  vaultId: string;
  selected: string[];
  defaultCurrency: string;
  baselineDefaultCurrency: string;
  enabledValue: string | null;
  error: string | null;
  conflicted: boolean;
};

/** Vault-summary glyph well. Named so its radius is size/2 rather than a
 *  literal 22 that can drift from the diameter (lib/tokens rule 3). */
const AVATAR_SIZE = 44;
const CATALOG_CURRENCY_CODES = new Set(CURRENCIES.map((item) => item.code));

export default function VaultSettingsScreen() {
  const router = useRouter();
  const isRTL = useIsRTL();
  const locale = getLocale();
  const toast = useToast();
  // D-ARCHIVED-VAULT-FILTER: optional `?id=<vaultId>` route param so the
  // archived-restore affordance can target a specific (non-active) vault.
  // Default falls back to getActiveVaultId() — pre-existing behavior.
  const params = useLocalSearchParams<{ id?: string }>();

  const [loaded, setLoaded] = useState(false);
  const [vault, setVault] = useState<VaultRow | null>(null);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [memberCount, setMemberCount] = useState<number>(0);
  // Removed-people count. Only loaded (and the row only rendered) when this
  // screen is showing the ACTIVE vault — the removed-people screen operates
  // on the active vault, and settings can target a non-active one (?id=).
  const [removedPeopleCount, setRemovedPeopleCount] = useState<number>(0);

  // Owner-editable fields. The name saves via an EXPLICIT button (it used to
  // auto-commit on blur, which had no visible affordance and silently lost the
  // edit when Android's hardware back skipped the blur — Matee: "saving the
  // kaata name doesn't have a button"). Currency choices have their own
  // explicit Save inside the selection sheet.
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  // True while the field holds an uncommitted edit. A ref, not derived state,
  // because the focus-effect reload below needs to consult it from inside an
  // async closure that captured stale state. Without this guard, popping back
  // from Members/Invite re-runs the reload and setName(row.name) CLOBBERS the
  // draft — a loss the old blur-commit design masked (tapping the nav row blurred
  // the field, committing the draft before navigation) and explicit save exposes.
  const nameDirtyRef = useRef(false);
  const [currency, setCurrency] = useState<string>("AFN");
  const [rialChanged, setRialChanged] = useState<boolean | null>(null);
  const [enabledCurrencies, setEnabledCurrencies] = useState<string[]>(["AFN"]);
  const [currencyChoicesDraft, setCurrencyChoicesDraft] = useState<CurrencyChoicesDraft | null>(
    null,
  );
  const historicalCurrencyKey = JSON.stringify(
    [
      ...new Set(
        [
          ...enabledCurrencies,
          currency,
          vault?.currency,
          ...(currencyChoicesDraft?.selected ?? []),
          currencyChoicesDraft?.defaultCurrency,
        ].filter((code): code is string => !!code && !CATALOG_CURRENCY_CODES.has(code)),
      ),
    ].sort(),
  );
  const currencyOptions = useMemo(
    () => [
      ...CURRENCIES.map((item) => ({
        code: item.code,
        label: getCurrencyName(item.code),
        symbol: item.symbol,
      })),
      ...(JSON.parse(historicalCurrencyKey) as string[]).map((code) => ({
        code,
        label: getCurrencyName(code),
        symbol: code,
      })),
    ],
    [locale, historicalCurrencyKey],
  );
  const currencyChoicesRef = useRef<CurrencyChoicesDraft | null>(null);
  const currencyChoicesSequence = useRef(0);
  const currencyChoicesOpening = useRef(false);
  const currencySavingRef = useRef(false);
  const currencyOperation = useRef(0);
  const currencyScopeVersion = useRef(0);
  const currencyFocused = useRef(false);
  const currencyLoadedVault = useRef<string | null>(null);
  const currencySession = useRef<SessionSnapshot | null>(null);
  const [savingName, setSavingName] = useState(false);
  const [savingCurrency, setSavingCurrency] = useState(false);
  const [billPreferences, setBillPreferences] = useState<BillPreferences | null>(null);
  const [billEditor, setBillEditor] = useState<"language" | "customers" | "message" | null>(null);
  const [savingLanguage, setSavingLanguage] = useState(false);
  const languageSaving = useRef(false);
  const billLanguageOptions = [
    { key: "auto", label: t("settings.messageLang.option.auto") },
    { key: "ask", label: t("settings.messageLang.option.ask") },
    { key: "fa", label: t("settings.language.option.fa") },
    { key: "ps", label: t("settings.language.option.ps") },
    { key: "en", label: t("settings.language.option.en") },
  ] as const;
  const language = billPreferences?.language ?? "auto";
  const languageLabel =
    billLanguageOptions.find((option) => option.key === language)?.label ??
    billLanguageOptions[0].label;
  const [billLinksEnabled, setBillLinksEnabled] = useState(true);
  const billLinksValue = useRef(true);
  const [savingBillLinks, setSavingBillLinks] = useState(false);
  const billLinksSaving = useRef(false);
  const billLinksOperation = useRef(0);
  // null: not the open kaata, or not for this person. Then there is no switch.
  const [autoNumbers, setAutoNumbers] = useState<boolean | null>(null);
  const [savingAutoNumbers, setSavingAutoNumbers] = useState(false);
  const autoNumbersSaving = useRef(false);

  const [archiveConfirm, setArchiveConfirm] = useState(false);
  const [busy, setBusy] = useState<"archive" | "leave" | "transfer" | "export" | null>(null);
  const [exportSheetVisible, setExportSheetVisible] = useState(false);

  const vaultId = vault?.id ?? "";
  const { loaded: rates } = useRates();
  const role: VaultRole = useVaultRole(vaultId, accountId);
  const canRename = useVaultPermission(vaultId, accountId, "vault.rename");
  const canEditCurrencies = useRef(canRename);
  canEditCurrencies.current = canRename;
  useEffect(() => {
    if (!canRename) setBillEditor(null);
    if (!canRename && currencyChoicesRef.current) {
      currencyChoicesRef.current = null;
      setCurrencyChoicesDraft(null);
    }
  }, [canRename]);
  const canArchive = useVaultPermission(vaultId, accountId, "vault.archive");
  // Roles v2 review fix: consult the matrix, not a 'viewer' literal — a
  // clerk must not see the Activity row either (clerk: false in PERMISSIONS).
  const canViewAudit = useVaultPermission(vaultId, accountId, "vault.view_audit_log");
  const showAutoNumbers = autoNumbers !== null && canRename && vault?.archived_at == null;
  const billLinksDisabled =
    !canRename ||
    vault?.archived_at != null ||
    !billPreferences ||
    savingBillLinks ||
    savingLanguage ||
    busy !== null;

  // Read-only, so no permission gate: any member may export what they can
  // already see on screen. The ref is the real re-entry guard — BottomSheet
  // defers actions 220ms and keeps its rows tappable through the exit
  // animation, so a double-tap schedules TWO deferred calls whose closures
  // both captured busy === null; only a call-time ref read stops the second.
  const exportingRef = useRef(false);
  async function onExport(
    format: ExportFormat,
    destination: ExportDestination,
    options: ExportOptions,
  ) {
    if (!vault || exportingRef.current || busy !== null) return;
    exportingRef.current = true;
    setBusy("export");
    try {
      // Normalized shape, not the raw row: a blank currency column is an
      // anticipated state (the load path does the same || "AFN") and would
      // render a financial document with unlabeled figures.
      const outcome = await exportVaultReport(
        { id: vault.id, name: vault.name, currency: vault.currency || "AFN" },
        format,
        destination,
        options,
      );
      // Non-null only on a completed save — a share needs no confirmation
      // (the OS sheet is its own feedback) and a cancelled picker is silent.
      const msg = savedMessage(t, bidiIsolate, outcome);
      if (msg) toast.push(msg, "success");
    } catch (e) {
      console.warn("[vault/settings] export failed", e);
      toast.push(exportFailureMessage(e, t("vaultSettings.toast.exportFailed")), "error");
    } finally {
      exportingRef.current = false;
      setBusy(null);
    }
  }

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      currencyFocused.current = true;
      currencyLoadedVault.current = null;
      currencyChoicesRef.current = null;
      currencyChoicesSequence.current++;
      currencyChoicesOpening.current = false;
      setCurrencyChoicesDraft(null);
      const scopeVersion = ++currencyScopeVersion.current;
      currencyOperation.current++;
      currencySavingRef.current = false;
      setSavingCurrency(false);
      setBillPreferences(null);
      setBillEditor(null);
      languageSaving.current = false;
      setSavingLanguage(false);
      billLinksOperation.current++;
      billLinksSaving.current = false;
      setSavingBillLinks(false);
      autoNumbersSaving.current = false;
      setSavingAutoNumbers(false);
      void (async () => {
        try {
          const session = await captureCurrentSession();
          // Prefer the explicit route param (archived-restore case) and
          // fall back to the active vault. The param is a single string from
          // expo-router's typed params (could be string | string[]); narrow
          // it conservatively.
          const paramId = typeof params.id === "string" ? params.id : undefined;
          const targetVaultId = paramId ?? (await getActiveVaultId());
          if (!targetVaultId) {
            toast.push(t("vaultSettings.toast.noActive"), "error");
            router.back();
            return;
          }
          const db = await getDb();
          const row = await db.getFirstAsync<VaultRow>(
            `SELECT id, name, currency, archived_at FROM vaults WHERE id = ? LIMIT 1`,
            targetVaultId,
          );
          if (!row) {
            toast.push(t("vaultSettings.toast.notFound"), "error");
            router.back();
            return;
          }
          const [defaultCode, enabled, rialVersion, accId, includeBillLinks, preferences, automatic] =
            await Promise.all([
              getDefaultEntryCurrency(targetVaultId, row.currency || "AFN"),
              getEnabledCurrencies(targetVaultId),
              getAppMeta("rial_version:" + targetVaultId),
              getAppMeta("account_id"),
              getBillLinksEnabled(targetVaultId),
              getBillPreferences(targetVaultId),
              // Customers are numbered in the open kaata only, and never for a limited helper.
              targetVaultId === getActiveVaultIdSyncMaybe()
                ? nextCustomerNumber(targetVaultId).then(
                    (next) => next !== undefined,
                    () => null,
                  )
                : null,
            ]);
          const rialOwner = session.jwt &&
            await readVaultRole(targetVaultId, accId) === "owner";
          // The switch must not show for a moment to somebody who may not use it.
          const mayNumber =
            automatic !== null && (await readVaultAction(targetVaultId, accId, "vault.rename"));
          if (
            cancelled ||
            scopeVersion !== currencyScopeVersion.current ||
            // After a sign-out the phone still knows whose books these are.
            (session.accountId !== null && accId !== session.accountId)
          )
            return;
          currencySession.current = session;
          currencyLoadedVault.current = targetVaultId;
          // Members opens with its people already there.
          const roster = targetVaultId === getActiveVaultIdSyncMaybe()
            ? warmMembers(targetVaultId) : undefined;
          setVault(row);
          // Keep an in-progress draft across a child-screen round trip
          // (Members, Invite): only sync the field to the row while clean.
          // A remote rename still lands the moment the draft is saved or
          // abandoned — vault.name (the summary row) updates regardless.
          if (!nameDirtyRef.current) setName(row.name);
          setCurrency(defaultCode);
          setEnabledCurrencies(enabled);
          setRialChanged(rialOwner ? !!rialVersion : null);
          setBillPreferences(preferences);
          billLinksValue.current = includeBillLinks;
          setBillLinksEnabled(includeBillLinks);
          setAutoNumbers(mayNumber ? automatic : null);
          setAccountId(accId);

          const count = await db.getFirstAsync<{ n: number }>(
            `SELECT COUNT(*) AS n FROM vault_members_mirror
            WHERE vault_id = ? AND revoked_at IS NULL`,
            targetVaultId,
          );
          // Same floor logic as useMembersCount in use-vault-summary.ts —
          // an empty mirror in Phase 2 / local-only mode means "no rows yet"
          // but the user IS a member of their own vault. Without this floor,
          // settings shows "0 people" while the picker shows "1 member" and
          // the two surfaces disagree.
          const raw = count?.n ?? 0;
          if (cancelled || scopeVersion !== currencyScopeVersion.current) return;
          setMemberCount(Math.max(1, raw));
          void roster?.then((listed) => {
            if (listed != null && !cancelled && scopeVersion === currencyScopeVersion.current)
              setMemberCount(listed);
          });

          // Removed-people row: active vault only (see state comment).
          const activeId = getActiveVaultIdSyncMaybe();
          const removed = activeId === targetVaultId ? await countArchivedPeople(targetVaultId) : 0;
          setRemovedPeopleCount(removed);
          // The page behind the row opens complete.
          if (removed) void readRemovedList(customerScope(targetVaultId)).catch(() => {});
        } catch (err) {
          if (cancelled || scopeVersion !== currencyScopeVersion.current) return;
          console.warn("[vault/settings] load failed", err);
          toast.push(t("vaultSettings.toast.loadFailed"), "error");
          // Leave like the noActive/notFound branches above do — loaded=true
          // with vault=null strands the user on a header-less spinner.
          router.back();
        } finally {
          if (!cancelled && scopeVersion === currencyScopeVersion.current) setLoaded(true);
        }
      })();
      return () => {
        cancelled = true;
        currencyFocused.current = false;
        currencyLoadedVault.current = null;
        currencyChoicesRef.current = null;
        currencyChoicesSequence.current++;
        currencyScopeVersion.current++;
      };
      // Re-runs on focus (not mount-only): popping back from members/
      // invite/pair must re-read role, member count and vault row, or a
      // transfer completed on the members screen leaves this screen
      // showing stale owner-only rows.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [params.id]),
  );

  async function commitName() {
    const trimmed = name.trim();
    if (!vault) return;
    if (!canRename) return;
    if (!trimmed) {
      setNameError(t("vaultSettings.name.required"));
      return;
    }
    if (trimmed === vault.name) return;
    setNameError(null);
    setSavingName(true);
    try {
      // changeVaultName branches: local-CA emits vault_setting_set (the
      // applier mirrors to vaults.name); server-anchored does PATCH and we
      // mirror locally below since PATCH doesn't trip our projection.
      const result = await changeVaultName(vault.id, trimmed);
      if (result.kind === "server") {
        const db = await getDb();
        await db.runAsync(
          `UPDATE vaults SET name = ?, updated_at = ? WHERE id = ?`,
          trimmed,
          Date.now(),
          vault.id,
        );
      }
      setVault({ ...vault, name: trimmed });
      // Normalize the field to what was actually saved (trim) and mark clean —
      // the Save button disappears on this render, which doubles as the
      // completion cue next to the toast.
      setName(trimmed);
      nameDirtyRef.current = false;
      toast.push(t("vaultSettings.toast.saved"), "success");
    } catch (err) {
      console.warn("[vault/settings] patch name failed", err);
      toast.push(t("vaultSettings.toast.saveFailed"), "error");
      // Failure KEEPS the draft (and the Save button) so the user can retry.
      // The old blur-commit design reverted to the committed name here, which
      // was the right call when saving was an invisible side effect — a
      // reverted field was the only signal — but with an explicit button,
      // throwing away what the user typed on a network hiccup is hostile.
    } finally {
      setSavingName(false);
    }
  }

  // A retained sheet callback must never write into another Kaata or session.
  const billVersion = currencyScopeVersion.current;
  function billScope() {
    const session = currencySession.current;
    const shouldContinue = () =>
      currencyFocused.current &&
      currencyScopeVersion.current === billVersion &&
      currencyLoadedVault.current === vaultId &&
      canEditCurrencies.current;
    if (!session || !shouldContinue() || billLinksDisabled || billLinksSaving.current) return null;
    return { session, shouldContinue };
  }

  async function chooseBillLanguage(value: BillLanguage) {
    const scope = billScope();
    if (!scope || languageSaving.current) return;
    setBillEditor(null);
    languageSaving.current = true;
    setSavingLanguage(true);
    try {
      // Even the displayed language can be an inherited device preference.
      await changeBillLanguage(vaultId, value, scope);
      if (!scope.shouldContinue()) return;
      setBillPreferences((pref) => pref && { ...pref, language: value });
      toast.push(t("settings.messageLang.changed"), "success");
    } catch {
      if (scope.shouldContinue()) toast.push(t("vaultSettings.billLinks.saveFailed"), "error");
    } finally {
      if (billVersion === currencyScopeVersion.current) {
        languageSaving.current = false;
        setSavingLanguage(false);
      }
    }
  }

  async function saveCustomerLanguage(customer: BillCustomer, next: CustomerBillLanguage) {
    const scope = billScope();
    if (!scope || languageSaving.current) throw new Error("Bill settings unavailable");
    await changeCustomerBillLanguage(vaultId, customer.id, next, {
      ...scope,
      previous: customer.language,
    });
    if (!scope.shouldContinue()) throw new Error("Bill settings changed scope");
  }

  async function saveBillMessage(lang: LocaleCode, value: string, previous: string) {
    const scope = billScope();
    if (!scope || languageSaving.current) throw new Error("Bill settings unavailable");
    try {
      await changeBillMessage(vaultId, lang, value, { ...scope, previous });
    } catch (error) {
      if (error instanceof Error && error.message === "bill_message_changed") {
        const latest = await getBillPreferences(vaultId);
        if (scope.shouldContinue()) setBillPreferences(latest);
      }
      throw error;
    }
    if (!scope.shouldContinue()) throw new Error("Bill settings changed scope");
    setBillPreferences(
      (pref) => pref && { ...pref, messages: { ...pref.messages, [lang]: value || undefined } },
    );
  }

  async function commitBillLinks(next: boolean) {
    const targetVaultId = vault?.id;
    const session = currencySession.current;
    if (
      billLinksDisabled ||
      !targetVaultId ||
      !session ||
      !currencyFocused.current ||
      currencyLoadedVault.current !== targetVaultId ||
      !canEditCurrencies.current ||
      billLinksSaving.current ||
      busy !== null ||
      languageSaving.current ||
      next === billLinksValue.current
    )
      return;
    const scopeVersion = currencyScopeVersion.current;
    const operation = ++billLinksOperation.current;
    const sameScope = () =>
      currencyFocused.current &&
      scopeVersion === currencyScopeVersion.current &&
      currencyLoadedVault.current === targetVaultId;
    const previous = billLinksValue.current;
    billLinksSaving.current = true;
    billLinksValue.current = next;
    setBillLinksEnabled(next);
    setSavingBillLinks(true);
    try {
      await changeBillLinksEnabled(targetVaultId, next, {
        session,
        shouldContinue: () => sameScope() && canEditCurrencies.current,
      });
      if (sameScope()) toast.push(t("vaultSettings.billLinks.saved"), "success");
    } catch (error) {
      if (sameScope()) {
        billLinksValue.current = previous;
        setBillLinksEnabled(previous);
        toast.push(t("vaultSettings.billLinks.saveFailed"), "error");
      }
    } finally {
      if (operation === billLinksOperation.current) {
        billLinksSaving.current = false;
        if (sameScope()) setSavingBillLinks(false);
      }
    }
  }

  async function commitAutoNumbers(next: boolean) {
    const targetVaultId = vault?.id;
    if (
      !targetVaultId ||
      !showAutoNumbers ||
      busy !== null ||
      autoNumbersSaving.current ||
      next === autoNumbers ||
      !currencyFocused.current ||
      currencyLoadedVault.current !== targetVaultId ||
      !canEditCurrencies.current
    )
      return;
    const scopeVersion = currencyScopeVersion.current;
    const sameScope = () =>
      currencyFocused.current &&
      scopeVersion === currencyScopeVersion.current &&
      currencyLoadedVault.current === targetVaultId;
    autoNumbersSaving.current = true;
    setAutoNumbers(next);
    setSavingAutoNumbers(true);
    try {
      await setAutoCustomerNumbers(targetVaultId, next);
      if (sameScope()) toast.push(numberText(next ? "autoOn" : "autoOff"), "success");
    } catch (err) {
      console.warn("[vault/settings] customer numbers failed", err);
      if (sameScope()) {
        setAutoNumbers(!next);
        toast.push(numberText("autoFailed"), "error");
      }
    } finally {
      if (sameScope()) {
        autoNumbersSaving.current = false;
        setSavingAutoNumbers(false);
      }
    }
  }

  async function readCurrencyChoices(targetVaultId: string) {
    const { applyEventMutex } =
      require("../../lib/projection") as typeof import("../../lib/projection");
    return applyEventMutex.runExclusive(async () => {
      const db = await getDb();
      const [selected, defaultCurrency, raw] = await Promise.all([
        getEnabledCurrencies(targetVaultId),
        getDefaultEntryCurrency(targetVaultId),
        db.getFirstAsync<{ value: string }>(
          "SELECT value FROM vault_settings WHERE vault_id=? AND key='enabled_currencies'",
          targetVaultId,
        ),
      ]);
      return {
        selected: [...new Set([...selected, defaultCurrency])],
        defaultCurrency,
        enabledValue: raw?.value ?? null,
      };
    });
  }

  function updateCurrencyChoices(next: CurrencyChoicesDraft | null) {
    currencyChoicesRef.current = next;
    setCurrencyChoicesDraft(next);
  }

  async function openCurrencyChoices() {
    if (
      !currencyFocused.current ||
      !vault ||
      currencyLoadedVault.current !== vault.id ||
      !canEditCurrencies.current ||
      currencySavingRef.current ||
      busy !== null ||
      currencyChoicesOpening.current
    )
      return;
    Keyboard.dismiss();
    const targetVaultId = vault.id;
    const scopeVersion = currencyScopeVersion.current;
    const request = ++currencyChoicesSequence.current;
    currencyChoicesOpening.current = true;
    try {
      const latest = await readCurrencyChoices(targetVaultId);
      if (
        !currencyFocused.current ||
        scopeVersion !== currencyScopeVersion.current ||
        currencyLoadedVault.current !== targetVaultId ||
        request !== currencyChoicesSequence.current ||
        !canEditCurrencies.current
      )
        return;
      setEnabledCurrencies(latest.selected);
      setCurrency(latest.defaultCurrency);
      updateCurrencyChoices({
        ...latest,
        baselineDefaultCurrency: latest.defaultCurrency,
        id: request,
        vaultId: targetVaultId,
        error: null,
        conflicted: false,
      });
    } catch {
      if (currencyFocused.current && scopeVersion === currencyScopeVersion.current)
        toast.push(t("vaultSettings.toast.currencyFailed"), "error");
    } finally {
      if (request === currencyChoicesSequence.current) currencyChoicesOpening.current = false;
    }
  }

  function dismissCurrencyChoices(id: number) {
    if (
      currencySavingRef.current ||
      currencyChoicesRef.current?.id !== id ||
      !currencyFocused.current
    )
      return;
    updateCurrencyChoices(null);
  }

  function toggleCurrencyChoice(id: number, code: string) {
    const draft = currencyChoicesRef.current;
    if (
      !draft ||
      draft.id !== id ||
      !currencyFocused.current ||
      !canEditCurrencies.current ||
      currencySavingRef.current ||
      draft.conflicted ||
      code === draft.defaultCurrency
    )
      return;
    updateCurrencyChoices({
      ...draft,
      error: null,
      selected: draft.selected.includes(code)
        ? draft.selected.filter((item) => item !== code)
        : [...draft.selected, code],
    });
  }

  function setDefaultCurrencyChoice(id: number, code: string) {
    const draft = currencyChoicesRef.current;
    if (
      !draft ||
      draft.id !== id ||
      !currencyFocused.current ||
      currencyLoadedVault.current !== draft.vaultId ||
      !canEditCurrencies.current ||
      currencySavingRef.current ||
      draft.conflicted ||
      !draft.selected.includes(code) ||
      draft.defaultCurrency === code
    )
      return;
    updateCurrencyChoices({ ...draft, defaultCurrency: code, error: null });
  }

  async function saveCurrencyChoices(id: number) {
    const draft = currencyChoicesRef.current;
    if (
      !draft ||
      draft.id !== id ||
      !currencyFocused.current ||
      currencyLoadedVault.current !== draft.vaultId ||
      !canEditCurrencies.current ||
      currencySavingRef.current ||
      busy !== null ||
      draft.conflicted
    )
      return;
    const scopeVersion = currencyScopeVersion.current;
    const session = currencySession.current;
    if (!session) return;
    const operation = ++currencyOperation.current;
    currencySavingRef.current = true;
    setSavingCurrency(true);
    const scopeCurrent = () =>
      currencyFocused.current &&
      scopeVersion === currencyScopeVersion.current &&
      currencyLoadedVault.current === draft.vaultId &&
      canEditCurrencies.current;
    const current = () => scopeCurrent() && currencyChoicesRef.current?.id === id;
    try {
      await changeVaultCurrencySettings(
        draft.vaultId,
        { defaultCurrency: draft.defaultCurrency, enabledCurrencies: draft.selected },
        {
          session,
          shouldContinue: current,
          previous: {
            enabledValue: draft.enabledValue,
            defaultCurrency: draft.baselineDefaultCurrency,
          },
        },
      );
      if (!current()) return;
      updateCurrencyChoices(null);
      const latest = await readCurrencyChoices(draft.vaultId);
      if (scopeCurrent()) {
        setEnabledCurrencies(latest.selected);
        setCurrency(latest.defaultCurrency);
        toast.push(t("vaultSettings.toast.currencyUpdated"), "success");
      }
    } catch (err) {
      if (current()) {
        const conflicted = err instanceof CurrencySettingsChangedError;
        updateCurrencyChoices({
          ...draft,
          conflicted,
          error: t(
            conflicted ? "vaultSettings.currencies.changed" : "vaultSettings.toast.currencyFailed",
          ),
        });
        if (conflicted) {
          try {
            const latest = await readCurrencyChoices(draft.vaultId);
            if (scopeCurrent()) {
              setEnabledCurrencies(latest.selected);
              setCurrency(latest.defaultCurrency);
            }
          } catch {}
        }
      }
    } finally {
      if (operation === currencyOperation.current) {
        currencySavingRef.current = false;
        if (currencyFocused.current && scopeVersion === currencyScopeVersion.current)
          setSavingCurrency(false);
      }
    }
  }

  async function onArchive() {
    if (!vault || !canArchive) return;
    setArchiveConfirm(false);
    setBusy("archive");
    try {
      await archiveVaultRouted(vault.id);

      // Promptly + durably push the just-authored archive event (a
      // vault_setting_set) so the server learns the vault is archived even if the
      // user closes the app right after — otherwise it resurrects as a live kaata
      // on reinstall+restore. FIRE-AND-FORGET (void, not awaited) so a slow link
      // never holds the user on this screen; the per-write kick + background flush
      // are the backstops. Offline / transient just falls back to those.
      void (async () => {
        try {
          const { syncOnce } = await import("../../lib/sync");
          await syncOnce({ vaultId: vault.id });
        } catch (err) {
          if (__DEV__) console.warn("[vault/settings] archive flush failed", err);
        }
      })();

      // D-POST-ARCHIVE-SWITCH: the applier has updated vaults.archived_at
      // synchronously via archiveVaultRouted. Decide what the active
      // vault should be now and where to route:
      //   1. If the just-archived vault was NOT the active one, just
      //      toast + return home — the user's active context is intact.
      //   2. If it WAS the active vault, pick the most-recently-updated
      //      remaining non-archived vault and switch to it.
      //   3. If no non-archived vaults remain, clear the active pointer
      //      and route to /vault/new with an explanatory toast.
      const activeId = getActiveVaultIdSyncMaybe();
      if (activeId !== vault.id) {
        queuePendingToast(t("vaultSettings.archive.success"), "success");
        router.replace("/");
        return;
      }

      const [next] = await listActiveVaults("recent");
      if (next) {
        await setActiveVaultId(next.id);
        queuePendingToast(
          t("vaultSettings.archive.successSwitched", {
            old: vault.name,
            name: next.name,
          }),
          "success",
        );
        router.replace("/");
        return;
      }

      // No surviving active vault. Clear the active pointer atomically
      // (DELETE FROM app_meta + cache null) so subsequent reads correctly
      // return null. UX-fix #1: if archived vaults exist, route to
      // /vault/archived first (restoring is faster than re-creating, and
      // the user just intentionally archived this vault). Only land on
      // /vault/new when the archived list is empty too.
      await clearActiveVaultId();
      if ((await listRestorableVaults()).length > 0) {
        queuePendingToast(t("vaultSettings.archive.successNeedRestore"), "success");
        router.replace("/vault/archived");
        return;
      }
      queuePendingToast(t("vaultSettings.archive.successNeedNew"), "success");
      // No kaatas left → home's "no kaatas yet" screen (deliberate create/join,
      // no silent auto-create). (Matee.)
      router.replace("/");
    } catch (err) {
      console.warn("[vault/settings] archive failed", err);
      // Localized copy only — err.message is HTTP/internal jargon.
      toast.push(t("vaultSettings.toast.archiveFailed"), "error");
    } finally {
      setBusy(null);
    }
  }

  async function onUnarchive() {
    if (!vault || !canArchive) return;
    setBusy("archive");
    try {
      await unarchiveVault(vault.id);
      setVault({ ...vault, archived_at: null });
      toast.push(t("vaultSettings.toast.unarchived"), "success");
    } catch (err) {
      console.warn("[vault/settings] unarchive failed", err);
      toast.push(t("vaultSettings.toast.unarchiveFailed"), "error");
    } finally {
      setBusy(null);
    }
  }

  function onTransfer() {
    if (!vault || role !== "owner") return;
    router.push({
      pathname: "/vault/transfer",
    });
  }

  const leaving = useLeaveKaata({
    vaultId: vault?.id ?? null,
    accountId,
    role,
    onBusy: (on) => setBusy(on ? "leave" : null),
    onDelete: () => void onArchive(),
    onTransfer,
  });

  if (!loaded || !vault) {
    // Same title / onBack / edges as the loaded branch below. The old bare
    // spinner had no header (no escape while a slow load hung) AND no `edges`,
    // so the whole screen jumped by the top inset the instant it resolved.
    return (
      <ScreenLoading
        title={t("vaultSettings.title")}
        onBack={() => router.back()}
        isRTL={isRTL}
        edges={["top", "bottom"]}
      />
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={["top", "bottom"]}>
      <ScreenHeader
        title={t("vaultSettings.title")}
        onBack={() => router.back()}
        isRTL={isRTL}
        backLabel={t("common.back")}
      />

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.scrollContent}
        >
          {/* Identity-style vault summary row — mirrors ProfileSettingsSheet's
              identity row (avatar + name + email) but uses a folder glyph +
              role instead of an avatar. Flat layout, no bordered card. */}
          <View style={[styles.summaryRow, rowDir(isRTL)]}>
            <View style={[styles.summaryAvatar, isRTL ? { marginLeft: 14 } : { marginRight: 14 }]}>
              <Ionicons name="folder-outline" size={icon.row} color={colors.textEmphasis} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.summaryName, textDir(isRTL)]} numberOfLines={1}>
                {vault.name}
              </Text>
              <Text style={[styles.summaryRole, textDir(isRTL)]} numberOfLines={1}>
                {humanizeRole(role)}
              </Text>
            </View>
          </View>

          <SectionGap />

          {/* ============ DETAILS ============ */}
          <SectionHeader label={t("vaultSettings.section.details")} isRTL={isRTL} />
          <View style={styles.formInset}>
            <FormField
              label={t("vaultSettings.name.label")}
              required
              value={name}
              editable={canRename && !savingName}
              onChangeText={(s) => {
                setName(s);
                nameDirtyRef.current = s.trim() !== vault.name;
                if (nameError) setNameError(null);
              }}
              returnKeyType="done"
              onSubmitEditing={commitName}
              error={nameError}
            />
            {/* Save appears the moment the draft differs from the committed
                name and disappears when the save lands — that vanishing is
                the completion cue, alongside the toast. Rendered (not just
                disabled) conditionally: a permanent Save on a screen that is
                usually read-only would imply unsaved state where none exists.
                Stays mounted while savingName so the spinner has a home. */}
            {canRename && (name.trim() !== vault.name || savingName) ? (
              <Button
                label={t("vaultSettings.name.save")}
                onPress={commitName}
                loading={savingName}
              />
            ) : null}
            {!canRename ? (
              <Text style={[styles.fieldHint, textDir(isRTL)]}>{t("vaultSettings.viewOnly")}</Text>
            ) : null}
          </View>
          {/* One controlled draft saves enabled choices and their default together. */}
          <NavRow
            icon="cash-outline"
            label={t("vaultSettings.currencies.label")}
            hint={t("vaultSettings.currencies.defaultSummary", {
              currency: bidiIsolate(getCurrencyLabel(currency)),
            })}
            trailing={t("vaultSettings.currencies.selectedCount", {
              count: enabledCurrencies.length,
            })}
            accessibilityLabel={[
              t("vaultSettings.currencies.label"),
              t("vaultSettings.currencies.defaultSummary", {
                currency: bidiIsolate(getCurrencyLabel(currency)),
              }),
              ...enabledCurrencies.map((code) => bidiIsolate(getCurrencyLabel(code))),
            ].join(", ")}
            onPress={() => void openCurrencyChoices()}
            disabled={!canRename || savingCurrency || busy !== null}
            isRTL={isRTL}
            isLast={!rates && !showAutoNumbers}
          />
          {role === "owner" && vault.archived_at == null && currencySession.current?.jwt &&
            rialChanged !== null && (rialChanged || enabledCurrencies.includes("IRR")) && (
              <RialSettings key={vaultId + ":" + accountId} vault={vaultId} session={currencySession.current}
                changed={rialChanged} enabled={enabledCurrencies} refresh={async () => {
                  const latest = await readCurrencyChoices(vaultId);
                  if (currencyLoadedVault.current !== vaultId || !currencyFocused.current) return;
                  setCurrency(latest.defaultCurrency);
                  setEnabledCurrencies(latest.selected);
                  setRialChanged(true);
                }} />
            )}
          {/* Prices come through the server, so a phone without an account has none. */}
          {rates ? (
            <NavRow
              icon="swap-horizontal-outline"
              label={ratesCopy[getLocale()].settings}
              trailing={
                sourceName(ratesCopy[getLocale()], rates.settings.source) ||
                ratesCopy[getLocale()].off
              }
              onPress={() => router.push("/vault/rates")}
              disabled={busy !== null}
              isRTL={isRTL}
              isLast={!showAutoNumbers}
            />
          ) : null}
          {showAutoNumbers ? (
            <View style={[styles.billSetting, styles.lastSetting, rowDir(isRTL)]}>
              <Ionicons name="keypad-outline" size={icon.row} color={colors.textSubtle} />
              <View style={styles.billSettingText}>
                <Text style={[styles.billSettingLabel, textDir(isRTL)]}>
                  {numberText("autoLabel")}
                </Text>
                <Text style={[styles.billSettingHint, textDir(isRTL)]}>
                  {numberText("autoHint")}
                </Text>
              </View>
              <Switch
                testID="vault-auto-customer-numbers"
                value={autoNumbers === true}
                onValueChange={(next) => void commitAutoNumbers(next)}
                disabled={savingAutoNumbers || busy !== null}
                accessibilityRole="switch"
                accessibilityLabel={numberText("autoLabel")}
                accessibilityHint={numberText("autoHint")}
                accessibilityState={{
                  checked: autoNumbers === true,
                  disabled: savingAutoNumbers || busy !== null,
                  busy: savingAutoNumbers,
                }}
                hitSlop={8}
              />
            </View>
          ) : null}
          {currencyNeedsPrecisionHint(currency) ? (
            <View style={styles.formInset}>
              <Text style={[styles.fieldHint, textDir(isRTL)]}>{t("currency.precisionHint")}</Text>
            </View>
          ) : null}
          <SectionGap />
          <SectionHeader label={t("vaultSettings.section.bills")} isRTL={isRTL} />
          <View style={[styles.billSetting, rowDir(isRTL)]}>
            <Ionicons
              name="receipt-outline"
              size={icon.row}
              color={billLinksDisabled ? colors.textMuted : colors.textSubtle}
            />
            <View style={styles.billSettingText}>
              <Text
                style={[
                  styles.billSettingLabel,
                  textDir(isRTL),
                  billLinksDisabled && styles.disabledText,
                ]}
              >
                {t("vaultSettings.billLinks.label")}
              </Text>
              <Text
                style={[
                  styles.billSettingHint,
                  textDir(isRTL),
                  billLinksDisabled && styles.disabledText,
                ]}
              >
                {t("vaultSettings.billLinks.hint")}
              </Text>
            </View>
            <Switch
              testID="vault-bill-links"
              value={billLinksEnabled}
              onValueChange={(next) => void commitBillLinks(next)}
              disabled={billLinksDisabled}
              style={billLinksDisabled ? styles.disabledControl : undefined}
              accessibilityRole="switch"
              accessibilityLabel={t("vaultSettings.billLinks.label")}
              accessibilityHint={t("vaultSettings.billLinks.hint")}
              accessibilityState={{
                checked: billLinksEnabled,
                disabled: billLinksDisabled,
                busy: savingBillLinks,
              }}
              hitSlop={8}
            />
          </View>

          <NavRow
            icon="language-outline"
            label={t("settings.messageLang.label")}
            hint={t("settings.messageLang.hint")}
            hintLines={2}
            trailing={languageLabel}
            onPress={() => setBillEditor("language")}
            disabled={billLinksDisabled}
            isRTL={isRTL}
          />
          <NavRow
            icon="people-outline"
            label={t("vaultSettings.billCustomers.label")}
            hint={t("vaultSettings.billCustomers.hint")}
            hintLines={2}
            onPress={() => setBillEditor("customers")}
            disabled={billLinksDisabled}
            isRTL={isRTL}
          />
          <NavRow
            icon="chatbubble-ellipses-outline"
            label={t("vaultSettings.billMessage.label")}
            hint={t("vaultSettings.billMessage.hint")}
            hintLines={2}
            onPress={() => setBillEditor("message")}
            disabled={billLinksDisabled}
            isRTL={isRTL}
            isLast
          />

          <SectionGap />

          {/* ============ MEMBERS ============
              Shown in solo mode too: sharing the ledger (adding a family member
              or a second phone) is a solo-store feature, and the lone owner
              needs to find where to add people. (Matee: "where did the members
              settings go? where I added members".) */}
          <SectionHeader label={t("vaultSettings.section.members")} isRTL={isRTL} />
          <NavRow
            icon="people-outline"
            label={t("vaultSettings.row.members")}
            hint={
              memberCount === 1
                ? t("vaultSettings.row.members.hint.one")
                : t("vaultSettings.row.members.hint.many", {
                    count: memberCount,
                  })
            }
            onPress={() => router.push("/vault/members")}
            isRTL={isRTL}
            isLast={!(role === "owner" || role === "manager")}
          />
          {/* The kaata-wide default credit limit covers every customer without
              their own, so re-adding a customer cannot escape a limit. */}
          {role === "owner" || role === "manager" ? (
            <NavRow
              icon="speedometer-outline"
              label={t("credit.defaultRow")}
              hint={t("credit.defaultRowHint")}
              onPress={() =>
                router.push({
                  pathname: "/person/[id]/credit-limit",
                  params: { id: KAATA_DEFAULT_ROUTE_ID },
                })
              }
              isRTL={isRTL}
              isLast
            />
          ) : null}
          <SectionGap />

          {/* ============ ACTIVITY ============ */}
          <SectionHeader label={t("vaultSettings.section.activity")} isRTL={isRTL} />
          {canViewAudit ? (
            <NavRow
              icon="time-outline"
              label={t("vaultSettings.row.audit")}
              hint={
                role === "owner"
                  ? t("vaultSettings.row.audit.hint.owner")
                  : t("vaultSettings.row.audit.hint.editor")
              }
              onPress={() => router.push("/vault/audit-log")}
              isRTL={isRTL}
              isLast
            />
          ) : (
            <EmptyHint label={t("vaultSettings.row.audit.viewerEmpty")} isRTL={isRTL} />
          )}

          <SectionGap />

          {/* ============ EXPORT ============ */}
          <SectionHeader label={t("vaultSettings.section.export")} isRTL={isRTL} />
          <NavRow
            icon="download-outline"
            label={t("vaultSettings.row.export")}
            hint={t("vaultSettings.row.export.hint")}
            onPress={() => setExportSheetVisible(true)}
            isRTL={isRTL}
            disabled={busy !== null}
            trailing={busy === "export" ? <LoadingIndicator size="small" /> : undefined}
            isLast
          />

          <SectionGap />

          {/* ============ PEOPLE (removed) ============
              Rendered only when the ACTIVE vault has removed people — the
              row is the sole doorway to their kept entries, and hiding it
              at zero keeps settings clutter-free (same only-when-nonempty
              rule as the switcher's "Archived (n)" row). */}
          {removedPeopleCount > 0 ? (
            <>
              <SectionHeader label={t("vaultSettings.section.people")} isRTL={isRTL} />
              <NavRow
                icon="person-remove-outline"
                label={t("vaultSettings.row.removedPeople")}
                trailing={String(removedPeopleCount)}
                onPress={() => router.push("/vault/removed-people")}
                isRTL={isRTL}
                isLast
              />
              <SectionGap />
            </>
          ) : null}

          {/* ============ DANGER / MEMBERSHIP ============
              Phase 7 UX critique #5: BOTH branches' "Leave Kaata" now
              carry the danger color — losing vault access is destructive
              regardless of role. Previously the owner-branch row used
              the default color while the non-owner branch used danger,
              creating an inconsistent visual signal for the same action. */}
          {role === "owner" ? (
            <>
              <SectionHeader label={t("vaultSettings.section.danger")} isRTL={isRTL} />
              {/* NO Leave row for owners (operator decision 2026-07-27): an
                  owner's exit path is Transfer ownership, whose flow already
                  can invite a new owner before they are a member. */}
              <NavRow
                icon="key-outline"
                label={t("vaultSettings.row.transfer")}
                onPress={onTransfer}
                isRTL={isRTL}
                disabled={busy !== null || vault.archived_at !== null}
              />
              {/* D-ARCHIVED-VAULT-FILTER: if the vault is already
                  archived, surface "Unarchive" instead of "Archive". This
                  closes the dead-end where tapping an archived row in
                  VaultPickerSheet routed here but the only danger-zone
                  affordance was Archive (a no-op on an archived vault).
                  Unarchive is non-destructive so we drop the `danger`
                  prop. */}
              {vault.archived_at == null ? (
                <NavRow
                  icon="trash-outline"
                  label={t("vaultSettings.row.archive")}
                  onPress={() => setArchiveConfirm(true)}
                  isRTL={isRTL}
                  disabled={busy !== null}
                  danger
                  trailing={busy === "archive" ? <LoadingIndicator size="small" /> : undefined}
                  isLast
                />
              ) : (
                <NavRow
                  icon="arrow-undo-outline"
                  label={t("vaultSettings.row.unarchive")}
                  onPress={onUnarchive}
                  isRTL={isRTL}
                  disabled={busy !== null}
                  trailing={busy === "archive" ? <LoadingIndicator size="small" /> : undefined}
                  isLast
                />
              )}
            </>
          ) : (
            <>
              <SectionHeader label={t("vaultSettings.section.membership")} isRTL={isRTL} />
              <NavRow
                icon="exit-outline"
                label={t("vaultSettings.row.leave")}
                onPress={leaving.ask}
                isRTL={isRTL}
                disabled={busy !== null}
                danger
                trailing={busy === "leave" ? <LoadingIndicator size="small" /> : undefined}
                isLast
              />
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      <OptionSheet
        visible={billEditor === "language" && !billLinksDisabled}
        title={t("settings.messageLang.label")}
        options={billLanguageOptions}
        selected={language}
        onSelect={(key) => void chooseBillLanguage(key as BillLanguage)}
        onDismiss={() => setBillEditor(null)}
        isRTL={isRTL}
      />
      {billEditor === "customers" && !billLinksDisabled ? (
        <CustomerBillLanguages
          key={vaultId}
          vaultId={vaultId}
          defaultLabel={languageLabel}
          onSave={saveCustomerLanguage}
          onDismiss={() => setBillEditor(null)}
        />
      ) : null}
      {billEditor === "message" && billPreferences && !billLinksDisabled ? (
        <BillMessageEditor
          kaata={vault.name}
          initialLanguage={language === "auto" || language === "ask" ? locale : language}
          messages={billPreferences.messages}
          onSave={saveBillMessage}
          onDismiss={() => setBillEditor(null)}
          onSaved={() => {
            setBillEditor(null);
            toast.push(t("vaultSettings.billMessage.saved"), "success");
          }}
        />
      ) : null}

      <ConfirmDialog
        visible={archiveConfirm}
        title={t("vaultSettings.confirm.archive.title")}
        description={t("vaultSettings.confirm.archive.body")}
        confirmLabel={t("vaultSettings.confirm.archive.cta")}
        destructive
        onConfirm={onArchive}
        onCancel={() => setArchiveConfirm(false)}
      />
      {leaving.dialogs}
      <EnabledCurrenciesSheet
        visible={
          !!currencyChoicesDraft &&
          canRename &&
          currencyFocused.current &&
          currencyLoadedVault.current === currencyChoicesDraft.vaultId
        }
        options={currencyOptions}
        selected={currencyChoicesDraft?.selected ?? enabledCurrencies}
        defaultCurrency={currencyChoicesDraft?.defaultCurrency ?? currency}
        saving={savingCurrency}
        conflicted={currencyChoicesDraft?.conflicted}
        error={currencyChoicesDraft?.error}
        onToggle={(code) => {
          if (currencyChoicesDraft) toggleCurrencyChoice(currencyChoicesDraft.id, code);
        }}
        onSetDefault={(code) => {
          if (currencyChoicesDraft) setDefaultCurrencyChoice(currencyChoicesDraft.id, code);
        }}
        onSave={() => {
          if (currencyChoicesDraft) void saveCurrencyChoices(currencyChoicesDraft.id);
        }}
        onDismiss={() => {
          if (currencyChoicesDraft) dismissCurrencyChoices(currencyChoicesDraft.id);
        }}
        isRTL={isRTL}
      />

      <ExportSheet
        visible={exportSheetVisible}
        contextKey={`${getAccountIdSync()}:${vault?.id}`}
        title={t("vaultSettings.export.sheetTitle")}
        kind="vault"
        onDismiss={() => setExportSheetVisible(false)}
        onExport={(format, destination, options) => void onExport(format, destination, options)}
      />
    </SafeAreaView>
  );
}

function humanizeRole(role: VaultRole): string {
  if (role === "owner") return t("vaultSettings.role.owner");
  if (role === "manager") return t("vaultSettings.role.manager");
  if (role === "editor") return t("vaultSettings.role.editor");
  if (role === "clerk") return t("vaultSettings.role.clerk");
  return t("vaultSettings.role.viewer");
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgDefault },

  scrollContent: { paddingBottom: 48 },

  // Vault summary (replaces the v0 vaultHeaderCard pattern) ---------------
  summaryRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 12,
    minHeight: 64,
  },
  summaryAvatar: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: AVATAR_SIZE / 2,
    backgroundColor: colors.bgMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  summaryName: {
    fontSize: 16,
    fontFamily: fonts.sansSemi,
    color: colors.textEmphasis,
  },
  summaryRole: {
    fontSize: 13,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    marginTop: 1,
  },

  // Form inset for the name FormField.
  formInset: { paddingHorizontal: 20, paddingTop: 4 },

  fieldHint: {
    fontSize: 12,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    marginTop: 0,
    marginBottom: 12,
  },
  billSetting: {
    alignItems: "center",
    minHeight: 52,
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    gap: 12,
  },
  lastSetting: { borderBottomWidth: 0 },
  billSettingText: { flex: 1, minWidth: 0 },
  disabledText: { color: colors.textMuted },
  disabledControl: { opacity: SETTINGS_DISABLED_OPACITY },
  billSettingLabel: { fontFamily: fonts.sansMedium, fontSize: 15, color: colors.textDefault },
  billSettingHint: {
    fontFamily: fonts.sansRegular,
    fontSize: 12,
    color: colors.textSubtle,
    marginTop: 3,
  },
});
