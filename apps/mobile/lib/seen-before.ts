// What a kaata answered the last time, for the first frame of the next visit:
// its currencies, and whether it has hawalas. Without it a form shows a skeleton
// and a tab moves in late. The page still asks again and corrects itself.
import { getEnabledCurrencies } from "./currency";
import { setAppMeta } from "./db";
import { getAppMetaSync } from "./db-tx";
import { hasHawalas } from "./hawalas";

const currenciesKey = (vault: string) => `seen_currencies:${vault}`;
const hawalasKey = (vault: string) => `seen_hawalas:${vault}`;

function remember(key: string, value: string) {
  if (getAppMetaSync(key) === value) return;
  void setAppMeta(key, value).catch(() => {}); // Only the next first frame needs it.
}

/** null before the first visit. */
export function seenCurrencies(vault: string): string[] | null {
  try {
    const codes: unknown = JSON.parse(getAppMetaSync(currenciesKey(vault)) ?? "null");
    return Array.isArray(codes) &&
      codes.length > 0 &&
      codes.every((code) => typeof code === "string" && /^[A-Z]{3}$/.test(code))
      ? codes
      : null;
  } catch {
    return null;
  }
}

export async function readCurrencies(vault: string): Promise<string[]> {
  const codes = await getEnabledCurrencies(vault);
  remember(currenciesKey(vault), JSON.stringify(codes));
  return codes;
}

export function seenHawalas(vault: string): boolean {
  return getAppMetaSync(hawalasKey(vault)) === "1";
}

export async function readHawalas(vault: string): Promise<boolean> {
  const found = await hasHawalas(vault);
  remember(hawalasKey(vault), found ? "1" : "0");
  return found;
}
