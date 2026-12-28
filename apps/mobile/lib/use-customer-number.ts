// The number in the form of a customer: what stands there, who else has it, and what is
// saved. The rules and the reads are lib/customer-numbers.ts. Nothing here stops a save
// for good: a number that is in use is said once and may be used again.
import { useCallback, useEffect, useRef, useState } from "react";
import { customerNumberMatches, nextCustomerNumber, normalizeCustomerNumber } from "./customer-numbers";
import { isLimitedVault } from "./db-tx";
import { toAsciiDigits } from "./digits";
import { useLedgerRefresh } from "./ledger-events";

export type NumberHolder = Awaited<ReturnType<typeof customerNumberMatches>>[number];

/** Long enough that "2" is not looked up on the way to "25". */
const TYPING_MS = 250;

export function useCustomerNumber({
  vaultId,
  personId,
  stored = null,
  first,
  enabled,
}: {
  vaultId: string | null;
  /** The customer who is edited. Left out for a new one. */
  personId?: string;
  /** The number they have now. */
  stored?: string | null;
  /** What was searched for before this form opened. */
  first?: string;
  enabled: boolean;
}) {
  const active = enabled && !!vaultId && !isLimitedVault(vaultId);
  const scope = `${vaultId}:${personId ?? ""}`;
  // undefined: nobody touched it. Then a new customer gets the next number, or none.
  const [draft, setDraft] = useState<{ scope: string; text: string } | null>(() =>
    first === undefined ? null : { scope, text: first },
  );
  const [next, setNext] = useState<{ scope: string; value: string | null | undefined } | null>(null);
  const [found, setFound] = useState<{ key: string; holders: NumberHolder[] } | null>(null);
  const typed = active && draft?.scope === scope ? draft.text : undefined;
  const automatic = active && !personId && next?.scope === scope ? next.value : undefined;
  const before = personId ? (stored ?? "") : (automatic ?? "");
  const text = typed ?? before;
  const number = normalizeCustomerNumber(text);
  const invalid = text.trim() !== "" && number === null;
  const changed = personId ? (invalid || (number ?? "") !== before) : typed !== undefined;
  // The next number is free. Every other one may belong to somebody.
  const asked = active && number && (personId || typed !== undefined) ? number : null;
  const key = `${scope}:${asked}`;
  const holders = asked && found?.key === key ? found.holders : [];
  const latest = useRef(key);
  latest.current = key;

  const look = useCallback(async () => {
    if (!asked || !vaultId) return [];
    // A failed read never stands between a shopkeeper and the save.
    const people = await customerNumberMatches(vaultId, asked, personId).catch(() => []);
    if (latest.current === key) setFound({ key, holders: people });
    return people;
  }, [asked, vaultId, personId, key]);
  useEffect(() => {
    if (!asked) return;
    const timer = setTimeout(() => void look(), typed === undefined ? 0 : TYPING_MS);
    return () => clearTimeout(timer);
  }, [asked, look, typed === undefined]);

  const suggest = useCallback(() => {
    if (!active || personId || !vaultId) return;
    void nextCustomerNumber(vaultId).then(
      (value) => setNext({ scope, value }),
      () => {},
    );
  }, [active, personId, vaultId, scope]);
  useEffect(suggest, [suggest]);
  useLedgerRefresh(vaultId, () => {
    suggest();
    void look();
  }, active);

  /** Whether to save now. False: something new stands under the field and is read first. */
  const check = useCallback(async () => {
    if (!active || !changed) return true;
    if (invalid) return false;
    if (!asked || found?.key === key) return true;
    return (await look()).length === 0;
  }, [active, changed, invalid, asked, found, key, look]);

  return {
    active,
    text,
    set: (value: string) => setDraft({ scope, text: toAsciiDigits(value) }),
    reset: () => setDraft(null),
    /** The number as it is saved: "25" for «۰۲۵». */
    number,
    /** What a wrong number goes back to. */
    before: personId ? before : "",
    invalid,
    changed,
    holders,
    /** Automatic numbers are on, but there is none left. */
    full: automatic === null && typed === undefined,
    suggested: automatic ?? null,
    /** For createPerson and setCustomerNumber. undefined: the next one, if that is on. */
    value: typed === undefined && !personId ? undefined : number,
    check,
  };
}
export type CustomerNumberState = ReturnType<typeof useCustomerNumber>;
