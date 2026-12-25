export const WEB_ROUTES = {
  workspace: "/app",
  subscription: "/app/subscription",
  signin: "/app/sign-in",
  emailSignin: "/app/sign-in/email",
} as const;

// Only stable section names go in the URL. The current book, customer and
// any pending edits stay in the mounted workspace.
export const WORKSPACE_PATHS = {
  ledger: WEB_ROUTES.workspace,
  transactions: "/app/transactions",
  cashbook: "/app/cashbook",
  hawala: "/app/hawala",
  dashboard: "/app/dashboard",
  inventory: "/app/inventory",
  pos: "/app/inventory/pos",
} as const;
export type WorkspaceSection = keyof typeof WORKSPACE_PATHS;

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
  profile: "/app/account",
  preferences: "/app/account/preferences",
  privacy: "/app/account/privacy",
} as const;

export type BookSettingsSection = keyof typeof BOOK_SETTINGS_PATHS;
export type AccountSettingsSection = keyof typeof ACCOUNT_SETTINGS_PATHS;
export type SettingsRoute =
  | { scope: "book"; section: BookSettingsSection }
  | { scope: "account"; section: AccountSettingsSection };

export function workspaceSettings(path: string): SettingsRoute | undefined {
  const normalized = path.replace(/\/$/, "");
  for (const section of Object.keys(BOOK_SETTINGS_PATHS) as BookSettingsSection[]) {
    if (BOOK_SETTINGS_PATHS[section] === normalized) return { scope: "book", section };
  }
  for (const section of Object.keys(ACCOUNT_SETTINGS_PATHS) as AccountSettingsSection[]) {
    if (ACCOUNT_SETTINGS_PATHS[section] === normalized) return { scope: "account", section };
  }
}

export function workspaceSection(path: string): WorkspaceSection | undefined {
  const normalized = path.replace(/\/$/, "");
  return (Object.keys(WORKSPACE_PATHS) as WorkspaceSection[]).find(
    (id) => WORKSPACE_PATHS[id] === normalized,
  );
}

const authReturns = [
  WEB_ROUTES.subscription,
  WORKSPACE_PATHS.hawala,
  WORKSPACE_PATHS.inventory,
] as const;
export type WebAuthReturn = (typeof authReturns)[number];
type WebAuthPath = typeof WEB_ROUTES.signin | typeof WEB_ROUTES.emailSignin;

export function normalizeWebAuthReturn(value: unknown): WebAuthReturn | undefined {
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
export function preservesWorkspaceScroll(from: string | undefined, to: string): boolean {
  if (!from) return false;
  const start = from.replace(/\/$/, "");
  const end = to.replace(/\/$/, "");
  if (start === WEB_ROUTES.subscription)
    return end === start || !!workspaceSection(end) || !!workspaceSettings(end);
  return (
    (!!workspaceSection(start) || !!workspaceSettings(start)) &&
    (end === start || end === WEB_ROUTES.subscription)
  );
}

export const WEB_AUTH_ROUTE_EVENT = "kaata:web-auth-route-left";
