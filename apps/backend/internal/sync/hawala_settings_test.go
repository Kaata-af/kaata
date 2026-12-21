package sync

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
)

func TestHawalaLogoValidation(t *testing.T) {
	makePNG := func(w, h int) []byte {
		t.Helper()
		var buf bytes.Buffer
		if err := png.Encode(&buf, image.NewGray(image.Rect(0, 0, w, h))); err != nil {
			t.Fatal(err)
		}
		return buf.Bytes()
	}
	jpg, pic := attachmentJPEG(t), makePNG(12, 12)
	encode := base64.StdEncoding.EncodeToString
	const jpegPrefix, pngPrefix = "data:image/jpeg;base64,", "data:image/png;base64,"
	for _, logo := range []string{"", jpegPrefix + encode(jpg), pngPrefix + encode(pic)} {
		if !validHawalaLogo(logo) {
			t.Error("valid receipt logo rejected")
		}
	}
	for i, logo := range []string{
		"https://example.org/a.jpg", "data:image/svg+xml;base64,PHN2Zz4=",
		pngPrefix, jpegPrefix + "broken", pngPrefix + "\n" + encode(pic),
		jpegPrefix + encode(pic), pngPrefix + encode(jpg),
		jpegPrefix + encode(jpg[:len(jpg)-8]), pngPrefix + encode(pic[:len(pic)-8]),
		pngPrefix + encode(makePNG(2049, 1)), pngPrefix + encode(makePNG(1, 2049)),
		jpegPrefix + encode(append(jpg, make([]byte, 135000)...)),
	} {
		if validHawalaLogo(logo) {
			t.Errorf("accepted invalid logo #%d", i)
		}
	}
}

func TestHawalaSettingsWire(t *testing.T) {
	want := hawalaSettings{hawalaPreferences: hawalaPreferences{Format: "image", Calendar: "miladi",
		Company: strings.Repeat("م", 100), Phones: strings.Repeat("0", 100),
		Office: strings.Repeat("د", 180), Note: strings.Repeat("ت", 140)}}
	data, err := json.Marshal(want)
	var got hawalaSettings
	if err != nil || !parseHawalaSettings(data, &got) || got != want {
		t.Fatalf("settings round-trip: %+v %v", got, err)
	}
	for _, mode := range []string{"sides", "commission", ""} {
		s := want
		s.AmountMode = mode
		raw, _ := json.Marshal(s)
		if !parseHawalaSettings(raw, &got) || got != s {
			t.Fatalf("amount mode %q round-trip: %+v", mode, got)
		}
	}
	for _, field := range []string{`"amount_mode":null`, `"amount_mode":true`, `"amount_mode":""`,
		`"amount_mode":"fee"`, `"amount_mode":"sides "`, `"amount_mode":"sides","amount_mode":"commission"`} {
		raw := strings.Replace(string(data), "{", "{"+field+",", 1)
		if parseHawalaSettings([]byte(raw), &got) {
			t.Errorf("accepted %s", field)
		}
	}
	for key, value := range map[string]any{
		"revision": -1, "format": "video", "calendar": "unknown",
		"company": want.Company + "x", "phones": want.Phones + "x", "office": want.Office + "x", "note": want.Note + "x",
		"include_contacts": "true", "logo": "data:text/html;base64,QQ==", "account_id": uuid.NewString(),
	} {
		var fields map[string]any
		if err := json.Unmarshal(data, &fields); err != nil {
			t.Fatal(err)
		}
		fields[key] = value
		raw, _ := json.Marshal(fields)
		if parseHawalaSettings(raw, &got) {
			t.Errorf("accepted invalid %s", key)
		}
	}
	for _, field := range []string{`"note":"a\nb"`, `"note":"a\u202eb"`, `"note":null`, `"note":"a","note":"b"`, `"ignored":""`} {
		raw := strings.Replace(string(data), `"note":"`+want.Note+`"`, field, 1)
		if parseHawalaSettings([]byte(raw), &got) {
			t.Errorf("accepted %s", field)
		}
	}
}

