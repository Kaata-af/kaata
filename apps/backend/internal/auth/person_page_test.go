package auth

import (
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestPersonPagePrivacyAndFallback(t *testing.T) {
	f := newFriendFixture(t)
	f.exec(t, `UPDATE accounts SET display_name='<script>Profile</script>',username='profile_target',
 picture_url='https://lh3.googleusercontent.com/photo=s96-c',discovery_enabled=TRUE WHERE id=$1::uuid`, f.a)
	h := NewHandler(f.svc)
	h.SetWebBaseURL("https://kaata.af/")
	request := func(method, profileID string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		h.PersonPage(w, httptest.NewRequest(method, "/u/"+profileID+"?lang=en", nil))
		return w
	}
	w := request(http.MethodGet, strings.ToUpper(f.a))
	markup := w.Body.String()
	if w.Code != http.StatusOK || w.Header().Get("Content-Type") != "text/html; charset=utf-8" {
		t.Fatalf("profile: status %d, headers %v", w.Code, w.Header())
	}
	for _, expected := range []string{
		`lang="en" dir="ltr"`, `&lt;script&gt;Profile&lt;/script&gt;`, `@profile_target`,
		`https://lh3.googleusercontent.com/photo=s256-c`, `https://kaata.af/u/` + f.a,
		`href="kaata://people/` + f.a + `"`, `intent://people/`, `S.browser_fallback_url`,
		`href="https://kaata.af/app/people/` + f.a + `"`,
		`id=af.kaata.app`, `id6789651127`,
	} {
		if !strings.Contains(markup, expected) {
			t.Errorf("profile is missing %q", expected)
		}
	}
	for _, secret := range []string{`<script>Profile</script>`, "+93700000001", "@friend.test"} {
		if strings.Contains(markup, secret) {
			t.Errorf("profile exposes %q", secret)
		}
	}
	if w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("Referrer-Policy") != "no-referrer" ||
		w.Header().Get("X-Robots-Tag") != "noindex, nofollow" {
		t.Errorf("profile privacy headers: %v", w.Header())
	}
	scripts := regexp.MustCompile(`<script nonce="([A-Z2-7]+)">`).FindAllStringSubmatch(markup, -1)
	if len(scripts) != 2 || scripts[0][1] != scripts[1][1] ||
		!strings.Contains(w.Header().Get("Content-Security-Policy"), "script-src 'nonce-"+scripts[0][1]+"'") {
		t.Errorf("profile script nonce mismatch: %v, policy %q", scripts, w.Header().Get("Content-Security-Policy"))
	}
	if head := request(http.MethodHead, f.a); head.Code != http.StatusOK || head.Body.Len() != 0 ||
		head.Header().Get("Cache-Control") != "no-store" {
		t.Errorf("profile HEAD: code %d, body %d bytes, headers %v", head.Code, head.Body.Len(), head.Header())
	}

	withoutNonce := regexp.MustCompile(`nonce="[A-Z2-7]+"`)
	missing := request(http.MethodGet, uuid.NewString())
	missingPage := withoutNonce.ReplaceAllString(missing.Body.String(), "")
	assertUnavailable := func(label string, response *httptest.ResponseRecorder) {
		t.Helper()
		if response.Code != http.StatusNotFound || withoutNonce.ReplaceAllString(response.Body.String(), "") != missingPage {
			t.Errorf("%s: status %d, expected uniform 404", label, response.Code)
		}
	}
	assertUnavailable("malformed", request(http.MethodGet, "12345678"))
	assertUnavailable("unhyphenated", request(http.MethodGet, strings.ReplaceAll(f.a, "-", "")))
	for _, update := range []string{"discovery_enabled=FALSE", "disabled_at=NOW()", "pending_delete_at=NOW()"} {
		f.exec(t, `UPDATE accounts SET discovery_enabled=TRUE,disabled_at=NULL,pending_delete_at=NULL WHERE id=$1::uuid`, f.a)
		f.exec(t, `UPDATE accounts SET `+update+` WHERE id=$1::uuid`, f.a)
		assertUnavailable(update, request(http.MethodGet, f.a))
	}
	if strings.Contains(missingPage, "kaata://people/") || strings.Contains(missingPage, "og:title") {
		t.Error("unavailable profile has app or social profile metadata")
	}
}

func TestPersonPageLanguage(t *testing.T) {
	for _, tc := range []struct{ query, header, want string }{
		{"", "", "fa"},
		{"", "en-US,ps;q=0.8", "ps"},
		{"", "en-US,ps;q=0.8,prs-AF;q=0.9", "fa"},
		{"?lang=en", "ps", "en"},
		{"?lang=es", "ps", "ps"},
	} {
		r := httptest.NewRequest(http.MethodGet, "/u/invalid"+tc.query, nil)
		r.Header.Set("Accept-Language", tc.header)
		if got := personPageLanguage(r); got != tc.want {
			t.Errorf("language for %q %q = %q, want %q", tc.query, tc.header, got, tc.want)
		}
	}
}
