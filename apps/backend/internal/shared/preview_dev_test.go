package shared

// Dev-only preview: renders the shared-ledger page to HTML files so a human
// can open them, click Save as PDF, and LOOK at what the customer gets.
//
//	go test ./internal/shared/ -run TestWriteBillPreview -v -preview-out <dir>
//
// Every file is a real bill sent through the real handler, so the first paint
// (statement card, totals, preview text) is exactly what production sends.
// html/template does the rendering: text/template would emit {{.Token}}
// unquoted inside the script and preview a page that never ships.
//
// Skipped unless -preview-out is passed, so it costs a normal `go test ./...`
// nothing. It exists because the page's failure modes are visual and none of
// them are reachable by assertion: a masthead that prints white, a note that
// stays clipped to one line, a row split across a page break, a long amount
// that pushes its card off a phone, or a settled history that silently prints
// as a partial account.
//
// The files open from disk, with the system's fonts. To see the real fonts,
// serve the folder so that /fonts/ is apps/web/public/fonts.

import (
	"encoding/json"
	"flag"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
)

var previewOut = flag.String("preview-out", "", "directory to write the bill preview HTML into")

// The bill is dated 27 December 2026; every entry counts back from there.
const previewIssued = int64(1_798_358_400_000)

func previewDay(daysAgo int) int64 { return previewIssued - int64(daysAgo)*86_400_000 }

type previewEntry struct {
	kind        string
	amount      float64
	daysAgo     int
	note        string
	description string
	files       []publishedFile
}

func previewEntries(code, prefix string, rows []previewEntry) []shareEntry {
	entries := make([]shareEntry, 0, len(rows))
	for i, row := range rows {
		entry := shareEntry{
			ID:          fmt.Sprintf("%s-%s-%d", prefix, code, i),
			Type:        row.kind,
			Amount:      row.amount,
			Date:        previewDay(row.daysAgo),
			Currency:    code,
			Description: row.description,
			Attachments: row.files,
		}
		if row.note != "" {
			note := row.note
			entry.Note = &note
		}
		entries = append(entries, entry)
	}
	return entries
}

func previewSection(code string, balance float64, rows []previewEntry) shareCurrencyLedger {
	return shareCurrencyLedger{Currency: code, CurrencyCode: code, Balance: &balance, Entries: previewEntries(code, "now", rows)}
}

// settledBefore rules off everything recorded up to that day.
func settledBefore(section shareCurrencyLedger, daysAgo int) shareCurrencyLedger {
	boundary := previewDay(daysAgo)
	section.SettledBoundaryMs = &boundary
	section.SettledBoundaries = []int64{boundary}
	section.SettledChapters = 1
	return section
}

func previewBill(shop, person, lang, calendar string, sections ...shareCurrencyLedger) sharePayload {
	return sharePayload{V: 3, Shop: shop, Person: person, Locale: lang, Calendar: calendar, GeneratedAt: previewIssued, Currencies: sections}
}

