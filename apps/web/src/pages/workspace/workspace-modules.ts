import type { WebVault } from "../../lib/web-ledger";
import { readWebBrowserValue, writeWebBrowserValue } from "../../lib/web-browser-storage";

export const workspaceModules = ["inventory", "hawala"] as const;
export type WorkspaceModule = (typeof workspaceModules)[number];
export type ModuleVisibility = Record<WorkspaceModule, boolean>;
export type ModulePreferences = Partial<ModuleVisibility> & { initialProduct?: WorkspaceModule };

function isModule(value: unknown): value is WorkspaceModule {
  return value === "inventory" || value === "hawala";
}

export function detectedWorkspaceModule(selected: WebVault | undefined, books: WebVault[]) {
  if (isModule(selected?.workspace_product)) return selected.workspace_product;
  // An empty Kaata can use the same layout as an established one.
  return books.map((book) => book.workspace_product).find(isModule);
}

export function visibleWorkspaceModules(
  detected: WorkspaceModule | undefined,
  preferences: ModulePreferences | null,
  entryProduct?: WorkspaceModule,
): ModuleVisibility {
  const primary = preferences ? preferences.initialProduct : (detected ?? entryProduct);
  return {
    inventory: preferences?.inventory ?? primary === "inventory",
    hawala: preferences?.hawala ?? primary === "hawala",
  };
}

function storageKey(accountID: string) {
  return `kaata_web_modules:${accountID}`;
}

export function readModulePreferences(accountID: string): ModulePreferences | null {
  try {
    const saved: unknown = JSON.parse(readWebBrowserValue(storageKey(accountID)) ?? "null");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return null;
    const { initialProduct, inventory, hawala } = saved as Record<string, unknown>;
    return {
      initialProduct: isModule(initialProduct) ? initialProduct : undefined,
      inventory: typeof inventory === "boolean" ? inventory : undefined,
      hawala: typeof hawala === "boolean" ? hawala : undefined,
    };
  } catch {
    return null;
  }
}

export function writeModulePreferences(accountID: string, preferences: ModulePreferences) {
  writeWebBrowserValue(storageKey(accountID), JSON.stringify(preferences));
}
