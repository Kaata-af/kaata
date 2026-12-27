import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { OptionSheet } from "../../components/OptionSheet";
import { ScreenLoading } from "../../components/ScreenLoading";
import {
  EmptyHint,
  NavRow,
  ScreenHeader,
  SectionHeader,
} from "../../components/SettingsScreen";
import { queuePendingToast, useToast } from "../../components/Toast";
import {
  applyForCurrentSession,
  captureCurrentSession,
  type SessionSnapshot,
} from "../../lib/auth";
import { colors } from "../../lib/colors";
import { usePrimary } from "../../lib/primary-theme";
import { customRolePresetName, customRoleText as copy, visibilitySummary } from "../../lib/custom-role-copy";
import {
  getActiveVaultIdSyncMaybe,
  getSessionAccountIdSync,
  onAccountIdentityChanged,
} from "../../lib/db-tx";
import { rowDir, textDir, useIsRTL } from "../../lib/direction";
import { t } from "../../lib/i18n";
import { membersChanged } from "../../lib/members-store";
import { radius, TOUCH_MIN, typography } from "../../lib/tokens";
import { listVaults } from "../../lib/vault-api";
import {
  customRolePermissionsForPreset,
  deleteCustomRole,
  readCustomRoles,
  saveCustomRole,
  type CustomRolePermission,
  type CustomRolePreset,
  type CustomRoleSnapshot,
  type CustomVaultRole,
} from "../../lib/vault-custom-roles";

const presets: CustomRolePreset[] = ["manager", "editor", "clerk", "viewer"];
const permissionGroups = [
  { label: "tally", permissions: ["entry.create", "entry.amend", "entry.delete"] },
  { label: "customers", permissions: ["person.add", "person.edit", "group.manage"] },
  { label: "notes", permissions: ["tally_note.add", "tally_note.remove"] },
  { label: "kaata", permissions: ["vault.settings", "vault.members"] },
] as const satisfies ReadonlyArray<{
  label: "tally" | "customers" | "notes" | "kaata";
  permissions: readonly CustomRolePermission[];
}>;

const nameLimit = 40;
const roleLimit = 32;
const fullVisibility = { own_entries_only: false, hide_totals: false, hide_members: false };
const visibilityFields = ["own_entries_only", "hide_totals", "hide_members"] as const;

type Draft = Omit<CustomVaultRole, "id"> & { id?: string };
type RoleView = {
  scope: string;
  session: SessionSnapshot;
  snapshot: CustomRoleSnapshot;
  kaataName: string;
};

function isPreset(value: string): value is CustomRolePreset {
  return presets.some((preset) => preset === value);
}

function newDraft(preset: CustomRolePreset): Draft {
  return { name: "", base_role: preset, permissions: [...customRolePermissionsForPreset(preset)] };
}

function failureCopy(error: unknown): string {
  const reason = error && typeof error === "object" && "reason" in error ? error.reason : null;
  if (reason === "custom_role_name_taken") return copy("duplicate");
  if (reason === "custom_role_limit") return copy("limit");
  if (reason === "custom_role_in_use") return copy("deleteAssigned");
  if (reason === "custom_role_pending") return copy("pendingInvites");
  return copy("changed");
}

