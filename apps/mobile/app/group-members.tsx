import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useLocalSearchParams, usePreventRemove, useRouter } from "expo-router";
import type { ScrollViewInstance, TextInputInstance } from "react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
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
import { LoadingIndicator } from "../components/LoadingIndicator";
import { Button } from "../components/Button";
import { RecordActions, recordBarButton } from "../components/RecordActions";
import { RecordQuestion } from "../components/RecordQuestion";
import { FormField } from "../components/FormField";
import { ScreenHeader } from "../components/SettingsScreen";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { splitSearchQuery } from "../lib/contacts-merge";
import { deleteGroupQuestion, groupErrorText } from "../lib/customer-group-words";
import {
  archiveCustomerGroup,
  assignCustomerGroups,
  saveCustomerGroup,
  type CustomerGroup,
} from "../lib/customer-groups";
import { compareCustomerNames } from "../lib/customer-list";
import { listAllPeopleForSearch } from "../lib/db";
import { sayDeleted } from "../lib/deletions";
import { getAccountIdSync, getActiveVaultIdSyncMaybe } from "../lib/db-tx";
import { ltrIsolate } from "../lib/bidi";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { fonts } from "../lib/fonts";
import { getLocale, t } from "../lib/i18n";
import { useLastAnswer } from "../lib/last-answer";
import type { RecordQuestion as Question } from "../lib/record-view";
import { searchCustomerMatches } from "../lib/search";
import { icon, radius, TOUCH_MIN } from "../lib/tokens";
import type { PersonWithBalance } from "../lib/types";
import { useCustomerGroups } from "../lib/use-customer-groups";
import { useActiveVaultWriteCaps } from "../lib/use-vault-role";

