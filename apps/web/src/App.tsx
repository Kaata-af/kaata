import { lazy, Suspense, useEffect, useLayoutEffect, useRef } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { ToastProvider } from "./components/Toast";
import { WhatsAppNotice } from "./components/WhatsApp";
import { AppOpening } from "./components/AppOpening";
import { fireVisitOnce } from "./lib/analytics";
import { isAppAddress, showAppearance, useDark } from "./lib/appearance";
import { watchSignUps } from "./lib/link-signup";
import { dismissWebAppleCallback } from "./lib/web-apple";
import { cancelPendingWebSignIn, getWebSession } from "./lib/web-auth";
import { WEB_AUTH_ROUTE_EVENT, WEB_ROUTES, isWebAuthPath, isWorkspacePath } from "./lib/web-routes";
import { CustomerView } from "./pages/CustomerView";
import { DeleteAccount } from "./pages/DeleteAccount";
import { Download } from "./pages/Download";
import { Hawala } from "./pages/Hawala";
import { Home } from "./pages/Home";
import { Inventory } from "./pages/Inventory";
import { Invite } from "./pages/Invite";
import { Links } from "./pages/Links";
import { NotFound } from "./pages/NotFound";
import { Personal } from "./pages/Personal";
import { PricingPage } from "./pages/PricingPage";
import { Privacy } from "./pages/Privacy";
import { Terms } from "./pages/Terms";

// Lazy + code-split: the admin dashboard pulls in recharts, which must NOT ship
// in the public marketing bundle. Only loaded when an admin route is hit.
const Admin = lazy(() => import("./pages/Admin"));
const WorkspaceRoutes = lazy(() => import("./pages/workspace/WorkspaceRoutes"));
const AppCheckout = lazy(() => import("./pages/AppCheckout"));
const AdminFallback = <div className="p-6 text-sm text-neutral-400">Loading dashboard…</div>;

// The operator dashboard lives ONLY on its own subdomain (admin.kaata.af):
// cleaner, conventional, and it isolates the admin's localStorage (the API key)
// from the public marketing origin. The same SPA bundle serves both hosts; we
// route the whole admin host straight to the dashboard. The old kaata.af/admin
// path has been retired now that the subdomain is live — on the public host
// /admin is just a 404 like any other unknown path, so the dashboard surface
// (and its recharts chunk) is never reachable from the marketing origin.
export const IS_ADMIN_HOST =
  typeof window !== "undefined" && window.location.hostname.split(".")[0] === "admin";

export function App() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    // Don't fire the public visit beacon on the admin host — that's operator
    // traffic and would pollute the very analytics the dashboard reports.
    if (IS_ADMIN_HOST) return;
    // Returning app users pass through the public root only to reopen their
    // workspace; do not count that handoff as a marketing visit.
    if (pathname === "/" && getWebSession()) return;
    fireVisitOnce();
  }, [pathname, search]);
  useEffect(() => (IS_ADMIN_HOST ? undefined : watchSignUps()), []);

  return (
    <ToastProvider>
      <ScrollManager />
      <AuthNavigation />
      <Appearance />
      <WhatsAppNotice />
      {IS_ADMIN_HOST ? (
        <Suspense fallback={AdminFallback}>
          <Routes>
            {/* admin.kaata.af — the whole subdomain is the dashboard. It reads
                the address itself (AdminApp.tsx), so every path is this route. */}
            <Route path="*" element={<Admin />} />
          </Routes>
        </Suspense>
      ) : (
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/personal" element={<Personal />} />
          <Route path="/inventory" element={<Inventory />} />
          <Route path="/hawala" element={<Hawala />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/links" element={<Links />} />
          <Route path="/download" element={<Download />} />
          <Route
            path={WEB_ROUTES.appCheckout}
            element={
              <Suspense fallback={<AppOpening />}>
                <AppCheckout />
              </Suspense>
            }
          />
          <Route
            path="/app/*"
            element={
              <Suspense fallback={<AppOpening />}>
                <WorkspaceRoutes />
              </Suspense>
            }
          />
          <Route path="/go/:key" element={<ShortLink />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/delete-account" element={<DeleteAccount />} />
          <Route path="/v/:token" element={<CustomerView />} />
          <Route path="/v2/:token" element={<CustomerView />} />
          <Route path="/v3/:token" element={<CustomerView />} />
          {/* Phase 4: vault-invite landing. Public, no auth — purely
              informational, mirrors what's behind the token. Actual accept
              happens in the mobile app via POST /v1/vaults/invites/accept. */}
          <Route path="/i/:token" element={<Invite />} />
          {/* No /admin route on the public host — the dashboard lives solely on
              admin.kaata.af (see IS_ADMIN_HOST above). /admin → 404 here. */}
          <Route path="*" element={<NotFound />} />
        </Routes>
      )}
    </ToastProvider>
  );
}

// The server answers kaata.af/go/ itself (Caddyfile). This page only opens when
// the server cannot be reached, and still remembers which link it was.
function ShortLink() {
  const { key = "" } = useParams();
  return <Navigate to={`/download?${new URLSearchParams({ s: key })}`} replace />;
}

// Only the web app can be dark. Leaving it for a public page brings back the
// light look.
function Appearance() {
  const { pathname } = useLocation();
  const dark = useDark() && !IS_ADMIN_HOST && isAppAddress(pathname);
  useLayoutEffect(() => showAppearance(dark), [dark]);
  return null;
}

// Navigation can come from browser Back/Forward as well as links. Invalidate
// an unfinished login before its response can save a session on another page.
// Comparing locations avoids treating StrictMode's effect replay as departure.
function AuthNavigation() {
  const location = useLocation();
  const previous = useRef(location);
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = location;
    if (from.key === location.key || !isWebAuthPath(from.pathname)) return;
    cancelPendingWebSignIn();
    dismissWebAppleCallback();
    window.dispatchEvent(new Event(WEB_AUTH_ROUTE_EVENT));
  }, [location]);
  return null;
}

// react-router-dom v7 doesn't auto-scroll on navigation. Without this:
//   - <Link to="/#product"> would update the URL hash but leave the viewport put
//   - Page transitions would land mid-scroll on the new page
// Hash present → smooth-scroll to the matching element (accounting for the
// sticky header via `scroll-mt-*` on the targets). No hash → top.
function ScrollManager() {
  const { hash, pathname, key, state } = useLocation();
  // A second tap on the current menu destination should scroll there again.
  const landings = ["/", "/personal", "/inventory", "/hawala", "/pricing", "/links", "/download"];
  const landingKey = landings.includes(pathname) ? key : null;

  useEffect(() => {
    // Reading on in another language keeps your place on the page.
    if (isWorkspacePath(pathname) || state?.sameSpot) return;
    if (hash) {
      const el = document.getElementById(hash.slice(1));
      if (el) {
        // 50ms delay lets the route's components mount before measuring.
        const t = window.setTimeout(() => el.scrollIntoView({ block: "start" }), 50);
        return () => window.clearTimeout(t);
      }
    }
    window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
  }, [hash, pathname, landingKey, state]);

  return null;
}
