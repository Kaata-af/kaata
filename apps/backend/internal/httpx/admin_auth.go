package httpx

import (
	"crypto/subtle"
	"net/http"
	"strings"
)

// AdminKeyMiddleware guards operator-only routes (the analytics dashboard) with a
// shared secret. Two deliberate behaviors:
//
//   - key == "": the admin surface is DISABLED. Every request 404s, identical to
//     "route doesn't exist" — a deployment without ADMIN_API_KEY exposes nothing
//     and leaks no hint that admin endpoints exist.
//   - key set: require `Authorization: Bearer <key>`, compared in constant time.
//
// The shared secret identifies the operator surface, not individual operators.
func AdminKeyMiddleware(key string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			// Reports are reused only in the signed-in dashboard's memory.
			w.Header().Set("Cache-Control", "no-store")
			if key == "" {
				http.NotFound(w, r)
				return
			}
			tok := strings.TrimSpace(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
			if subtle.ConstantTimeCompare([]byte(tok), []byte(key)) != 1 {
				Error(w, http.StatusUnauthorized, "unauthorized")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
