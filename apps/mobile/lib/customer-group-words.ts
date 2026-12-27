// What a group's pages say when something went wrong, and before it is deleted.
import type { CustomerGroup } from "./customer-groups";
import { RoleGateRejectionError } from "./event-log";
import { t } from "./i18n";
import type { RecordQuestion } from "./record-view";

export function groupErrorText(error: unknown): string {
  if (error instanceof RoleGateRejectionError) return t("entry.roleDenied");
  const code = error instanceof Error ? error.message : null;
  if (code === "invalid_group_name") return t("groups.nameInvalid");
  if (code === "duplicate_group_name") return t("groups.nameDuplicate");
  return t("entry.saveFailed");
}

/** A deleted group can't come back: the other phones forget its members too. */
export function deleteGroupQuestion(group: CustomerGroup): RecordQuestion {
  const count = group.member_count;
  return {
    title: { key: "askDeleteGroup", values: { name: { text: group.name } } },
    about: null,
    body: [
      ...(count === 1
        ? [{ key: "groupBodyOne" as const }]
        : count > 1
          ? [{ key: "groupBody" as const, values: { count: { text: String(count) } } }]
          : []),
      { key: "cantUndo" },
    ],
    confirm: "delete",
    red: true,
    undo: false,
  };
}
