import { readWebBrowserValue, writeWebBrowserValue } from "../../lib/web-browser-storage";

const KEY = "kaata_new_inventory";

/** The new Inventory is hidden until it is finished. A browser gets it after Kaata was
 *  opened once with `?inventory=new`, and today's pages again with `?inventory=old`. */
function chosen(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const asked = new URLSearchParams(window.location.search).get("inventory");
    if (asked === "new" || asked === "old") writeWebBrowserValue(KEY, asked);
    return readWebBrowserValue(KEY) === "new";
  } catch {
    return false;
  }
}
export const newInventory = chosen();
