import { ArrowRight, MonitorSmartphone, Search, UsersRound, type LucideIcon } from "lucide-react";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { shownAccountNumber } from "../../lib/web-account";
import { AdminNavigation } from "./admin-navigation";
import { customerURL } from "./customers";
import { useAdminDirectory } from "./directory";
import { Dialog } from "./kit/parts";
import { normalizeSearch, phoneDigits, searchable, searchFor, type Searchable } from "./search";

type SearchPage = { id: string; label: string; group: string; icon: LucideIcon };
type SearchResult = {
  href: string;
  label: string;
  detail: readonly string[];
  icon: LucideIcon;
  fields: Searchable;
  exact?: readonly string[];
};

const PAGE_TERMS: Record<string, string> = {
  today: "tasks follow-ups reminders",
  overview: "overview reports dashboard analytics daily active installs landing pages conversion",
  users: "users customers accounts signed out devices",
  billing: "payments invoice receipts grants checkout hesabpay subscriptions",
  "product-usage": "inventory roznamcha hawala",
  links: "campaigns acquisition attribution qr clicks signups",
  sponsorships: "promotions ads sponsorship",
  "sponsor-analytics": "ads impressions clicks",
  "gold-sales": "gold upgrade checkout destination whatsapp telegram drafts",
  "message-templates": "whatsapp templates preferences language",
};

export function AdminSearch({
  pages,
  onClose,
}: {
  pages: readonly SearchPage[];
  onClose: () => void;
}) {
  const directory = useAdminDirectory();
  const navigation = useContext(AdminNavigation);
  const [text, setText] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const query = normalizeSearch(text);
  const matches = searchFor(query);
  const people = useMemo<SearchResult[]>(() => [
    ...(directory.data?.accounts || []).filter((person) => !person.excluded).map((person) => ({
      href: customerURL(person.account_id),
      label: person.ledger_name || person.name || person.shop_name || person.email || "Unnamed account",
      detail: [person.shop_name, person.ledger_phone || person.email || person.account_number || ""]
        .filter(Boolean),
      icon: UsersRound,
      fields: searchable([
        person.ledger_name,
        person.name,
        person.shop_name,
        person.email,
        person.account_id,
        person.account_number && `ID ${shownAccountNumber(person.account_number)}`,
      ], person.ledger_phone, person.account_number),
      exact: [normalizeSearch(person.email), person.account_number || "", phoneDigits(person.ledger_phone)],
    })),
    ...(directory.data?.anonymous || []).map((install) => ({
      href: "/users?install=" + encodeURIComponent(install.install_id),
      label: install.self_name || install.shop_name || install.self_phone,
      detail: [install.shop_name, install.self_phone, "Signed out"].filter(Boolean),
      icon: MonitorSmartphone,
      fields: searchable([install.self_name, install.shop_name, install.install_id], install.self_phone),
      exact: [phoneDigits(install.self_phone)],
    })),
  ], [directory.data]);
  const destinations: SearchResult[] = pages.map((page) => ({
    href: "/" + page.id,
    label: page.label,
    detail: page.group ? [page.group] : [],
    icon: page.icon,
    fields: searchable([page.label, page.group, PAGE_TERMS[page.id]]),
  }));
  const pageResults = query ? destinations.filter(({ fields }) => matches(fields)).slice(0, 5) : destinations.slice(0, 6);
  const exactMatch = (result: SearchResult) =>
    result.exact?.some((value) => value && (value === query || value === digits));
  const digits = /^[+\d .()-]+$/.test(query) ? phoneDigits(query) : "";
  const peopleResults = query.length >= 2
    ? people
        .filter(({ fields }) => matches(fields))
        .sort((a, b) => Number(!!exactMatch(b)) - Number(!!exactMatch(a)))
        .slice(0, 8)
    : [];
  const results = [...peopleResults, ...pageResults];
  const selected = Math.min(activeIndex, results.length - 1);

  function open(result: SearchResult) {
    onClose();
    navigation?.open(result.href);
  }

  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    if (list.current && selected >= 0) {
      list.current.children.item(selected)?.scrollIntoView({ block: "nearest" });
    }
  }, [selected]);

  const searchPeople = query.length >= 2;
  const noPeople = searchPeople && !peopleResults.length;
  return (
    <Dialog title="Search admin" onClose={onClose}>
      <div className="ka-admin-command">
        <label className="ka-admin-command-input">
          <Search aria-hidden="true" />
          <input
            ref={input}
            type="text"
            role="combobox"
            aria-label="Search pages or people"
            aria-expanded={results.length > 0}
            aria-controls="admin-search-results"
            aria-autocomplete="list"
            aria-activedescendant={selected >= 0 ? `admin-search-option-${selected}` : undefined}
            autoComplete="off"
            autoFocus
            placeholder="Name, phone, email, account ID or page"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || !results.length) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const direction = event.key === "ArrowDown" ? 1 : -1;
                setActiveIndex((selected + direction + results.length) % results.length);
              }
              if (event.key === "Enter") {
                event.preventDefault();
                open(results[selected]);
              }
            }}
          />
        </label>
        <div
          ref={list}
          id="admin-search-results"
          role="listbox"
          aria-label="Search results"
          className="ka-admin-command-results"
        >
          {results.map(({ href, label, detail, icon: Icon }, index) => (
            <div
              id={`admin-search-option-${index}`}
              key={href}
              role="option"
              aria-selected={selected === index}
              className="ka-admin-command-option"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => open(results[index])}
            >
              <Icon aria-hidden="true" />
              <span>
                <bdi>{label}</bdi>
                {detail.length > 0 && (
                  <small>
                    {detail.map((line, i) => (
                      <span key={i}>
                        {i > 0 && " · "}
                        <bdi dir={line.startsWith("+") ? "ltr" : "auto"}>{line}</bdi>
                      </span>
                    ))}
                  </small>
                )}
              </span>
              <ArrowRight aria-hidden="true" />
            </div>
          ))}
        </div>
        {noPeople && (
          <div className="ka-admin-command-status" role="status">
            {directory.isError ? (
              <>Couldn’t load people. <button type="button" className="ka-link" onClick={() => void directory.refetch()}>Retry</button></>
            ) : directory.isPending ? "Looking up people…" : directory.data === null ? (
              <>People search is unavailable. <a href="/users" className="ka-link" onClick={onClose}>Open People</a></>
            ) : pageResults.length ? "No matching people." : "No matching people or pages."}
          </div>
        )}
      </div>
    </Dialog>
  );
}
