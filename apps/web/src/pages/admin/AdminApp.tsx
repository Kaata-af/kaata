// Admin dashboard shell — admin.kaata.af. Lazy-loaded from pages/Admin.tsx so
// recharts + react-query never ship in the public marketing bundle.
//
// Auth (preserved from the v1 single-file dashboard): the API key is pasted
// once and kept in localStorage under "kaata_admin_token" — NEVER baked into
// the bundle (that would ship the admin secret to every visitor); the
// backend's Bearer check is the security boundary. Any 401 clears the key and
// returns to the prompt.
//
// Chrome follows the web workspace: a gray desk, a gray navigation panel and a
// white page. Chart/status hues keep their separate data meanings. Data is live over the admin WebSocket, with
// 60-second polling and a Kabul-midnight invalidation as the authoritative
// fallbacks, so there is no manual refresh control; the footer says when the
// numbers were generated.

import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrandLogo } from "../../components/BrandLogo";
import { WhatsAppNotice } from "../../components/WhatsApp";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { AdminTokenContext, AuthError, forgetReports, retryAdminRead, TOKEN_KEY } from "./api";
import { msUntilReportingMidnight, reportingDay } from "./dates";
import { Freshness } from "./Freshness";
import {
  Activity,
  Boxes,
  ChartColumn,
  Network,
  CreditCard,
  Eye,
  EyeOff,
  Handshake,
  Link2,
  ListTodo,
  LogOut,
  Menu,
  MessageCircle,
  MessagesSquare,
  Presentation,
  Search,
  ScrollText,
  UsersRound,
  X,
} from "lucide-react";
import "./admin-shell.css";
import { AdminSearch } from "./AdminSearch";
import { AdminNavigation } from "./admin-navigation";
import { adminURL, readAdminURL } from "./admin-url";
import { Loading } from "./kit/parts";
import { useAdminLive } from "./useAdminLive";

// Signing in and managing billing do not need the analytics chart bundle.
const Overview = lazy(() => import("./Overview").then((m) => ({ default: m.Overview })));
const Today = lazy(() => import("./Today").then((m) => ({ default: m.Today })));
const Links = lazy(() => import("./Links").then((m) => ({ default: m.Links })));
const ProductUsage = lazy(() =>
  import("./ProductUsage").then((m) => ({ default: m.ProductUsagePage })),
);
const Sponsorships = lazy(() =>
  import("./Sponsorships").then((m) => ({ default: m.Sponsorships })),
);
const SponsorAnalytics = lazy(() =>
  import("./SponsorAnalytics").then((m) => ({ default: m.SponsorAnalytics })),
);
const SponsorProposals = lazy(() =>
  import("./SponsorProposals").then((m) => ({ default: m.SponsorProposals })),
);
const Retention = lazy(() => import("./Retention").then((m) => ({ default: m.Retention })));
const Users = lazy(() => import("./Users").then((m) => ({ default: m.Users })));
const Outreach = lazy(() => import("./Outreach").then((m) => ({ default: m.Outreach })));
const GoldSales = lazy(() => import("./GoldSales").then((m) => ({ default: m.GoldSales })));
const MessageTemplates = lazy(() =>
  import("./MessageTemplates").then((m) => ({ default: m.MessageTemplates })),
);

const BigNetworks = lazy(() => import("./BigNetworks"));
const Revenue = lazy(() => import("./Revenue"));
const Billing = lazy(() => import("./Billing"));

