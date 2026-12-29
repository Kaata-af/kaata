package main

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/matee/kaata-backend/internal/admin"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/checkin"
	"github.com/matee/kaata-backend/internal/config"
	"github.com/matee/kaata-backend/internal/crashreport"
	"github.com/matee/kaata-backend/internal/db"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/livelink"
	"github.com/matee/kaata-backend/internal/mail"
	"github.com/matee/kaata-backend/internal/mediastore"
	"github.com/matee/kaata-backend/internal/mesh"
	"github.com/matee/kaata-backend/internal/rates"
	"github.com/matee/kaata-backend/internal/shared"
	"github.com/matee/kaata-backend/internal/sponsors"
	syncapi "github.com/matee/kaata-backend/internal/sync"
	"github.com/matee/kaata-backend/internal/tabs"
	"github.com/matee/kaata-backend/internal/vaults"
	"github.com/matee/kaata-backend/internal/visit"
	"github.com/matee/kaata-backend/internal/webpro"
)

// minJWTSecretLen is the floor below which we refuse to boot. HS256 with a
// short key is brute-forceable; 32 bytes ≈ 256 bits keeps the search space
// large enough that off-the-shelf JWT crackers are useless.
const minJWTSecretLen = 32

// Version / Commit are injected at build time via the Dockerfile's
// -ldflags "-X main.Version=... -X main.Commit=..." (build args VERSION / COMMIT).
// They default to dev/unknown for local runs and are surfaced on /v1/health so the
// EXACT deployed build is verifiable from outside with a single curl — turning an
// invisible "did my redeploy actually ship the new code?" into an observable fact.
// Set COMMIT=$(git rev-parse --short HEAD) as a Dokploy build arg to see the SHA.
var (
	Version = "dev"
	Commit  = "unknown"
)

// Per-IP budgets for the public anonymous POSTs that previously had no cap.
// Declared here (not in httpx) because they are main-wiring policy, same as
// the route table itself. All are per-IP, so remember Afghan users are often
// behind carrier CGNAT — one IP can front many real shopkeepers. Budgets are
// therefore generous multiples of organic traffic, sized to stop loops and
// disk-fill abuse, not to shave legitimate bursts.
const (
	// Google sign-in: each request costs an ID-token signature check and,
	// on success, an account+vault transaction. Organic rate is a handful
	// per install lifetime; 60/hr absorbs a CGNAT cell without letting an
	// attacker hammer token validation for free.
	googleSignInLimit  = 60
	googleSignInWindow = time.Hour
	// Kaata email accounts: start endpoints send mail (the per-address limits
	// in the service are the real brake); sign-in and verify cost a hash.
	emailStartLimit      = 30
	emailVerifyLimit     = 60
	emailWindow          = time.Hour
	accountSecurityLimit = 20
	usernameLimit        = 10
	// Check-in fires once per app launch; 120/hr/IP is huge headroom for a
	// shared IP while capping installs-row minting.
	checkInLimit  = 120
	checkInWindow = time.Hour
	// Crash-report flush piggybacks on launch (batched client-side); a
	// healthy install sends far less than 60 batches/hr.
	crashReportLimit  = 60
	crashReportWindow = time.Hour
	// Web visit beacon: one per page view; caps web_visits growth and QR
	// attribution poisoning at line rate.
	visitLimit  = 120
	visitWindow = time.Hour
	// Promotion proposals are occasional anonymous submissions. Allow retries
	// and shared carrier addresses while bounding durable public writes.
	sponsorProposalLimit  = 60
	sponsorProposalWindow = time.Hour
	// Bound public analytics writes while allowing multiple phones behind a
	// carrier NAT to send batches of views and clicks.
	sponsorEventLimit  = 120
	sponsorEventWindow = time.Minute
)

// Housekeeping cron cadences (see startHousekeepingCron).
const (
	inviteePurgeInterval    = 6 * time.Hour
	dailyRetentionInterval  = 24 * time.Hour
	crashReportRetention    = "90 days"
	unclaimedVisitRetention = 180 * 24 * time.Hour
)

// shutdownDrain bounds how long a SIGTERM'd process waits for in-flight
// requests before exiting anyway. Dokploy/Docker default kill grace is 30s;
// 15s of drain leaves comfortable margin below it.
const shutdownDrain = 15 * time.Second

