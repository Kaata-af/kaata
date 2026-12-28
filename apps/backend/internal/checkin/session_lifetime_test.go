package checkin

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/testutil"
)

func TestRollingCheckInSession(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	const secret = "check-in-test-only-0123456789abcdef"
	const day = 24 * time.Hour
	svc := auth.NewService(pool, "", secret)
	h := NewHandler(NewService(pool, "", nil), svc)
	guard := auth.NewSessionAuthenticator(svc, secret)
	handle := guard.OptionalMiddleware()(http.HandlerFunc(h.CheckIn))
	protected := guard.Middleware()(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	account := seedCheckInAccount(t, pool)
	for _, tc := range []struct {
		name, platform, version string
		age, lifetime, renewed  time.Duration
	}{
		{"after forty days", "android", "3.0.1", 40 * day, 365 * day, 365 * day},
		{"upgrade at next contact", "ios", "3.1.1", time.Hour, 30 * day, 365 * day},
		{"fresh phone", "android", "3.1.1", day, 365 * day, 0},
		{"expired phone", "ios", "3.0.1", 366 * day, 365 * day, 0},
		{"expired old token", "android", "3.1.1", 31 * day, 30 * day, 0},
		{"unknown before check-in", "unknown", "3.1.1", 8 * day, 30 * day, 30 * day},
		{"web claims android", "web", "3.1.1", 8 * day, 30 * day, 30 * day},
		{"fresh web", "web", "3.1.1", day, 30 * day, 0},
		{"expired web", "web", "3.1.1", 30*day + time.Second, 30 * day, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			id := uuid.NewString()
			start := time.Now().Add(-tc.age).Truncate(time.Second)
			end := start.Add(tc.lifetime)
			if _, err := pool.Exec(t.Context(), `INSERT INTO installs(install_id,account_id,platform,app_version,last_seen_at)
				VALUES($1,$2,$3,$4,$5)`, id, account, tc.platform, tc.version, start); err != nil {
				t.Fatal(err)
			}
			if _, err := pool.Exec(t.Context(), `INSERT INTO auth_credentials(install_id,provider,provider_sub,account_id,last_used_at,expires_at)
				VALUES($1,'google','test-user',$2,$3,$4)`, id, account, start, end); err != nil {
				t.Fatal(err)
			}
			claims := auth.SessionClaims{InstallID: id, AccountID: account, Provider: "google", ProviderSub: "test-user",
				RegisteredClaims: jwt.RegisteredClaims{Issuer: auth.SessionIssuer, Subject: account,
					IssuedAt: jwt.NewNumericDate(start), NotBefore: jwt.NewNumericDate(start), ExpiresAt: jwt.NewNumericDate(end)}}
			token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(secret))
			if err != nil {
				t.Fatal(err)
			}
			req := httptest.NewRequest(http.MethodGet, "/", nil)
			req.Header.Set("Authorization", "Bearer "+token)
			w := httptest.NewRecorder()
			protected.ServeHTTP(w, req)
			want := http.StatusNoContent
			if tc.age >= tc.lifetime {
				want = http.StatusUnauthorized
			}
			if w.Code != want {
				t.Fatalf("protected request returned %d, want %d", w.Code, want)
			}
			resp := mobileCheckIn(t, func(w http.ResponseWriter, r *http.Request) {
				r.Header.Set("Authorization", "Bearer "+token)
				handle.ServeHTTP(w, r)
			}, Request{InstallID: id, Platform: "android", AppVersion: tc.version, AppLocale: "en"})
			if tc.renewed == 0 {
				if resp.SessionJWTRefresh != nil {
					t.Fatal("unexpected renewal")
				}
			} else {
				if resp.SessionJWTRefresh == nil {
					t.Fatal("no renewal")
				}
				c, err := auth.ParseSession(secret, *resp.SessionJWTRefresh)
				if err != nil {
					t.Fatal(err)
				}
				if c.InstallID != id || c.AccountID != account || c.Epoch != claims.Epoch || time.Until(c.ExpiresAt.Time) < tc.renewed-time.Minute || time.Until(c.ExpiresAt.Time) > tc.renewed {
					t.Fatalf("unexpected renewal: %+v", c)
				}
				end = c.ExpiresAt.Time
			}
			var stored time.Time
			if err := pool.QueryRow(t.Context(), `SELECT expires_at FROM auth_credentials WHERE install_id=$1`, id).Scan(&stored); err != nil || !stored.Equal(end) {
				t.Fatalf("stored expiry %v, want %v: %v", stored, end, err)
			}
		})
	}
}