const SECTIONS = [
  { id: "today", label: "Today", icon: ListTodo, group: "", component: Today },
  { id: "users", label: "People", icon: UsersRound, group: "Customers", component: Users },
  {
    id: "billing",
    label: "Gold & billing",
    icon: CreditCard,
    group: "Customers",
    component: Billing,
  },
  {
    id: "product-usage",
    label: "Product usage",
    icon: Boxes,
    group: "Customers",
    component: ProductUsage,
  },
  {
    id: "outreach",
    label: "Outreach",
    icon: MessagesSquare,
    group: "Customers",
    component: Outreach,
  },
  { id: "links", label: "Links", icon: Link2, group: "Growth", component: Links },
  { id: "overview", label: "Activity", icon: Activity, group: "Growth", component: Overview },
  { id: "revenue", label: "Revenue", icon: ChartColumn, group: "Growth", component: Revenue },
  { id: "retention", label: "Retention", icon: ChartColumn, group: "Growth", component: Retention },
  {
    id: "big-networks",
    label: "Big networks",
    icon: Network,
    group: "Growth",
    component: BigNetworks,
  },
  {
    id: "sponsorships",
    label: "Banners",
    icon: Handshake,
    group: "Promotions",
    component: Sponsorships,
  },
  {
    id: "sponsor-analytics",
    label: "Banner results",
    icon: Presentation,
    group: "Promotions",
    component: SponsorAnalytics,
  },
  {
    id: "sponsor-proposals",
    label: "Proposals",
    icon: ScrollText,
    group: "Promotions",
    component: SponsorProposals,
  },
  {
    id: "gold-sales",
    label: "Sales contact",
    icon: MessageCircle,
    group: "Settings",
    component: GoldSales,
  },
  {
    id: "message-templates",
    label: "Message templates",
    icon: MessagesSquare,
    group: "Settings",
    component: MessageTemplates,
  },
] as const;
const GROUPS = [...new Set(SECTIONS.map((s) => s.group))];
type SectionId = (typeof SECTIONS)[number]["id"];

function sectionOf(url: string): SectionId {
  const { section } = readAdminURL(url);
  return SECTIONS.find((s) => s.id === section)?.id ?? "today";
}

export function AdminApp() {
  const [token, setToken] = useState<string>(() => localStorage.getItem(TOKEN_KEY) || "");
  const [authError, setAuthError] = useState<string | null>(null);

  // On a 401 from a query or write, clear
  // the key and drop back to the prompt (same UX as the old dashboard). A ref
  // keeps the handler stable while the client lives for the app's lifetime.
  const signOutRef = useRef<(msg: string | null) => void>(() => {});
  const [client] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({
          onError: (err) => {
            if (err instanceof AuthError) signOutRef.current(err.message);
          },
        }),
        mutationCache: new MutationCache({
          onError: (err) => {
            if (err instanceof AuthError) signOutRef.current(err.message);
          },
        }),
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            // Going back to a page shows it at once while it refreshes.
            gcTime: 30 * 60_000,
            refetchInterval: 60_000,
            retry: retryAdminRead,
          },
        },
      }),
  );
  signOutRef.current = (msg) => {
    localStorage.removeItem(TOKEN_KEY);
    client.clear();
    forgetReports();
    setToken("");
    setAuthError(msg);
  };

  if (!token) {
    return (
      <KeyPrompt
        error={authError}
        onSubmit={(key) => {
          localStorage.setItem(TOKEN_KEY, key);
          setAuthError(null);
          // Stale cached results from a previous key must not flash in.
          client.clear();
          forgetReports();
          setToken(key);
        }}
      />
    );
  }

  return (
    <QueryClientProvider client={client}>
      <AdminTokenContext.Provider value={token}>
        <Shell
          onSignOut={() => signOutRef.current(null)}
          onUnauthorized={() => signOutRef.current("Wrong admin key.")}
          token={token}
        />
      </AdminTokenContext.Provider>
    </QueryClientProvider>
  );
}

function Wordmark() {
  return (
    <div className="ka-admin-brand">
      <BrandLogo className="h-7 w-7" />
      kaata.<span>Admin</span>
    </div>
  );
}

