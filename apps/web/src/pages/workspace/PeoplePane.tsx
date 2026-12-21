import { Archive, ArchiveRestore, UsersRound } from "lucide-react";
import { formatBillDate } from "../../lib/customer-dates";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import { metalUnitLabel } from "../../lib/mobile-domain";
import type { WebCustomerGroup, WebPerson } from "../../lib/web-ledger";
import { customerGroupCopy } from "./CustomerGroups";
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
  en: { phone: "Phone", last: "Last entry", status: "Status", clear: "Clear filters" },
  fa: { phone: "تلفون", last: "آخرین ثبت", status: "وضعیت", clear: "پاک کردن فیلترها" },
  ps: { phone: "ټیلیفون", last: "وروستی ثبت", status: "حالت", clear: "فلټرونه پاک کړئ" },
};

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
  const { lang, isRTL } = useI18n();
  const c = workspaceCopy[lang];
  const groups = customerGroupCopy[lang];
  const dir = isRTL ? "rtl" : "ltr";
  const showArchivedToggle = archived || archivedCount > 0;
  const showManageGroups = !archived && canManageGroups && customerGroups !== undefined;
  const labels = columns[lang];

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
      <div className="people-pane-controls">
        <div className="people-pane-heading">
          <h2 id="people-pane-title">{archived ? groups.archived : c.people}</h2>
          <span className="people-pane-count" aria-live="polite">
            {people.length}
          </span>
        </div>
        {(showManageGroups || showArchivedToggle) && (
          <div className="people-pane-tools">
            {showManageGroups && (
              <button type="button" onClick={onManageGroups}>
                <UsersRound aria-hidden="true" />
                {groups.manage}
              </button>
            )}
            {showArchivedToggle && (
              <button type="button" onClick={onToggleArchived}>
                {archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}
                {archived ? groups.active : `${groups.archived} (${archivedCount})`}
              </button>
            )}
          </div>
        )}
        {hasPeople && (
          <label className="people-pane-search" htmlFor="workspace-search">
            <Icon name="search" />
            <span className="sr-only">{c.search}</span>
            <input
              id="workspace-search"
              type="search"
              placeholder={c.search}
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
            />
          </label>
        )}
        {hasPeople && !archived && (
          <>
            {!hideTotals && (
              <div className="people-pane-filters" role="group" aria-label={c.balance}>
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
            <div className="people-pane-selects">
              <SelectField
                aria-label={groups.sort}
                dir={dir}
                value={sort}
                options={SORTS.map((value) => ({ value, label: groups[value] }))}
                onValueChange={(value) => onSortChange(value as PeopleSort)}
              />
              {!!customerGroups?.length && (
                <SelectField
                  aria-label={groups.title}
                  dir={dir}
                  value={groupFilter}
                  options={[
                    { value: "", label: groups.all },
                    { value: "ungrouped", label: groups.ungrouped },
                    ...customerGroups.map(({ id, name }) => ({
                      value: `group:${id}`,
                      label: name,
                    })),
                  ]}
                  onValueChange={onGroupChange}
                />
              )}
            </div>
          </>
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
                          ({ currency, balance }) => {
                            const tone =
                              balance > 0n ? "collect" : balance < 0n ? "pay" : "settled";
                            return (
                              <span className="people-pane-balance" data-tone={tone} key={currency}>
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
              {labels.clear}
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