func main() {
	cfg := config.Load()

	// Fail loudly on a missing or weak session secret. The previous behavior
	// was "boot, then 500/401 on every sign-in" — operationally indistinguishable
	// from a backend that's reachable but somehow broken, which delays incident
	// detection. This is a deliberate change away from fail-open dev defaults.
	if cfg.SessionJWTSecret == "" {
		log.Fatal("JWT_SECRET (or SESSION_JWT_SECRET) must be set — refusing to boot without a session signing key")
	}
	if len(cfg.SessionJWTSecret) < minJWTSecretLen {
		log.Fatalf("JWT_SECRET must be at least %d bytes (got %d) — generate one with `openssl rand -base64 32`",
			minJWTSecretLen, len(cfg.SessionJWTSecret))
	}

	// Google sign-in is the ONLY way to create an account + turn on cloud backup.
	// Every POST /v1/auth/google validates the ID token's audience against
	// GOOGLE_WEB_CLIENT_ID. If it's unset, the service returns "google web client
	// id not configured" which the handler maps to a generic 401 — so EVERY
	// sign-in fails, cloud backup silently never works, and the logs show only an
	// opaque 401. That exact misconfiguration shipped silently before. Fail loud
	// in production; warn in dev (where Google auth usually isn't exercised). The
	// value must match the mobile app's EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID.
	if cfg.GoogleWebClientID == "" {
		if os.Getenv("KAATA_ENV") == "production" {
			log.Fatal("GOOGLE_WEB_CLIENT_ID must be set in production — without it every Google sign-in returns 401 and cloud backup never works. Set it to the OAuth Web client ID that matches the mobile app.")
		}
		log.Println("[warn] GOOGLE_WEB_CLIENT_ID is unset — Google sign-in will 401. OK for local dev; REQUIRED in production.")
	}

	// SEC M1: BACKEND_DEVICE_ID stamps the hlc_device_id / device_id of
	// every server-emitted vault event. The zero-UUID fallback is fine
	// for single-replica dev (no collision possible), but in production
	// two replicas sharing the zero device id would have indistinguishable
	// HLC tiebreaks and audit forensics. Refuse to boot in production
	// without an explicit, parseable UUID; allow the unset/dev case to
	// fall through to the zero-UUID fallback inside vaults/event_emit.go.
	if os.Getenv("KAATA_ENV") == "production" {
		raw := os.Getenv("BACKEND_DEVICE_ID")
		if raw == "" {
			log.Fatal("BACKEND_DEVICE_ID is required in production (KAATA_ENV=production) — generate one with `uuidgen` per replica")
		}
		if _, err := uuid.Parse(raw); err != nil {
			log.Fatalf("BACKEND_DEVICE_ID is not a valid UUID: %v", err)
		}
	}

	// Mesh: load the Ed25519 signing keypair. If the private key is missing
	// the rest of the backend still boots — mesh just refuses to mint witness
	// attestations (503) and the /v1/check-in extension omits the Revocations
	// field (the pinned-pubkey announcement also goes silent). We log a
	// critical warning so this degradation is visible in startup logs.
	meshPriv, meshPubB64, meshRotationB64 := loadMeshSigningMaterial()
	if meshPriv == nil {
		log.Println("CRITICAL: MESH_SIGNING_PRIVKEY_PRIMARY missing or invalid — mesh witness attestation disabled. Run `go run ./cmd/genkeypair` to mint a fresh keypair; commit the public half to clients and store the private half in the backend's secret store.")
	}

	// Root context is cancelled on SIGINT/SIGTERM so a Dokploy redeploy stops
	// the crons and lets the HTTP server drain instead of hard-killing
	// in-flight requests. The crons' <-ctx.Done() branches were dead code
	// while this was context.Background().
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	requireObjects := mail.IsProduction(cfg.KaataEnv, cfg.PublicAPIBaseURL)
	mediaStore, err := mediastore.FromEnvOrFile("/run/secrets/kaata-media-r2.json")
	if err != nil {
		log.Fatalf("media storage configuration: %v", err)
	}
	if requireObjects && mediaStore == nil {
		log.Print("private object storage missing, new media uploads disabled")
	}

	pool, err := db.Open(ctx, cfg.PostgresURL)
	if err != nil {
		log.Fatalf("db open: %v", err)
	}
	defer pool.Close()

	if err := db.Migrate(ctx, pool); err != nil {
		log.Fatalf("migrate: %v", err)
	}

	// --- services & handlers ------------------------------------------------

	authSvc := auth.NewService(pool, cfg.GoogleWebClientID, cfg.SessionJWTSecret)
	authSvc.SetAppleClientID(cfg.AppleClientID)
	authSvc.SetAppleServicesID(cfg.AppleServicesID)
	// Mail for Kaata email accounts. The log driver prints codes, so it runs
	// only with KAATA_ENV=development: anywhere else refuse to boot rather than
	// leak them.
	mailSel, err := mail.Select(mail.Config{
		Driver:       cfg.MailDriver,
		SMTPHost:     cfg.SMTPHost,
		SMTPPort:     cfg.SMTPPort,
		SMTPUsername: cfg.SMTPUsername,
		SMTPPassword: cfg.SMTPPassword,
		From:         cfg.MailFrom,
		Development:  mail.IsDevelopment(cfg.KaataEnv),
		Production:   mail.IsProduction(cfg.KaataEnv, cfg.PublicAPIBaseURL),
	})
	if err != nil {
		log.Fatalf("mail: %v", err)
	}
	log.Println(mailSel.Describe)
	// The outbox checks the SMTP login off the boot path and turns email codes
	// off (503) while it fails, re-checking every minute.
	mailOutbox := mail.NewOutbox(pool, mailSel.Sender, cfg.MailMaxPerHour, cfg.MailMaxPerDay)
	mailOutbox.Start(ctx, 2)
	authSvc.SetMailOutbox(mailOutbox)
	authH := auth.NewHandler(authSvc)
	authH.SetPublicAPIBaseURL(cfg.PublicAPIBaseURL)
	authH.SetWebBaseURL(cfg.WebBaseURL)

	adminH := admin.NewHandler(admin.NewService(pool, cfg.OperatorAccountIDs, cfg.OperatorIPs))
	sponsorH := sponsors.NewHandler(pool)
	sponsorH.SetMediaStore(mediaStore, requireObjects)
	adminLive := admin.NewLive(ctx, cfg.AdminAPIKey != "")
	webProH := webpro.NewHandler(webpro.NewService(pool, webpro.Config{
		Store:             webpro.StoreConfig{Secret: cfg.RevenueCatSecret, WebhookToken: cfg.RevenueCatWebhookToken, AllowSandbox: cfg.RevenueCatSandbox},
		APIKey:            cfg.HesabPayAPIKey,
		Environment:       cfg.HesabPayEnvironment,
		WebhookToken:      cfg.HesabPayWebhookToken,
		WebhookReady:      cfg.HesabPayWebhookReady,
		CheckoutHosts:     cfg.HesabPayCheckoutHosts,
		ForeignWebhookURL: cfg.HesabPayForeignWebhookURL,
		WebBaseURL:        cfg.WebBaseURL,
	}))
	authenticator := auth.NewSessionAuthenticator(authSvc, cfg.SessionJWTSecret)
	// Wire the cache so SignOut purges the cached revocation entry instead of
	// leaving up to 60s of valid-looking auth in front of a deleted credential.
	authH.SetAuthenticator(authenticator)

	// Phase 4.1: wire the rate-limiter's per-account key function. httpx
	// cannot import auth directly (auth already imports httpx, so that
	// would be a cycle), so we inject the resolver as a closure here.
	httpx.SetAccountIDResolver(func(r *http.Request) string {
		claims, ok := auth.ClaimsFromContext(r.Context())
		if !ok {
			return ""
		}
		return claims.AccountID
	})

	// Mesh service. nil signingPriv puts it in disabled-but-loaded mode —
	// every witness call returns ErrSigningUnavailable (handler maps to 503)
	// and the /v1/check-in extension simply omits the mesh fields. M4 retired
	// the per-account credential-revocation hook: mesh revocation is now
	// re-sourced from membership-removal events (mesh.GetRevocationsForVault).
	meshSvc := mesh.NewService(pool, meshPriv, meshPubB64, meshRotationB64)
	meshH := mesh.NewHandler(meshSvc)

	checkinSvc := checkin.NewService(pool, cfg.MigrateToBackendURL, meshSvc)
	checkinH := checkin.NewHandler(checkinSvc, authSvc)

	visitSvc := visit.NewService(pool, cfg.WebBaseURL, cfg.AppStoreToken)
	visitH := visit.NewHandler(visitSvc)

	// Mythos crash-reporter. Public + anonymous (same group as check-in)
	// so local-only installs can report why they died.
	crashSvc := crashreport.NewService(pool)
	crashH := crashreport.NewHandler(crashSvc)

	vaultsSvc := vaults.NewService(pool)
	vaultsSvc.SetOwnershipSigner(meshPriv)
	vaultsH := vaults.NewHandler(vaultsSvc)

	// Shared bill snapshots ("see the full ledger on kaata.af"): store a small
	// per-person snapshot behind a short token; serve it as JSON + a tiny SSR
	// shell. PAPER RULE (2026-08-07): bills are permanent and unrevocable —
	// no TTL, no prune, no revoke (see the shared package comment).
	sharedSvc := shared.NewService(pool)
	sharedSvc.SetMediaStore(mediaStore)
	sharedH := shared.NewHandler(sharedSvc, cfg.WebBaseURL, cfg.ShareLinkBaseURL, cfg.PublicAPIBaseURL)
	// One service for bills and kaatas, so that a market is asked only once.
	ratesSvc := rates.NewService(pool)
	sharedH.SetRates(ratesSvc)

	// Mutual tabs (Kaata 2.0, docs/mutual-tab-design.md): one running account
	// shared by two signed-in parties, server-authoritative and app-only.
	// kaata.af/t/<token> is an invitation landing, never a web ledger.
	// The live poke is wired after syncSvc exists.
	tabsSvc := tabs.NewService(pool)
	authSvc.SetSharedRecordNotifier(tabsSvc)
	tabsSvc.StartPush(ctx, cfg.TabPushEnabled, cfg.ExpoAccessToken)
	tabsH := tabs.NewHandler(tabsSvc, cfg.WebBaseURL, cfg.ShareLinkBaseURL, cfg.PublicAPIBaseURL)

	// Sync (Phase 3). The service holds membership + page LRUs (60s TTL);
	// the snapshot cron uses its own dedicated 4-conn Postgres pool so a
	// slow snapshot replay can't starve user-facing request connections.
	syncSvc := syncapi.NewService(pool)
	syncSvc.EnableRialPhones(os.Getenv("KAATA_RIAL_PHONES") == "1")
	syncSvc.SetMediaStore(mediaStore)
	syncSvc.SetRates(ratesSvc)
	if requireObjects {
		syncSvc.RequireObjectMedia()
	}
	if mediaStore != nil {
		log.Print("private object storage enabled for new attachments")
		go collectMedia(ctx, syncSvc)
	}
	syncSvc.StartCreditPush(ctx, cfg.TabPushEnabled, cfg.ExpoAccessToken)
	syncH := syncapi.NewHandler(syncSvc)
	defer syncH.CloseHistory()
	// A session that is signed out from another device loses its open socket too.
	authH.SetLiveSessions(syncSvc)
	tabsSvc.SetCreditBalanceReader(syncapi.CreditBalance)
	tabsSvc.SetGroupCurrencyHistoryReader(syncapi.HasCurrencyHistory)
	tabsSvc.SetGroupSourceLatestRecordedAtReader(syncapi.GroupSourceLatestRecordedAt)
	tabsSvc.SetGroupSourceCurrenciesReader(syncapi.GroupSourceCurrencies)

	// Membership-cache invalidation: when a vault management call changes a
	// member's standing (revoke, role change, leave, unarchive, …) the sync
	// push gate must see it immediately instead of after the 60s LRU TTL.
	// *sync.Service satisfies vaults.MembershipInvalidator structurally.
	vaultsSvc.SetMembershipInvalidator(syncSvc)

	// Tab changes poke every signed-in party (and their kaata's members) on
	// the existing /v1/sync/live socket as {"t":"tab_poke","tab_id"} — same
	// cycle-free pattern; *sync.Service satisfies tabs.Poker structurally.
	tabsSvc.SetPoker(syncSvc)
	tabsSvc.StartDueReminders(ctx)

	// M2 (membership chain §8.2): pin the server witness verification key
	// set on the sync service so push-side membership verification can
	// check `witness` payloads. Primary + optional rotation pubkey — the
	// same material the mesh service announces on check-in. With mesh
	// signing disabled the set is empty and the witness arm simply never
	// matches (anchor / bound-owner verification still works).
	if keys := witnessVerifyKeys(meshPubB64, meshRotationB64); len(keys) > 0 {
		syncSvc.SetWitnessPubkeys(keys)
	}

	snapshotPool, snapshotMaxConns, err := syncapi.OpenSnapshotPool(ctx, cfg.PostgresURL)
	if err != nil {
		log.Fatalf("snapshot pool: %v", err)
	}
	defer snapshotPool.Close()

	// Wire the per-vault snapshot trigger: when a push burst crosses
	// snapshotEventThreshold accepted events since the last snapshot,
	// fire a single goroutine that builds a fresh snapshot off the
	// dedicated pool. ResetSnapshotPending is called on success so the
	// counter resumes from zero. Without this wiring, the counter
	// accumulates forever and the threshold path is dead code — only the
	// 5-minute cron tick generates snapshots.
	syncSvc.SetSnapshotTrigger(syncapi.BuildPushSnapshotTrigger(ctx, snapshotPool, syncSvc))

	// --- router -------------------------------------------------------------

	r := chi.NewRouter()
	// RealIP MUST sit before any middleware that reads r.RemoteAddr so the
	// Dokploy/Traefik X-Forwarded-For chain is honored. The rate limiter's
	// per-IP key function depends on this; without it every request looks
	// like it came from the reverse-proxy's loopback IP and the cap becomes
	// global instead of per-client.
	// httpx.RealIP (not chi's middleware.RealIP): the client is the rightmost
	// X-Forwarded-For address that is not Cloudflare or internal (else
	// CF-Connecting-IP when the hop was Cloudflare), never an address the
	// client wrote. See httpx/clientip.go.
	r.Use(httpx.RealIP)
	r.Use(httpx.Logger)
	r.Use(httpx.Recoverer)
	r.Use(httpx.CORS)
	r.Use(adminLive.NotifyOnSuccess)

	// PUBLIC routes. /v1/check-in is public for v0.4 back-compat (local-only
	// installs must continue to work forever) and uses OptionalMiddleware to
	// opportunistically refresh JWTs for installs that ARE signed in.
	r.Get("/v1/health", func(w http.ResponseWriter, _ *http.Request) {
		httpx.JSON(w, http.StatusOK, map[string]string{
			"status":  "ok",
			"version": Version,
			"commit":  Commit,
		})
	})
	// HesabPay authenticates callbacks with an independent secret URL plus
	// its signature-verification API. The token is redacted by httpx.Logger.
	r.With(httpx.RateLimitPerIP(180, time.Minute)).
		Post("/v1/web-pro/hesabpay/webhook/{token}", webProH.Webhook)
	r.With(httpx.RateLimitPerIP(600, time.Minute)).Post("/v1/pro/store/webhook", webProH.StoreWebhook)
	r.With(middleware.SetHeader("Cache-Control", "no-store"), httpx.RateLimitPerIP(30, time.Minute)).
		Post("/v1/web-pro/mobile-checkout", webProH.MobileCheckout)
	r.With(httpx.RateLimitPerIP(600, time.Minute)).Get("/v1/pro/sales-contact", webProH.SalesContact)
	r.Group(func(pr chi.Router) {
		pr.Use(authenticator.OptionalMiddleware())
		pr.With(httpx.RateLimitPerIP(checkInLimit, checkInWindow)).
			Post("/v1/check-in", checkinH.CheckIn)
		// Mythos crash-reporter — anonymous-OK so local-only installs
		// can report why they died.
		pr.With(httpx.RateLimitPerIP(crashReportLimit, crashReportWindow)).
			Post("/v1/crash-reports", crashH.Report)
	})
	r.With(httpx.RateLimitPerIP(visitLimit, visitWindow)).
		Post("/v1/visit", visitH.Visit)
	r.With(httpx.RateLimitPerIP(60, time.Minute)).
		Get("/v1/people/search/preview", authH.SearchPeoplePreview)
	r.With(httpx.RateLimitPerIP(sponsorProposalLimit, sponsorProposalWindow)).
		Post("/v1/sponsor-proposals", sponsorH.SubmitProposal)
	// The home screen refreshes this small payload every minute. Keep a generous
	// IP budget for installations sharing a carrier NAT.
	r.With(httpx.RateLimitPerIP(600, time.Minute)).Get("/v1/sponsor-placement", sponsorH.SponsorPlacement)
	r.With(httpx.RateLimitPerIP(600, time.Minute)).Post("/v1/guest/sponsor-placement", sponsorH.GuestSponsorPlacement)
	r.With(httpx.RateLimitPerIP(sponsorEventLimit, sponsorEventWindow)).Post("/v1/sponsor-events", sponsorH.RecordSponsorEvents)
	sponsorImages := r.With(httpx.RateLimitPerIP(1200, time.Minute))
	sponsorImages.Get("/v1/sponsor-images/{digest}", sponsorH.ServeSponsorImage)
	sponsorImages.Head("/v1/sponsor-images/{digest}", sponsorH.ServeSponsorImage)
	sponsorVideos := r.With(httpx.RateLimitPerIP(1200, time.Minute))
	sponsorVideos.Get("/v1/sponsor-videos/{filename}", sponsorH.ServeSponsorVideo)
	sponsorVideos.Head("/v1/sponsor-videos/{filename}", sponsorH.ServeSponsorVideo)
	// Short links: kaata.af/go/<key>, proxied here by the website's Caddyfile.
	r.Get("/go/*", visitH.Go)
	r.Head("/go/*", visitH.Go)
	r.Get("/v1/download", visitH.Download)
	// chi doesn't auto-route HEAD to GET handlers; download managers (MIUI
	// browser, ADM, wget --spider) probe with HEAD before the real GET and a
	// 405 confuses them. ServeContent answers HEAD correctly (headers, no
	// body), and the handler skips the analytics row for non-GET.
	r.Head("/v1/download", visitH.Download)
	// Google sign-in is the only account-creation endpoint; without a cap it
	// was a free token-validation DoS / account-minting surface.
	r.With(httpx.RateLimitPerIP(googleSignInLimit, googleSignInWindow)).
		Post("/v1/auth/google", authH.GoogleSignIn)
	r.Get("/v1/auth/providers", authH.Providers)
	browserHandoff := r.With(middleware.SetHeader("Cache-Control", "no-store"), httpx.RateLimitPerIP(30, time.Minute))
	browserHandoff.Post("/v1/auth/browser-handoff/identify", authH.IdentifyBrowserHandoff)
	browserHandoff.Post("/v1/auth/browser-handoff/redeem", authH.RedeemBrowserHandoff)
	// Sign in with Apple (App Store guideline 4.8). Same per-IP cap as Google —
	// it is likewise an account-creation + token-validation surface.
	r.With(httpx.RateLimitPerIP(googleSignInLimit, googleSignInWindow)).
		Post("/v1/auth/apple", authH.AppleSignIn)
	// Kaata email accounts (docs/kaata-accounts.md §6). Per-IP caps are noise
	// filters sized like Google's; the real limits are per address and per
	// identifier inside the service, and count requests, not outcomes.
	r.With(httpx.RateLimitPerIP(emailStartLimit, emailWindow)).
		Post("/v1/auth/email/signup/start", authH.EmailSignUpStart)
	r.With(httpx.RateLimitPerIP(emailVerifyLimit, emailWindow)).
		Post("/v1/auth/email/signup/verify", authH.EmailSignUpVerify)
	r.With(httpx.RateLimitPerIP(emailVerifyLimit, emailWindow)).
		Post("/v1/auth/email/signin", authH.EmailSignIn)
	r.With(httpx.RateLimitPerIP(emailStartLimit, emailWindow)).
		Post("/v1/auth/email/reset/start", authH.EmailResetStart)
	r.With(httpx.RateLimitPerIP(emailVerifyLimit, emailWindow)).
		Post("/v1/auth/email/reset/verify", authH.EmailResetVerify)
	// Android/web Sign in with Apple trampoline (auth/apple_web.go): start
	// redirects to appleid.apple.com, callback relays the identity token back
	// into the app's deep link — session minting stays in POST /v1/auth/apple.
	// Both 404 until APPLE_SERVICES_ID is configured. Same per-IP cap.
	r.With(httpx.RateLimitPerIP(googleSignInLimit, googleSignInWindow)).
		Get("/v1/auth/apple/web/start", authH.AppleWebStart)
	r.With(httpx.RateLimitPerIP(googleSignInLimit, googleSignInWindow)).
		Get("/v1/auth/apple/browser/start", authH.AppleBrowserStart)
	r.With(httpx.RateLimitPerIP(googleSignInLimit, googleSignInWindow)).
		Post("/v1/auth/apple/web/callback", authH.AppleWebCallback)
	// Shared ledger ("see the full ledger on kaata.af"). All PUBLIC: the share
	// link is meant to be opened by a customer with no app/account. POST is
	// rate-limited per IP; GET-by-token + the SSR view are open (opaque tokens).
	r.With(httpx.RateLimitPerIP(httpx.ShareCreateLimit, httpx.ShareCreateWindow)).
		Post("/v1/shared", sharedH.Create)
	r.Get("/v1/shared/capabilities", sharedH.Capabilities)
	r.With(httpx.RateLimitPerIP(120, time.Minute)).Get("/v1/shared/rates", sharedH.Rates)
	r.Get("/v1/shared/{token}", sharedH.Get)
	billFiles := r.With(httpx.RateLimitPerIP(1200, time.Minute))
	billFiles.Get("/v1/shared/{token}/media/{id}", sharedSvc.ServeAttachment)
	billFiles.Head("/v1/shared/{token}/media/{id}", sharedSvc.ServeAttachment)
	// Revocation tombstone (paper rule 2026-08-07: bills are unrevocable, the
	// real endpoint is gone). MUST return a status outside {204, 404}: shipped
	// 1.0.5 clients treat BOTH of those as "link dead" — they'd wipe their
	// local registry and tell the shopkeeper "old links no longer work", a
	// false privacy claim now that bills serve forever. 410 lands in their
	// no-op branch: rows kept, honest "couldn't remove links" copy shown.
	// Delete this stub once the pre-1.0.6 fleet is gone.
	r.Post("/v1/shared/{token}/revoke", func(w http.ResponseWriter, _ *http.Request) {
		httpx.Error(w, http.StatusGone, "bills are permanent and can no longer be revoked")
	})
	// SSR preview shell — see deploy note: kaata.af/v/* must route to the backend
	// for the OG preview; otherwise the SPA's /v/:token fallback renders it.
	r.Get("/v/{token}", sharedH.View)
	r.Get("/v2/{token}", sharedH.View)
	r.Get("/v3/{token}", sharedH.View)
	liveLinks := livelink.New(pool, cfg.WebBaseURL, cfg.ShareLinkBaseURL)
	liveLinks.Public(r)
	// Mutual tab page (kaata.af/t/<token>, Caddy @sharessr). The token in
	// the path is an invitation, not read/write authority. The page only opens
	// the app, and renders a uniform 404 for unknown/rotated links.
	r.Get("/t/{token}", tabsH.View)
	// Public fallback for the HTTPS URL on a person's QR code.
	r.Get("/u/{accountID}", authH.PersonPage)
	r.Head("/u/{accountID}", authH.PersonPage)

	// Every handler requires a session; OptionalMiddleware lets the resolver
	// return uniform not-found for unauthorized party lookups and explicit
	// 401 for an expired session (mobile must retain its offline outbox).
	// Per-IP limits also apply before anonymous probes reach the handlers.
	r.Group(func(pr chi.Router) {
		pr.Use(authenticator.OptionalMiddleware())
		pr.With(httpx.RateLimitPerIP(httpx.TabCreateLimit, httpx.TabCreateWindow)).
			Post("/v1/tabs", tabsH.Create)
		pr.With(httpx.RateLimitPerIP(httpx.TabCreateLimit, httpx.TabCreateWindow)).Post("/v1/tab-groups", tabsH.CreateGroup)
		pr.With(httpx.RateLimitPerIP(httpx.TabReadLimit, httpx.TabReadWindow)).Post("/v1/tab-groups/by-token", tabsH.GroupByToken)
		pr.With(httpx.RateLimitPerAccountOrIP(httpx.TabReadLimit, httpx.TabReadWindow), httpx.RateLimitPerIP(httpx.TabReadIPCeiling, httpx.TabReadWindow)).Get("/v1/tab-groups/{group_id}", tabsH.GetGroup)
		pr.With(httpx.RateLimitPerIP(httpx.TabJoinLimit, httpx.TabJoinWindow)).Post("/v1/tab-groups/{group_id}/join", tabsH.JoinGroup)
		pr.With(httpx.RateLimitPerIP(httpx.TabJoinLimit, httpx.TabJoinWindow)).Post("/v1/tab-groups/{group_id}/close", tabsH.CloseGroup)
		pr.With(httpx.RateLimitPerIP(httpx.TabJoinLimit, httpx.TabJoinWindow)).Post("/v1/tab-groups/{group_id}/cancel-invitation", tabsH.CancelGroupInvitation)
		pr.With(httpx.RateLimitPerIP(httpx.TabJoinLimit, httpx.TabJoinWindow)).Post("/v1/tab-groups/{group_id}/abandon-creation", tabsH.AbandonGroupCreation)
		pr.With(httpx.RateLimitPerIP(httpx.TabCreateLimit, httpx.TabCreateWindow)).Post("/v1/tab-groups/{group_id}/regenerate-link", tabsH.RegenerateGroup)
		pr.With(httpx.RateLimitPerIP(httpx.TabCreateLimit, httpx.TabCreateWindow)).Post("/v1/tab-groups/{group_id}/currencies", tabsH.EnsureGroupCurrency)
		// Signed-in reads are budgeted per account (shops behind one carrier
		// NAT no longer share a single budget) under a looser per-IP ceiling.
		pr.With(httpx.RateLimitPerAccountOrIP(httpx.TabWriteLimit, httpx.TabWriteWindow),
			httpx.RateLimitPerIP(httpx.TabReadIPCeiling, httpx.TabReadWindow)).
			Get("/v1/tabs/mine", tabsH.Mine)
		pr.With(httpx.RateLimitPerAccountOrIP(httpx.TabReadLimit, httpx.TabReadWindow),
			httpx.RateLimitPerIP(httpx.TabReadIPCeiling, httpx.TabReadWindow)).
			Get("/v1/tabs/inbox", tabsH.Inbox)
		pr.With(httpx.RateLimitPerIP(httpx.TabWriteLimit, httpx.TabWriteWindow)).
			Post("/v1/tabs/inbox/read", tabsH.ReadInbox)
		pr.With(httpx.RateLimitPerAccountOrIP(httpx.TabJoinLimit, httpx.TabJoinWindow)).Post("/v1/notifications/registration", tabsH.AccountNotifications)
		pr.With(httpx.RateLimitPerIP(httpx.TabReadLimit, httpx.TabReadWindow)).
			Post("/v1/tabs/by-token", tabsH.ByToken)
		pr.With(httpx.RateLimitPerAccountOrIP(httpx.TabReadLimit, httpx.TabReadWindow),
			httpx.RateLimitPerIP(httpx.TabReadIPCeiling, httpx.TabReadWindow)).
			Get("/v1/tabs/{tab_id}", tabsH.Get)
		pr.With(httpx.RateLimitPerIP(httpx.TabJoinLimit, httpx.TabJoinWindow)).
			Post("/v1/tabs/{tab_id}/notifications", tabsH.Notifications)
		pr.With(httpx.RateLimitPerAccountOrIP(httpx.TabReadLimit, httpx.TabReadWindow),
			httpx.RateLimitPerIP(httpx.TabReadIPCeiling, httpx.TabReadWindow)).
			Get("/v1/tabs/{tab_id}/due-reminder", tabsH.DueReminder)
		pr.With(httpx.RateLimitPerAccountOrIP(httpx.TabWriteLimit, httpx.TabWriteWindow)).
			Put("/v1/tabs/{tab_id}/due-reminder", tabsH.DueReminder)
		pr.With(httpx.RateLimitPerAccountOrIP(httpx.TabWriteLimit, httpx.TabWriteWindow)).
			Delete("/v1/tabs/{tab_id}/due-reminder", tabsH.DueReminder)
		pr.With(httpx.RateLimitPerIP(httpx.TabJoinLimit, httpx.TabJoinWindow)).
			Post("/v1/tabs/{tab_id}/join", tabsH.Join)
		pr.With(httpx.RateLimitPerIP(httpx.TabJoinLimit, httpx.TabJoinWindow)).
			Post("/v1/tabs/{tab_id}/bind", tabsH.Bind)
		pr.With(httpx.RateLimitPerIP(httpx.TabJoinLimit, httpx.TabJoinWindow)).
			Post("/v1/tabs/{tab_id}/label", tabsH.Label)
		pr.With(httpx.RateLimitPerIP(httpx.TabWriteLimit, httpx.TabWriteWindow)).
			Post("/v1/tabs/{tab_id}/entries", tabsH.Append)
		pr.With(httpx.RateLimitPerIP(httpx.TabWriteLimit, httpx.TabWriteWindow)).
			Post("/v1/tabs/{tab_id}/settlements", tabsH.Settle)
		pr.With(httpx.RateLimitPerIP(httpx.TabWriteLimit, httpx.TabWriteWindow)).
			Post("/v1/tabs/{tab_id}/entries/{id}/accept", tabsH.Accept)
		pr.With(httpx.RateLimitPerIP(httpx.TabWriteLimit, httpx.TabWriteWindow)).
			Post("/v1/tabs/{tab_id}/entries/{id}/dispute", tabsH.Dispute)
		pr.With(httpx.RateLimitPerIP(httpx.TabWriteLimit, httpx.TabWriteWindow)).
			Post("/v1/tabs/{tab_id}/entries/{id}/void", tabsH.Void)
		pr.With(httpx.RateLimitPerIP(httpx.TabWriteLimit, httpx.TabWriteWindow)).
			Post("/v1/tabs/{tab_id}/entries/{id}/removal", tabsH.Removal)
		pr.With(httpx.RateLimitPerIP(httpx.TabWriteLimit, httpx.TabWriteWindow)).
			Post("/v1/tabs/{tab_id}/entries/{id}/correction", tabsH.Correction)
		pr.With(httpx.RateLimitPerIP(httpx.TabJoinLimit, httpx.TabJoinWindow)).
			Post("/v1/tabs/{tab_id}/close", tabsH.Close)
		pr.With(httpx.RateLimitPerIP(httpx.TabJoinLimit, httpx.TabJoinWindow)).
			Post("/v1/tabs/{tab_id}/cancel-invitation", tabsH.CancelInvitation)
		// Rotating B's link mints a new kaata.af/t/<token>; same budget as
		// creating one.
		pr.With(httpx.RateLimitPerIP(httpx.TabCreateLimit, httpx.TabCreateWindow)).
			Post("/v1/tabs/{tab_id}/regenerate-link", tabsH.RegenerateLink)
	})
	// Operator-only analytics dashboard (admin.kaata.af / /admin web page).
	// AdminKeyMiddleware 404s the whole group when ADMIN_API_KEY is unset, so a
	// deployment without the key has no admin surface at all.
	r.Group(func(pr chi.Router) {
		pr.Use(httpx.AdminKeyMiddleware(cfg.AdminAPIKey), adminLive.Cache.Middleware)
		pr.Get("/v1/admin/stats", adminH.Stats)
		pr.Get("/v1/admin/sponsor-placement", sponsorH.AdminSponsorPlacement)
		pr.Get("/v1/admin/sponsor-analytics", sponsorH.AdminSponsorAnalytics)
		pr.Put("/v1/admin/sponsor-placement", sponsorH.SaveSponsorPlacement)
		pr.With(httpx.RateLimitPerIP(20, time.Minute)).Post("/v1/admin/sponsor-images", sponsorH.UploadSponsorImage)
		pr.With(httpx.RateLimitPerIP(10, time.Minute)).Post("/v1/admin/sponsor-videos", sponsorH.UploadSponsorVideo)
		pr.Get("/v1/admin/sponsor-proposals", sponsorH.ListProposals)
		pr.Put("/v1/admin/sponsor-proposals/{id}", sponsorH.UpdateProposal)
		pr.Put("/v1/admin/acquisition/apple-downloads", adminH.ImportAppleAcquisition)
		// What the operator does next, and what they know about a customer
		// (internal/admin/today.go, customers.go, product_usage.go, gold_use.go).
		pr.Get("/v1/admin/today", adminH.Today)
		pr.Get("/v1/admin/product-usage", adminH.ProductUsage)
		pr.Get("/v1/admin/gold-use", adminH.GoldUse)
		pr.Post("/v1/admin/customers/task", adminH.Task)
		pr.Get("/v1/admin/customers/messages", adminH.CustomerMessages)
		pr.Get("/v1/admin/customers/{account_id}", adminH.Customer)
		pr.Post("/v1/admin/customers/{account_id}/notes", adminH.CustomerNote)
		pr.Delete("/v1/admin/customers/{account_id}/notes/{note_id}", adminH.DeleteCustomerNote)
		pr.Put("/v1/admin/customers/{account_id}/follow-up", adminH.CustomerFollowUp)
		// The links he shares, and what each of them brought (docs/links.md).
		pr.Get("/v1/admin/links", adminH.Links)
		pr.Get("/v1/admin/links/clicks", adminH.LinkClicks)
		pr.Post("/v1/admin/links", adminH.CreateLinks)
		pr.Put("/v1/admin/links/{id}", adminH.UpdateLink)
		pr.Post("/v1/admin/links/{id}/archive", adminH.ArchiveLink)
		pr.Post("/v1/admin/links/{id}/delete", adminH.DeleteLink)
		pr.Get("/v1/admin/day-comparison", adminH.DayComparison)
		pr.Get("/v1/admin/growth", adminH.Growth)
		pr.Get("/v1/admin/feature-usage", adminH.FeatureUsage)
		pr.Get("/v1/admin/users", adminH.Users)
		pr.Get("/v1/admin/directory", adminH.Directory)
		pr.Get("/v1/admin/big-networks", adminH.BigNetworks)
		pr.Get("/v1/admin/web-usage", adminH.WebUsage)
		pr.Get("/v1/admin/users/{account_id}/pro", webProH.AdminStatus)
		pr.Get("/v1/admin/pro/billing-index", webProH.AdminBillingIndex)
		pr.Get("/v1/admin/pro/revenue", webProH.AdminRevenue)
		pr.Get("/v1/admin/pro/sales-contact", webProH.AdminSalesContact)
		pr.With(httpx.RateLimitPerIP(30, time.Minute)).Put("/v1/admin/pro/sales-contact", webProH.SaveSalesContact)
		// For someone who lost both their authenticator and their recovery codes.
		pr.With(httpx.RateLimitPerIP(30, time.Minute)).Post("/v1/admin/users/{account_id}/mfa/off", authH.AdminResetMFA)
		pr.Get("/v1/admin/users/{account_id}/ads", sponsorH.AdminAccountAds)
		pr.With(httpx.RateLimitPerIP(60, time.Minute)).Put("/v1/admin/users/{account_id}/ads", sponsorH.SaveAccountAds)
		pr.With(httpx.RateLimitPerIP(30, time.Minute)).Post("/v1/admin/users/{account_id}/pro", webProH.AdminRecordPayment)
		pr.With(httpx.RateLimitPerIP(30, time.Minute)).Post("/v1/admin/users/{account_id}/pro/grants", webProH.AdminGrant)
		pr.With(httpx.RateLimitPerIP(30, time.Minute)).Post("/v1/admin/users/{account_id}/pro/grants/{grant_id}/revoke", webProH.AdminRevokeGrant)
		pr.Get("/v1/admin/users/{account_id}/pro/invoices", webProH.AdminListInvoices)
		pr.Get("/v1/admin/users/{account_id}/pro/payments", webProH.AdminListBillingPayments)
		pr.Group(func(billing chi.Router) {
			billing.Use(httpx.RateLimitPerIP(30, time.Minute))
			billing.Post("/v1/admin/users/{account_id}/pro/invoices", webProH.AdminIssueInvoice)
			billing.Post("/v1/admin/users/{account_id}/pro/invoices/{invoice_id}/pay", webProH.AdminPayInvoice)
			billing.Post("/v1/admin/users/{account_id}/pro/invoices/{invoice_id}/apply-payment", webProH.AdminApplyInvoicePayment)
			billing.Post("/v1/admin/users/{account_id}/pro/invoices/{invoice_id}/void", webProH.AdminVoidInvoice)
			billing.Post("/v1/admin/users/{account_id}/pro/receipts", webProH.AdminIssueReceipt)
			billing.Post("/v1/admin/users/{account_id}/pro/payments/cancel", webProH.AdminCancelPayment)
			billing.Post("/v1/admin/users/{account_id}/pro/payments/restore", webProH.AdminRestorePayment)
			billing.Post("/v1/admin/users/{account_id}/pro/checkouts/dismiss", webProH.AdminDismissCheckouts)
		})
		// Operator outreach: the numbers list plus hand-ticked sent/replied/
		// status/note state, per-contact outcomes (opened / sent / not on
		// WhatsApp / invalid / skip / retry, version-checked), source
		// exclusions and message templates (internal/admin/outreach.go).
		// Phones travel only in POST bodies — the request logger prints paths.
		pr.Get("/v1/admin/outreach", adminH.Outreach)
		pr.Post("/v1/admin/outreach/mark", adminH.OutreachMark)
		pr.Post("/v1/admin/outreach/outcome", adminH.OutreachOutcome)
		pr.Post("/v1/admin/outreach/exclude", adminH.OutreachExclude)
		pr.Post("/v1/admin/outreach/setting", adminH.OutreachSetting)
		pr.Post("/v1/admin/live-ticket", adminLive.Ticket)
	})
	// A browser cannot set Authorization on a WebSocket. Exchange the admin
	// key for a 30-second, single-use ticket first; never put the key in a URL.
	r.Get("/v1/admin/live", adminLive.Subscribe)
	// Public invite landing read (kaata.af/i/<token>). 30/hr per IP caps
	// token-enumeration attempts; the handler still returns a uniform 404
	// on bad tokens so the limit does not leak token-existence either.
	r.With(httpx.RateLimitPerIP(httpx.InviteInfoLimit, httpx.InviteInfoWindow)).
		Get("/v1/vaults/invites/{token}/info", vaultsH.InviteInfo)

	// PROTECTED routes. RequireSession middleware checks signature, expiry,
	// auth_credentials.revoked_at (60s LRU cache).
	// Deletion additionally permits read-only confirmation of a prior completed
	// delete with its matching signed session, even after credentials are gone.
	r.With(authenticator.DeletionMiddleware()).Delete("/v1/account", authH.DeleteAccount)
	r.Group(func(pr chi.Router) {
		pr.Use(authenticator.Middleware())
		pr.Use(syncH.RialGate)
		pr.Post("/v1/auth/signout", authH.SignOut)
		pr.With(httpx.RateLimitPerAccount(10, time.Minute)).Post("/v1/auth/browser-handoff", authH.CreateBrowserHandoff)
		pr.With(httpx.RateLimitPerAccount(60, time.Minute)).
			Post("/v1/account/web-activity", authH.WebActivity)
		// Which link brought an account that was just opened in a browser.
		pr.With(httpx.RateLimitPerAccount(10, time.Hour)).Post("/v1/account/source", visitH.AccountSource)
		pr.With(httpx.RateLimitPerAccount(60, time.Minute)).Get("/v1/account/web-profile", authH.GetWebProfile)
		pr.With(httpx.RateLimitPerAccount(60, time.Minute)).Get("/v1/account/activity-calendar", authH.GetActivityCalendar)
		pr.With(httpx.RateLimitPerAccount(accountSecurityLimit, emailWindow)).Put("/v1/account/activity-calendar", authH.PutActivityCalendar)
		pr.With(httpx.RateLimitPerAccount(60, time.Minute)).Get("/v1/account/sponsor-placement", sponsorH.AccountSponsorPlacement)
		pr.With(httpx.RateLimitPerAccount(accountSecurityLimit, emailWindow)).Put("/v1/account/web-profile", authH.PutWebProfile)
		// Informational billing only: no existing web/native route is gated.
		pr.With(httpx.RateLimitPerAccount(60, time.Minute)).Get("/v1/web-pro", webProH.Status)
		pr.With(httpx.RateLimitPerAccount(15, time.Minute)).Post("/v1/pro/store/customer", webProH.StoreCustomer)
		pr.With(httpx.RateLimitPerAccount(15, time.Minute)).Post("/v1/pro/store/reserve", webProH.ReserveStore)
		pr.With(httpx.RateLimitPerAccount(15, time.Minute)).Post("/v1/pro/store/cancel", webProH.CancelStore)
		pr.With(httpx.RateLimitPerAccount(15, time.Minute)).Post("/v1/pro/store/refresh", webProH.RefreshStore)
		pr.With(httpx.RateLimitPerAccount(60, time.Minute)).Get("/v1/web-pro/orders/{order_id}", webProH.Order)
		pr.With(httpx.RateLimitPerAccount(10, time.Hour), httpx.RateLimitPerIP(60, time.Hour)).
			Post("/v1/web-pro/checkout", webProH.Checkout)
		pr.Get("/v1/account/deletion-policy", authH.AccountDeletionPolicy)
		// Account-level phone: persists the shopkeeper's own number server-side so
		// it survives a reinstall (the device-local users.phone_e164 never syncs).
		pr.Put("/v1/account/phone", authH.UpdatePhone)
		// Kaata email accounts, signed in: what the account can sign in with,
		// a first password, a password change, the private username and, for
		// email-only accounts, the account name.
		pr.Get("/v1/account/me", authH.AccountMe)
		pr.With(httpx.RateLimitPerAccount(60, time.Minute)).Get("/v1/account/devices", authH.AccountDevices)
		pr.With(httpx.RateLimitPerAccount(60, emailWindow)).Post("/v1/account/devices/sign-out", authH.SignOutDevices)
		pr.With(httpx.RateLimitPerAccount(20, time.Hour)).Put("/v1/account/discovery", authH.SetDiscovery)
		pr.With(httpx.RateLimitPerAccount(60, time.Minute), httpx.RateLimitPerIP(600, time.Minute)).Get("/v1/people/search", authH.SearchPeople)
		pr.With(httpx.RateLimitPerAccount(60, time.Minute)).Get("/v1/people/profiles/{account_id}", authH.PeopleProfile)
		pr.With(httpx.RateLimitPerAccount(60, time.Minute)).Get("/v1/friends", authH.Friends)
		pr.With(httpx.RateLimitPerAccount(60, time.Minute)).Get("/v1/friends/requests", authH.FriendRequests)
		pr.With(httpx.RateLimitPerAccount(20, time.Hour)).Post("/v1/friends/requests", authH.SendFriendRequest)
		pr.With(httpx.RateLimitPerAccount(60, time.Hour)).Post("/v1/friends/requests/{request_id}/accept", authH.AcceptFriendRequest)
		pr.With(httpx.RateLimitPerAccount(60, time.Hour)).Delete("/v1/friends/requests/{request_id}", authH.DeleteFriendRequest)
		pr.With(httpx.RateLimitPerAccount(60, time.Hour)).Delete("/v1/friends/{friendship_id}", authH.RemoveFriend)
		pr.With(httpx.RateLimitPerAccount(60, time.Minute)).Get("/v1/people/requests", tabsH.ListPeopleRequests)
		pr.With(httpx.RateLimitPerAccount(20, time.Hour)).Post("/v1/people/requests", tabsH.SendPeopleRequest)
		pr.With(httpx.RateLimitPerAccount(60, time.Hour)).Delete("/v1/people/requests/{request_id}", tabsH.DeclinePeopleRequest)
		pr.With(httpx.RateLimitPerAccount(accountSecurityLimit, emailWindow)).
			Post("/v1/account/password/setup/start", authH.PasswordSetupStart)
		pr.With(httpx.RateLimitPerAccount(accountSecurityLimit, emailWindow)).
			Post("/v1/account/password/setup/verify", authH.PasswordSetupVerify)
		pr.With(httpx.RateLimitPerAccount(accountSecurityLimit, emailWindow)).
			Put("/v1/account/password", authH.ChangePassword)
		pr.With(httpx.RateLimitPerAccount(accountSecurityLimit, emailWindow)).
			Delete("/v1/account/password", authH.RemovePassword)
		// Confirming that it is the owner, and the Google and Apple accounts that
		// open this account.
		pr.With(httpx.RateLimitPerAccount(accountSecurityLimit, emailWindow)).
			Post("/v1/account/confirm/start", authH.ConfirmStart)
		pr.With(httpx.RateLimitPerAccount(accountSecurityLimit, emailWindow)).
			Post("/v1/account/confirm", authH.Confirm)
		pr.With(httpx.RateLimitPerAccount(accountSecurityLimit, emailWindow)).
			Post("/v1/account/identities/{provider}", authH.ConnectIdentity)
		pr.With(httpx.RateLimitPerAccount(accountSecurityLimit, emailWindow)).
			Delete("/v1/account/identities/{provider}", authH.DisconnectIdentity)
		// Two-step verification: an authenticator app and recovery codes.
		pr.With(httpx.RateLimitPerAccount(accountSecurityLimit, emailWindow)).
			Post("/v1/account/mfa/setup", authH.MFASetup)
		pr.With(httpx.RateLimitPerAccount(accountSecurityLimit, emailWindow)).
			Post("/v1/account/mfa/enable", authH.EnableMFA)
		pr.With(httpx.RateLimitPerAccount(accountSecurityLimit, emailWindow)).
			Post("/v1/account/mfa/recovery-codes", authH.NewRecoveryCodes)
		pr.With(httpx.RateLimitPerAccount(accountSecurityLimit, emailWindow)).
			Delete("/v1/account/mfa", authH.DisableMFA)
		pr.With(httpx.RateLimitPerAccount(usernameLimit, emailWindow)).
			Put("/v1/account/username", authH.SetUsername)
		pr.With(httpx.RateLimitPerAccount(accountSecurityLimit, emailWindow)).
			Put("/v1/account/name", authH.SetAccountName)
		pr.With(httpx.RateLimitPerAccount(accountSecurityLimit, emailWindow)).
			Put("/v1/account/display-name", authH.SetAccountDisplayName)
		// Vault management (Phase 4). All routes share the same protected
		// group; the lawful-at-HLC ACL gates the sync push path separately.
		pr.Get("/v1/vaults", vaultsH.List)
		pr.With(httpx.RateLimitPerAccount(120, time.Minute)).Put("/v1/vaults/last-web", vaultsH.SetLastWebVault)
		const transactions = "/v1/vaults/{vault_id}/transactions"
		pr.With(httpx.RateLimitPerAccount(240, time.Minute)).Get(transactions, syncH.BookTransactions)
		pr.With(httpx.RateLimitPerAccount(300, time.Minute)).Put(transactions+"/{id}", syncH.BookTransactions)
		pr.With(httpx.RateLimitPerAccount(300, time.Minute)).Put(transactions+"/{id}/bill", syncH.LinkedBill)
		pr.With(httpx.RateLimitPerAccount(300, time.Minute)).Post(transactions+"/checkouts/{checkout_id}", syncH.BookCheckout)
		const cashbook = "/v1/vaults/{vault_id}/cashbook"
		pr.With(httpx.RateLimitPerAccount(240, time.Minute)).Get(cashbook, syncH.Cashbook)
		pr.With(httpx.RateLimitPerAccount(240, time.Minute)).Get("/v1/vaults/{vault_id}/hawalas", syncH.Hawalas)
		pr.With(httpx.RateLimitPerAccount(240, time.Minute)).Get("/v1/vaults/{vault_id}/hawalas/{hawala_id}/history", syncH.HawalaHistory)
		const hawalaSettings = "/v1/vaults/{vault_id}/hawala-settings"
		pr.With(httpx.RateLimitPerAccount(240, time.Minute)).Get(hawalaSettings, syncH.HawalaSettings)
		pr.With(httpx.RateLimitPerAccount(60, time.Minute)).Put(hawalaSettings, syncH.HawalaSettings)
		pr.With(httpx.RateLimitPerAccount(60, time.Minute)).Put("/v1/vaults/{vault_id}/hawala-numbering", syncH.HawalaNumbering)
		pr.With(httpx.RateLimitPerAccount(240, time.Minute)).Put("/v1/vaults/{vault_id}/hawala-notes/{entry_id}", syncH.HawalaNote)
		pr.With(httpx.RateLimitPerAccount(300, time.Minute)).Put(cashbook+"/{kind}/{id}", syncH.Cashbook)
		const exchangeRates = "/v1/vaults/{vault_id}/exchange-rates"
		pr.With(httpx.RateLimitPerAccount(240, time.Minute)).Get(exchangeRates, syncH.ExchangeRates)
		pr.With(httpx.RateLimitPerAccount(60, time.Minute)).Put(exchangeRates, syncH.ExchangeRates)
		const inventory = "/v1/vaults/{vault_id}/inventory"
		pr.With(httpx.RateLimitPerAccount(240, time.Minute)).Get(inventory, syncH.Inventory)
		pr.With(httpx.RateLimitPerAccount(300, time.Minute)).Put(inventory+"/{kind}/{id}", syncH.Inventory)
		pr.With(httpx.RateLimitPerAccount(300, time.Minute)).Put(inventory+"/adjustment/{id}/undo", syncH.UndoInventoryAdjustment)
		// Media publishing accepts references only. Binary uploads stay on
		// the authenticated attachment route, separate from signed events.
		pr.With(httpx.RateLimitPerAccount(120, time.Minute)).
			Post("/v1/vaults/{vault_id}/shared", syncH.ShareBill(sharedH))
		liveLinks.Protected(pr)
		const mediaBase = "/v1/vaults/{vault_id}/tally-attachments"
		const mediaItem = mediaBase + "/{scope}/{entry_id}/{attachment_id}"
		pr.With(httpx.RateLimitPerAccount(120, time.Minute)).Post(mediaBase+"/query", syncH.TallyAttachments)
		pr.With(httpx.RateLimitPerAccount(120, time.Hour)).Put(mediaItem, syncH.TallyAttachments)
		pr.With(httpx.RateLimitPerAccount(240, time.Minute)).Get(mediaItem, syncH.TallyAttachments)
		pr.With(httpx.RateLimitPerAccount(120, time.Hour)).Delete(mediaItem, syncH.TallyAttachments)
		// CreateVault: 20/day per account. Vault creation is rare in normal
		// use (a shopkeeper opens 1-2 vaults total); a higher rate is almost
		// always automation/abuse.
		pr.With(httpx.RateLimitPerAccount(httpx.CreateVaultLimit, httpx.CreateVaultWindow)).
			Post("/v1/vaults", vaultsH.Create)
		pr.Patch("/v1/vaults/{vault_id}", vaultsH.Update)
		pr.Post("/v1/vaults/{vault_id}/archive", vaultsH.Archive)
		pr.Post("/v1/vaults/{vault_id}/unarchive", vaultsH.Unarchive)
		pr.Post("/v1/vaults/{vault_id}/leave", vaultsH.Leave)
		pr.Post("/v1/vaults/{vault_id}/transfer-ownership", vaultsH.TransferOwnership)
		pr.With(httpx.RateLimitPerAccount(httpx.CreateInviteLimit, httpx.CreateInviteWindow)).
			Post("/v1/vaults/{vault_id}/ownership-invites", vaultsH.CreateOwnershipInvite)
		pr.Get("/v1/vaults/{vault_id}/ownership-invites", vaultsH.OwnershipInviteStatus)
		pr.Delete("/v1/vaults/{vault_id}/ownership-invites", vaultsH.CancelOwnershipInvite)
		pr.With(httpx.RateLimitPerAccount(httpx.AcceptInviteLimit, httpx.AcceptInviteWindow)).
			Post("/v1/vaults/ownership-invites/accept", vaultsH.AcceptOwnershipInvite)
		pr.Post("/v1/vaults/{vault_id}/members/{account_id}/role", vaultsH.SetMemberRole)
		pr.Post("/v1/vaults/{vault_id}/members/{account_id}/revoke", vaultsH.RevokeMember)
		pr.Delete("/v1/vaults/{vault_id}/invites/{invite_id}", vaultsH.WithdrawMemberInvitation)
		pr.Get("/v1/vaults/{vault_id}/shared-customer-list-preferences", vaultsH.SharedCustomerPreferences)
		pr.Put("/v1/vaults/{vault_id}/shared-customer-list-preferences/{relationship_id}", vaultsH.SetSharedCustomerPreference)
		pr.Get("/v1/vaults/{vault_id}/credit-permissions", vaultsH.MemberCreditPermissions)
		pr.Put("/v1/vaults/{vault_id}/members/{account_id}/credit-permission", vaultsH.SetMemberCreditPermission)
		pr.Put("/v1/vaults/{vault_id}/members/{account_id}/transaction-permission", vaultsH.SetTransactionPermission)
		pr.Put("/v1/vaults/{vault_id}/members/{account_id}/inventory-access", vaultsH.SetInventoryAccess)
		pr.Get("/v1/vaults/{vault_id}/custom-roles", vaultsH.CustomRoles)
		pr.Post("/v1/vaults/{vault_id}/custom-roles", vaultsH.SaveCustomRole)
		pr.Put("/v1/vaults/{vault_id}/custom-roles/{role_id}", vaultsH.SaveCustomRole)
		pr.Delete("/v1/vaults/{vault_id}/custom-roles/{role_id}", vaultsH.DeleteCustomRole)
		pr.Put("/v1/vaults/{vault_id}/members/{account_id}/custom-role", vaultsH.AssignCustomRole)
		pr.Get("/v1/vaults/{vault_id}/audit-log", vaultsH.AuditLog)
		// CreateInvite: 10/hr per account. This is the path that mints a
		// kaata.af/i/<token> URL; capping it tightly limits the blast
		// radius of a compromised session being used to flood SMS/email
		// pipes.
		pr.With(httpx.RateLimitPerAccount(httpx.CreateInviteLimit, httpx.CreateInviteWindow)).
			Post("/v1/vaults/{vault_id}/invites", vaultsH.CreateInvite)
		pr.With(httpx.RateLimitPerAccount(httpx.CreateInviteLimit, httpx.CreateInviteWindow)).
			Post("/v1/vaults/{vault_id}/account-invites", vaultsH.CreateAccountInvite)
		// Separate routes fail closed on older servers that ignore new JSON
		// fields. A limited invitation must never issue a full preset instead.
		pr.With(httpx.RateLimitPerAccount(httpx.CreateInviteLimit, httpx.CreateInviteWindow)).
			Post("/v1/vaults/{vault_id}/custom-roles/{role_id}/invites", vaultsH.CreateInvite)
		pr.With(httpx.RateLimitPerAccount(httpx.CreateInviteLimit, httpx.CreateInviteWindow)).
			Post("/v1/vaults/{vault_id}/custom-roles/{role_id}/account-invites", vaultsH.CreateAccountInvite)
		pr.Get("/v1/vaults/{vault_id}/member-readmissions", vaultsH.ListMemberReadmissions)
		pr.With(httpx.RateLimitPerAccount(httpx.AcceptInviteLimit, httpx.AcceptInviteWindow)).
			Post("/v1/vaults/invites/accept", vaultsH.AcceptInvite)
		pr.Get("/v1/vaults/invites/pending", vaultsH.PendingInvites)
		pr.Get("/v1/vaults/invites/requests/{invite_id}", vaultsH.AccountInviteInfo)
		pr.Get("/v1/vaults/invites/requests/{invite_id}/readmission", vaultsH.MemberReadmissionStatus)
		pr.With(httpx.RateLimitPerAccount(httpx.AcceptInviteLimit, httpx.AcceptInviteWindow)).
			Delete("/v1/vaults/invites/requests/{invite_id}", vaultsH.DeclineAccountInvite)
		// Mesh: device-key registration. Rare (per-install lifecycle) but
		// we cap as a brake against a buggy retry loop.
		pr.With(httpx.RateLimitPerAccount(httpx.RegisterKeyLimit, httpx.RegisterKeyWindow)).
			Post("/v1/devices/register-key", meshH.RegisterKey)
		// M2 witness endpoint (membership chain §8.1): signs the device /
		// member attestation tuples for the calling (account, install).
		// 60/hr per account absorbs the burst profile (invite accept, new
		// device of an existing member) without inviting abuse.
		pr.With(httpx.RateLimitPerAccount(httpx.IssueVMCLimit, httpx.IssueVMCWindow)).
			Post("/v1/vaults/{vault_id}/witness", meshH.Witness)
	})

	// PROTECTED sync routes. Wrapped in GzipResponseMiddleware so pull/snapshot
	// responses are compressed for clients that advertise Accept-Encoding: gzip.
	// Request-body gunzip is done inside the push handler so the 16 MiB
	// decompressed-size cap is enforced consistently.
	r.Group(func(pr chi.Router) {
		pr.Use(authenticator.Middleware())
		pr.Use(syncH.RialGate)
		pr.Use(syncapi.GzipResponseMiddleware)
		pr.With(httpx.RateLimitPerAccount(30, time.Minute)).Get("/v1/sync/rial-toman", syncH.RialToman)
		pr.With(httpx.RateLimitPerAccount(10, time.Minute)).Post("/v1/sync/rial-toman", syncH.RialToman)
		// SyncPush: 1000/hr per account. Averaged that is ~1 req every 3.6s,
		// well above normal client churn. Pull/snapshot are NOT rate-limited;
		// they are read-only and the per-vault server_seq cursor already
		// bounds work per request.
		pr.With(httpx.RateLimitPerAccount(httpx.SyncPushLimit, httpx.SyncPushWindow)).
			Post("/v1/sync/push", syncH.Push)
		pr.With(httpx.RateLimitPerAccount(httpx.SyncPushLimit, httpx.SyncPushWindow)).
			Post("/v1/sync/transfer", syncH.PushTransfer)
		pr.With(httpx.RateLimitPerAccount(httpx.SyncPushLimit, httpx.SyncPushWindow)).
			Post("/v1/sync/balance-exchange", syncH.PushBalanceExchange)
		pr.With(httpx.RateLimitPerAccount(httpx.SyncPushLimit, httpx.SyncPushWindow)).
			Post("/v1/sync/entry-move", syncH.PushEntryMove)
		pr.With(httpx.RateLimitPerAccount(httpx.SyncPushLimit, httpx.SyncPushWindow)).
			Post("/v1/sync/hawala", syncH.PushHawala)
		pr.With(httpx.RateLimitPerAccount(httpx.SyncPushLimit, httpx.SyncPushWindow)).
			Post("/v1/sync/hawala-change", syncH.PushHawalaChange)
		pr.With(httpx.RateLimitPerAccount(120, time.Hour)).
			Post("/v1/sync/member-readmission", syncH.PushMemberReadmission)
		pr.Get("/v1/sync/pull", syncH.Pull)
		pr.With(httpx.RateLimitPerAccount(300, time.Hour)).Get("/v1/sync/history-check", syncH.HistoryCheck)
		pr.Get("/v1/sync/capabilities", syncH.CurrencyCapabilities)
		pr.With(httpx.RateLimitPerAccount(600, time.Hour)).Get("/v1/sync/person-notes", syncH.PersonNotes)
		pr.With(httpx.RateLimitPerAccount(600, time.Hour)).Get("/v1/sync/customer-numbers", syncH.CustomerNumbers)
		pr.With(httpx.RateLimitPerAccount(600, time.Hour)).Get("/v1/sync/tally-notes", syncH.TallyNotes)
		pr.Get("/v1/sync/snapshot", syncH.Snapshot)
		// Desktop workspace reads a fresh projection instead of a stale snapshot.
		pr.With(httpx.RateLimitPerAccount(600, time.Hour)).Get("/v1/sync/ledger", syncH.Ledger)
		pr.With(httpx.RateLimitPerAccount(120, time.Hour)).Post("/v1/sync/live-ticket", syncH.LiveTicket)
		pr.Get("/v1/sync/credit-limits", syncH.CreditLimits)
		pr.Put("/v1/sync/credit-limits", syncH.CreditLimits)
		pr.Get("/v1/sync/credit-alerts", syncH.CreditAlerts)
		pr.Put("/v1/sync/credit-alerts", syncH.CreditAlerts)
		pr.Delete("/v1/sync/credit-alerts", syncH.CreditAlerts)
		pr.Get("/v1/sync/credit-limit-notifications", syncH.CreditLimitNotifications)
		pr.Put("/v1/sync/credit-limit-notifications", syncH.CreditLimitNotifications)
		pr.Delete("/v1/sync/credit-limit-notifications", syncH.CreditLimitNotifications)
		pr.Post("/v1/sync/credit-alerts/notifications", syncH.CreditAlertNotifications)
		pr.With(httpx.RateLimitPerAccount(600, time.Hour)).Get("/v1/sync/credit-alerts/events/{event_key}", syncH.CreditAlertEvent)
		pr.Get("/v1/sync/credit-refusals", syncH.CreditRefusals)
		// M1 (sync v2 §5): advisory per-device author_seq summary so a
		// relay can ask "what is the server missing?" in one round trip.
		pr.Get("/v1/sync/vector", syncH.Vector)
	})

	// PROTECTED live-sync poke channel (WebSocket). Its own group, NOT the
	// gzip sync group above: wrapping a hijacked upgrade in the gzip
	// ResponseWriter would break http.Hijacker type assertions. Same session
	// middleware as pull/push; the fallback middleware first promotes
	// ?token=<jwt> into the Authorization header (header wins) for WebSocket
	// clients that cannot set headers. No rate limit — the per-account
	// socket cap inside the handler is the abuse brake.
	r.Group(func(pr chi.Router) {
		pr.Use(syncapi.LiveTokenFallbackMiddleware)
		pr.Use(authenticator.Middleware())
		pr.Get("/v1/sync/live", syncH.Live)
	})
	// Browser sockets exchange a one-use, 30-second ticket. The persistent
	// session JWT never enters their URL, and the standard authenticator
	// rechecks the original session before the unchanged live handler runs.
	r.Group(func(pr chi.Router) {
		pr.Use(syncH.WebLiveTicketMiddleware(authenticator.InvalidateInstall))
		pr.Use(authenticator.Middleware())
		pr.Get("/v1/sync/web-live", syncH.Live)
	})

	// Background snapshot regeneration. Runs on its own dedicated 4-conn
	// Postgres pool so a slow snapshot replay can't starve the request path.
	// 5-minute tick interval is the plan default; tune via env if needed.
	go syncapi.StartSnapshotCron(ctx, snapshotPool, 5*time.Minute, snapshotMaxConns)

	// Background archive-purge. Scans vaults soft-archived for >30 days,
	// hard-deletes events + snapshots, revokes memberships, stamps
	// purged_at. Multi-replica safe via SELECT FOR UPDATE SKIP LOCKED.
	// Reuses the main pool — the work is I/O-light and runs once per
	// 6 hours, so a dedicated pool would be over-engineering.
	go vaults.StartArchivePurgeCron(ctx, pool, 6*time.Hour)
	go authSvc.StartAccountPurgeCron(ctx, time.Hour)

	// Housekeeping: expired-invite purge (6h), plus a daily retention pass
	// (crash-report + unclaimed web-visit ageing).
	// Same "reuse the main pool, I/O-light" rationale as the archive purge.
	go startHousekeepingCron(ctx, pool, vaultsSvc, visitSvc, cfg.OperatorIPs)

	srv := &http.Server{
		Addr:              ":" + cfg.BackendPort,
		Handler:           r,
		ReadHeaderTimeout: 10 * time.Second,
		// Bound slow-client body reads and slow response reads so a handful of
		// Slowloris-style connections can't pin goroutines (and DB connections,
		// on sync) indefinitely. WriteTimeout is generous enough for a large
		// gzipped snapshot/pull on a poor link; IdleTimeout reaps idle keep-alives.
		ReadTimeout:  30 * time.Second,
		WriteTimeout: 120 * time.Second,
		IdleTimeout:  120 * time.Second,
	}
	serveErr := make(chan error, 1)
	go func() {
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			serveErr <- err
		}
	}()
	log.Printf("kaata-backend listening on :%s", cfg.BackendPort)

	select {
	case err := <-serveErr:
		log.Fatalf("server: %v", err)
	case <-ctx.Done():
		// SIGINT/SIGTERM. Crons are already unwinding off the same ctx; give
		// in-flight requests a bounded drain so a redeploy doesn't manufacture
		// a burst of client-visible connection resets.
		log.Printf("shutdown signal received; draining for up to %s", shutdownDrain)
		drainCtx, cancel := context.WithTimeout(context.Background(), shutdownDrain)
		defer cancel()
		if err := srv.Shutdown(drainCtx); err != nil {
			log.Printf("shutdown: drain incomplete: %v", err)
		}
		// A mail the provider accepted during shutdown must be marked sent, or
		// the next container sends it again.
		mailOutbox.Wait(5 * time.Second)
	}
}

