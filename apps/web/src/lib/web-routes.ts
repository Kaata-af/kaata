export const WEB_ROUTES = {
  workspace: "/app",
  people: "/app/people",
  subscription: "/app/subscription",
  appCheckout: "/app/checkout-from-app",
  signin: "/app/sign-in",
  emailSignin: "/app/sign-in/email",
} as const;

type PersonPath = `${typeof WEB_ROUTES.people}/${string}`;
export type PeopleRoute = { accountId?: string };

export function isDirectoryID(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === 36 &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value) &&
    value !== "00000000-0000-0000-0000-000000000000"
  );
}

export function personPath(accountId: string): PersonPath {
  return `${WEB_ROUTES.people}/${accountId}`;
}

export function workspacePeople(path: string): PeopleRoute | undefined {
  const normalized = path.replace(/\/$/, "");
  if (normalized === WEB_ROUTES.people) return {};
  const prefix = `${WEB_ROUTES.people}/`;
  if (normalized.startsWith(prefix)) {
    const accountId = normalized.slice(prefix.length);
    if (isDirectoryID(accountId)) return { accountId };
  }
}

// Only stable section names go in the URL. The open customer stays in the
// browser's history, and the book and any pending edits in the workspace.
export const WORKSPACE_PATHS = {
  ledger: WEB_ROUTES.workspace,
  transactions: "/app/transactions",
  cashbook: "/app/cashbook",
  hawala: "/app/hawala",
  hawalacash: "/app/hawala/cash",
  dashboard: "/app/dashboard",
  rates: "/app/rates",
  inventory: "/app/inventory",
  pos: "/app/inventory/pos",
} as const;
export type WorkspaceSection = keyof typeof WORKSPACE_PATHS;

// The products share their bookkeeping. A shared page has an address inside
// each product, so the sidebar stays on the product it was opened from, also
// after a reload or in a new tab.
export type WorkspaceProduct = Extract<WorkspaceSection, "ledger" | "inventory" | "hawala">;
export type WorkspacePlace = { section: WorkspaceSection; product: WorkspaceProduct };
export const workspaceProducts: readonly WorkspaceProduct[] = ["ledger", "inventory", "hawala"];
const sharedPages: Partial<Record<WorkspaceSection, string>> = {
  ledger: "ledger",
  transactions: "transactions",
  cashbook: "cashbook",
  hawalacash: "hawala-cash",
  dashboard: "dashboard",
  rates: "rates",
};

// The product a page belongs to when nothing else is open.
export function workspaceProduct(section: WorkspaceSection): WorkspaceProduct {
  if (section === "inventory" || section === "pos") return "inventory";
  return section === "hawala" || section === "hawalacash" ? "hawala" : "ledger";
}

export function workspacePath(
  section: WorkspaceSection,
  product: WorkspaceProduct = workspaceProduct(section),
): string {
  const page = sharedPages[section];
  return page && product !== workspaceProduct(section)
    ? `${WORKSPACE_PATHS[product]}/${page}`
    : WORKSPACE_PATHS[section];
}

export const BOOK_SETTINGS_PATHS = {
  general: "/app/settings",
  members: "/app/settings/members",
  bills: "/app/settings/bills",
  hawala: "/app/settings/hawala",
  currencies: "/app/settings/currencies",
  credit: "/app/settings/credit",
  activity: "/app/settings/activity",
} as const;

export const ACCOUNT_SETTINGS_PATHS = {
  general: "/app/account",
  security: "/app/account/security",
  preferences: "/app/account/preferences",
} as const;

// Pages that became part of another one. Old bookmarks still find them.
const movedSettings = new Map<string, string>([
  ["/app/account/privacy", ACCOUNT_SETTINGS_PATHS.general],
]);
export function movedSettingsPath(path: string): string | undefined {
  return movedSettings.get(path.replace(/\/$/, ""));
}

// The same settings beside the pages of the product they belong to.
export const PRODUCT_SETTINGS_PATHS = {
  hawala: "/app/hawala/settings",
} as const;

