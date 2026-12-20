export const WEB_ROUTES = {
  workspace: "/app",
  subscription: "/app/subscription",
  signin: "/app/sign-in",
  emailSignin: "/app/sign-in/email",
} as const;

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
  const isWorkspacePage = (path: string | undefined) => {
    const normalized = path?.replace(/\/$/, "");
    return normalized === WEB_ROUTES.workspace || normalized === WEB_ROUTES.subscription;
  };
  return isWorkspacePage(from) && isWorkspacePage(to);
}

export const WEB_AUTH_ROUTE_EVENT = "kaata:web-auth-route-left";