// startHousekeepingCron blocks until ctx is cancelled. Two cadences share
// one goroutine: expired vault invites are purged every 6 hours (they gate
// nothing once expired but hold invitee emails + token hashes), and a daily
// pass handles data-retention deletes:
//
//   - crash_reports older than 90 days — debugging telemetry, stale after
//     a release cycle or two.
//   - web_visits older than 180 days that were never claimed by an install
//     (claimed rows back installs.source attribution and are kept). Their daily
//     totals stay in web_visit_days, so the count of a link never goes down.
//   - sponsor_banner_events older than the longest dashboard window (90 days).
//
// (Shared bill snapshots are deliberately NOT retained/pruned — paper rule
// 2026-08-07, see the shared package comment.)
//
// Every statement is idempotent and cheap, so failures are logged and
// retried on the next tick rather than aborting the loop.
func startHousekeepingCron(ctx context.Context, pool *pgxpool.Pool, vaultsSvc *vaults.Service, visitSvc *visit.Service, operatorIPs []string) {
	log.Printf("housekeeping cron running, invites=%s retention=%s", inviteePurgeInterval, dailyRetentionInterval)

	purgeInvites := func() {
		if n, err := vaultsSvc.PurgeExpiredInvites(ctx); err != nil {
			log.Printf("housekeeping: purge expired invites: %v", err)
		} else if n > 0 {
			log.Printf("housekeeping: purged %d expired invites", n)
		}
	}
	retentionPass := func() {
		if tag, err := pool.Exec(ctx,
			`DELETE FROM crash_reports WHERE received_at < NOW() - INTERVAL '`+crashReportRetention+`'`,
		); err != nil {
			log.Printf("housekeeping: crash_reports retention: %v", err)
		} else if tag.RowsAffected() > 0 {
			log.Printf("housekeeping: deleted %d crash_reports older than %s", tag.RowsAffected(), crashReportRetention)
		}
		if n, err := visitSvc.Forget(ctx, unclaimedVisitRetention, operatorIPs); err != nil {
			log.Printf("housekeeping: web_visits retention: %v", err)
		} else if n > 0 {
			log.Printf("housekeeping: deleted %d unclaimed web_visits older than %s", n, unclaimedVisitRetention)
		}
		// Kaata email accounts: codes are kept 7 days, the throttle ledger and
		// sent-mail rows 2 days (docs/kaata-accounts.md §2, privacy policy).
		for _, purge := range []struct{ what, sql string }{
			{"sponsor_banner_events", `DELETE FROM sponsor_banner_events WHERE occurred_at < NOW() - INTERVAL '90 days'`},
			{"email_codes", `DELETE FROM email_codes WHERE created_at < NOW() - INTERVAL '7 days'`},
			{"auth_throttle_events", `DELETE FROM auth_throttle_events WHERE created_at < NOW() - INTERVAL '2 days'`},
			{"email_outbox", `DELETE FROM email_outbox WHERE created_at < NOW() - INTERVAL '2 days'`},
		} {
			if tag, err := pool.Exec(ctx, purge.sql); err != nil {
				log.Printf("housekeeping: %s retention: %v", purge.what, err)
			} else if tag.RowsAffected() > 0 {
				log.Printf("housekeeping: deleted %d old %s rows", tag.RowsAffected(), purge.what)
			}
		}
	}

	// Run both on boot so a long-stopped deployment catches up immediately.
	purgeInvites()
	retentionPass()

	invitesTick := time.NewTicker(inviteePurgeInterval)
	defer invitesTick.Stop()
	retentionTick := time.NewTicker(dailyRetentionInterval)
	defer retentionTick.Stop()
	for {
		select {
		case <-ctx.Done():
			log.Printf("housekeeping cron: shutting down")
			return
		case <-invitesTick.C:
			purgeInvites()
		case <-retentionTick.C:
			retentionPass()
		}
	}
}

