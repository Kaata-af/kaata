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
  dashboard: "/app/dashboard",
  transactions: "/app/transactions",
  hawala: "/app/hawala",
  inventory: "/app/inventory",
} as const;
export type WorkspaceSection = keyof typeof WORKSPACE_PATHS;

export function workspaceSection(path: string): WorkspaceSection | undefined {
  const normalized = path.replace(/\/$/, "");
  return (Object.keys(WORKSPACE_PATHS) as WorkspaceSection[]).find(
    (id) => WORKSPACE_PATHS[id] === normalized,
  );
}

export type WebAuthReturn = typeof WEB_ROUTES.subscription;
type WebAuthPath = typeof WEB_ROUTES.signin | typeof WEB_ROUTES.emailSignin;

export function normalizeWebAuthReturn(value: unknown): WebAuthReturn | undefined {
  return value === WEB_ROUTES.subscription ? value : undefined;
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
  if (start === WEB_ROUTES.subscription) return end === start || !!workspaceSection(end);
  return !!workspaceSection(start) && (end === start || end === WEB_ROUTES.subscription);
}

export const WEB_AUTH_ROUTE_EVENT = "kaata:web-auth-route-left";
