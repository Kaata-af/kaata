// "Whose tally is it?" The list takes the place of the form in the same dialog. One
// press chooses and brings the form back.
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { balanceMap } from "../../lib/web-balances";
import { webCustomerNumbersAvailable } from "../../lib/web-customer-numbers";
import { customerContact } from "./CustomerNumber";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import { isTransferAccount } from "../../lib/web-transfer";
import { SearchField } from "./ListToolbar";
import { peopleInView, personBalances } from "./model";
import type { TallyWords } from "./tally-words";
import { Icon } from "./WorkspaceUI";

/** Enough to choose from. Who is not among them is found with the search. */
const SHOWN = 60;

export function TallyPartyPicker({
  ledger,
  current,
  hideTotals,
  words,
  titleId,
  onPick,
  onBack,
}: {
  ledger: WebLedger;
  /** Whose tally it is now. */
  current: string;
  hideTotals: boolean;
  words: TallyWords;
  titleId: string;
  onPick: (person: WebPerson) => void;
  onBack: () => void;
}) {
  const [query, setQuery] = useState("");
  const { lang } = words;
  const showNumbers = webCustomerNumbersAvailable(ledger);
  const heading = useRef<HTMLHeadingElement>(null);
  // The keyboard of a phone comes only when somebody searches.
  useLayoutEffect(() => {
    heading.current?.focus();
    heading.current?.closest("dialog")?.scrollTo?.(0, 0);
  }, []);
  const balances = useMemo(
    () => (hideTotals ? new Map() : balanceMap(ledger.entries, ledger.people)),
    [hideTotals, ledger],
  );
  const people = useMemo(
    () => peopleInView(ledger.people, balances, query, "all", lang, { showNumbers }),
    [ledger.people, balances, query, lang, showNumbers],
  );
  return (
    <div
      role="group"
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        // Escape goes one step back. The dialog itself stays open.
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onBack();
      }}
    >
      <div className="workspace-dialog-heading">
        <div className="workspace-dialog-path">
          <button
            type="button"
            className="workspace-icon-button"
            aria-label={words.edit("close")}
            onClick={onBack}
          >
            <Icon name="back" />
          </button>
          <h2 id={titleId} ref={heading} tabIndex={-1}>
            {words.edit("pickTitle")}
          </h2>
        </div>
      </div>
      <SearchField label={words.edit("pickSearch")} latinDigits={showNumbers} value={query} onChange={setQuery} />
      {people.length > 0 ? (
        <ul className="tally-picker-list" role="list">
          {people.slice(0, SHOWN).map((person) => {
            const open = isTransferAccount(person);
            const chosen = person.relationship_id === current;
            const sums =
              hideTotals || !open
                ? []
                : personBalances(balances, person.relationship_id, "")
                    .filter(({ balance }) => balance !== 0n)
                    .slice(0, 2);
            return (
              <li key={person.relationship_id}>
                <button
                  type="button"
                  disabled={!open}
                  aria-current={chosen || undefined}
                  onClick={() => onPick(person)}
                >
                  <strong>
                    <bdi dir="auto">{person.name}</bdi>
                  </strong>
                  {!open ? (
                    <small>{words.edit("pickShared")}</small>
                  ) : (
                    customerContact(person, showNumbers) && (
                      <small>
                        <bdi dir="ltr">{customerContact(person, showNumbers)}</bdi>
                      </small>
                    )
                  )}
                  {chosen ? (
                    <Icon name="check" />
                  ) : (
                    sums.map(({ currency, balance }) => (
                      <span key={currency} data-side={balance > 0n ? "received" : "gave"}>
                        {words.amount(Number(balance < 0n ? -balance : balance), currency)}
                      </span>
                    ))
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="tally-form-help" role="status">
          {words.edit("pickNone")}
        </p>
      )}
    </div>
  );
}
