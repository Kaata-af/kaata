import { Archive, UsersRound } from "lucide-react";
import { formatBillDate } from "../../lib/customer-dates";
import { useI18n } from "../../lib/i18n";
import { metalUnitLabel } from "../../lib/mobile-domain";
import type { WebCustomerGroup, WebPerson } from "../../lib/web-ledger";
import { customerGroupCopy } from "./CustomerGroups";
import { FilterChip, FilterMenu, listCopy, MoreMenu, SearchField } from "./ListToolbar";
import { MenuChoices } from "./MenuSheet";
import { Icon } from "./WorkspaceUI";
import { workspaceCopy } from "./copy";
import {
  money,
  personBalances,
  sharingBadge,
  type BalanceFilter,
  type PeopleSort,
  type PersonBalanceMap,
} from "./model";
import "./PeoplePane.css";

const FILTERS: readonly BalanceFilter[] = ["all", "collect", "pay", "settled"];
const SORTS: readonly PeopleSort[] = ["recent", "name_asc", "name_desc", "oldest"];
const columns = {
  en: { phone: "Phone", last: "Last entry", status: "Status" },
  fa: { phone: "تلفون", last: "آخرین ثبت", status: "وضعیت" },
  ps: { phone: "ټیلیفون", last: "وروستی ثبت", status: "حالت" },
};

function toneOf(balance: bigint) {
  return balance > 0n ? "collect" : balance < 0n ? "pay" : "settled";
}

type PeoplePaneProps = {
  people: readonly WebPerson[];
  showActivity: boolean;
  hideTotals: boolean;
  balances: PersonBalanceMap;
  defaultCurrency: string;
  customerGroups?: readonly WebCustomerGroup[];
  groupFilter: string;
  query: string;
  filter: BalanceFilter;
  sort: PeopleSort;
  archived: boolean;
  archivedCount: number;
  hasPeople: boolean;
  selectedId: string | null;
  canManageGroups: boolean;
  onAdd?: () => void;
  onQueryChange: (query: string) => void;
  onFilterChange: (filter: BalanceFilter) => void;
  onSortChange: (sort: PeopleSort) => void;
  onGroupChange: (group: string) => void;
  onManageGroups: () => void;
  onToggleArchived: () => void;
  onSelect: (id: string, trigger: HTMLButtonElement) => void;
};