// Who is in one group, and many customers in or out of it at once (the
// customer's own picker changes one person at a time). Every role can look;
// only owner/manager/editor tick. Ticks are saved on Done or on the way out,
// like the customer's picker; a failed save lets the next Back discard.
// It is also the page of the group itself, so it ends with Edit and Delete.
export default function GroupMembersScreen() {
  const primary = usePrimary();
  const router = useRouter(),
    isRTL = useIsRTL();
  const locale = getLocale();
  const params = useLocalSearchParams<{ vaultId?: string; groupId: string }>();
  const [vaultId] = useState(() => params.vaultId ?? getActiveVaultIdSyncMaybe());
  const [viewAccount] = useState(() => getAccountIdSync());
  const state = useCustomerGroups(vaultId);
  const caps = useActiveVaultWriteCaps(vaultId);
  const inScope = viewAccount === getAccountIdSync() && vaultId === getActiveVaultIdSyncMaybe();
  const canManage = caps.resolved && caps.canManageGroups && inScope;
  // Once deleted, the page stays as it is until it has closed.
  const [deleting, setDeleting] = useState<CustomerGroup | null>(null);
  const group =
    state.groups.find((candidate) => candidate.id === params.groupId) ?? deleting;
  const [name, setName] = useState<string | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [people, setPeople] = useLastAnswer<PersonWithBalance[] | null>(
    "group-people",
    vaultId ?? "",
    null,
  );
  const [loadFailed, setLoadFailed] = useState(false);
  const [query, setQuery] = useState("");
  // Desired membership per touched customer; untouched rows follow storage.
  const [desired, setDesired] = useState<Map<string, boolean>>(() => new Map());
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null);
  const [discardAllowed, setDiscardAllowed] = useState(false);
  const writing = useRef(false),
    mounted = useRef(true);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const nameRef = useRef<TextInputInstance>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const current = () =>
    mounted.current &&
    viewAccount === getAccountIdSync() &&
    vaultId === getActiveVaultIdSyncMaybe();
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      if (!vaultId) return;
      listAllPeopleForSearch(vaultId)
        .then((rows) => {
          if (!alive || !current()) return;
          setPeople(rows);
          setLoadFailed(false);
        })
        .catch(() => {
          if (alive && current()) setLoadFailed(true);
        });
      return () => {
        alive = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [vaultId]),
  );

  const stored = (personId: string) =>
    (state.groupsByPerson[personId] ?? []).includes(params.groupId);
  const member = (personId: string) => desired.get(personId) ?? stored(personId);
  const pending = [...desired].filter(([personId, want]) => want !== stored(personId));
  const renamed = name !== null && group != null && name.trim() !== group.name;
  const changed = canManage && group != null && (renamed || pending.length > 0);
  const memberCount = (people ?? []).filter((person) => member(person.id)).length;

  const rows = useMemo(() => {
    const all = people ?? [];
    const searched = query.trim()
      ? searchCustomerMatches(splitSearchQuery(query), all).people
      : all;
    // Members first by what is SAVED, so a row never jumps when it is ticked.
    const visible = canManage ? searched : searched.filter((person) => stored(person.id));
    return [...visible].sort(
      (a, b) =>
        Number(stored(b.id)) - Number(stored(a.id)) || compareCustomerNames(a.name, b.name, locale),
    );
    // stored() reads state.groupsByPerson and params.groupId.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people, query, canManage, state.groupsByPerson, params.groupId, locale]);

  // One write at a time. What fails stays on the page, with the reason.
  async function write(work: (vault: string, still: () => boolean) => Promise<void>) {
    if (!vaultId || !group || !canManage || writing.current) return;
    writing.current = true;
    setBusy(true);
    setError(null);
    const account = getAccountIdSync();
    try {
      await work(vaultId, () => current() && getAccountIdSync() === account);
    } catch (e) {
      if (current()) {
        setError(groupErrorText(e));
        setDiscardAllowed(true);
      }
    } finally {
      writing.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const leave = (go: () => void) => {
    setDiscardAllowed(true);
    disablePrevention();
    go();
  };
  const save = (go: () => void = () => router.back()) =>
    write(async (vault, still) => {
      if (renamed && name !== null) await saveCustomerGroup(vault, params.groupId, name);
      for (const [personId, want] of pending) {
        const ids = state.groupsByPerson[personId] ?? [];
        await assignCustomerGroups(
          vault,
          personId,
          want ? [...ids, params.groupId] : ids.filter((id) => id !== params.groupId),
        );
      }
      if (still()) leave(go);
    });
  const rename = () => {
    if (!renamed) return closeName();
    void write(async (vault, still) => {
      await saveCustomerGroup(vault, params.groupId, name!);
      if (!still()) return;
      await state.refresh();
      if (still()) setName(null);
    });
  };
  const closeName = () => {
    setName(null);
    setError(null);
  };
  const remove = () => {
    const target = group;
    setQuestion(null);
    void write(async (vault, still) => {
      setDeleting(target);
      try {
        await archiveCustomerGroup(vault, params.groupId);
      } catch (e) {
        if (mounted.current) setDeleting(null);
        throw e;
      }
      sayDeleted({ text: editText("groupDeleted") });
      // Who was ticked doesn't matter any more.
      if (still()) leave(() => router.back());
    });
  };
  // The field has its place now: it comes into view and takes the keyboard once.
  const revealed = useRef(false);
  const reveal = () => {
    if (revealed.current) return;
    revealed.current = true;
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    nameRef.current?.focus();
  };
  const disablePrevention = usePreventRemove(changed && !discardAllowed, ({ repeat }) => {
    if (writing.current) return;
    void save(repeat);
  });

  return (
    <SafeAreaView edges={["top", "bottom"]} style={styles.page}>
      <ScreenHeader
        title={group?.name ?? t("groups.manage")}
        onBack={() => router.back()}
        isRTL={isRTL}
        backDisabled={busy}
      />
      {/* Android does not resize for the keyboard (edge-to-edge); iOS adjusts
          the ScrollView's insets itself, so the KAV is Android-only. */}
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior="height"
        enabled={Platform.OS === "android"}
      >
        <ScrollView
          ref={scrollRef}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={styles.body}
        >
          {!state.loaded || (people === null && !loadFailed) ? (
            <LoadingIndicator color={colors.textDefault} />
          ) : state.failed || loadFailed ? (
            <Text style={[styles.error, textDir(isRTL)]}>{t("home.loadFailed")}</Text>
          ) : !inScope || !group ? (
            <Text style={[styles.hint, textDir(isRTL)]}>{t("groups.members.missing")}</Text>
          ) : (
            <>
              {canManage && name !== null ? (
                <View style={styles.editor} onLayout={reveal}>
                  <FormField
                    ref={nameRef}
                    label={t("groups.name")}
                    value={name}
                    error={error}
                    editable={!busy}
                    maxLength={80}
                    returnKeyType="done"
                    onSubmitEditing={rename}
                    onChangeText={(value) => {
                      setName(value);
                      setError(null);
                      setDiscardAllowed(false);
                    }}
                  />
                  <View style={[styles.editorActions, rowDir(isRTL)]}>
                    <View style={styles.half}>
                      <Button
                        label={editText("close")}
                        variant="secondary"
                        disabled={busy}
                        fullWidth
                        onPress={closeName}
                      />
                    </View>
                    <View style={styles.half}>
                      <Button label={editText("save")} loading={busy} fullWidth onPress={rename} />
                    </View>
                  </View>
                </View>
              ) : (
                <Text style={[styles.hint, textDir(isRTL)]}>
                  {canManage ? t("groups.members.help") : t("groups.members.viewHelp")}
                </Text>
              )}
              <Text style={[styles.count, textDir(isRTL)]}>
                {t(memberCount === 1 ? "groups.memberCountOne" : "groups.memberCount", {
                  count: memberCount,
                })}
              </Text>
              <View style={[styles.searchBar, rowDir(isRTL)]}>
                <Ionicons name="search-outline" size={icon.row} color={colors.textSubtle} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder={t("groups.members.search")}
                  placeholderTextColor={colors.textMuted}
                  accessibilityLabel={t("groups.members.search")}
                  autoCorrect={false}
                  returnKeyType="search"
                  maxLength={200}
                  style={[styles.searchInput, textDir(isRTL)]}
                />
              </View>
              {rows.length === 0 ? (
                <Text style={[styles.hint, textDir(isRTL)]}>
                  {query.trim() ? t("customers.noResults") : t("groups.members.none")}
                </Text>
              ) : (
                rows.map((person) => {
                  const checked = member(person.id);
                  return (
                    <Pressable
                      key={person.id}
                      accessibilityRole={canManage ? "checkbox" : undefined}
                      accessibilityLabel={person.name}
                      accessibilityState={canManage ? { checked, disabled: busy } : undefined}
                      disabled={!canManage || busy}
                      onPress={() =>
                        setDesired((previous) => new Map(previous).set(person.id, !checked))
                      }
                      style={({ pressed }) => [
                        styles.row,
                        rowDir(isRTL),
                        pressed && { backgroundColor: colors.bgMuted },
                      ]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.name, textDir(isRTL)]} numberOfLines={1}>
                          {person.name}
                        </Text>
                        {person.phone ? (
                          <Text
                            style={[
                              styles.phone,
                              { writingDirection: "ltr", textAlign: isRTL ? "right" : "left" },
                            ]}
                          >
                            {ltrIsolate(person.phone)}
                          </Text>
                        ) : null}
                      </View>
                      {canManage ? (
                        <Ionicons
                          name={checked ? "checkbox" : "square-outline"}
                          size={icon.row}
                          color={checked ? primary.color : colors.textSubtle}
                        />
                      ) : null}
                    </Pressable>
                  );
                })
              )}
            </>
          )}
        </ScrollView>
        {canManage && group && name === null ? (
          <View style={styles.footer}>
            {error ? (
              <Text accessibilityRole="alert" style={[styles.error, textDir(isRTL)]}>
                {error}
              </Text>
            ) : null}
            <Button
              label={t("common.done")}
              onPress={() => void save()}
              loading={busy}
              disabled={busy || people === null}
              fullWidth
            />
          </View>
        ) : null}
      </KeyboardAvoidingView>
      {/* Under the part that moves up for the keyboard, so the keyboard covers it
          while somebody searches. */}
      {inScope && group && name === null ? (
        <View style={[styles.bar, !canManage && styles.barAlone]} testID="group-footer">
          {canManage ? (
            <RecordActions
              place="inside"
              testID="group-bar"
              start={recordBarButton(
                { action: "edit" },
                () => {
                  revealed.current = false;
                  setError(null);
                  setName(group.name);
                },
                { about: group.name, disabled: busy },
              )}
              end={recordBarButton(
                { action: "delete" },
                () => {
                  setError(null);
                  setQuestion(deleteGroupQuestion(group));
                },
                { about: group.name, busy: !!deleting, disabled: busy },
              )}
            />
          ) : caps.resolved ? (
            <Text style={[styles.hint, textDir(isRTL)]}>
              {editText("whyView", { owner: editText("ownerWord") })}
            </Text>
          ) : null}
        </View>
      ) : null}
      <RecordQuestion question={question} onKeep={() => setQuestion(null)} onConfirm={remove} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  body: { padding: 20, gap: 12 },
  hint: { fontFamily: fonts.sansRegular, fontSize: 13, color: colors.textSubtle, lineHeight: 21 },
  count: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.textDefault },
  searchBar: {
    alignItems: "center",
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.sansRegular,
    fontSize: 15,
    color: colors.textDefault,
    paddingVertical: 10,
  },
  row: {
    minHeight: 52,
    alignItems: "center",
    gap: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderDefault,
  },
  name: { fontFamily: fonts.sansRegular, fontSize: 15, color: colors.textDefault },
  phone: { fontFamily: fonts.monoRegular, fontSize: 12, color: colors.textSubtle, marginTop: 2 },
  error: { fontFamily: fonts.sansRegular, fontSize: 13, color: colors.danger },
  editor: { gap: 12 },
  editorActions: { gap: 12 },
  half: { flex: 1, minWidth: 0 },
  // Its place is kept while the role is still being read.
  bar: {
    minHeight: TOUCH_MIN + 10,
    paddingHorizontal: 20,
    paddingBottom: 10,
    backgroundColor: colors.bgDefault,
  },
  barAlone: {
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderDefault,
  },
  footer: {
    gap: 8,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
  },
});