function KeyPrompt(props: { error: string | null; onSubmit: (key: string) => void }) {
  const [input, setInput] = useState("");
  const [reveal, setReveal] = useState(false);
  return (
    <main className="ka-admin-login" dir="ltr" lang="en">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (input.trim()) props.onSubmit(input.trim());
        }}
      >
        <Wordmark />
        <h1>Sign in to admin</h1>
        <label htmlFor="admin-key">Admin key</label>
        <div className="relative">
          <Input
            id="admin-key"
            type={reveal ? "text" : "password"}
            autoComplete="current-password"
            autoFocus
            required
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Paste your key"
            aria-invalid={!!props.error}
            aria-describedby={props.error ? "admin-key-error" : undefined}
            className="h-11 pr-12 rounded-lg"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute top-1 right-1"
            aria-label={reveal ? "Hide admin key" : "Show admin key"}
            onClick={() => setReveal(!reveal)}
          >
            {reveal ? <EyeOff /> : <Eye />}
          </Button>
        </div>
        {props.error && (
          <p id="admin-key-error" role="alert" className="mt-2 text-sm text-red-700">
            {props.error}
          </p>
        )}
        <Button type="submit" className="mt-4 h-11 w-full rounded-lg" disabled={!input.trim()}>
          Open dashboard
        </Button>
        <p className="mt-5 text-center text-[13px] leading-5 text-neutral-600">
          Your key stays in this browser until you sign out.
        </p>
      </form>
    </main>
  );
}

function Navigation({
  section,
  onSignOut,
  onSearch,
  close,
}: {
  section: SectionId;
  onSignOut: () => void;
  onSearch?: () => void;
  close?: () => void;
}) {
  return (
    <div className="ka-admin-nav">
      <div className="ka-admin-logo">
        <Wordmark />
        {close && (
          <Button variant="ghost" size="icon" aria-label="Close navigation" onClick={close}>
            <X />
          </Button>
        )}
      </div>
      {onSearch && (
        <button type="button" className="ka-admin-search-trigger" aria-haspopup="dialog" onClick={onSearch}>
          <Search aria-hidden="true" />
          Search
          <kbd aria-hidden="true">{navigator.platform?.startsWith("Mac") ? "⌘ K" : "Ctrl K"}</kbd>
        </button>
      )}
      <nav aria-label="Main navigation">
        {GROUPS.map((group) => (
          <div key={group}>
            {group && <h2>{group}</h2>}
            {SECTIONS.filter((s) => s.group === group).map(({ id, icon: Icon, label }) => (
              <a
                key={id}
                href={"/" + id}
                aria-current={id === section ? "page" : undefined}
                onClick={close}
              >
                <Icon aria-hidden="true" />
                {label}
              </a>
            ))}
          </div>
        ))}
      </nav>
      <button type="button" onClick={onSignOut}>
        <LogOut aria-hidden="true" />
        Sign out
      </button>
    </div>
  );
}

