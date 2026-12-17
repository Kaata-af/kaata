import { Ionicons } from "@expo/vector-icons";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { DEVICE_LIST_CAP, splitSearchQuery } from "../lib/contacts-merge";
import type { DeviceContact } from "../lib/contacts-sync";
import { ltrIsolate, rowDir, textDir, trackingSafe, useIsRTL } from "../lib/direction";
import { t } from "../lib/i18n";
import { PhoneMatchIndex, samePhoneNumber } from "../lib/phone-match";
import { searchContacts } from "../lib/search";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import type { PersonWithBalance } from "../lib/types";
import { useDeviceContacts } from "../lib/use-device-contacts";
import { InitialAvatar } from "./InitialAvatar";

type Props = {
  enabled: boolean;
  /** Every current customer, including settled, hidden and zero-entry accounts. */
  people: readonly PersonWithBalance[];
  shownPersonIds?: ReadonlySet<string>;
  /** A visible directory profile matched to an explicitly typed, complete number. */
  directoryPhone?: string;
  query: string;
  onPick: (contact: DeviceContact) => void;
  onExisting: (personId: string) => void;
};

const pageSize = 8;

/** A bounded footer in Home's existing list. Only the user-typed query is
 * searched here, locally. Phone-book cards never enter directory search. */
export function DeviceContactResults(props: Props) {
  const { enabled, people, shownPersonIds, directoryPhone } = props;
  const rtl = useIsRTL();
  const { access, busy, failed, requestAccess } = useDeviceContacts(enabled);
  const query = useDeferredValue(props.query.trim());
  const updating = query !== props.query.trim();
  const [page, setPage] = useState({ query, limit: pageSize });
  const limit = page.query === query ? page.limit : pageSize;
  const index = useMemo(() => {
    const byPhone = new PhoneMatchIndex<PersonWithBalance>();
    if (enabled && access?.granted) {
      for (const person of people) byPhone.add(person.phone, person);
    }
    return byPhone;
  }, [enabled, access?.granted, people]);

  const results = useMemo(() => {
    if (!enabled || !access?.granted || updating) return [];
    const { first, last, phoneDigits } = splitSearchQuery(query);
    if (query && !first && !phoneDigits) return [];
    const matches = searchContacts(first, last, phoneDigits, access.contacts);
    const rows: { contact: DeviceContact; existing?: PersonWithBalance }[] = [];
    const seen = new Set<string>();
    for (const contact of matches) {
      const existing = index.find(contact.phone, contact.countryCode);
      if (existing) {
        // A device nickname may match even when the customer's saved name
        // doesn't. Open that ledger, never offer to add the same number.
        if (!query || seen.has(existing.id) || shownPersonIds?.has(existing.id)) continue;
        if (!shownPersonIds && searchContacts(first, last, phoneDigits, [existing]).length)
          continue;
        seen.add(existing.id);
      } else if (
        directoryPhone &&
        samePhoneNumber(contact.phone, directoryPhone, contact.countryCode)
      )
        continue;
      rows.push({ contact, existing });
      if (rows.length > DEVICE_LIST_CAP) break;
    }
    return rows;
  }, [access, enabled, index, query, updating, shownPersonIds, directoryPhone]);

  const current = useRef<{ props: Props; access: typeof access } | null>(null);
  useEffect(() => {
    current.current = { props, access };
    return () => {
      current.current = null;
    };
  }, [props, access]);
  const isCurrent = () => current.current?.props === props && current.current.access === access;
  if (!enabled || !access || updating) return null;
  const permission = access.limited
    ? t("personAdd.contacts.manage")
    : access.granted
      ? null
      : access.canAskAgain
        ? t("personAdd.contacts.allow")
        : t("personAdd.contacts.openSettings");
  if (!permission && results.length === 0) return null;
  const row = rowDir(rtl);
  const dir = textDir(rtl);
  const chevron = rtl ? "chevron-back" : "chevron-forward";
  return (
    <View testID="device-contact-results" style={styles.section}>
      <Text accessibilityRole="header" style={[styles.title, dir, trackingSafe(rtl)]}>
        {t("personAdd.section.fromPhone")}
      </Text>
      <View style={styles.card}>
        {permission && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={permission}
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={() => {
              if (isCurrent() && !busy) void requestAccess();
            }}
            style={({ pressed }) => [styles.row, row, (pressed || busy) && styles.pressed]}
          >
            <Ionicons name="people-outline" size={22} color={colors.textDefault} />
            <Text style={[styles.name, styles.flex, dir]}>{permission}</Text>
            <Ionicons name={chevron} size={18} color={colors.textMuted} />
          </Pressable>
        )}
        {failed && (
          <Text style={[styles.hint, styles.notice, dir]}>{t("personAdd.contacts.failed")}</Text>
        )}
        {results.slice(0, limit).map(({ contact, existing }, i) => {
          const phone = contact.phone ? ltrIsolate(contact.phone) : t("contacts.noPhone");
          const label = existing
            ? `${t("peopleSearch.existing")} · ${existing.name}`
            : t("personAdd.add", { name: contact.name });
          return (
            <Pressable
              key={contact.id}
              accessibilityRole="button"
              accessibilityLabel={[existing && contact.name, phone, label]
                .filter(Boolean)
                .join(", ")}
              onPress={() => {
                if (!isCurrent()) return;
                if (existing) props.onExisting(existing.id);
                else props.onPick(contact);
              }}
              style={({ pressed }) => [
                styles.row,
                row,
                (i > 0 || !!permission) && styles.divider,
                pressed && styles.pressed,
              ]}
            >
              <InitialAvatar label={Array.from(contact.name)[0]?.toUpperCase() ?? ""} size={36} />
              <View style={styles.flex}>
                <Text style={[styles.name, dir]} numberOfLines={1}>
                  {contact.name}
                </Text>
                <Text style={[styles.hint, dir]}>{existing ? `${label} · ${phone}` : phone}</Text>
              </View>
              <Ionicons
                name={existing ? chevron : "add-circle-outline"}
                size={existing ? 18 : 22}
                color={colors.textSubtle}
              />
            </Pressable>
          );
        })}
        {results.length > limit && limit < DEVICE_LIST_CAP ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setPage({ query, limit: Math.min(limit + pageSize, DEVICE_LIST_CAP) })}
            style={({ pressed }) => [styles.more, styles.divider, pressed && styles.pressed]}
          >
            <Text style={styles.name}>{t("common.more")}</Text>
          </Pressable>
        ) : results.length > limit ? (
          <Text style={[styles.hint, styles.notice, dir]}>{t("personAdd.moreContacts")}</Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: space.md, marginBottom: space.sm, paddingHorizontal: space.lg },
  title: {
    ...typography.caption,
    color: colors.textSubtle,
    paddingVertical: space.sm,
    textTransform: "uppercase",
  },
  card: {
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    overflow: "hidden",
    backgroundColor: colors.bgDefault,
  },
  row: { minHeight: TOUCH_MIN, alignItems: "center", gap: space.md, padding: space.md },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderDefault },
  pressed: { backgroundColor: colors.bgMuted },
  flex: { flex: 1, minWidth: 0 },
  name: { ...typography.labelBold, color: colors.textEmphasis },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  more: { alignItems: "center", justifyContent: "center", minHeight: TOUCH_MIN },
  notice: { padding: space.md },
});