export default function VaultCustomRolesScreen() {
  const primary = usePrimary();
  const router = useRouter();
  const rtl = useIsRTL();
  const toast = useToast();
  const params = useLocalSearchParams<{ vaultId?: string; roleId?: string; baseRole?: string }>();
  const vaultId = typeof params.vaultId === "string" ? params.vaultId : "";
  // From somebody's page: one role, or a new one made from theirs. Then this
  // page is only that form, and it leads back to the person.
  const asked = useRef({ roleId: params.roleId, baseRole: params.baseRole });
  const [oneRole, setOneRole] = useState(false);
  const identityRevision = useRef(0);
  const subscribeIdentity = useCallback(
    (notify: () => void) =>
      onAccountIdentityChanged(() => {
        identityRevision.current++;
        notify();
      }),
    [],
  );
  const readIdentity = useCallback(
    () => `${identityRevision.current}:${getSessionAccountIdSync() ?? ""}`,
    [],
  );
  const identity = useSyncExternalStore(subscribeIdentity, readIdentity, readIdentity);
  const scope = `${vaultId}:${identity}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;

  const [storedView, setView] = useState<RoleView | null>(null);
  const [loadError, setLoadError] = useState<"ownerOnly" | "unavailable" | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [presetPicker, setPresetPicker] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CustomVaultRole | null>(null);
  const requestId = useRef(0);
  const focused = useRef(false);
  const mutationPending = useRef(false);

  const view = storedView?.scope === scope ? storedView : null;
  const current = useCallback(
    (id: number) =>
      focused.current &&
      requestId.current === id &&
      scopeRef.current === scope &&
      getActiveVaultIdSyncMaybe() === vaultId,
    [scope, vaultId],
  );

  const load = useCallback(
    async (expected?: SessionSnapshot) => {
      const id = ++requestId.current;
      const stillFocused = () =>
        focused.current && requestId.current === id && scopeRef.current === scope;
      setLoading(true);
      setLoadError(null);
      try {
        const session = expected ?? (await captureCurrentSession());
        if (!stillFocused()) return;
        if (
          !vaultId ||
          !session.jwt ||
          !session.accountId ||
          getActiveVaultIdSyncMaybe() !== vaultId
        ) {
          setView(null);
          setLoadError("ownerOnly");
          return;
        }
        const listing = (await listVaults(session)).find((row) => row.vault_id === vaultId);
        if (!current(id)) return;
        if (!listing || listing.role !== "owner" || listing.archived_at_ms != null) {
          setView(null);
          setLoadError("ownerOnly");
          return;
        }
        const snapshot = await readCustomRoles(vaultId, session);
        await applyForCurrentSession(session, async () => {
          if (!current(id)) return;
          setView({ scope, session, snapshot, kaataName: listing.name });
          const { roleId, baseRole } = asked.current;
          asked.current = { roleId: undefined, baseRole: undefined };
          const role = snapshot.roles.find((row) => row.id === roleId);
          const wanted = role
            ? { ...role, permissions: [...role.permissions] }
            : baseRole && isPreset(baseRole) && snapshot.roles.length < roleLimit
              ? newDraft(baseRole)
              : null;
          if (wanted) {
            setDraft(wanted);
            setOneRole(true);
          }
        });
      } catch {
        if (stillFocused()) {
          setView(null);
          setLoadError("unavailable");
        }
      } finally {
        if (stillFocused()) setLoading(false);
      }
    },
    [current, scope, vaultId],
  );

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      setView(null);
      setDraft(null);
      setOneRole(false);
      setPresetPicker(false);
      setDeleteTarget(null);
      setBusy(mutationPending.current);
      void load();
      return () => {
        focused.current = false;
        requestId.current++;
      };
    }, [load]),
  );

  const onBack = () => {
    if (draft && view && !oneRole) setDraft(null);
    else router.back();
  };

  async function mutate(
    work: (session: SessionSnapshot) => Promise<unknown>,
    success: "saved" | "deleted",
    afterSave?: () => void,
  ) {
    if (!view || loading || mutationPending.current) return;
    const id = requestId.current;
    if (!current(id)) return;
    mutationPending.current = true;
    setBusy(true);
    try {
      await work(view.session);
      // Members shows these names and what they hide.
      membersChanged();
      if (!current(id)) return;
      if (oneRole) {
        queuePendingToast(copy(success), "success");
        router.back();
        return;
      }
      toast.push(copy(success), "success");
      afterSave?.();
      await load(view.session);
    } catch (error) {
      if (current(id)) {
        toast.push(failureCopy(error), "error");
        // Reconcile a timed-out mutation before the owner can retry it.
        await load(view.session);
      }
    } finally {
      mutationPending.current = false;
      if (focused.current) setBusy(false);
    }
  }

  if (!view && loading) {
    // Opened for one role: the title is right before the role is here.
    const { roleId, baseRole } = asked.current;
    const title = copy(roleId ? "edit" : baseRole ? "add" : "title");
    return (
      <ScreenLoading title={title} onBack={onBack} isRTL={rtl} edges={["top", "bottom"]} />
    );
  }

  const locked = busy || loading;
  const roles = view?.snapshot.roles ?? [];
  const assignments = view?.snapshot.assignments ?? [];
  const allowed = new Set(draft ? customRolePermissionsForPreset(draft.base_role) : []);
  const visibility = draft?.visibility ?? fullVisibility;
  const limited = visibilityFields.some((key) => visibility[key]);
  if (limited) {
    for (const permission of allowed) {
      if (permission !== "entry.create" && permission !== "person.add") allowed.delete(permission);
    }
  }
  const deleteBlocked =
    !!draft?.id && assignments.some((assignment) => assignment.role_id === draft.id);
  const persistedDraft = draft?.id ? roles.find((role) => role.id === draft.id) : undefined;

  function saveDraft() {
    if (!draft || !draft.name.trim() || locked) return;
    const { id, name, base_role } = draft;
    const permissions = draft.permissions.filter((p) => allowed.has(p));
    void mutate(
      (session) =>
        saveCustomRole(vaultId, { name: name.trim(), base_role, permissions, visibility: draft.visibility }, id, session),
      "saved",
      () => setDraft(null),
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={["top", "bottom"]}>
      <ScreenHeader
        title={view && draft ? copy(draft.id ? "edit" : "add") : copy("title")}
        onBack={onBack}
        backDisabled={busy}
        isRTL={rtl}
      />
      <KeyboardAvoidingView
        style={styles.fill}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            view && !draft ? (
              <RefreshControl
                refreshing={loading}
                onRefresh={() => {
                  if (!locked) void load(view.session);
                }}
              />
            ) : undefined
          }
        >
          {!view ? (
            <View style={styles.panel}>
              <Text style={[styles.hint, textDir(rtl)]}>{copy(loadError ?? "unavailable")}</Text>
              <Button
                label={t("common.retry")}
                variant="secondary"
                onPress={() => void load()}
                wrapLabel
              />
            </View>
          ) : draft ? (
            <>
              <View style={styles.panel}>
                <Text style={[styles.label, textDir(rtl)]}>{copy("name")}</Text>
                <TextInput
                  accessibilityLabel={copy("name")}
                  autoCapitalize="sentences"
                  editable={!locked}
                  onChangeText={(name) =>
                    setDraft({ ...draft, name: Array.from(name).slice(0, nameLimit).join("") })
                  }
                  placeholder={copy("placeholder")}
                  placeholderTextColor={colors.textMuted}
                  style={[styles.input, textDir(rtl)]}
                  value={draft.name}
                />
              </View>
              <NavRow
                icon="options-outline"
                label={copy("preset")}
                trailing={customRolePresetName(draft.base_role)}
                isRTL={rtl}
                disabled={locked || Boolean(draft.id)}
                onPress={() => setPresetPicker(true)}
                isLast
              />
              <EmptyHint label={copy("presetHelp")} isRTL={rtl} />
              {draft.base_role === "clerk" || draft.base_role === "viewer" ? (
                <View>
                  <SectionHeader label={copy("visibility")} isRTL={rtl} />
                  {visibilityFields.map((key) => (
                    <View key={key} style={[styles.switchRow, rowDir(rtl)]}>
                      <Text style={[styles.switchLabel, textDir(rtl)]}>{copy(key)}</Text>
                      <Switch
                        accessibilityLabel={copy(key)}
                        disabled={locked || (key === "hide_totals" && visibility.own_entries_only)}
                        value={!visibility[key]}
                        onValueChange={(visible) => {
                          const next = { ...visibility, [key]: !visible };
                          if (next.own_entries_only) next.hide_totals = true;
                          setDraft({ ...draft, visibility: next });
                        }}
                        trackColor={{ false: colors.borderDefault, true: primary.color }}
                      />
                    </View>
                  ))}
                  <View style={styles.panel}>
                    <Text style={[styles.hint, textDir(rtl)]}>{copy("visibilityHelp")}</Text>
                    {limited ? (
                      <Text style={[styles.hint, textDir(rtl)]}>{copy("limitedHelp")}</Text>
                    ) : null}
                  </View>
                </View>
              ) : null}
              {permissionGroups.map((group) => {
                const permissions = group.permissions.filter((permission) =>
                  allowed.has(permission),
                );
                if (!permissions.length) return null;
                return (
                  <View key={group.label}>
                    <SectionHeader label={copy(group.label)} isRTL={rtl} />
                    {permissions.map((permission) => (
                      <View key={permission} style={[styles.switchRow, rowDir(rtl)]}>
                        <Text style={[styles.switchLabel, textDir(rtl)]}>{copy(permission)}</Text>
                        <Switch
                          accessibilityLabel={copy(permission)}
                          disabled={locked}
                          onValueChange={(enabled) =>
                            setDraft({
                              ...draft,
                              permissions: enabled
                                ? [...new Set([...draft.permissions, permission])]
                                : draft.permissions.filter((value) => value !== permission),
                            })
                          }
                          value={draft.permissions.includes(permission)}
                          trackColor={{ false: colors.borderDefault, true: primary.color }}
                        />
                      </View>
                    ))}
                  </View>
                );
              })}
              <View style={styles.panel}>
                <Button
                  label={t("entry.save")}
                  onPress={saveDraft}
                  disabled={locked || !draft.name.trim()}
                  loading={busy}
                  wrapLabel
                />
              </View>
              {persistedDraft ? (
                <NavRow
                  icon="trash-outline"
                  label={copy("delete")}
                  hint={deleteBlocked ? copy("deleteAssigned") : undefined}
                  hintLines={3}
                  isRTL={rtl}
                  danger
                  disabled={locked || deleteBlocked}
                  onPress={() => setDeleteTarget(persistedDraft)}
                  isLast
                />
              ) : null}
            </>
          ) : (
            <>
              <View style={styles.panel}>
                <Text style={[styles.label, textDir(rtl)]}>{view.kaataName}</Text>
                <Text style={[styles.hint, textDir(rtl)]}>{copy("intro")}</Text>
                <Button
                  icon="add"
                  label={copy("add")}
                  onPress={() => setDraft(newDraft("clerk"))}
                  disabled={locked || roles.length >= roleLimit}
                  wrapLabel
                />
                {roles.length >= roleLimit ? (
                  <Text style={[styles.hint, textDir(rtl)]}>{copy("limit")}</Text>
                ) : null}
              </View>
              <SectionHeader label={copy("roles")} isRTL={rtl} />
              {roles.length ? (
                roles.map((role, index) => (
                  <NavRow
                    key={role.id}
                    icon="shield-outline"
                    label={role.name}
                    hint={copy("assigned", {
                      count: assignments.filter((assignment) => assignment.role_id === role.id)
                        .length,
                      role: [customRolePresetName(role.base_role), visibilitySummary(role.visibility)]
                        .filter(Boolean).join(" · "),
                    })}
                    hintLines={3}
                    onPress={() => setDraft({ ...role, permissions: [...role.permissions] })}
                    isRTL={rtl}
                    disabled={locked}
                    isLast={index === roles.length - 1}
                  />
                ))
              ) : (
                <EmptyHint label={copy("empty")} isRTL={rtl} />
              )}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      <OptionSheet
        visible={!!(view && draft && presetPicker)}
        title={copy("preset")}
        options={presets.map((preset) => ({ key: preset, label: customRolePresetName(preset) }))}
        selected={draft?.base_role ?? "clerk"}
        onSelect={(preset) => {
          if (draft && !draft.id && !locked && isPreset(preset) && preset !== draft.base_role) {
            setDraft({ ...newDraft(preset), name: draft.name });
          }
          setPresetPicker(false);
        }}
        onDismiss={() => setPresetPicker(false)}
        isRTL={rtl}
      />
      <ConfirmDialog
        visible={!!deleteTarget && !!view && !locked}
        title={copy("delete")}
        description={copy("deleteBody", { name: deleteTarget?.name ?? "" })}
        confirmLabel={copy("delete")}
        destructive
        onConfirm={() => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (target)
            void mutate(
              (session) => deleteCustomRole(vaultId, target.id, session),
              "deleted",
              () => setDraft(null),
            );
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bgDefault },
  fill: { flex: 1 },
  content: { paddingBottom: 24 },
  panel: { paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  label: { ...typography.label, color: colors.textEmphasis },
  hint: { ...typography.body, color: colors.textSubtle },
  input: {
    ...typography.body,
    minHeight: TOUCH_MIN,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    color: colors.textDefault,
  },
  switchRow: {
    alignItems: "center",
    minHeight: TOUCH_MIN,
    paddingHorizontal: 16,
    paddingVertical: 6,
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  switchLabel: { ...typography.body, flex: 1, color: colors.textDefault },
});
