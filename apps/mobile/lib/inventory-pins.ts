import { getAppMeta, setAppMeta } from "./db";
import { Mutex } from "./util/mutex";

const writes = new Mutex();

export function inventoryPinsKey(account: string | null, vault: string): string {
  return `inventory_product_pins:${JSON.stringify([account, vault])}`;
}

async function readPins(key: string): Promise<Set<string>> {
  const raw = await getAppMeta(key);
  try {
    const ids: unknown = raw === null ? null : JSON.parse(raw);
    if (Array.isArray(ids)) {
      return new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0));
    }
  } catch {
    // A damaged preference must not prevent the catalog from opening.
  }
  return new Set();
}

export function loadInventoryPins(key: string): Promise<ReadonlySet<string>> {
  return writes.runExclusive(() => readPins(key));
}

export function setInventoryPin(
  key: string,
  product: string,
  pin: boolean,
  current: () => boolean,
): Promise<ReadonlySet<string> | null> {
  return writes.runExclusive(async () => {
    if (!current()) return null;
    const pins = await readPins(key);
    if (!current()) return null;
    if (pins.has(product) === pin) return pins;
    if (pin) pins.add(product);
    else pins.delete(product);
    await setAppMeta(key, JSON.stringify([...pins]));
    return pins;
  });
}
