import { useEffect, useRef, useState } from "react";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import { metalUnitLabel, transferCopy } from "../../lib/mobile-domain";
import { isTransferAccount } from "../../lib/web-transfer";
import { openWebRouteDialog } from "../../lib/web-route-dialog";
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

type PeoplePaneProps = {
  people: readonly WebPerson[];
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
  onQueryChange: (query: string) => void;
  onFilterChange: (filter: BalanceFilter) => void;
  onSortChange: (sort: PeopleSort) => void;
  onGroupChange: (group: string) => void;
  onManageGroups: () => void;
  onToggleArchived: () => void;
  onSelect: (id: string, trigger: HTMLButtonElement) => void;
  transfer?: { disabled: boolean; gold: boolean; onOpen: (person: WebPerson) => void };
};

export function PeoplePane({
  people,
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
  onQueryChange,
  onFilterChange,
  onSortChange,
  onGroupChange,
  onManageGroups,
  onToggleArchived,
  onSelect,
  transfer,
}: PeoplePaneProps) {
  const { lang, isRTL, t } = useI18n();
  const c = workspaceCopy[lang];
  const groups = customerGroupCopy[lang];
  const dir = isRTL ? "rtl" : "ltr";
  const showArchivedToggle = archived || archivedCount > 0;
  const showManageGroups = !archived && canManageGroups && customerGroups !== undefined;
  const [menuID, setMenuID] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  const menu =
    transfer && people.find((row) => row.relationship_id === menuID && isTransferAccount(row));
  function cancelPress() {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  }
  function subtitle(person: WebPerson) {
    const badge = sharingBadge(person);
    if (badge) return <small>{c[badge]}</small>;
    return person.phone_e164 ? (
      <small>
        <bdi>{person.phone_e164}</bdi>
      </small>
    ) : null;
  }
  useEffect(() => cancelPress, []);
  useEffect(() => {
    if (dialog.current && menuID) return openWebRouteDialog(dialog.current);
  }, [menuID, !!menu]);

  return (
    <section className="people-pane" aria-labelledby="people-pane-title">
      <div className="people-pane-controls">
        <div className="people-pane-heading">
          <h2 id="people-pane-title">{archived ? groups.archived : c.people}</h2>
          <span className="people-pane-count">{people.length}</span>
        </div>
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
        {!archived && (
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
        {(showManageGroups || showArchivedToggle) && (
          <div className="people-pane-tools">
            {showManageGroups && (
              <button type="button" onClick={onManageGroups}>
                {groups.manage}
              </button>
            )}
            {showArchivedToggle && (
              <button type="button" onClick={onToggleArchived}>
                {archived ? groups.active : `${groups.archived} (${archivedCount})`}
              </button>
            )}
          </div>
        )}
      </div>

      {people.length > 0 ? (
        <ul className="people-pane-list" role="list">
          {people.map((person) => (
            <li key={person.relationship_id}>
              <button
                type="button"
                className="people-pane-row"
                aria-pressed={selectedId === person.relationship_id}
                onPointerDown={(event) => {
                  cancelPress();
                  if (
                    !transfer ||
                    !isTransferAccount(person) ||
                    !event.isPrimary ||
                    event.button !== 0
                  )
                    return;
                  press.current = {
                    x: event.clientX,
                    y: event.clientY,
                    timer: window.setTimeout(() => setMenuID(person.relationship_id), 500),
                  };
                }}
                onPointerMove={(event) => {
                  const start = press.current;
                  if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10)
                    cancelPress();
                }}
                onPointerUp={cancelPress}
                onPointerLeave={cancelPress}
                onPointerCancel={cancelPress}
                onContextMenu={(event) => {
                  if (!transfer || !isTransferAccount(person)) return;
                  event.preventDefault();
                  cancelPress();
                  setMenuID(person.relationship_id);
                }}
                onClick={(event) => {
                  if (!menu) onSelect(person.relationship_id, event.currentTarget);
                }}
              >
                <span className="people-pane-avatar" aria-hidden="true">
                  {Array.from(person.name.trim())[0]?.toLocaleUpperCase(lang)}
                </span>
                <span className="people-pane-identity">
                  <strong>
                    <bdi>{person.name}</bdi>
                  </strong>
                  {subtitle(person)}
                </span>
                {hideTotals ||
                (person.read_only_reason === "shared_tab" && !person.shared) ? null : (
                  <span className="people-pane-balances">
                    {personBalances(balances, person.relationship_id, defaultCurrency).map(
                      ({ currency, balance }) => {
                        const tone = balance > 0n ? "collect" : balance < 0n ? "pay" : "settled";
                        return (
                          <span className="people-pane-balance" data-tone={tone} key={currency}>
                            <strong>
                              <bdi dir="ltr">
                                {money(balance)} <small>{metalUnitLabel(currency)}</small>
                              </bdi>
                            </strong>
                            <span>{c[tone]}</span>
                          </span>
                        );
                      },
                    )}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="people-pane-empty">
          <p>{hasPeople ? c.noResults : archived ? groups.emptyArchived : c.noPeople}</p>
          {(!archived || hasPeople) && <span>{hasPeople ? c.noResultsText : c.noPeopleText}</span>}
        </div>
      )}
      {menu && transfer && (
        <dialog
          ref={dialog}
          className="workspace-dialog"
          aria-labelledby="customer-menu-title"
          onCancel={() => setMenuID("")}
        >
          <div className="workspace-dialog-heading">
            <h2 id="customer-menu-title" dir="auto">
              {menu.name}
            </h2>
            <button
              type="button"
              className="workspace-icon-button"
              aria-label={c.close}
              onClick={() => setMenuID("")}
            >
              <Icon name="close" />
            </button>
          </div>
          <button
            type="button"
            className="workspace-button w-full"
            disabled={transfer.disabled}
            aria-haspopup="dialog"
            onClick={() => {
              setMenuID("");
              transfer.onOpen(menu);
            }}
          >
            <Icon name="transfer" /> {transferCopy[lang].title}
            {!transfer.gold && <small>{t("pricing.pro.name")}</small>}
          </button>
        </dialog>
      )}
    </section>
  );
}