func previewCases() map[string]sharePayload {
	const (
		photoA = "11111111-1111-4111-8111-111111111111"
		photoB = "22222222-2222-4222-8222-222222222222"
		voice  = "33333333-3333-4333-8333-333333333333"
	)
	shopDari := []previewEntry{
		{kind: "debt", amount: 2450, daysAgo: 1},
		{kind: "debt", amount: 85, daysAgo: 3, note: "پاپور، جوس، بیسکویت، کاغذ نشایی و چند قلم دیگر که یادداشت طولانی دارد و در یک سطر جا نمی‌شود"},
		{kind: "debt", amount: 300, daysAgo: 9, note: "تخم ۳ کارتن"},
		{kind: "payment", amount: 500, daysAgo: 15, note: "رسید"},
		{kind: "debt", amount: 70.5, daysAgo: 22, note: "کیکو شفا"},
		{kind: "debt", amount: 1400, daysAgo: 30, note: "آرد یک بوری"},
		{kind: "payment", amount: 320, daysAgo: 45, note: "تصفیه شد"},
		{kind: "debt", amount: 100, daysAgo: 55, note: "شیر"},
		{kind: "debt", amount: 220, daysAgo: 60, note: "روغن"},
	}
	shopEnglish := []previewEntry{
		{kind: "debt", amount: 2450, daysAgo: 1},
		{kind: "debt", amount: 85, daysAgo: 3, note: "Juice, biscuits, wrapping paper and several other items with a deliberately long note that cannot fit on one line"},
		{kind: "debt", amount: 300, daysAgo: 9, note: "Eggs, 3 cartons"},
		{kind: "payment", amount: 500, daysAgo: 15, note: "Cash"},
		{kind: "debt", amount: 70.5, daysAgo: 22, note: "Medicine"},
		{kind: "debt", amount: 1400, daysAgo: 30, note: "Flour, one sack"},
		{kind: "payment", amount: 320, daysAgo: 45, note: "Settled"},
		{kind: "debt", amount: 100, daysAgo: 55, note: "Milk"},
		{kind: "debt", amount: 220, daysAgo: 60, note: "Oil"},
	}
	shopPashto := []previewEntry{
		{kind: "debt", amount: 2450, daysAgo: 1},
		{kind: "debt", amount: 300, daysAgo: 9, note: "هګۍ ۳ کارتنه"},
		{kind: "payment", amount: 500, daysAgo: 15, note: "رسید"},
		{kind: "debt", amount: 1400, daysAgo: 30, note: "اوړه یوه بوجۍ"},
	}

	history := previewBill("Sarai Shahzada Exchange", "Mahmood Rahimi", "en", "gregorian",
		previewSection("USD", 1150, []previewEntry{
			{kind: "debt", amount: 400, daysAgo: 2, note: "Hawala #2107", description: "From Ahmad Wali to Mahmood Rahimi · Herat"},
			{kind: "debt", amount: 750, daysAgo: 6, note: "Opening balance"},
		}))
	first := "old-USD-0"
	history.Currencies[0].History = []shareHistory{
		{Kind: "pre_link", Entries: previewEntries("USD", "old", []previewEntry{
			{kind: "debt", amount: 1000, daysAgo: 90, note: "Cash loan"},
			{kind: "payment", amount: 250, daysAgo: 70, note: "Part payment"},
		}), Settlements: []shareHistorySettlement{{AfterEntryID: &first, Date: previewDay(80)}}},
		{Kind: "closed_shared", Entries: previewEntries("USD", "shared", []previewEntry{
			{kind: "debt", amount: 120.5, daysAgo: 40, note: "Earlier shared tally"},
		})},
	}

	// Everything a list of all currencies has to hold at once: billions, a
	// settled period, an earlier account, a photo and a voice note.
	pashto := previewBill("د سرای شهزاده صرافي", "عبدالرحمن نوري او وروڼه", "ps", "jalali",
		settledBefore(previewSection("AFN", 1950, append(shopPashto[:3:3],
			previewEntry{kind: "payment", amount: 300, daysAgo: 21, note: "نغدې"},
			previewEntry{kind: "debt", amount: 1400, daysAgo: 50, note: "اوړه یوه بوجۍ"},
			previewEntry{kind: "payment", amount: 1400, daysAgo: 49, note: "رسید"})), 40),
		previewSection("IRR", -1250000000.5, []previewEntry{
			{kind: "payment", amount: 2450000000.5, daysAgo: 5, note: "لومړی بار", files: []publishedFile{
				{ID: photoA, Kind: "image", ContentType: "image/jpeg"},
				{ID: voice, Kind: "voice", ContentType: "audio/mp4"},
			}},
			{kind: "debt", amount: 1200000000, daysAgo: 12},
		}))
	pashto.Currencies[1].History = []shareHistory{
		{Kind: "closed_shared", Entries: previewEntries("IRR", "shared", []previewEntry{
			{kind: "debt", amount: 90000000, daysAgo: 100, note: "پخوانی حساب"},
		})},
	}

	return map[string]sharePayload{
		// The bill a shop sends most: one currency, a balance and an earlier
		// period that was settled.
		"bill-fa": previewBill("دوکان اخلاص", "حاجی محمد اخلاص", "fa", "jalali",
			settledBefore(previewSection("AFN", 3805.5, shopDari), 40)),
		"bill-en": previewBill("Ekhlas Store", "Haji Mohammad Ekhlas", "en", "gregorian",
			settledBefore(previewSection("AFN", 3805.5, shopEnglish), 40)),
		"bill-ps": previewBill("د اخلاص هټۍ", "حاجي محمد اخلاص", "ps", "jalali",
			previewSection("AFN", 3650, shopPashto)),
		// The customer paid ahead, so the shop owes them.
		"bill-fa-credit": previewBill("دوکان اخلاص", "نوریه احمدی", "fa", "jalali",
			previewSection("AFN", -3800, []previewEntry{
				{kind: "debt", amount: 1200, daysAgo: 2, note: "برنج"},
				{kind: "payment", amount: 5000, daysAgo: 5, note: "پیش‌پرداخت"},
			})),
		"bill-fa-settled": previewBill("دوکان اخلاص", "کریم‌الله", "fa", "jalali",
			previewSection("AFN", 0, []previewEntry{
				{kind: "payment", amount: 1500, daysAgo: 1, note: "تصفیه"},
				{kind: "debt", amount: 900, daysAgo: 8, note: "چای و بوره"},
				{kind: "debt", amount: 600, daysAgo: 12},
			})),
		// A sarraf's customer: three currencies that never cancel each other.
		"bill-fa-multi": previewBill("صرافی سرای شهزاده", "عبدالرحمن نوری", "fa", "jalali",
			previewSection("AFN", 12450, []previewEntry{
				{kind: "debt", amount: 15000, daysAgo: 4, note: "حواله #۲۱۰۷", description: "از حساب احمد ولی به حساب عبدالرحمن نوری · هرات"},
				{kind: "payment", amount: 2550, daysAgo: 6},
			}),
			previewSection("USD", -150.25, []previewEntry{
				{kind: "payment", amount: 400.25, daysAgo: 3, note: "نقد"},
				{kind: "debt", amount: 250, daysAgo: 7},
			}),
			previewSection("PKR", 0, []previewEntry{
				{kind: "payment", amount: 80000, daysAgo: 10},
				{kind: "debt", amount: 80000, daysAgo: 14},
			})),
		// Two currencies, the ordinary case of several.
		"bill-fa-two": previewBill("صرافی سرای شهزاده", "موسی شهرک", "fa", "gregorian",
			previewSection("USD", 1950, []previewEntry{
				{kind: "debt", amount: 2500, daysAgo: 1, note: "حواله #۷۹۱ · از حساب موسی شهرک به حساب احمد غوری · کابل · نقد"},
				{kind: "payment", amount: 550, daysAgo: 2, note: "حواله #۷۹۰"},
			}),
			previewSection("AFN", 35620, []previewEntry{
				{kind: "payment", amount: 6000, daysAgo: 4},
				{kind: "debt", amount: 41620, daysAgo: 4},
			})),
		"bill-en-multi": previewBill("Sarai Shahzada Exchange", "Mahmood Rahimi", "en", "gregorian",
			settledBefore(previewSection("AFN", 3805.5, shopEnglish), 40),
			previewSection("USD", -150.25, []previewEntry{
				{kind: "payment", amount: 400.25, daysAgo: 3, note: "Cash"},
				{kind: "debt", amount: 250, daysAgo: 7},
			}),
			previewSection("IRR", 1250000000, []previewEntry{
				{kind: "payment", amount: 1200000000, daysAgo: 9},
				{kind: "debt", amount: 2450000000, daysAgo: 20, note: "First shipment"},
			}),
			previewSection("SAR", 0, []previewEntry{
				{kind: "payment", amount: 900, daysAgo: 10},
				{kind: "debt", amount: 900, daysAgo: 14},
			}),
			previewSection("AUM", 4250, []previewEntry{{kind: "debt", amount: 4250, daysAgo: 12}})),
		// A goldsmith's customer: gold and silver by weight, beside money.
		"bill-fa-metals": previewBill("زرگری نور", "حاجی عبدالرحمن نوری", "fa", "jalali",
			previewSection("AUM", 128450.75, []previewEntry{
				{kind: "payment", amount: 21549.25, daysAgo: 2, note: "یک چوری کهنه"},
				{kind: "debt", amount: 150000, daysAgo: 9, note: "گلوبند عروسی"},
			}),
			previewSection("XAU", -2, []previewEntry{{kind: "payment", amount: 2, daysAgo: 5}}),
			previewSection("AGM", 1000000, []previewEntry{{kind: "debt", amount: 1000000, daysAgo: 12}}),
			previewSection("AFN", 35620, []previewEntry{{kind: "debt", amount: 35620, daysAgo: 4}})),
		"bill-ps-metals": previewBill("د نور زرګري", "حاجي محمد اخلاص", "ps", "jalali",
			previewSection("AGM", 128450.75, []previewEntry{{kind: "debt", amount: 128450.75, daysAgo: 2}})),
		// Billions are ordinary in Iranian rial, and not every kaata has a name.
		"bill-fa-large": previewBill("", "شرکت تجارتی برادران محمدی و پسران لمیتد", "fa", "jalali",
			previewSection("IRR", 3125500000.75, []previewEntry{
				{kind: "debt", amount: 1875500000.75, daysAgo: 2, note: "محمولهٔ دوم"},
				{kind: "payment", amount: 1200000000, daysAgo: 9},
				{kind: "debt", amount: 2450000000, daysAgo: 20, note: "محمولهٔ اول"},
			})),
		"bill-en-history": history,
		"bill-ps-multi":   pashto,
		"bill-fa-media": previewBill("دوکان اخلاص", "حاجی محمد اخلاص", "fa", "jalali",
			previewSection("AFN", 1850, []previewEntry{
				{kind: "debt", amount: 1500, daysAgo: 1, note: "فرش", files: []publishedFile{
					{ID: photoA, Kind: "image", ContentType: "image/jpeg"},
					{ID: photoB, Kind: "image", ContentType: "image/jpeg"},
					{ID: voice, Kind: "voice", ContentType: "audio/mp4"},
				}},
				{kind: "debt", amount: 350, daysAgo: 4},
			})),
		"bill-fa-empty": previewBill("دوکان اخلاص", "حاجی محمد اخلاص", "fa", "jalali",
			previewSection("AFN", 0, nil)),
		// An old link: one currency with a symbol, and more tallies than it carries.
		"bill-fa-legacy": {
			Shop: "دوکان اخلاص", Person: "حاجی محمد اخلاص", Locale: "fa", Currency: "؋", Balance: 9120,
			GeneratedAt: previewIssued, Entries: previewEntries("", "legacy", shopDari[:5]),
		},
	}
}

