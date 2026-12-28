import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { BillCustomer } from "../lib/bill-book";
import { billBookCopy } from "../lib/bill-book-copy";
import { colors } from "../lib/colors";
import { splitName } from "../lib/contacts-sync";
import { numberText } from "../lib/customer-number-copy";
import { customerDetails, numberFromSearch } from "../lib/customer-reference";
import { createPerson, getActiveVaultArchivedState } from "../lib/db";
import {
  getActiveVaultIdSyncMaybe,
  getSessionAccountIdSync,
  isLimitedVault,
  onAccountIdentityChanged,
} from "../lib/db-tx";
import { toAsciiDigits } from "../lib/digits";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { EventSigningUnavailableError, RoleGateRejectionError } from "../lib/event-log";
import { getLocale, t } from "../lib/i18n";
import { indexPersonMatches } from "../lib/person-new-matches";
import {
  getCountry,
  getCurrentDefaultCountryCode,
  inferCountryFromE164,
  normalizePhone,
} from "../lib/phone";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { useCustomerNumber } from "../lib/use-customer-number";
import { useActiveVaultWriteCaps } from "../lib/use-vault-role";
import { Button } from "./Button";
import { CountryPickerSheet } from "./CountryPickerSheet";
import { CustomerNumberField } from "./CustomerNumberField";
import { FormField, LTR_INPUT } from "./FormField";
import { EntrySaveBar } from "./EntrySaveBar";
import { SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";

const copy = {
  en: { phone: "Phone number (optional)", add: "Add customer", another: "Add a separate customer" },
  fa: { phone: "شماره تماس (اختیاری)", add: "افزودن مشتری", another: "افزودن مشتری جداگانه" },
  ps: {
    phone: "د ټیلیفون شمېره (اختیاري)",
    add: "پېرودونکی زیات کړئ",
    another: "جلا پېرودونکی زیات کړئ",
  },
};

export function useBillCustomerAccess(vault: string | null) {
  const caps = useActiveVaultWriteCaps(vault);
  return !!vault && vault === getActiveVaultIdSyncMaybe() && caps.resolved && caps.canAddPerson;
}

type Props = {
  vault: string;
  query: string;
  customers: BillCustomer[];
  due: boolean;
  allowed: boolean;
  setSaving: (busy: boolean) => void;
  select: (customer: BillCustomer) => void;
};

// Reuse the native contact and ledger write path without navigating away
// from the draft. Search text is only a suggestion, never a customer ID.
export function BillAddCustomer(props: Props) {
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const locale = getLocale(),
    c = copy[locale],
    bill = billBookCopy[locale];
  const query = toAsciiDigits(props.query).trim();
  const phoneQuery = /^\+?[\d\s().-]+$/.test(query) && /\d/.test(query);
  const [name, setName] = useState(phoneQuery ? "" : props.query.trim());
  // Searched for 25 without a customer 25: that is the number of the one to add.
  const [searched] = useState(() => numberFromSearch(query));
  const [phone, setPhone] = useState(phoneQuery && !searched ? query : "");
  const number = useCustomerNumber({ vaultId: props.vault, first: searched, enabled: props.allowed });
  const [country, setCountry] = useState(() =>
    /^\+|^00/.test(phone)
      ? inferCountryFromE164(phone.replace(/^00/, "+"))
      : getCurrentDefaultCountryCode(),
  );
  const [picking, setPicking] = useState(false);
  const [saving, setBusy] = useState(false);
  const [createdId, setCreatedId] = useState<string>();
  const [conflict, setConflict] = useState<{ phone: string; name: string }>();
  const busy = saving || !!createdId;
  const [error, setError] = useState("");
  const origin = useRef({ vault: props.vault, account: getSessionAccountIdSync() });
  const live = useRef(true);
  const writing = useRef(false);
  const latest = useRef(props);
  latest.current = props;
  useEffect(() => {
    live.current = true;
    const unsubscribe = onAccountIdentityChanged(() => {
      live.current = false;
      props.setSaving(false);
    });
    return () => {
      live.current = false;
      unsubscribe();
      props.setSaving(false);
    };
  }, [props.setSaving]);
  const current = () =>
    live.current &&
    latest.current.allowed &&
    latest.current.vault === props.vault &&
    origin.current.vault === props.vault &&
    props.vault === getActiveVaultIdSyncMaybe() &&
    !isLimitedVault(props.vault) &&
    origin.current.account === getSessionAccountIdSync();
  const index = useMemo(() => indexPersonMatches(props.customers), [props.customers]);
  const normalized = normalizePhone(phone.trim(), country);
  const matches = index(conflict?.phone === normalized ? "" : name, normalized);
  const duplicate = matches?.kind === "phone";
  const existing = duplicate && matches.people.length === 1 ? matches.people[0] : undefined;
  // A concurrent save may beat the editor's live directory refresh. Wait for
  // the scoped record with its actual shared status before offering reuse.
  const awaitingMatch = !duplicate && conflict?.phone === normalized;
  const message = awaitingMatch ? t("personAdd.phone.conflict", { name: conflict.name }) : error;
  const countryInfo = getCountry(country);
  const reuse = (customer: BillCustomer) => {
    if (!current() || busy || writing.current || latest.current !== props) return;
    if (props.due && customer.shared) return;
    Keyboard.dismiss();
    props.select(customer);
  };
  // Wait for the editor's live directory to include the committed ID, so
  // immediately saving a partially paid bill cannot race the ledger read.
  useEffect(() => {
    if (!createdId || !current()) return;
    const person = props.customers.find((row) => row.id === createdId);
    if (!person) return;
    setCreatedId(undefined);
    if (person.shared && props.due) setError(bill.sharedHint);
    else props.select(person);
  }, [createdId, props]);
  const submit = async () => {
    if (writing.current || busy || !current() || latest.current !== props || awaitingMatch) return;
    if (existing) return reuse(existing);
    if (!name.trim() || duplicate) return;
    if (phone.trim() && !normalized) return setError(t("personAdd.phone.invalid"));
    if (!(await number.check())) return;
    if (writing.current || !current()) return;
    Keyboard.dismiss();
    writing.current = true;
    setBusy(true);
    props.setSaving(true);
    setError("");
    try {
      const guard = await getActiveVaultArchivedState();
      if (!current()) return;
      if (guard.state !== "ok")
        return setError(
          t(guard.state === "archived" ? "entry.vaultArchived" : "entry.noActiveVault"),
        );
      const { firstName, lastName } = splitName(name);
      const result = await createPerson(
        firstName,
        lastName,
        phone.trim() || null,
        country,
        ...(number.value === undefined ? [] : [{ customerNumber: number.value }]),
      );
      if (!current()) return;
      if (result.ok) {
        setCreatedId(result.id);
      } else if (result.error === "phone_conflict" && normalized) {
        setConflict({ phone: normalized, name: result.existing.name });
      } else {
        setError(
          t(
            result.error === "phone_is_self" ? "personAdd.phone.isSelf" : "personAdd.phone.invalid",
          ),
        );
      }
    } catch (err) {
      if (current())
        setError(
          t(
            err instanceof RoleGateRejectionError
              ? "entry.roleDenied"
              : err instanceof EventSigningUnavailableError
                ? "entry.signingUnavailable"
                : "personAdd.save.failed",
          ),
        );
    } finally {
      writing.current = false;
      if (live.current) {
        props.setSaving(false);
        setBusy(false);
      }
    }
  };
  return (
    <SheetKeyboardAvoidingView
      style={s.grow}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <SheetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.form}>
        <FormField
          label={t("personEdit.name.label")}
          required
          autoFocus={!name}
          autoCapitalize="words"
          autoCorrect={false}
          maxLength={80}
          editable={!busy && props.allowed}
          value={name}
          onChangeText={(value) => {
            setName(value);
            setError("");
          }}
        />
        <View style={s.phone}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              Keyboard.dismiss();
              setPicking(true);
            }}
            disabled={busy || !props.allowed}
            style={s.dial}
          >
            <Text style={s.label}>{countryInfo.flag + " " + ltrIsolate(countryInfo.dialCode)}</Text>
            <Ionicons name="chevron-down" size={16} color={colors.textSubtle} />
          </Pressable>
          <View style={s.grow}>
            <FormField
              label={c.phone}
              keyboardType="phone-pad"
              maxLength={30}
              style={LTR_INPUT}
              editable={!busy && props.allowed}
              value={phone}
              onChangeText={(value) => {
                setPhone(toAsciiDigits(value));
                setConflict(undefined);
                setError("");
              }}
            />
          </View>
        </View>
        <View style={s.number}>
          <CustomerNumberField number={number} editable={!busy && props.allowed} />
        </View>
        {matches && (
          <View style={s.matches}>
            <Text style={[s.hint, dir]}>{t("personAdd.section.existing")}</Text>
            {matches.people.map((customer) => {
              const locked = props.due && customer.shared;
              return (
                <Pressable
                  key={customer.id}
                  accessibilityRole="button"
                  disabled={locked || busy || !props.allowed}
                  style={[s.match, rowDir(rtl)]}
                  onPress={() => reuse(customer)}
                >
                  <View style={s.grow}>
                    <Text style={[s.label, dir]}>{bidiIsolate(customer.name)}</Text>
                    <Text style={[s.hint, dir]}>
                      {customerDetails(customer)}
                      {customer.shared ? " · " + bill.shared : ""}
                    </Text>
                    {locked && <Text style={[s.hint, dir]}>{bill.sharedHint}</Text>}
                  </View>
                  <Ionicons
                    name={locked ? "lock-closed-outline" : rtl ? "chevron-back" : "chevron-forward"}
                    size={18}
                    color={colors.textSubtle}
                  />
                </Pressable>
              );
            })}
          </View>
        )}
        {(!props.allowed || !!message) && (
          <Text accessibilityLiveRegion="polite" style={[s.error, dir]}>
            {props.allowed ? message : t("entry.roleDenied")}
          </Text>
        )}
      </SheetScrollView>
      <EntrySaveBar>
        <Button
          fullWidth
          label={
            duplicate
              ? t("peopleSearch.existingContact")
              : number.holders.length > 0
                ? numberText("addSame")
                : matches
                  ? c.another
                  : c.add
          }
          loading={busy}
          disabled={
            busy ||
            !props.allowed ||
            awaitingMatch ||
            (duplicate ? !existing || (props.due && existing.shared) : !name.trim())
          }
          onPress={submit}
        />
      </EntrySaveBar>
      <CountryPickerSheet
        visible={picking}
        selectedCode={country}
        onSelect={(next) => {
          setCountry(next);
          setConflict(undefined);
          setPicking(false);
          setError("");
        }}
        onDismiss={() => setPicking(false)}
      />
    </SheetKeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  form: { padding: space.lg },
  phone: { flexDirection: "row", alignItems: "flex-end", gap: space.sm },
  dial: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.md,
    borderWidth: 1,
    borderRadius: radius.sm,
    borderColor: colors.borderDefault,
    marginBottom: space.xl,
  },
  number: { marginBottom: space.lg },
  matches: { marginBottom: space.lg },
  match: {
    alignItems: "center",
    minHeight: TOUCH_MIN,
    paddingVertical: space.sm,
    borderBottomColor: colors.borderDefault,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  label: { ...typography.labelBold, color: colors.textEmphasis },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  error: { ...typography.bodySm, color: colors.danger, marginBottom: space.md },
});
