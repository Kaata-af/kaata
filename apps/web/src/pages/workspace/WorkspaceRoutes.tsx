import { lazy, Suspense, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { BrandLogo } from "../../components/BrandLogo";
import { AppOpening } from "../../components/AppOpening";
import { useI18n } from "../../lib/i18n";
import {
  consumeWebAppleCallback,
  dismissWebAppleCallback,
  type WebAppleCallback,
} from "../../lib/web-apple";
import { getWebSession, WEB_SESSION_EVENT } from "../../lib/web-auth";
import { offlineSwitch, watchOfflineSwitch } from "../../lib/web-offline";
import { removeAppWorker, startAppWorker } from "../../lib/app-worker";
import { LaterPart } from "./AppUpdate";
import { goldSearch } from "./gold-view";
import { WebProfileGate } from "./WebProfile";
import { canStoreOffline, dropOtherWebStores } from "../../lib/web-store";
import { captureSharedInvitation } from "../../lib/web-shared-invite";
import {
  ACCOUNT_SETTINGS_PATHS,
  movedSettingsPath,
  WEB_AUTH_ROUTE_EVENT,
  WEB_ROUTES,
  workspacePlace,
  workspacePeople,
  workspaceSettings,
  getWebAuthReturn,
  isRetiredWebAuthPath,
  isWebAuthPath,
  normalizeWebAuthReturn,
  webAuthPath,
} from "../../lib/web-routes";
// Reads "?inventory=new" now. The sign-in page's address no longer has it.
import "./stock-switch";

const Auth = lazy(() => import("./Auth").then((module) => ({ default: module.WorkspaceAuth })));
const loadLedger = () => import("./Workspace");
const Ledger = lazy(loadLedger);
const Subscription = lazy(() =>
  import("./GoldPage").then((module) => ({ default: module.GoldPage })),
);
const NO_APPLE_RETURN: WebAppleCallback = { status: "none" };

const titles = {
  en: {
    workspace: "Your workspace",
    subscription: "Kaata Gold",
    signin: "Sign in",
    missing: "Page not found",
    missingBody: "This page could not be found.",
    back: "Back to your kaatas",
  },
  fa: {
    workspace: "کاتای وب",
    subscription: "کاتا گولد",
    signin: "ورود",
    missing: "صفحه پیدا نشد",
    missingBody: "این صفحه پیدا نشد.",
    back: "بازگشت به کاتاهای شما",
  },
  ps: {
    workspace: "کاټه وېب",
    subscription: "کاټه ګولډ",
    signin: "ننوتل",
    missing: "پاڼه ونه موندل شوه",
    missingBody: "دا پاڼه ونه موندل شوه.",
    back: "بېرته خپلو کاټو ته",
  },
};

function Redirect({ to }: { to: string }) {
  return (
    <>
      <AppOpening />
      <Navigate replace to={to} />
    </>
  );
}

export default function WorkspaceRoutes() {
  const location = useLocation();
  const { lang } = useI18n();
  const copy = titles[lang];
  const [initial] = useState(() => {
    captureSharedInvitation();
    const session = getWebSession();
    // The backend's existing /app fragment return stays compatible. Scrub it
    // synchronously before a route redirect, script load, or network request.
    const appleReturn = consumeWebAppleCallback();
    // Someone who went to Apple to connect it goes on where they were, on the
    // Security page. Any other answer from Apple is for the sign-in page.
    const connect = "connect" in appleReturn ? appleReturn.connect : undefined;
    const connecting = !!connect && connect === session?.account_id;
    const signingIn = !session && !connect;
    if (appleReturn.status !== "none" && !connecting && !signingIn) dismissWebAppleCallback();
    return { session, connecting, appleReturn: signingIn ? appleReturn : NO_APPLE_RETURN };
  });
  const [session, setSession] = useState(initial.session);
  const [appleReturn, setAppleReturn] = useState(initial.appleReturn);
  const clearAppleReturn = useCallback(() => setAppleReturn(NO_APPLE_RETURN), []);
  const signedIn = useCallback(() => {
    setSession(getWebSession());
    setAppleReturn(NO_APPLE_RETURN);
  }, []);

  useEffect(() => {
    window.addEventListener(WEB_SESSION_EVENT, signedIn);
    window.addEventListener(WEB_AUTH_ROUTE_EVENT, clearAppleReturn);
    return () => {
      window.removeEventListener(WEB_SESSION_EVENT, signedIn);
      window.removeEventListener(WEB_AUTH_ROUTE_EVENT, clearAppleReturn);
    };
  }, [signedIn, clearAppleReturn]);

  const pathname = location.pathname.replace(/\/$/, "");
  const signin = isWebAuthPath(pathname);
  const retiredAuth = isRetiredWebAuthPath(pathname);
  const place = workspacePlace(location.pathname);
  const settings = workspaceSettings(location.pathname);
  const people = workspacePeople(location.pathname);
  const workspace = !!place || !!settings || !!people;
  const subscription = pathname === WEB_ROUTES.subscription;
  // Opening Gold is an overlay. Keep the previous section (and its drafts)
  // mounted until dismissal. A direct checkout visit starts over the ledger.
  const [background, setBackground] = useState(workspace ? pathname : WEB_ROUTES.workspace);
  if (workspace && pathname !== background) setBackground(pathname);
  // Closing a locked Inventory deep link must not reopen the Gold dialog.
  const locked = subscription && location.state?.inventoryUpgrade === true;
  const activePlace = (locked ? undefined : (place ?? workspacePlace(background))) ?? {
    section: "ledger",
    product: workspaceSettings(background)?.product ?? "ledger",
  };
  const activeSettings = subscription ? workspaceSettings(background) : settings;
  const activePeople = subscription ? workspacePeople(background) : people;
  const authReturn = getWebAuthReturn(location.search);

  // A page opened from a bookmark, a payment or the sign-in screen has nothing
  // of Kaata behind it. Back goes to the workspace's first page before it leaves.
  const navigate = useNavigate();
  const deeper = !!session && (subscription || (workspace && pathname !== WEB_ROUTES.workspace));
  useEffect(() => {
    if (!deeper || window.history.state?.idx) return;
    const { pathname, search, hash, state } = location;
    navigate(WEB_ROUTES.workspace, { replace: true });
    navigate({ pathname, search, hash }, { state });
  }, [deeper]);
  useEffect(() => {
    if (initial.connecting) navigate(ACCOUNT_SETTINGS_PATHS.security, { replace: true });
  }, []);

  // The books of whoever used this browser before must not stay on it.
  useEffect(() => void dropOtherWebStores(session?.account_id), [session?.account_id]);

  // The sign-in page is part of it: signing out has to work without internet.
  const offlineWork = useSyncExternalStore(watchOfflineSwitch, offlineSwitch);
  useEffect(() => {
    if (offlineWork && canStoreOffline()) return startAppWorker();
    void removeAppWorker();
  }, [offlineWork]);

  // Download the UI in parallel with the profile request. Only the admitted
  // workspace mounts the ledger and starts reading customer data.
  useEffect(() => {
    if (session && (workspace || subscription)) void loadLedger().catch(() => {});
  }, [session, workspace, subscription]);

  useEffect(() => {
    const previous = document.title;
    const brand = { en: "Kaata", fa: "کاتا", ps: "کاټه" }[lang];
    document.title = `${brand} · ${copy[signin || retiredAuth ? "signin" : subscription ? "subscription" : workspace ? "workspace" : "missing"]}`;
    return () => {
      document.title = previous;
    };
  }, [copy, lang, signin, retiredAuth, workspace, subscription]);

  // Retain old bookmarks without retaining separate registration or recovery.
  if (retiredAuth)
    return (
      <Redirect
        to={
          session
            ? (authReturn ?? WEB_ROUTES.workspace)
            : webAuthPath(WEB_ROUTES.signin, authReturn)
        }
      />
    );

  const moved = movedSettingsPath(pathname);
  if (moved) return <Redirect to={moved} />;

  if (location.pathname !== pathname && (workspace || subscription || signin))
    return (
      <Redirect
        to={
          signin
            ? webAuthPath(
                pathname === WEB_ROUTES.emailSignin ? WEB_ROUTES.emailSignin : WEB_ROUTES.signin,
                authReturn,
              )
            : pathname
        }
      />
    );

  // Only known routes are guarded. A typo must not silently open a ledger.
  if (!workspace && !subscription && !signin)
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center bg-[var(--neutral-50)] px-6 text-center text-foreground">
        <BrandLogo className="mb-8 h-10 w-10" />
        <p className="text-xs font-medium text-[color:var(--neutral-400)]">404</p>
        <h1 className="mt-3 text-2xl font-semibold">{copy.missing}</h1>
        <p className="mt-3 text-sm text-muted-foreground">{copy.missingBody}</p>
        <Link
          className="mt-7 text-sm font-medium underline underline-offset-4"
          to={WEB_ROUTES.workspace}
        >
          {copy.back}
        </Link>
      </main>
    );

  if (!session && (workspace || subscription)) {
    const returnTo =
      normalizeWebAuthReturn(pathname + (subscription ? goldSearch(location.search) : "")) ??
      normalizeWebAuthReturn(pathname) ??
      ("returnTo" in appleReturn ? appleReturn.returnTo : undefined);
    return <Redirect to={webAuthPath(WEB_ROUTES.signin, returnTo)} />;
  }
  if (session && signin) return <Redirect to={authReturn ?? WEB_ROUTES.workspace} />;

  return (
    <Suspense fallback={<AppOpening />}>
      {session ? (
        <WebProfileGate session={session}>
          {/* Billing is a route modal so visiting it does not discard ledger drafts. */}
          <Ledger
            key={`${session.account_id}:${session.install_id}`}
            session={session}
            section={activePlace.section}
            product={activePlace.product}
            settingsRoute={activeSettings}
            peopleRoute={activePeople}
          >
            {subscription && (
              // Loading billing must keep the ledger's layout and scroll position.
              <LaterPart
                onClose={() =>
                  navigate(locked && !activeSettings ? WEB_ROUTES.workspace : background, {
                    replace: true,
                  })
                }
              >
                <Suspense fallback={null}>
                  <Subscription
                    session={session}
                    returnPath={locked && !activeSettings ? WEB_ROUTES.workspace : background}
                  />
                </Suspense>
              </LaterPart>
            )}
          </Ledger>
        </WebProfileGate>
      ) : (
        <Auth
          key={location.key}
          emailMode={pathname === WEB_ROUTES.emailSignin}
          appleReturn={appleReturn}
          onAppleReturnHandled={clearAppleReturn}
          onSignedIn={signedIn}
        />
      )}
    </Suspense>
  );
}
