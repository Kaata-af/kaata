import { useGlobalSearchParams, usePathname, useRootNavigationState, useRouter } from "expo-router";
import { useEffect, useRef } from "react";
import { setAppMeta } from "../lib/db";
import type { InitialRoute } from "../lib/onboarding-route";

// Preserve the same handoff used after sign-in. Only known token routes
// can supply an intent. Never persist an arbitrary redirect URL.
function rememberLink(pathname: string, payload: string | string[] | undefined) {
  const match = /^\/(invite|t|pair)\/([\w-]+)\/?$/.exec(pathname);
  if (!match) return null;
  const [, kind, token] = match;
  if (kind === "t") {
    return setAppMeta("pending_tab_currency", "").then(() =>
      setAppMeta("pending_tab_token", token),
    );
  }
  if (kind === "invite") return setAppMeta("pending_invite_token", token);
  const query = typeof payload === "string" ? `?p=${encodeURIComponent(payload)}` : "";
  return setAppMeta("pending_pair_deeplink", `kaata://pair/${token}${query}`);
}

/** Only mandatory recovery can interrupt a distinct incoming destination. */
export function InitialRouteRedirect({ route }: { route: InitialRoute }) {
  const pathname = usePathname();
  const { p } = useGlobalSearchParams();
  const handled = useRef(false);
  const saving = useRef<Promise<void> | null>(null);
  const router = useRouter();
  const navigationReady = !!useRootNavigationState()?.key;
  useEffect(() => {
    if (handled.current || !navigationReady) return;
    if (route !== "onboarding/restore" || pathname === "/onboarding/restore") {
      handled.current = true;
      if (pathname === "/" && route !== "index") router.replace(`/${route}`);
      return;
    }
    // Even an empty account may finish its probe immediately. Reuse the
    // same write across renders and finish it before mounting recovery.
    saving.current ??= rememberLink(pathname, p);
    let cancelled = false;
    const resume = () => {
      if (cancelled) return;
      handled.current = true;
      router.replace("/onboarding/restore");
    };
    if (saving.current) {
      void saving.current.then(resume, () => {
        if (!cancelled) console.warn("[startup] Could not save the incoming link for recovery");
        resume();
      });
    } else resume();
    return () => {
      cancelled = true;
    };
  }, [route, pathname, p, router, navigationReady]);
  return null;
}
