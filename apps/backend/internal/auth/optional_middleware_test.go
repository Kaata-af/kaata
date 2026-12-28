package auth

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Shared accounts used to answer "not signed in" while only the database was away.
func TestOptionalMiddlewareSaysTryAgainWithoutDatabase(t *testing.T) {
	const secret = "optional-test-only-0123456789abcdef"
	pool, err := pgxpool.New(t.Context(), "postgres://nobody@127.0.0.1:1/none?connect_timeout=1")
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	handle := NewSessionAuthenticator(NewService(pool, "", secret), secret).OptionalMiddleware()(
		http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if _, ok := ClaimsFromContext(r.Context()); ok {
				t.Error("an unchecked session was accepted")
			}
			w.WriteHeader(http.StatusNoContent)
		}))
	token, err := SignSession(secret, uuid.NewString(), uuid.NewString(), "google", "test")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, header string
		want         int
	}{
		{"signed in", "Bearer " + token, http.StatusServiceUnavailable},
		{"signed out", "", http.StatusNoContent},
		{"unreadable token", "Bearer nonsense", http.StatusNoContent},
	} {
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.Header.Set("Authorization", tc.header)
		w := httptest.NewRecorder()
		handle.ServeHTTP(w, req)
		if w.Code != tc.want {
			t.Errorf("%s: got %d want %d", tc.name, w.Code, tc.want)
		}
	}
}