func TestHawalaSettingsAccessAndRevision(t *testing.T) {
	f := newM2Fixture(t)
	owner, vault := f.ownerAcct, f.vaultID
	viewer := f.seedAccount(t, "viewer@example.test")
	second := uuid.NewString()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(t.Context(), query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO vaults(vault_id,owner_account_id,name,currency) VALUES($1,$2,'Second','AFN')`, second, owner)
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at)
		VALUES($1,$2,'viewer',$3,NOW()),($4,$3,'owner',$3,NOW())`, vault, viewer, owner, second)
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	h := NewHandler(f.svc)
	const path = "/v1/vaults/{vault_id}/hawala-settings"
	router.Get(path, h.HawalaSettings)
	router.Put(path, h.HawalaSettings)
	url := func(book string) string { return "/v1/vaults/" + book + "/hawala-settings" }
	preflight := httptest.NewRecorder()
	httpx.CORS(router).ServeHTTP(preflight, httptest.NewRequest(http.MethodOptions, url(vault), nil))
	if !strings.Contains(preflight.Header().Get("Access-Control-Allow-Methods"), "PUT") ||
		!strings.Contains(preflight.Header().Get("Access-Control-Allow-Headers"), "X-Kaata-Hawala") {
		t.Fatal("settings preflight does not permit PUT with the journal header")
	}
	request := func(book, account string, s *hawalaSettings) *http.Request {
		t.Helper()
		method := "GET"
		var body []byte
		if s != nil {
			method = "PUT"
			body, _ = json.Marshal(s)
		}
		token, err := auth.SignSession(testJWTSecret, account, f.anchorDeviceID, "google", "test")
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(method, url(book), bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("X-Kaata-Hawala", "4")
		return req
	}
	send := func(req *http.Request) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}
	call := func(book, account string, input *hawalaSettings, status int) hawalaSettings {
		t.Helper()
		rec := send(request(book, account, input))
		if rec.Code != status || rec.Header().Get("Cache-Control") != "private, no-store" ||
			(status == 409 && !strings.Contains(rec.Body.String(), "hawala_settings_conflict")) {
			t.Fatalf("settings status %d, expected %d: %s", rec.Code, status, rec.Body)
		}
		var got hawalaSettings
		if status == 200 {
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			if got.Revision == 0 && strings.TrimSpace(rec.Body.String()) != `{"revision":0}` {
				t.Fatalf("unset settings must leave locale defaults to the client: %s", rec.Body)
			}
		}
		return got
	}
	s := hawalaSettings{hawalaPreferences: hawalaPreferences{Format: "image", Calendar: "shamsi", Company: "صرافی",
		Phones: "+93 123", Office: "خوست", Note: "تشکر", IncludeContacts: true,
		Logo: "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(attachmentJPEG(t))}}
	call(vault, owner, nil, 200)
	call(vault, viewer, nil, 403)
	call(vault, viewer, &s, 403)
	bad := s
	bad.Logo = "data:image/jpeg;base64,QQ=="
	call(vault, owner, &bad, 400)
	notYet := s
	notYet.Revision = 1
	call(vault, owner, &notYet, 409)
	first := call(vault, owner, &s, 200)
	call(vault, owner, &s, 409)
	s.AmountMode = "commission"
	if first.Revision != 1 || first.hawalaPreferences != s.hawalaPreferences || call(vault, owner, nil, 200) != first {
		t.Fatalf("first preference save: %+v", first)
	}
	// Same account in a different book and another reader of this book
	// both start with their own locale defaults.
	exec(`UPDATE vault_members SET can_access_transactions=true WHERE account_id=$1`, viewer)
	if call(second, owner, nil, 200).Revision != 0 || call(vault, viewer, nil, 200).Revision != 0 {
		t.Fatal("settings leaked between accounts or vaults")
	}
	s.Company, s.Logo, s.Format, s.IncludeContacts, s.AmountMode = "Viewer", "", "text", false, "sides"
	own := call(vault, viewer, &s, 200)
	if own.Revision != 1 || own.hawalaPreferences != s.hawalaPreferences || call(vault, owner, nil, 200) != first {
		t.Fatal("viewer changed the owner's preferences")
	}
	// A legacy phone changes the receipt format without sending amount_mode.
	// Both the immediate response and a subsequent GET must retain the mode.
	legacy := own
	legacy.AmountMode, legacy.Format = "", "image"
	saved := call(vault, viewer, &legacy, 200)
	if saved.Revision != 2 || saved.AmountMode != "sides" || saved.Format != "image" || call(vault, viewer, nil, 200) != saved {
		t.Fatal("legacy write reset amount mode or returned stale preferences")
	}
	saved.AmountMode = "commission"
	reset := call(vault, viewer, &saved, 200)
	call(vault, viewer, &legacy, 409)
	if reset.Revision != 3 || reset.AmountMode != "commission" || call(vault, viewer, nil, 200) != reset {
		t.Fatal("explicit commission mode failed to replace sides")
	}
	// Concurrent editors of one account can only consume the revision once.
	results := make(chan int, 2)
	for _, name := range []string{"Office A", "Office B"} {
		candidate := first
		candidate.Company = name
		req := request(vault, owner, &candidate)
		go func() { results <- send(req).Code }()
	}
	a, b := <-results, <-results
	if (a != 200 || b != 409) && (a != 409 || b != 200) {
		t.Fatalf("concurrent PUT status %d %d", a, b)
	}
	secondSave := call(vault, owner, nil, 200)
	call(vault, owner, &first, 409)
	if secondSave.Revision != 2 || (secondSave.Company != "Office A" && secondSave.Company != "Office B") ||
		call(vault, owner, nil, 200) != secondSave {
		t.Fatal("stale revision overwrote newer preferences")
	}
	exec(`UPDATE vault_members SET can_access_transactions=false WHERE account_id=$1`, viewer)
	call(vault, viewer, nil, 403)
	call(vault, viewer, &own, 403)
	exec(`UPDATE vaults SET archived_at=NOW() WHERE vault_id=$1`, vault)
	call(vault, owner, nil, 403)
	call(vault, owner, &secondSave, 403)
}
