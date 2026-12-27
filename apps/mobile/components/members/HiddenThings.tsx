import { membersText, type MembersKey } from "../../lib/members-copy";
import { normalVisibility } from "../../lib/member-lines";
import type { VaultVisibility } from "../../lib/vault-api";
import { SwitchRow } from "./AccessRow";

const THINGS: { field: keyof VaultVisibility; label: MembersKey }[] = [
  { field: "own_entries_only", label: "others" },
  { field: "hide_totals", label: "totals" },
  { field: "hide_members", label: "memberList" },
];

/** Three things that can be hidden. On means they see it. */
export function HiddenThings(props: {
  /** A viewer writes nothing: "only their own" would be an empty page. */
  viewer: boolean;
  visibility: VaultVisibility;
  disabled?: boolean;
  onChange: (next: VaultVisibility) => void;
  isRTL: boolean;
}) {
  const v = normalVisibility(props.visibility);
  return (
    <>
      {THINGS.filter((thing) => !props.viewer || thing.field !== "own_entries_only").map(
        ({ field, label }) => {
          const comesAlong = field === "hide_totals" && v.own_entries_only;
          return (
            <SwitchRow
              key={field}
              label={membersText(label)}
              line={comesAlong ? membersText("totalsToo") : null}
              on={!v[field]}
              disabled={props.disabled || comesAlong}
              // Turning one on never gives back another that was hidden too.
              onChange={(on) => props.onChange(normalVisibility({ ...v, [field]: !on }))}
              isRTL={props.isRTL}
            />
          );
        },
      )}
    </>
  );
}