export function PeoplePane({
  people,
  showActivity,
  hideTotals,
  balances,
  defaultCurrency,
  customerGroups,
  groupFilter,
  query,
  filter,
  sort,
  archived,
  archivedCount,
  hasPeople,
  selectedId,
  canManageGroups,
  onAdd,
  onQueryChange,
  onFilterChange,
  onSortChange,
  onGroupChange,
  onManageGroups,
  onToggleArchived,
  onSelect,
}: PeoplePaneProps) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const groups = customerGroupCopy[lang];
  const showManageGroups = canManageGroups && customerGroups !== undefined;
  const labels = columns[lang];
  const groupOptions = customerGroups?.length
    ? [
        { value: "", label: groups.all },
        { value: "ungrouped", label: groups.ungrouped },
        ...customerGroups.map(({ id, name }) => ({ value: `group:${id}`, label: name })),
      ]
    : [];
  const activeGroup = groupFilter
    ? groupOptions.find((option) => option.value === groupFilter)
    : undefined;

  function resetFilters() {
    onFilterChange("all");
    onGroupChange("");
    onQueryChange("");
    document.getElementById("workspace-search")?.focus();
  }

  return (
    <section
      className="people-pane"
      aria-labelledby="people-pane-title"
      data-activity={showActivity}
      data-totals={!hideTotals}
    >
      <div className="workspace-toolbar people-pane-controls">
        <div className="workspace-toolbar-heading">
          {archived && (
            <button
              type="button"
              className="workspace-button icon-only"
              aria-label={groups.active}
              title={groups.active}
              onClick={onToggleArchived}
            >
              <Icon name="back" />
            </button>
          )}
          <h2 id="people-pane-title">{archived ? groups.archived : c.people}</h2>
          <span className="workspace-tally" aria-live="polite">
            {people.length}
          </span>
        </div>
        {hasPeople && !archived && !hideTotals && (
          <div className="workspace-segments" role="group" aria-label={c.balance}>
            {FILTERS.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={filter === item}
                onClick={() => onFilterChange(item)}
              >
                {c[item]}
              </button>
            ))}
          </div>
        )}
        {hasPeople && (
          <SearchField
            id="workspace-search"
            label={c.search}
            value={query}
            onChange={onQueryChange}
          />
        )}
        {hasPeople && !archived && (
          <FilterMenu count={activeGroup ? 1 : 0}>
            {(close) => (
              <>
                <MenuChoices
                  title={groups.sort}
                  value={sort}
                  options={SORTS.map((value) => ({ value, label: groups[value] }))}
                  onChange={(value) => {
                    onSortChange(value as PeopleSort);
                    close();
                  }}
                />
                {groupOptions.length > 0 && (
                  <MenuChoices
                    title={groups.title}
                    value={groupFilter}
                    options={groupOptions}
                    onChange={(value) => {
                      onGroupChange(value);
                      close();
                    }}
                  />
                )}
              </>
            )}
          </FilterMenu>
        )}
        {!archived && (showManageGroups || archivedCount > 0) && (
          <MoreMenu>
            {(close) => (
              <>
                {showManageGroups && (
                  <button
                    type="button"
                    className="nav-menu-row"
                    onClick={() => {
                      close();
                      onManageGroups();
                    }}
                  >
                    <UsersRound aria-hidden="true" />
                    {groups.manage}
                  </button>
                )}
                {archivedCount > 0 && (
                  <button
                    type="button"
                    className="nav-menu-row"
                    onClick={() => {
                      close();
                      onToggleArchived();
                    }}
                  >
                    <Archive aria-hidden="true" />
                    <span className="nav-menu-text">{groups.archived}</span>
                    <small>{archivedCount}</small>
                  </button>
                )}
              </>
            )}
          </MoreMenu>
        )}
        {!archived && activeGroup && (
          <div className="workspace-chips">
            <FilterChip
              label={activeGroup.label}
              icon={<UsersRound aria-hidden="true" />}
              onClear={() => onGroupChange("")}
            />
          </div>
        )}
      </div>

      {people.length > 0 ? (
        <div className="people-pane-results">
          <div className="people-pane-columns" aria-hidden="true">
            <span>{c.name}</span>
            <span className="people-phone">{labels.phone}</span>
            {showActivity && <span>{labels.last}</span>}
            {!hideTotals && (
              <span className="people-pane-balance-heading">
                <span>{labels.status}</span>
                {c.balance}
              </span>
            )}
          </div>
          <ul className="people-pane-list" role="list">
            {people.map((person) => {
              const badge = sharingBadge(person);
              return (
                <li key={person.relationship_id}>
                  <button
                    type="button"
                    className="people-pane-row"
                    aria-pressed={selectedId === person.relationship_id}
                    onClick={(event) => onSelect(person.relationship_id, event.currentTarget)}
                  >
                    <span className="people-pane-avatar" aria-hidden="true">
                      {Array.from(person.name.trim())[0]?.toLocaleUpperCase(lang)}
                    </span>
                    <span className="people-pane-identity">
                      <strong>
                        <bdi>{person.name}</bdi>
                      </strong>
                      {badge && <small>{c[badge]}</small>}
                      {!badge && person.phone_e164 && (
                        <small className="people-inline-phone">
                          <bdi dir="ltr">{person.phone_e164}</bdi>
                        </small>
                      )}
                    </span>
                    <span className="people-phone">
                      <span className="sr-only">{labels.phone} </span>
                      <bdi dir="ltr">{person.phone_e164 || "—"}</bdi>
                    </span>
                    {showActivity && (
                      <span className="people-date">
                        <span className="sr-only">{labels.last} </span>
                        {person.last_entry_at
                          ? formatBillDate(person.last_entry_at, lang, "gregorian")
                          : "—"}
                      </span>
                    )}
                    {hideTotals ||
                    (person.read_only_reason === "shared_tab" && !person.shared) ? null : (
                      <span className="people-pane-balances">
                        {personBalances(balances, person.relationship_id, defaultCurrency).map(
                          ({ currency, balance }, index, all) => {
                            const tone = toneOf(balance);
                            return (
                              <span
                                className="people-pane-balance"
                                data-tone={tone}
                                // On narrow screens one label covers a run of the same direction.
                                data-same-after={
                                  index < all.length - 1 && toneOf(all[index + 1].balance) === tone
                                }
                                key={currency}
                              >
                                <strong>
                                  <bdi dir="ltr">
                                    {money(balance)} <small>{metalUnitLabel(currency)}</small>
                                  </bdi>
                                </strong>
                                <span>
                                  {tone !== "settled" && (
                                    <Icon name={tone === "collect" ? "down" : "up"} />
                                  )}
                                  {c[tone]}
                                </span>
                              </span>
                            );
                          },
                        )}
                      </span>
                    )}
                    <Icon name="chevron" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <div className="people-pane-empty">
          <Icon name={hasPeople ? "search" : "people"} />
          <p>{hasPeople ? c.noResults : archived ? groups.emptyArchived : c.noPeople}</p>
          {(!archived || hasPeople) && <span>{hasPeople ? c.noResultsText : c.noPeopleText}</span>}
          {hasPeople && (
            <button className="workspace-button" type="button" onClick={resetFilters}>
              {listCopy[lang].clear}
            </button>
          )}
          {!hasPeople && !archived && onAdd && (
            <button className="workspace-button primary" type="button" onClick={onAdd}>
              <Icon name="plus" /> {c.newPerson}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
