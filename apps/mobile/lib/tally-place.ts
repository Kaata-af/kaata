// Where a tally that was just deleted stays on the page: in the place it had, though
// the list it came from no longer knows it.

/** What the list has to know about each of its rows. */
export type Placed<Item> = {
  keyOf: (item: Item) => string;
  /** The day it is sorted by. null: it is not a row with a day. */
  timeOf: (item: Item) => number | null;
};

export type KeptRow<Item> = {
  item: Item;
  /** The keys of what stood above it, the nearest first. null: not known, so its day
   *  decides. */
  above: readonly string[] | null;
};

/**
 * Each row goes behind the nearest one above it that is still there. Rows that were
 * deleted one after the other keep their order, because the later one was placed
 * while the earlier one stood in its place. A row the list still has is left alone.
 */
export function keepPlaces<Item>(
  items: readonly Item[],
  kept: readonly KeptRow<Item>[],
  { keyOf, timeOf }: Placed<Item>,
): Item[] {
  const list = [...items];
  if (!kept.length) return list;
  const at = new Map<string, number>();
  const index = () => {
    at.clear();
    list.forEach((item, place) => at.set(keyOf(item), place));
  };
  index();
  for (const { item, above } of kept) {
    if (at.has(keyOf(item))) continue;
    let place = 0;
    if (above) {
      const near = above.find((key) => at.has(key));
      place = near === undefined ? 0 : at.get(near)! + 1;
    } else {
      const time = timeOf(item);
      place = list.findIndex((row) => {
        const day = timeOf(row);
        return day !== null && time !== null && day < time;
      });
      if (place < 0) place = list.length;
    }
    list.splice(place, 0, item);
    index();
  }
  return list;
}

/** The keys above a row, the nearest first. */
export function keysAbove(keys: readonly string[], key: string): string[] {
  const place = keys.indexOf(key);
  return place < 0 ? [] : keys.slice(0, place).reverse();
}