function Shell(props: { token: string; onSignOut: () => void; onUnauthorized: () => void }) {
  const [url, setURL] = useState(() => adminURL(window.location));
  const shown = useRef(url);
  const [searchOpen, setSearchOpen] = useState(false);
  const section = sectionOf(url);
  const guard = useRef<null | (() => boolean)>(null);
  const client = useQueryClient();
  const drawer = useRef<HTMLDialogElement>(null);
  const main = useRef<HTMLElement>(null);
  useAdminLive(props.token, props.onUnauthorized);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || (!event.metaKey && !event.ctrlKey) || event.altKey ||
          event.shiftKey || event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      setSearchOpen(true);
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  // Polling keeps counts fresh, but its 60s interval isn't aligned to midnight.
  // Invalidate at the reporting-day boundary, including when a sleeping or
  // hidden tab resumes after the boundary with otherwise-fresh cached data.
  useEffect(() => {
    let day = reportingDay(Date.now());
    let timer: ReturnType<typeof setTimeout>;
    const checkDay = () => {
      const current = reportingDay(Date.now());
      if (current !== day) {
        day = current;
        // Invalidation alone reuses an in-flight FIRST fetch (no cached data),
        // which could otherwise resolve with yesterday after the boundary.
        void client
          .cancelQueries({ queryKey: ["admin"] })
          .then(() => client.invalidateQueries({ queryKey: ["admin"] }))
          .catch(() => {
            // Query errors use the existing error cards and polling retries.
          });
      }
      clearTimeout(timer);
      timer = setTimeout(checkDay, msUntilReportingMidnight() + 25);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") checkDay();
    };
    checkDay();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [client]);

  const open = useCallback((next: string, replace = false) => {
    if (next === shown.current || (!replace && guard.current && !guard.current())) return;
    window.history[replace ? "replaceState" : "pushState"](null, "", next);
    shown.current = next;
    setURL(next);
  }, []);
  // The admin host renders only this app (no react-router routes). Pages use
  // plain links, so a new tab, a reload and a copied address all work, and an
  // ordinary click stays inside this document.
  useEffect(() => {
    const moved = () => {
      const next = adminURL(window.location);
      if (next !== shown.current && guard.current && !guard.current()) {
        window.history.pushState(null, "", shown.current);
        return;
      }
      // A link from before opens its page, and the address shows the new one.
      if (window.location.hash) window.history.replaceState(null, "", next);
      shown.current = next;
      setURL(next);
    };
    const follow = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element).closest?.<HTMLAnchorElement>("a[href]");
      if (!link || link.target || link.hasAttribute("download")) return;
      if (link.origin !== window.location.origin || !link.protocol.startsWith("http")) return;
      event.preventDefault();
      open(adminURL(link));
    };
    moved();
    window.addEventListener("popstate", moved);
    window.addEventListener("hashchange", moved);
    document.addEventListener("click", follow);
    return () => {
      window.removeEventListener("popstate", moved);
      window.removeEventListener("hashchange", moved);
      document.removeEventListener("click", follow);
    };
  }, [open]);

  function signOut() {
    if (!guard.current || guard.current()) props.onSignOut();
  }
  const active = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0];
  const Active = active.component;
  useEffect(() => {
    document.title = active.label + " · Kaata Admin";
    drawer.current?.close();
    main.current?.scrollTo(0, 0);
    window.scrollTo(0, 0);
  }, [active]);
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    const close = () => drawer.current?.close();
    desktop.addEventListener("change", close);
    return () => desktop.removeEventListener("change", close);
  }, []);
  const navigation = useMemo(() => ({ url, guard, open }), [url, open]);
  return (
    <AdminNavigation.Provider value={navigation}>
      <div className="ka-admin" dir="ltr" lang="en">
        <a
          href="#admin-main"
          onClick={(event) => {
            event.preventDefault();
            document.getElementById("admin-main")?.focus();
          }}
          className="sr-only z-50 rounded-lg border border-neutral-200 bg-white p-3 focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
        >
          Skip to content
        </a>
        <aside>
          <Navigation section={section} onSignOut={signOut} onSearch={() => setSearchOpen(true)} />
        </aside>
        <header className="ka-admin-mobile">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Open navigation"
            aria-haspopup="dialog"
            onClick={() => drawer.current?.showModal()}
          >
            <Menu />
          </Button>
          <Wordmark />
          <Button
            variant="ghost"
            size="icon"
            className="ml-auto"
            aria-label="Search admin"
            aria-haspopup="dialog"
            onClick={() => setSearchOpen(true)}
          >
            <Search />
          </Button>
        </header>
        <dialog
          ref={drawer}
          className="ka-admin-drawer"
          aria-label="Admin navigation"
          onClick={(e) => {
            if (e.target === e.currentTarget) drawer.current?.close();
          }}
        >
          <Navigation section={section} onSignOut={signOut} close={() => drawer.current?.close()} />
        </dialog>
        <main id="admin-main" ref={main} tabIndex={-1}>
          <Suspense key={section} fallback={<Loading />}>
            <Active />
          </Suspense>
          {section !== "billing" && active.group !== "Settings" && (
            <footer className="mt-10 border-t border-neutral-200 pt-4">
              <Freshness />
            </footer>
          )}
        </main>
        {searchOpen && <AdminSearch pages={SECTIONS} onClose={() => setSearchOpen(false)} />}
        <WhatsAppNotice />
      </div>
    </AdminNavigation.Provider>
  );
}

export default AdminApp;