// The service checks the recovery window and permanent bill references.
// Bound each pass and wait for the next tick on storage outages.
func collectMedia(ctx context.Context, svc *syncapi.Service) {
	tick := time.NewTicker(time.Hour)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			pass, cancel := context.WithTimeout(ctx, 5*time.Minute)
			n, err := svc.CollectRetiredMedia(pass, 100)
			cancel()
			if err != nil && ctx.Err() == nil {
				log.Print("media cleanup failed, will retry next hour")
			} else if n > 0 {
				log.Printf("media cleanup removed %d retired objects", n)
			}
		}
	}
}

// loadMeshSigningMaterial reads MESH_SIGNING_PRIVKEY_PRIMARY +
// MESH_SIGNING_PUBKEY_PRIMARY (+ optional MESH_SIGNING_PUBKEY_ROTATION) from
// the env and validates them. Returns (nil, "", "") on any failure so main()
// can log a critical warning and continue with mesh disabled. We refuse to
// fatal-out because the rest of the backend (server sync, vault management,
// check-in, auth) keeps working without mesh — better to degrade than to
// brick the deployment over a misconfigured optional subsystem.
//
// Cross-check: we DERIVE the pubkey from the privkey and compare it against
// the announced MESH_SIGNING_PUBKEY_PRIMARY. A mismatch is operator error
// (e.g., copy-pasted halves from two different genkeypair runs) and would
// make every client refuse VMCs at handshake time without any visible
// backend symptom — we want to fail loud here. Treat as fatal because the
// only safe response is "don't issue VMCs at all", and there's nothing
// recoverable about a typo'd config.
// witnessVerifyKeys decodes the announced mesh signing pubkeys (primary +
// optional rotation) into the verification key set the sync push path pins
// for membership-event witness checks. Invalid entries are skipped —
// loadMeshSigningMaterial already validated/zeroed them and logged.
func witnessVerifyKeys(b64s ...string) []ed25519.PublicKey {
	keys := make([]ed25519.PublicKey, 0, len(b64s))
	for _, b64 := range b64s {
		if b64 == "" {
			continue
		}
		raw, err := base64.StdEncoding.DecodeString(b64)
		if err != nil || len(raw) != ed25519.PublicKeySize {
			continue
		}
		keys = append(keys, ed25519.PublicKey(raw))
	}
	return keys
}

