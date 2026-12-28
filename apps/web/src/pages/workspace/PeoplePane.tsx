import { Archive, UsersRound } from "lucide-react";
import type { CSSProperties } from "react";
import { formatBillDate } from "../../lib/customer-dates";
import { useI18n } from "../../lib/i18n";
import { editCopy, metalUnitLabel } from "../../lib/mobile-domain";
import type { WebCustomerGroup, WebPerson } from "../../lib/web-ledger";
import { customerGroupCopy } from "./CustomerGroups";
import { FilterChip, FilterMenu, listCopy, MoreMenu, SearchField } from "./ListToolbar";
import { MenuChoices } from "./MenuSheet";
import { UnsentMark } from "./UnsentWork";
import { Icon } from "./WorkspaceUI";
import { workspaceCopy } from "./copy";
import { PickMark, SelectButton } from "./SelectionPanel";
import { selectionCopy } from "./selection-copy";
import { useHoldToSelect, type Selection } from "./use-selection";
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
  en: { phone: "Phone", last: "Last tally", status: "Status" },
  fa: { phone: "تلفون", last: "آخرین ثبت", status: "وضعیت" },
  ps: { phone: "ټیلیفون", last: "وروستی ثبت", status: "حالت" },
};

function toneOf(balance: bigint) {
  return balance > 0n ? "collect" : balance < 0n ? "pay" : "settled";
}

type PeoplePaneProps = {
  people: readonly WebPerson[];
  /** Shared accounts that this person has hidden from the list. */
  hidden?: readonly WebPerson[];
  showActivity: boolean;
  showNumbers?: boolean;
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
  // Missing while a customer is open, and for anyone who cannot remove people.
  selection?: Selection;
  canManageGroups: boolean;
  onAdd?: () => void;
  onQueryChange: (query: string) => void;
  onFilterChange: (filter: BalanceFilter) => void;
  onSortChange: (sort: PeopleSort) => void;
  onGroupChange: (group: string) => void;
  onManageGroups: () => void;
  onToggleArchived: () => void;
  onSelect: (id: string, trigger: HTMLButtonElement) => void;
  /** Back into the list, for a removed or a hidden customer. */
  onBringBack?: (person: WebPerson) => void;
  /** One of them is on its way back. */
  bringing?: boolean;
};

export function PeoplePane({
  people,
  hidden = [],
  showActivity,
  showNumbers,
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
  selection,
  canManageGroups,
  onAdd,
  onQueryChange,
  onFilterChange,
  onSortChange,
  onGroupChange,
  onManageGroups,
  onToggleArchived,
  onSelect,
  onBringBack,
  bringing = false,
}: PeoplePaneProps) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const groups = customerGroupCopy[lang];
  const showManageGroups = canManageGroups && customerGroups !== undefined;
  const picking = !!selection?.active;
  const hold = useHoldToSelect(selection);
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

  const hasMore = !archived && (showManageGroups || archivedCount > 0);
  const moreMenu = (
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
              <span className="nav-menu-text">{editCopy[lang].removedList}</span>
              <small>{archivedCount}</small>
            </button>
          )}
        </>
      )}
    </MoreMenu>
  );

  function resetFilters() {
    onFilterChange("all");
    onGroupChange("");
    onQueryChange("");
    document.getElementById("workspace-search")?.focus();
  }

  /** `back`: the word that brings this customer back into the list. */
  const line = (person: WebPerson, row: number, back?: string) => {
    const badge = sharingBadge(person);
    const id = person.relationship_id;
    const picks = back ? undefined : selection;
    const picking = !!picks?.active;
    const picked = picking && picks.ids.has(id);
    return (
      <li
        key={id}
        data-back={(back && !!onBringBack) || undefined}
        data-pick={picks ? id : undefined}
        data-picked={picked || undefined}
        style={{ "--pick-order": row } as CSSProperties}
      >
        {picks && !picking && (
          <button
            type="button"
            className="pick-handle"
            // The list's own Select button does the same with a keyboard.
            tabIndex={-1}
            aria-label={`${selectionCopy[lang].select} · ${person.name}`}
            onClick={() => picks.start(id)}
          />
        )}
        <button
          type="button"
          className="people-pane-row"
          {...(picking
            ? { role: "checkbox", "aria-checked": picked }
            : { "aria-pressed": selectedId === id })}
          onClick={(event) =>
            picking ? picks.toggle(id, event.shiftKey) : onSelect(id, event.currentTarget)
          }
        >
          <span className="people-pane-avatar pick-slot" aria-hidden="true">
            <span>{Array.from(person.name.trim())[0]?.toLocaleUpperCase(lang)}</span>
            {picks && <PickMark />}
          </span>
          <span className="people-pane-identity">
            <strong>
              <bdi>{person.name}</bdi>
              <UnsentMark id={id} />
            </strong>
            {showNumbers && person.customer_number ? (
              <small>
                <bdi dir="ltr">#{person.customer_number}</bdi>
                {badge ? <> · {c[badge]}</> : person.phone_e164 && (
                  <span className="people-inline-phone"> · <bdi dir="ltr">{person.phone_e164}</bdi></span>
                )}
              </small>
            ) : badge ? (
              <small>{c[badge]}</small>
            ) : person.phone_e164 && (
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
        {back && onBringBack && (
          <button
            type="button"
            className="workspace-button people-bring"
            disabled={bringing}
            aria-label={`${back} · ${person.name}`}
            onClick={() => onBringBack(person)}
          >
            {back}
          </button>
        )}
      </li>
    );
  };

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
          <h2 id="people-pane-title">{archived ? editCopy[lang].removedList : c.people}</h2>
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
            latinDigits={showNumbers}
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
        {(selection || hasMore) && (
          <div className="workspace-more workspace-tools">
            {selection && <SelectButton selection={selection} className="wide-screens" />}
            {hasMore && moreMenu}
          </div>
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
          <ul
            className="people-pane-list"
            role="list"
            data-picking={picking || undefined}
            {...hold}
          >
            {people.map((person, row) =>
              line(person, row, archived ? editCopy[lang].bringBack : undefined),
            )}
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
      {hidden.length > 0 && (
        <details className="person-details people-hidden">
          <summary>
            <Icon name="eye" />
            {editCopy[lang].hiddenList}
            <span className="workspace-tally">{hidden.length}</span>
            <Icon name="chevron" />
          </summary>
          <div className="people-pane-results">
            <ul className="people-pane-list" role="list">
              {hidden.map((person, row) => line(person, row, editCopy[lang].showAgain))}
            </ul>
          </div>
        </details>
      )}
    </section>
  );
}
