package visit

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"

	"github.com/google/uuid"

	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
)

type Handler struct {
	svc *Service
}

func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

type visitRequest struct {
	Kind     string `json:"kind"`
	Source   string `json:"source"`
	Path     string `json:"path"`
	Referrer string `json:"referrer"`
	Detail   string `json:"detail"`
	Click    string `json:"click"`
	Own      bool   `json:"own"`
}

// POST /v1/visit — fired from the web bundle when somebody lands on a page
// (kind omitted / "visit"), and on every store-badge click (kind "store_click",
// detail "play" | "appstore"). Server harvests IP + Accept-Language directly
// from the request. Source is the tag of the link that brought the visitor, and
// the path only repeats it as ?s= when this very address carried it.
func (h *Handler) Visit(w http.ResponseWriter, r *http.Request) {
	var req visitRequest
	// Public + anonymous: cap the body and clamp every client-controlled
	// field so web_visits rows stay small no matter what's POSTed.
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&req); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid json body")
		return
	}
	// Whitelist the kind — 'download' and 'click' stay server-stamped, and
	// arbitrary strings must not reach the CHECK constraint (a violated CHECK
	// would read as a 500, not the caller's fault).
	kind := req.Kind
	detail := ""
	switch kind {
	case "", "visit":
		kind = "visit"
	case "store_click":
		// detail says WHICH store; anything unrecognized is dropped rather
		// than stored (the column is an enum-in-spirit, not a free field).
		if req.Detail == "play" || req.Detail == "appstore" {
			detail = req.Detail
		}
	default:
		httpx.Error(w, http.StatusBadRequest, "invalid kind")
		return
	}
	click := req.Click
	if _, err := uuid.Parse(click); err != nil {
		click = ""
	}
	if err := h.svc.Record(r.Context(), RecordParams{
		Kind:           kind,
		Source:         truncateUTF8(req.Source, 200),
		Path:           truncateUTF8(req.Path, 500),
		Referrer:       truncateUTF8(req.Referrer, 500),
		IP:             httpx.ClientIP(r),
		Country:        countryCode(r.Header.Get("CF-IPCountry")),
		UserAgent:      truncateUTF8(r.UserAgent(), 500),
		AcceptLanguage: truncateUTF8(r.Header.Get("Accept-Language"), 200),
		Detail:         detail,
		ClickID:        click,
		Tagged:         strings.Contains(req.Path, "?s="),
		Own:            req.Own,
	}); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "visit record failed")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// GET /v1/download?s=foo preserves printed QR links and their attribution.
// It redirects to the store landing page; analytics failures never block it.
func (h *Handler) Download(w http.ResponseWriter, r *http.Request) {
	source := truncateUTF8(r.URL.Query().Get("s"), 200)
	click := ""
	// Range continuations are the SAME download being resumed, and HEAD
	// requests are download-manager probes, not downloads — only count the
	// initial full GET, or one flaky-network download inflates the
	// analytics by every retry/probe it needed.
	if r.Method == http.MethodGet && r.Header.Get("Range") == "" {
		if source != "" {
			click = uuid.NewString()
		}
		_, ownErr := r.Cookie(ownDeviceCookie)
		if err := h.svc.Record(r.Context(), RecordParams{
			Kind:           "download",
			Source:         source,
			Path:           truncateUTF8(r.URL.Path, 500),
			Referrer:       truncateUTF8(r.Header.Get("Referer"), 500),
			IP:             httpx.ClientIP(r),
			Country:        countryCode(r.Header.Get("CF-IPCountry")),
			UserAgent:      truncateUTF8(r.UserAgent(), 500),
			AcceptLanguage: truncateUTF8(r.Header.Get("Accept-Language"), 200),
			ClickID:        click,
			Own:            ownErr == nil,
			Robot:          onlyPreview(r),
		}); err != nil {
			click = ""
		}
	}
	// Keep old clients' count-only analytics beacons compatible.
	if r.URL.Query().Get("count_only") == "1" {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	target := h.svc.site + "/download"
	if source != "" {
		query := url.Values{"s": {source}}
		if click != "" {
			query.Set("c", click)
		}
		target += "?" + query.Encode()
	}
	http.Redirect(w, r, target, http.StatusFound)
}

// AccountSource — POST /v1/account/source. A browser that has just opened an
// account says which link brought it. An app install carries its own.
func (h *Handler) AccountSource(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok || claims == nil {
		httpx.Error(w, http.StatusUnauthorized, "sign in required")
		return
	}
	var req struct {
		Source string `json:"source"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10)).Decode(&req); err != nil || strings.TrimSpace(req.Source) == "" {
		httpx.Error(w, http.StatusBadRequest, "invalid json body")
		return
	}
	if err := h.svc.ClaimAccount(r.Context(), claims.AccountID, truncateUTF8(req.Source, 200)); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "source record failed")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
