package httpx

import (
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5/middleware"
)

func Logger(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		// Preserve Hijacker/Flusher for WebSocket upgrades and streaming routes.
		ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
		next.ServeHTTP(ww, r)
		status := ww.Status()
		if status == 0 {
			status = http.StatusOK
		}
		// Path only: query strings can contain short-lived socket tickets.
		path := r.URL.Path
		for _, prefix := range []string{"/t/", "/v/", "/v2/", "/v3/", "/v1/shared/", "/i/", "/u/", "/v1/web-pro/hesabpay/webhook/"} {
			if strings.HasPrefix(path, prefix) {
				path = prefix + "[redacted]"
				break
			}
		}
		if rest, found := strings.CutPrefix(path, "/v1/admin/users/"); found {
			_, resource, _ := strings.Cut(rest, "/")
			if resource == "pro" || strings.HasPrefix(resource, "pro/") {
				path = "/v1/admin/users/[redacted]/pro"
			}
		}
		log.Printf("%s %s -> %d (%s)", r.Method, path, status, time.Since(start))
	})
}

func Recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				log.Printf("PANIC: %v", rec)
				Error(w, http.StatusInternalServerError, "internal server error")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func CORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, If-None-Match, X-Kaata-Party, X-Kaata-Currencies, X-Kaata-Legacy-Currency, X-Kaata-Entry-Currency-Edit, X-Kaata-Tab-Recording, X-Kaata-Tab-One-Way, X-Kaata-Tab-Group, X-Kaata-Hawala, X-Kaata-Balance-Exchange, X-Kaata-Deletion-Grace, X-Kaata-Inventory-Units, X-Kaata-Rial-Toman, X-Kaata-Book-Version")
		if r.Method == http.MethodOptions {
			if strings.HasPrefix(r.URL.Path, "/v1/admin/") {
				// Without this the operator's browser asks before every single read,
				// and each question is a trip around the world.
				w.Header().Set("Access-Control-Max-Age", "600")
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
