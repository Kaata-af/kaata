import { Check, UserPlus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { billBookCopy } from "../../lib/mobile-domain";
import { normalizeWebCustomerNumber } from "../../lib/web-customer-numbers";
import type { WebPerson } from "../../lib/web-ledger";
import { customerContact } from "./CustomerNumber";
import { posCopy } from "./inventory-pos-copy";
import { SearchField } from "./ListToolbar";
import { MenuSheet, type Panel } from "./MenuSheet";
import { asciiDigits } from "./model";

/** Who buys: everyone with a private account, plus walk-in customers and new ones. */
export function CustomerMenu({
  people,
  showNumbers,
  value,
  panel,
  trigger,
  onChange,
  onAdd,
}: {
  people: readonly WebPerson[];
  showNumbers: boolean;
  value?: string;
  panel: Panel;
  trigger: ReactNode;
  onChange: (person: WebPerson | null) => void;
  onAdd?: (name: string) => void;
}) {
  const { lang } = useI18n();
  const b = billBookCopy[lang];
  const [query, setQuery] = useState("");
  useEffect(() => {
    if (panel.open) setQuery("");
  }, [panel.open]);
  const chosen = people.some((person) => person.user_id === value);
  const term = query.trim().toLocaleLowerCase(lang);
  const digits = asciiDigits(term).replace(/\D/g, "");
  const number = showNumbers && normalizeWebCustomerNumber(term);
  const exact = (person: WebPerson) => !!number && number === person.customer_number;
  const matches = people.filter(
    (person) =>
      exact(person) ||
      person.name.toLocaleLowerCase(lang).includes(term) ||
      (digits.length > 2 && person.phone_e164?.includes(digits.replace(/^0+/, ""))),
  );
  if (number) matches.sort((a, b) => Number(exact(b)) - Number(exact(a)));
  const choose = (person: WebPerson | null) => {
    panel.dismiss();
    onChange(person);
  };
  return (
    <MenuSheet
      label={b.chooseAccount}
      panel={panel}
      align="start"
      className="pos-customers"
      trigger={trigger}
    >
      <SearchField
        label={b.accountSearch}
        latinDigits={showNumbers}
        value={query}
        onChange={setQuery}
      />
      <div className="pos-customer-list">
        {!term && (
          <button
            type="button"
            className="nav-menu-row"
            aria-pressed={!chosen}
            onClick={() => choose(null)}
          >
            <span className="nav-menu-text">{b.walkIn}</span>
            {!chosen && <Check />}
          </button>
        )}
        {matches.slice(0, 80).map((person) => (
          <button
            key={person.user_id}
            type="button"
            className="nav-menu-row"
            aria-pressed={person.user_id === value}
            onClick={() => choose(person)}
          >
            <span className="nav-menu-text">
              <bdi>{person.name}</bdi>
              {customerContact(person, showNumbers) && (
                <small>
                  <bdi dir="ltr">{customerContact(person, showNumbers)}</bdi>
                </small>
              )}
            </span>
            {person.user_id === value && <Check />}
          </button>
        ))}
      </div>
      {onAdd && (
        <button
          type="button"
          className="nav-menu-row nav-create"
          onClick={() => {
            panel.dismiss();
            onAdd(query.trim());
          }}
        >
          <UserPlus />
          <span className="nav-menu-text">
            {posCopy[lang].newCustomer}
            {query.trim() && (
              <small>
                <bdi>{query.trim()}</bdi>
              </small>
            )}
          </span>
        </button>
      )}
    </MenuSheet>
  );
}