func loadMeshSigningMaterial() (ed25519.PrivateKey, string, string) {
	privB64 := os.Getenv("MESH_SIGNING_PRIVKEY_PRIMARY")
	pubB64 := os.Getenv("MESH_SIGNING_PUBKEY_PRIMARY")
	rotB64 := os.Getenv("MESH_SIGNING_PUBKEY_ROTATION")
	if privB64 == "" || pubB64 == "" {
		return nil, "", ""
	}
	privRaw, err := base64.StdEncoding.DecodeString(privB64)
	if err != nil {
		log.Printf("MESH_SIGNING_PRIVKEY_PRIMARY is not standard base64: %v", err)
		return nil, "", ""
	}
	if len(privRaw) != ed25519.PrivateKeySize {
		log.Printf("MESH_SIGNING_PRIVKEY_PRIMARY decodes to %d bytes; expected %d", len(privRaw), ed25519.PrivateKeySize)
		return nil, "", ""
	}
	priv := ed25519.PrivateKey(privRaw)

	// Derive + compare. Use Public() so we don't double-rely on length checks.
	derived := base64.StdEncoding.EncodeToString(priv.Public().(ed25519.PublicKey))
	if derived != pubB64 {
		log.Fatalf("MESH_SIGNING_PUBKEY_PRIMARY does not match privkey's derived pubkey — config typo? Regenerate via `go run ./cmd/genkeypair`")
	}

	// Validate rotation pubkey shape if set.
	if rotB64 != "" {
		raw, err := base64.StdEncoding.DecodeString(rotB64)
		if err != nil {
			log.Printf("MESH_SIGNING_PUBKEY_ROTATION is not standard base64; ignoring: %v", err)
			rotB64 = ""
		} else if len(raw) != ed25519.PublicKeySize {
			log.Printf("MESH_SIGNING_PUBKEY_ROTATION decodes to %d bytes; expected %d (ignoring)", len(raw), ed25519.PublicKeySize)
			rotB64 = ""
		}
	}
	return priv, pubB64, rotB64
}
