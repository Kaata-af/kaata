package httpx

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestAdminReportsStayOutOfHTTPCaches(t *testing.T) {
	handler := AdminKeyMiddleware("test-key")(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		JSON(w, http.StatusOK, struct{}{})
	}))
	for key, want := range map[string]int{"test-key": http.StatusOK, "wrong": http.StatusUnauthorized} {
		req := httptest.NewRequest(http.MethodGet, "/v1/admin/stats", nil)
		req.Header.Set("Authorization", "Bearer "+key)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != want || rec.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("expected %d and no-store, got %d and %q", want, rec.Code, rec.Header().Get("Cache-Control"))
		}
	}
}
