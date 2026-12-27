// The tallies of one part of a shared account, with the lines where it was settled.
// Closed, a row says how much, which side and how it stands. Who wrote it, who
// answered and what for stands in the opened one.
import { useMemo, useState, type ReactNode } from "react";
import { editCopy } from "../../lib/mobile-domain";
import type { WebTab, WebTabEntry, WebTabResponse } from "../../lib/web-tabs";
import { personProfileCopy } from "./person-profile-copy";
import { sharedTalliesCopy, type SharedTalliesCopy } from "./shared-tallies-copy";
import { sharedPeriodHistory } from "./shared-tallies-model";
import { wantsTallyHint } from "./tally-hint";
import { TallyList, TallyRow, type TallyRowParts, type TallyRowProps } from "./TallyRow";

export function partyName(tab: WebTab, role: "a" | "b", c: SharedTalliesCopy) {
  return (
    tab.parties[role]?.account_name ||
    tab.parties[role]?.label ||
    (tab.you === role ? c.you : c.other)
  );
}

export function SharedTallyRows({
  period,
  rows,
  rowOf,
  lost,
  lostRowOf,
  locked,
  tools,
  more,
  canChange,
  date,
  lang,
}: {
  period: WebTabResponse;
  /** From `useSharedTallies`, with the ones that were just deleted. */
  rows: readonly WebTabEntry[];
  rowOf: (entry: WebTabEntry) => TallyRowProps;
  /** My new tallies that the account did not take. */
  lost: readonly WebTabEntry[];
  lostRowOf: (entry: WebTabEntry) => TallyRowProps;
  locked: boolean;
  /** Small buttons on the line, for example its files. */
  tools: (id: string) => ReactNode;
  /** One more button in the opened row, for example its products. */
  more: (entry: WebTabEntry) => ReactNode;
  /** This person can edit or delete here, so the hint is for them. */
  canChange: boolean;
  date: (stamp: number) => string;
  lang: "en" | "fa" | "ps";
}) {
  const c = sharedTalliesCopy[lang];
  const roles: Partial<Record<string, string>> = personProfileCopy[lang].roles;
  const { tab, entries } = period;
  const history = useMemo(
    () => sharedPeriodHistory({ ...period, entries: [...rows] }),
    [period, rows],
  );
  const parts = useMemo<TallyRowParts>(() => {
    const all = new Map([...entries, ...rows].map((entry) => [entry.id, entry]));
    return {
      tools,
      details: (id) => {
        const entry = all.get(id);
        if (!entry) return null;
        const end = entry.voided_by_entry_id ? all.get(entry.voided_by_entry_id) : null;
        const line = (label: string, name?: string | null, role?: string | null, at?: number) => (
          <p className="shared-entry-evidence">
            {label} · <bdi>{name}</bdi>
            {role && roles[role] ? ` · ${roles[role]}` : ""}
            {at ? ` · ${date(at)}` : ""}
          </p>
        );
        return (
          <>
            {line(
              c.by,
              entry.author_name || partyName(tab, entry.created_by, c),
              entry.author_member_role,
            )}
            {entry.reviewer_name &&
              line(c.reviewedBy, entry.reviewer_name, entry.reviewer_member_role)}
            {end &&
              line(
                entry.replaced_by_entry_id ? c.correctedBy : c.deletedBy,
                end.author_name || partyName(tab, end.created_by, c),
                end.author_member_role,
                end.created_at_ms,
              )}
            {entry.dispute_reason && <p dir="auto">{entry.dispute_reason}</p>}
            {more(entry)}
          </>
        );
      },
    };
  }, [entries, rows, tab, c, roles, tools, more, date]);
  // It is there from the first frame or not at all.
  const [wanted] = useState(wantsTallyHint);

  const list = history.length ? (
    <TallyList hint={wanted && canChange ? editCopy[lang].tapHint : undefined}>
      {history.map((item) =>
        item.kind === "settlement" ? (
          <li key={`settlement:${item.settlement.id}`} className="shared-settlement">
            <span>{c.settled}</span>
            <time>{date(item.settlement.settled_at_ms)}</time>
            {item.settlement.actor_name && <small>{item.settlement.actor_name}</small>}
          </li>
        ) : (
          <TallyRow
            key={item.entry.id}
            {...rowOf(item.entry)}
            parts={parts}
            disabled={locked}
          />
        ),
      )}
    </TallyList>
  ) : (
    <p className="shared-notice">{c.empty}</p>
  );
  return (
    <>
      {lost.length > 0 && (
        <TallyList>
          {lost.map((entry) => (
            <TallyRow key={entry.id} {...lostRowOf(entry)} disabled={locked} />
          ))}
        </TallyList>
      )}
      {list}
    </>
  );
}