func TestWriteBillPreview(t *testing.T) {
	if *previewOut == "" {
		t.Skip("pass -preview-out <dir> to write the preview")
	}
	if err := os.MkdirAll(*previewOut, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	store := &memorySnapshotStore{}
	// No API origin: the page then asks its own address, as it does on kaata.af.
	h := NewHandler(store, "https://kaata.af", "", "")
	r := chi.NewRouter()
	r.Get("/v3/{token}", h.View)

	for name, bill := range previewCases() {
		if bill.V != 0 {
			if err := validateSharePayload(bill); err != nil {
				t.Fatalf("%s is not a bill the server would accept: %v", name, err)
			}
		}
		payload, err := json.Marshal(bill)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		store.payload = payload
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/v3/preview", nil))
		if w.Code != http.StatusOK {
			t.Fatalf("%s: status %d", name, w.Code)
		}
		// The page fetches its rows from the API, which a file on disk cannot
		// reach. Hand it the same snapshot instead. PREVIEW-ONLY string
		// surgery; production HTML is untouched. encoding/json escapes <, >
		// and &, so a note can never close the script.
		stub := "Promise.resolve({ok:true,json:function(){return Promise.resolve(" + string(payload) + ");}})"
		html := strings.Replace(w.Body.String(), `fetch(apiBase + '/v1/shared/' + "preview")`, stub, 1)
		if !strings.Contains(html, "Promise.resolve") {
			t.Fatalf("%s: fetch stub did not apply — the call site moved", name)
		}
		path := filepath.Join(*previewOut, name+".html")
		if err := os.WriteFile(path, []byte(html), 0o644); err != nil {
			t.Fatalf("write %s: %v", path, err)
		}
		t.Log(path)
	}

	// The page for a link that never existed.
	w := httptest.NewRecorder()
	if err := notFoundTmpl.Execute(w, viewData{Origin: "https://kaata.af", Lang: "fa", RTL: true}); err != nil {
		t.Fatalf("not found page: %v", err)
	}
	if err := os.WriteFile(filepath.Join(*previewOut, "bill-missing.html"), w.Body.Bytes(), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}
}
