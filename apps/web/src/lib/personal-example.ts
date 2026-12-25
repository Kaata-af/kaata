import { typedMinor } from "./example-amounts";

export type Person = "maryam" | "shop" | "nargis";
export type Entry = {
  id: string;
  who: Person;
  note: "sewing" | "groceries" | "fare" | "back";
  /** "I gave" adds to what the person owes you, "I received" takes it off. */
  gave: boolean;
  text: string;
};

/** Everyone's balance in minor units, split into what comes in and what goes out. */
export function sortBalances(entries: readonly Entry[]) {
  const balances = new Map<Person, number>();
  for (const { who, gave, text } of entries) {
    const minor = typedMinor(text);
    balances.set(who, (balances.get(who) ?? 0) + (gave ? minor : -minor));
  }
  const all = [...balances].map(([who, minor]) => ({ who, minor }));
  return {
    collect: all.filter(({ minor }) => minor > 0),
    pay: all.filter(({ minor }) => minor < 0).map(({ who, minor }) => ({ who, minor: -minor })),
  };
}