export type BookSettingsSection = keyof typeof BOOK_SETTINGS_PATHS;
export type AccountSettingsSection = keyof typeof ACCOUNT_SETTINGS_PATHS;
export type SettingsRoute =
  | { scope: "book"; section: BookSettingsSection; product?: WorkspaceProduct }
  | { scope: "account"; section: AccountSettingsSection; product?: undefined };

export function workspaceSettings(path: string): SettingsRoute | undefined {
  const normalized = path.replace(/\/$/, "");
  if (normalized === PRODUCT_SETTINGS_PATHS.hawala)
    return { scope: "book", section: "hawala", product: "hawala" };
  for (const section of Object.keys(BOOK_SETTINGS_PATHS) as BookSettingsSection[]) {
    if (BOOK_SETTINGS_PATHS[section] === normalized) return { scope: "book", section };
  }
  for (const section of Object.keys(ACCOUNT_SETTINGS_PATHS) as AccountSettingsSection[]) {
    if (ACCOUNT_SETTINGS_PATHS[section] === normalized) return { scope: "account", section };
  }
}

const places = new Map<string, WorkspacePlace>(
  (Object.keys(WORKSPACE_PATHS) as WorkspaceSection[]).flatMap((section) =>
    (sharedPages[section] ? workspaceProducts : [workspaceProduct(section)]).map(
      (product) => [workspacePath(section, product), { section, product }] as const,
    ),
  ),
);

export function workspacePlace(path: string): WorkspacePlace | undefined {
  return places.get(path.replace(/\/$/, ""));
}

export function workspaceSection(path: string): WorkspaceSection | undefined {
  return workspacePlace(path)?.section;
}

const authReturns = [
  WEB_ROUTES.subscription,
  // A period chosen before signing in is still chosen afterwards.
  `${WEB_ROUTES.subscription}?plan=month`,
  `${WEB_ROUTES.subscription}?plan=year`,
  WORKSPACE_PATHS.hawala,
  WORKSPACE_PATHS.inventory,
  WEB_ROUTES.people,
] as const;
export type WebAuthReturn = (typeof authReturns)[number] | PersonPath;
type WebAuthPath = typeof WEB_ROUTES.signin | typeof WEB_ROUTES.emailSignin;

export function isGoldReturn(path: WebAuthReturn | undefined): boolean {
  return path?.split("?")[0] === WEB_ROUTES.subscription;
}

export function normalizeWebAuthReturn(value: unknown): WebAuthReturn | undefined {
  if (typeof value === "string") {
    const accountId = workspacePeople(value)?.accountId;
    if (accountId && personPath(accountId) === value) return personPath(accountId);
  }
  return authReturns.find((path) => path === value);
}

export function getWebAuthReturn(search: string): WebAuthReturn | undefined {
  const values = new URLSearchParams(search).getAll("next");
  return values.length === 1 ? normalizeWebAuthReturn(values[0]) : undefined;
}

export function webAuthPath(path: WebAuthPath, returnTo?: WebAuthReturn): string {
  const next = normalizeWebAuthReturn(returnTo);
  return next ? `${path}?${new URLSearchParams({ next })}` : path;
}

export function isWebAuthPath(pathname: string): boolean {
  const path = pathname.replace(/\/$/, "");
  return path === WEB_ROUTES.signin || path === WEB_ROUTES.emailSignin;
}

export function isRetiredWebAuthPath(pathname: string): boolean {
  const path = pathname.replace(/\/$/, "");
  return path === "/app/sign-up" || path === "/app/forgot-password";
}

// Opening or closing billing changes the URL while the same ledger stays
// mounted. It owns document scroll; the subscription owns its dialog scroll.
// The workspace remembers where each of its own pages was left.
export function isWorkspacePath(path: string): boolean {
  const normalized = path.replace(/\/$/, "");
  return (
    normalized === WEB_ROUTES.subscription ||
    normalized === WEB_ROUTES.appCheckout ||
    !!workspacePeople(path) ||
    !!workspaceSection(path) ||
    !!workspaceSettings(path)
  );
}

export const WEB_AUTH_ROUTE_EVENT = "kaata:web-auth-route-left";
