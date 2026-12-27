// The sentences about a person in the Members part, and the own roles behind the
// three "what they see" switches. Pure: no storage, no network.
import { getLocale, t } from "./i18n";
import { memberRoleName, membersCopy, membersText, type MembersKey } from "./members-copy";
import {
  customRolePermissionsForPreset,
  type CustomRolePermission,
  type CustomRolePreset,
  type CustomVaultRole,
} from "./vault-custom-role-policy";
import type { VaultRole } from "./events";
import type { VaultVisibility } from "./vault-api";

export const SEES_EVERYTHING: VaultVisibility = {
  own_entries_only: false,
  hide_totals: false,
  hide_members: false,
};

export function isLimitedVisibility(v?: VaultVisibility | null): boolean {
  return !!v && (v.own_entries_only || v.hide_totals || v.hide_members);
}

const shortLine: Record<VaultRole, MembersKey> = {
  owner: "lineOwner",
  manager: "lineManager",
  editor: "lineEditor",
  clerk: "lineClerk",
  viewer: "lineViewer",
};

/** What is hidden, biggest thing first. Only their own tallies hides totals too. */
export function limitLine(v?: VaultVisibility | null): string | null {
  if (!v) return null;
  if (v.own_entries_only) return membersText("lineOwnOnly");
  if (v.hide_totals) return membersText("lineNoTotals");
  return v.hide_members ? membersText("lineNoMembers") : null;
}

/** The list's second line: the role's name, then one plain sentence. */
export function personLine(person: {
  role: VaultRole;
  state?: "member" | "arriving";
  waitingToSend?: boolean;
  /** Signed out, nothing leaves this phone, with or without internet. */
  signedIn?: boolean;
  ownRole?: { name: string; visibility?: VaultVisibility } | null;
}): { role: string | null; text: string } {
  if (person.state === "arriving") return { role: null, text: membersText("lineArriving") };
  const own = person.role === "owner" ? null : person.ownRole;
  const role = own?.name ?? memberRoleName(person.role);
  if (person.waitingToSend)
    return {
      role,
      text: membersText(person.signedIn === false ? "lineNotSentSignIn" : "lineNotSent"),
    };
  if (own)
    return {
      role,
      text:
        limitLine(own.visibility) ??
        membersText("lineLess", { role: memberRoleName(person.role) }),
    };
  return { role, text: membersText(shortLine[person.role]) };
}

/** Somebody's name for a sentence or a question, or the next best thing. */
export function callName(person: { name: string; email?: string | null }): string {
  if (person.name !== t("members.nameUnavailable")) return person.name;
  return person.email?.includes("@") ? person.email : t("members.confirm.transfer.fallback");
}

const UNSENT_AFTER_MS = 4_000;

/** A role change that is still only on this phone. Online it leaves within a
 *  moment, so nothing is said about it before that moment has passed. */
export function stillUnsent(since: number | null, connected: boolean, now = Date.now()): boolean {
  return since !== null && (!connected || now - since > UNSENT_AFTER_MS);
}

// The server accepts limits only on a clerk or viewer, and only these two
// permissions beside them (backend custom_roles.go, SaveCustomRole).
export function limitedPermissions(base: CustomRolePreset): CustomRolePermission[] {
  return customRolePermissionsForPreset(base).filter(
    (permission) => permission === "entry.create" || permission === "person.add",
  );
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value) => b.includes(value));

export function normalVisibility(v: VaultVisibility): VaultVisibility {
  return { ...v, hide_totals: v.hide_totals || v.own_entries_only };
}

/** The own role that hides exactly this, whoever made it. */
export function findLimitedRole(
  roles: readonly CustomVaultRole[],
  base: CustomRolePreset,
  wanted: VaultVisibility,
): CustomVaultRole | undefined {
  const v = normalVisibility(wanted);
  return roles.find(
    (role) =>
      role.base_role === base &&
      sameSet(role.permissions, limitedPermissions(base)) &&
      !!role.visibility &&
      role.visibility.own_entries_only === v.own_entries_only &&
      role.visibility.hide_totals === v.hide_totals &&
      role.visibility.hide_members === v.hide_members,
  );
}

/** False when the owner switched other things off in this role by hand: the
 *  three switches would give those back without saying so. */
export function switchesFit(role: CustomVaultRole | null): boolean {
  if (!role) return true;
  return sameSet(
    role.permissions,
    isLimitedVisibility(role.visibility)
      ? limitedPermissions(role.base_role)
      : customRolePermissionsForPreset(role.base_role),
  );
}

const NAME_LIMIT = 40;

/** A plain name for a role made by the switches. The server stores it and
 *  refuses reading-direction marks, so none are added here. */
export function limitedRoleName(
  base: CustomRolePreset,
  wanted: VaultVisibility,
  taken: readonly string[],
): string {
  const v = normalVisibility(wanted);
  const key: MembersKey =
    v.own_entries_only && !v.hide_members
      ? "autoOwnOnly"
      : !v.own_entries_only && v.hide_totals && !v.hide_members
        ? "autoNoTotals"
        : !v.hide_totals && v.hide_members
          ? "autoNoMembers"
          : "autoLimited";
  const name = membersCopy[getLocale()][key].replace("{role}", memberRoleName(base));
  const used = new Set(taken.map((value) => value.trim().toLowerCase()));
  for (let number = 1; ; number++) {
    const suffix = number === 1 ? "" : ` ${number}`;
    const value =
      Array.from(name)
        .slice(0, NAME_LIMIT - suffix.length)
        .join("")
        .trim() + suffix;
    if (!used.has(value.toLowerCase())) return value;
  }
}
