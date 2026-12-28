package shared

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
)

const multiBillFixture = `{"v":2,"shop":"Synthetic shop","person":"Synthetic customer","locale":"en","calendar":"gregorian","generated_at":1700000000000,"currencies":[
{"currency":"؋","currency_code":"AFN","balance":10.1,"entries":[{"currency":"AFN","type":"debt","amount":10.1,"note":"afn current","date":300},{"currency":"AFN","type":"debt","amount":20,"note":"afn old","date":100},{"currency":"AFN","type":"payment","amount":20,"note":null,"date":90}],"settled_chapters":1,"settled_boundary_ms":200,"settled_boundaries":[200]},
{"currency":"$","currency_code":"USD","balance":-10.1,"entries":[{"currency":"USD","type":"payment","amount":10.1,"note":"usd current","date":175},{"currency":"USD","type":"debt","amount":7,"note":"usd old","date":100},{"currency":"USD","type":"payment","amount":7,"note":null,"date":90}],"settled_chapters":1,"settled_boundary_ms":150,"settled_boundaries":[150]},
{"currency":"A$","currency_code":"AUD","balance":0,"entries":[{"currency":"AUD","type":"debt","amount":5,"note":"aud old","date":100},{"currency":"AUD","type":"payment","amount":5,"note":null,"date":90}],"settled_chapters":1,"settled_boundary_ms":200,"settled_boundaries":[200,200]}]}`

func multiBill(t *testing.T) sharePayload {
	t.Helper()
	var p sharePayload
	if err := json.Unmarshal([]byte(multiBillFixture), &p); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestMultiCurrencyBillValidation(t *testing.T) {
	p := multiBill(t)
	if err := validateSharePayload(p); err != nil {
		t.Fatal(err)
	}
	for _, mutate := range []func(*sharePayload){
		func(p *sharePayload) { n := int64(-1); p.Currencies[0].Entries[0].RecordedAtMS = &n },
		func(p *sharePayload) { n := int64(8640000000000001); p.Currencies[0].Entries[0].RecordedAtMS = &n },
		func(p *sharePayload) { p.Currencies[1].CurrencyCode = "AFN" },
		func(p *sharePayload) { p.Currencies[1].Entries[0].Currency = "AFN" },
		func(p *sharePayload) { p.Currencies[0].Balance = nil },
		func(p *sharePayload) { p.Currencies[0].Entries = nil },
		func(p *sharePayload) { p.Currencies[0].Entries[0].Amount = -1 },
		func(p *sharePayload) { p.Currencies[0].Entries[0].Amount = 0.001 },
		func(p *sharePayload) { p.Currencies[0].SettledBoundaries = []int64{-1} },
	} {
		bad := multiBill(t)
		mutate(&bad)
		if err := validateSharePayload(bad); err == nil {
			t.Fatal("accepted an invalid currency statement")
		}
	}
	p = multiBill(t)
	for i := range p.Currencies {
		p.Currencies[i].Entries = []shareEntry{}
	}
	for i := 0; i < maxSharedEntries; i++ {
		p.Currencies[i%2].Entries = append(p.Currencies[i%2].Entries, shareEntry{Currency: p.Currencies[i%2].CurrencyCode, Type: "debt", Amount: 0.01, Date: 1})
	}
	if err := validateSharePayload(p); err != nil {
		t.Fatalf("exact aggregate limit: %v", err)
	}
	p.Currencies[2].Entries = append(p.Currencies[2].Entries, shareEntry{Currency: "AUD", Type: "payment", Amount: 1, Date: 1})
	if err := validateSharePayload(p); err == nil {
		t.Fatal("entry limit must apply across all currencies")
	}
	var legacy sharePayload
	if err := json.Unmarshal([]byte(`{"v":1,"person":"Old customer","balance":1200,"entries":[]}`), &legacy); err != nil {
		t.Fatal(err)
	}
	if err := validateSharePayload(legacy); err != nil {
		t.Fatalf("old single-currency snapshot changed: %v", err)
	}
	legacy.Entries = make([]shareEntry, 500)
	if err := validateSharePayload(legacy); err != nil {
		t.Fatal("legacy exact 500-row limit changed")
	}
	legacy.Entries = append(legacy.Entries, shareEntry{})
	if err := validateSharePayload(legacy); err == nil {
		t.Fatal("legacy 501-row snapshot must still be rejected")
	}
}

func TestBillDescriptionValidation(t *testing.T) {
	for _, p := range []sharePayload{multiBill(t), historyBill(t)} {
		entry := &p.Currencies[0].Entries[0]
		if p.V == 3 {
			entry = &p.Currencies[0].History[0].Entries[0]
		}
		long := strings.Repeat("ش", 340)
		entry.Description = long
		if err := validateSharePayload(p); err != nil {
			t.Fatalf("v%d rejected a full-length Unicode description: %v", p.V, err)
		}
		for _, invalid := range []string{long + "ش", "a\nb", "a\u0085b", "a\u2028b", "a\u2029b", "a\u202eb", "a\u2066b", "a\u061cb"} {
			entry.Description = invalid
			if err := validateSharePayload(p); err == nil {
				t.Fatalf("v%d accepted invalid description %q", p.V, invalid)
			}
		}
	}
}

func TestMultiCurrencyBillCurrencyCount(t *testing.T) {
	for _, count := range []int{155, maxSharedCurrencies, maxSharedCurrencies + 1} {
		balance := 0.0
		p := sharePayload{V: 2, Person: "Synthetic customer"}
		for i := 0; i < count; i++ {
			code := string([]byte{byte('A' + i/676), byte('A' + (i/26)%26), byte('A' + i%26)})
			p.Currencies = append(p.Currencies, shareCurrencyLedger{
				Currency: code, CurrencyCode: code, Balance: &balance, Entries: []shareEntry{},
			})
		}
		err := validateSharePayload(p)
		if (err == nil) != (count <= maxSharedCurrencies) {
			t.Fatalf("currency count %d: %v", count, err)
		}
	}
}

type memorySnapshotStore struct {
	payload []byte
	writes  int
}

func historyBill(t *testing.T) sharePayload {
	t.Helper()
	p := multiBill(t)
	p.V = 3
	for c := range p.Currencies {
		for e := range p.Currencies[c].Entries {
			p.Currencies[c].Entries[e].ID = fmt.Sprintf("current-%d-%d", c, e)
		}
	}
	a, b := "before-gave", "old-gave"
	privateNote, sharedNote, backdatedNote := "Private pre-link tally", "Earlier shared tally", "Backdated after clearance"
	p.Currencies[0].History = []shareHistory{
		{Kind: "pre_link", Entries: []shareEntry{
			{ID: a, Currency: "AFN", Type: "debt", Amount: 20, Date: 100, Note: &privateNote},
			{ID: "before-paid", Currency: "AFN", Type: "payment", Amount: 10, Date: 200},
		}, Settlements: []shareHistorySettlement{{AfterEntryID: &a, Date: 150}}},
		{Kind: "closed_shared", Entries: []shareEntry{
			{ID: b, Currency: "AFN", Type: "debt", Amount: 90, Date: 3000, Note: &sharedNote},
			{ID: "old-backdated", Currency: "AFN", Type: "payment", Amount: 50, Date: 1000, Note: &backdatedNote},
		}, Settlements: []shareHistorySettlement{{AfterEntryID: &b, Date: 3500}, {AfterEntryID: &b, Date: 3600}}},
	}
	return p
}

func TestBillHistoryValidation(t *testing.T) {
	if err := validateSharePayload(historyBill(t)); err != nil {
		t.Fatal(err)
	}
	for name, mutate := range map[string]func(*sharePayload){
		"missing id":                func(p *sharePayload) { p.Currencies[0].Entries[0].ID = "" },
		"duplicate current/history": func(p *sharePayload) { p.Currencies[0].History[0].Entries[0].ID = p.Currencies[0].Entries[0].ID },
		"foreign currency":          func(p *sharePayload) { p.Currencies[0].History[0].Entries[0].Currency = "USD" },
		"unknown history":           func(p *sharePayload) { p.Currencies[0].History[0].Kind = "unknown" },
		"invalid anchor": func(p *sharePayload) {
			wrong := "current-0-0"
			p.Currencies[0].History[0].Settlements[0].AfterEntryID = &wrong
		},
		"unordered anchors": func(p *sharePayload) {
			p.Currencies[0].History[0].Settlements = append(p.Currencies[0].History[0].Settlements, shareHistorySettlement{Date: 200})
		},
		"old version":    func(p *sharePayload) { p.V = 2 },
		"future version": func(p *sharePayload) { p.V = 4 },
		"unsafe running": func(p *sharePayload) {
			p.Currencies[0].History[0].Entries[0].Amount = 90071992547409.0
			p.Currencies[0].History[0].Entries[1].Type = "debt"
		},
	} {
		t.Run(name, func(t *testing.T) {
			p := historyBill(t)
			mutate(&p)
			if err := validateSharePayload(p); err == nil {
				t.Fatal("accepted invalid history")
			}
		})
	}
	p := historyBill(t)
	for i := range p.Currencies {
		p.Currencies[i].Entries = []shareEntry{}
		p.Currencies[i].History = nil
		p.Currencies[i].SettledBoundaries = nil
		p.Currencies[i].SettledBoundaryMs = nil
	}
	p.Currencies[0].History = []shareHistory{{Kind: "pre_link", Entries: []shareEntry{}}}
	for i := 0; i < maxSharedEntries; i++ {
		p.Currencies[0].History[0].Entries = append(p.Currencies[0].History[0].Entries, shareEntry{ID: fmt.Sprint(i), Currency: "AFN", Type: "debt", Amount: 0.01, Date: 1})
	}
	if err := validateSharePayload(p); err != nil {
		t.Fatal(err)
	}
	p.Currencies[1].Entries = append(p.Currencies[1].Entries, shareEntry{ID: "overflow", Currency: "USD", Type: "debt", Amount: 0.01, Date: 1})
	if err := validateSharePayload(p); err == nil {
		t.Fatal("current and history entry counts must share one limit")
	}
	p = historyBill(t)
	p.Currencies[0].SettledBoundaries = make([]int64, maxSharedEntries-6)
	if err := validateSharePayload(p); err != nil {
		t.Fatalf("exact aggregate marker bound: %v", err)
	}
	p.Currencies[0].SettledBoundaries = append(p.Currencies[0].SettledBoundaries, 0)
	if err := validateSharePayload(p); err == nil {
		t.Fatal("current and history markers must share one bound")
	}
}

func TestBillHistoryHTTP(t *testing.T) {
	store := &memorySnapshotStore{}
	h := NewHandler(store, "https://kaata.af", "https://bill.kaata.af", "https://api.kaata.af")
	r := chi.NewRouter()
	r.Post("/v1/shared", h.Create)
	r.Get("/v3/{token}", h.View)
	p := historyBill(t)
	body, _ := json.Marshal(p)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/v1/shared", bytes.NewReader(body)))
	var result map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &result)
	if w.Code != 200 || result["bill_version"] != float64(3) || result["url"] != "https://bill.kaata.af/v3/synthetic-token" {
		t.Fatalf("unsafe history handoff: %d %s", w.Code, w.Body.String())
	}
	if !bytes.Equal(store.payload, body) {
		t.Fatal("history snapshot must be frozen without normalization or truncation")
	}
	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/v3/synthetic-token", nil))
	page := w.Body.String()
	if w.Code != 200 || !strings.Contains(page, "https://bill.kaata.af/v3/synthetic-token") || !strings.Contains(page, `class="cur unit">AFN</span>`) {
		t.Fatal("history page/canonical balance unavailable")
	}
	for _, value := range []string{`class="flowamount figure">10.10</bdi>`, `class="flowcount">1 given</dd>`, `class="flowcount">0 received</dd>`, "Totals are for this period."} {
		if !strings.Contains(page, value) {
			t.Fatalf("current chapter summary missing %q", value)
		}
	}

	// An AFN-only V3 bill still has its own URL and full history, but its
	// settled first paint now shows the zero balance above the current totals.
	p.Currencies = p.Currencies[:1]
	settled := 0.0
	p.Currencies[0].Balance = &settled
	p.Currencies[0].Entries = p.Currencies[0].Entries[1:]
	store.payload, _ = json.Marshal(p)
	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/v3/synthetic-token", nil))
	page = w.Body.String()
	if w.Code != 200 || !strings.Contains(page, `class="cleartitle">All settled</div>`) || !strings.Contains(page, `class="balance"><bdi class="figure">0</bdi><span class="cur unit">AFN</span>`) || !strings.Contains(page, `class="flowcount">0 given</dd>`) {
		t.Fatal("single-currency settled bill should show the confirmation, zero balance and current totals")
	}
	_, meta := previewHead(t, page)
	if meta["og:url"] != "https://bill.kaata.af/v3/synthetic-token" || meta["og:description"] != "Bill dated 15 Nov 2023 — All settled — nothing owed." {
		t.Fatalf("single-currency settled preview: %#v", meta)
	}
}

func (s *memorySnapshotStore) Create(_ context.Context, p []byte) (string, error) {
	s.payload = append([]byte(nil), p...)
	s.writes++
	return "synthetic-token", nil
}
func (s *memorySnapshotStore) Get(context.Context, string) ([]byte, error) { return s.payload, nil }

func TestBillCurrencyLabelsPreserveStoredSnapshot(t *testing.T) {
	for _, tc := range []struct{ code, label, want string }{
		{"USD", "$ USD", "USD"},
		{"USD", "USD $", "USD"},
		{"AUD", "AUD A$", "AUD"},
		{"AFN", "؋", "AFN"},
		{"AUM", "AUM", "mg gold"},
		{"AGM", "Ag mg", "mg silver"},
		{"XAU", "XAU", "oz gold"},
		{"ZZZ", "historical unit", "ZZZ"},
		{"", "$", "$"},
		{"", "؋", "؋"},
	} {
		t.Run(tc.code+tc.label, func(t *testing.T) {
			payload := map[string]any{"v": 1, "person": "Synthetic customer", "currency": tc.label, "balance": 2.5, "locale": "en", "entries": []any{}}
			if tc.code != "" {
				payload["currency_code"] = tc.code
			}
			frozen, err := json.Marshal(payload)
			if err != nil {
				t.Fatal(err)
			}
			store := &memorySnapshotStore{payload: frozen}
			h := NewHandler(store, "https://kaata.af", "", "")
			r := chi.NewRouter()
			r.Get("/v/{token}", h.View)
			w := httptest.NewRecorder()
			r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/v/synthetic-token", nil))
			if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `class="cur unit">`+tc.want+`</span>`) {
				t.Fatalf("single-currency summary must show one unit %q: %d", tc.want, w.Code)
			}
			_, meta := previewHead(t, w.Body.String())
			if meta["og:description"] != "Balance to settle: 2.50 "+tc.want {
				t.Fatalf("social preview repeated the denomination: %q", meta["og:description"])
			}
			if store.writes != 0 || !bytes.Equal(store.payload, frozen) {
				t.Fatal("display cleanup changed the frozen financial snapshot")
			}
		})
	}
}

func TestMultiCurrencyBillHTTPCompatibility(t *testing.T) {
	store := &memorySnapshotStore{}
	h := NewHandler(store, "https://kaata.af", "https://bill.kaata.af", "https://api.kaata.af")
	r := chi.NewRouter()
	r.Post("/v1/shared", h.Create)
	r.Get("/v1/shared/capabilities", h.Capabilities)
	r.Get("/v/{token}", h.View)
	r.Get("/v2/{token}", h.View)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/v1/shared/capabilities", nil))
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"bill_versions":[1,2,3]`) {
		t.Fatalf("missing explicit v2 capability: %s", w.Body.String())
	}
	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/v1/shared", strings.NewReader(multiBillFixture)))
	var response map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &response)
	if w.Code != 200 || response["bill_version"] != float64(2) || response["url"] != "https://bill.kaata.af/v2/synthetic-token" {
		t.Fatalf("unsafe v2 handoff: %d %s", w.Code, w.Body.String())
	}
	if !bytes.Equal(store.payload, []byte(multiBillFixture)) {
		t.Fatal("server changed the frozen complete payload")
	}
	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/v2/synthetic-token", nil))
	for _, value := range []string{`class="cur unit">AFN</span>`, `class="cur unit">USD</span>`, `class="cur unit">AUD</span>`, "owes", "is owed", "https://bill.kaata.af/v2/synthetic-token"} {
		if !strings.Contains(w.Body.String(), value) {
			t.Fatalf("SSR missing %q", value)
		}
	}
	if strings.Contains(w.Body.String(), `class="cleartitle"`) {
		t.Fatal("opposing currencies must not become one settled balance")
	}
	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/v1/shared", strings.NewReader(`{"v":1,"person":"Old customer","currency":"AFN","balance":5,"entries":[]}`)))
	response = map[string]any{}
	_ = json.Unmarshal(w.Body.Bytes(), &response)
	if response["bill_version"] != nil || response["url"] != "https://bill.kaata.af/v/synthetic-token" {
		t.Fatal("legacy single-currency URL/response changed")
	}
	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/v/synthetic-token", nil))
	if w.Code != http.StatusOK || strings.Contains(w.Body.String(), `class="flowtotals"`) {
		t.Fatal("legacy balance-only bill must not claim to have transaction totals")
	}
	complete := strings.Replace(multiBillFixture, "afn current", strings.Repeat("x", maxPayload-len(multiBillFixture)+len("afn current")), 1)
	if len(complete) != maxPayload {
		t.Fatal("fixture must exercise exact body limit")
	}
	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/v1/shared", strings.NewReader(complete)))
	if w.Code != http.StatusOK || len(store.payload) != maxPayload {
		t.Fatal("complete bill at exact 4MiB limit must be retained without truncation")
	}
	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/v1/shared", strings.NewReader(complete+" ")))
	if w.Code != http.StatusBadRequest || store.writes != 3 {
		t.Fatal("oversized bill must be refused before storing a partial statement")
	}
}

func TestMultiCurrencyBillInlineRendering(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("Node required for actual inline bill renderer")
	}
	p := multiBill(t)
	var page bytes.Buffer
	if err := viewTmpl.Execute(&page, viewData{Lang: "en", Direction: "multi", Person: p.Person, Currencies: currencyPreviews(p, "en"), Token: "synthetic", Calendar: "gregorian"}); err != nil {
		t.Fatal(err)
	}
	html := page.String()
	// The strip names every currency with what is left in it, then all of them
	// together, and the first one is in view. Without the script every currency
	// stands open.
	for markup, times := range map[string]int{
		`role="tab" aria-selected="true"`:          1,
		`role="tab" aria-selected="false"`:         3,
		`role="tabpanel" aria-label="`:             4,
		`role="tabpanel" aria-label="AFN">`:        1,
		`role="tabpanel" aria-label="USD" hidden>`: 1,
		`role="tabpanel" aria-label="AUD" hidden>`: 1,
		`role="tabpanel" aria-label="All" hidden>`: 1,
		`<span class="left">3 currencies</span>`:   1,
		"<noscript>":                               1,
	} {
		if got := strings.Count(html, markup); got != times {
			t.Fatalf("%s: %d times, want %d", markup, got, times)
		}
	}
	if !strings.Contains(html, `.bill .row[aria-expanded="true"] .rmore { display: none; }`) {
		t.Fatal("expanded notes should hide the more cue")
	}
	start := strings.Index(html, "<script>") + len("<script>")
	end := strings.Index(html[start:], "</script>") + start
	script, _ := json.Marshal(html[start:end])
	historyPayload, _ := json.Marshal(historyBill(t))
	program := `const assert=require('node:assert/strict'),vm=require('node:vm');
class Element{
 constructor(){this.children=[];this.listeners={};this._html='';this._text='';this.classList={add:()=>{}};}
 set innerHTML(value){this._html=value;this.children=[];this.button=null;} get innerHTML(){return this._html+this.children.map(c=>c.innerHTML).join('');}
 set textContent(value){this._text=String(value);this._html=this._text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');} get textContent(){return this._text;}
 appendChild(child){this.children.push(child);}
 querySelectorAll(selector){
  if(selector!=='.rnote'||!this._html.includes('class="rnote"'))return [];
  const row=this.noteRow=new Element();
  return [{scrollWidth:201,clientWidth:100,closest:()=>row,insertAdjacentElement:(_,cue)=>row.cue=cue}];
 }
 setAttribute(key,value){this[key]=value;} getAttribute(key){return this[key];} removeAttribute(key){delete this[key];}
 querySelector(selector){if(selector==='.histbtn'&&this._html.includes('class="histbtn"'))return this.button??=new Element();return null;}
 addEventListener(name,fn){this.listeners[name]=fn;}
}
async function run(payload){
 const ids=Object.fromEntries(['entries','stmtVerb','txTitle','txCount','foottag','billDate','dlbtn','dllabel','bill','sides'].map(id=>[id,new Element()]));let printed='';
 const document={getElementById:id=>ids[id]??null,querySelector:()=>null,createElement:()=>new Element(),addEventListener:()=>{}};
 vm.runInNewContext(` + string(script) + `,{document,fetch:()=>Promise.resolve({ok:true,json:()=>Promise.resolve(payload)}),requestAnimationFrame:fn=>fn(),window:{print:()=>{printed=ids.entries.innerHTML;}}});
 await new Promise(resolve=>setImmediate(resolve));
 return {ids,groups:payload.v>=2?ids.entries.children.filter(child=>child.className==='rows'):[ids.entries],histories:ids.entries.children.filter(child=>child.className==='rows historical-rows'),print:()=>{ids.dlbtn.listeners.click();return printed;}};
}
(async()=>{const payload=` + multiBillFixture + `;
 payload.currencies[0].entries[0].description='از طرف <احمد> برای محمود';
 const bill=await run(payload);assert.equal(bill.groups.length,3);
 const description='<div class="rdescription" dir="auto">از طرف &lt;احمد&gt; برای محمود</div>';
 const shown=bill.groups[0].innerHTML;
 assert.ok(shown.includes(description)&&shown.indexOf(description)<shown.indexOf('afn current'),'escape the description above the original note');
 const rows=group=>(group.innerHTML.match(/class="row"/g)||[]).length;
 assert.deepEqual(bill.groups.map(rows),[1,1,0],'each currency uses only its own cutoff and balance');
 assert.match(bill.groups[0].innerHTML,/<span class="rcur">AFN<\/span>/);assert.match(bill.groups[1].innerHTML,/<span class="rcur">USD<\/span>/);assert.equal(bill.ids.txCount.textContent,'1','the count is that of the currency in view');
 bill.groups[0].querySelector('.histbtn').listeners.click();assert.deepEqual(bill.groups.map(rows),[3,1,0],'expanding AFN leaves USD and AUD unchanged');
 bill.groups[0].querySelector('.histbtn').listeners.click();assert.deepEqual(bill.groups.map(rows),[1,1,0]);
 const printed=bill.print();assert.deepEqual(bill.groups.map(rows),[3,3,2]);assert.equal((printed.match(/class="chline"/g)||[]).length,3,'duplicate same-currency boundaries collapse');
 assert.ok(printed.includes(description)&&printed.includes('afn current'),'printing preserves both fields');
 assert.match(printed,/<span class="rcur">AUD<\/span>/);assert.ok(!printed.includes('NaN'));
 const old=await run({...payload,...payload.currencies[0],v:1});assert.equal(rows(old.groups[0]),1);old.print();assert.equal(rows(old.groups[0]),3,'v1 print still includes all settled rows');
 const backdated={...payload,...payload.currencies[0],v:1,balance:0,entries:[
  {type:'debt',amount:3100,date:900,recorded_at_ms:100,note:'old future given'},
  {type:'payment',amount:3100,date:120,recorded_at_ms:120,note:'old received'},
  {type:'debt',amount:2660,date:50,recorded_at_ms:300,note:'new backdated given'},
  {type:'payment',amount:2660,date:400,recorded_at_ms:400,note:'new received'}]};
 const frozenBackdated=JSON.stringify(backdated),recovered=await run(backdated);
 assert.equal(rows(recovered.groups[0]),2,'recorded chapter keeps both balanced new tallies visible');
 assert.ok(recovered.groups[0].innerHTML.includes('new backdated given')&&!recovered.groups[0].innerHTML.includes('old future given'));
 assert.ok(recovered.groups[0].innerHTML.indexOf('new received')<recovered.groups[0].innerHTML.indexOf('new backdated given'),'show the latest business date first');
 const repairedPrint=recovered.print(),divider=repairedPrint.indexOf('class="chline"');
 assert.ok(repairedPrint.indexOf('old future given')<repairedPrint.indexOf('old received'),'sort settled tallies by business date');
 assert.ok(repairedPrint.indexOf('new backdated given')<divider&&divider<repairedPrint.indexOf('old future given'),'printing preserves recorded settlement boundary despite reversed business dates');
 assert.equal(JSON.stringify(backdated),frozenBackdated,'display never changes an immutable saved bill');
 for(const [code,label] of [['USD','$ USD'],['USD','USD $'],['AUD','AUD A$']]){
  const saved={v:1,currency_code:code,currency:label,balance:1,entries:[{type:'debt',amount:1,date:1}]};
  const frozen=JSON.stringify(saved),single=await run(saved);
  assert.ok(single.groups[0].innerHTML.includes('<span class="rcur">'+code+'</span>'),'legacy composite labels render the recorded ISO code once');
  assert.equal(JSON.stringify(saved),frozen,'rendering never rewrites a saved bill');
 }
 const legacy=await run({v:1,currency:'$',balance:1,entries:[{type:'debt',amount:1,date:1}]});
 assert.ok(legacy.groups[0].innerHTML.includes('<span class="rcur">$</span>'),'a bill without a currency code keeps its original unit');
 const composite=JSON.parse(JSON.stringify(payload));composite.currencies[0].currency='AFN ؋';composite.currencies[1].currency='$ USD';composite.currencies[2].currency='AUD A$';
 const frozenComposite=JSON.stringify(composite),clean=await run(composite);
 assert.deepEqual(clean.ids.entries.children.filter(child=>child.className==='sectionhead').map(child=>child.textContent),['AFN','USD','AUD']);
 assert.ok(!/AFN ؋|\$ USD|USD \$|AUD A\$/.test(clean.print()),'all rows and printed sections use one denomination');
 assert.equal(JSON.stringify(composite),frozenComposite);
 const historyPayload=` + string(historyPayload) + `;
 const withFiles=JSON.parse(JSON.stringify(historyPayload));
 const photo={id:'b3318740-3911-4516-9862-0373915bf726',kind:'image',content_type:'image/jpeg',url:'https://unsafe.invalid/pixel'};
 const voice={id:'c46389ff-93ee-407f-993b-d707d00b409c',kind:'voice',content_type:'audio/mp4'};
 const webm={...voice,id:'cf8d9943-fb29-4377-b11a-e448cd22023f',content_type:'audio/webm'};
 const invalid=[{...photo,id:'../bad" onerror="fake'},{...photo,content_type:'text/html'},null];
 const currency=withFiles.currencies[0];
 currency.entries.forEach(e=>{ e.attachments=[photo,voice,...invalid]; });
 currency.history[0].entries[0].attachments=[webm];
 currency.history[1].entries[0].attachments=[photo];
 const attached=await run(withFiles), active=attached.groups[0].innerHTML;
 const src=id=>'/v1/shared/synthetic/media/'+id;
 assert.ok(active.includes('src="'+src(photo.id)+'"') && active.includes('src="'+src(voice.id)+'"'));
 assert.equal((active.match(/<img /g)||[]).length,1,'ignore bad paths, kinds and types');
 assert.equal((active.match(/<audio controls preload="none"/g)||[]).length,1);
 assert.doesNotMatch(active,/onerror|unsafe\.invalid|autoplay/);
 assert.ok(attached.histories[0].innerHTML.includes(src(webm.id)));
 assert.ok(attached.histories[1].innerHTML.includes(src(photo.id)));
 assert.equal(attached.ids.txCount.textContent,'5','attachments do not add any entries');
 assert.ok(!attached.groups[1].innerHTML.includes('/media/'),'no spill across currencies');
 attached.groups[0].querySelector('.histbtn').listeners.click();
 assert.ok((attached.groups[0].innerHTML.match(/<audio /g)||[]).length>1,'settled files reappear on expansion');
 const reordered=JSON.parse(JSON.stringify(historyPayload));
 const earlier=reordered.currencies[0].history[1];
 earlier.settlements=[];
 const datedHistory=(await run(reordered)).histories[1].innerHTML;
 const debit=datedHistory.indexOf('Earlier shared tally'),payment=datedHistory.indexOf('Backdated after clearance');
 assert.ok(payment>=0 && payment<debit,'backdated payment appears first in its chapter');
 assert.match(datedHistory.slice(payment,debit),/Historical balance[^<]*<bdi[^>]*>\u221250 /);
 assert.match(datedHistory.slice(debit),/Historical balance[^<]*<bdi[^>]*>40 /);
 const historical=await run(historyPayload);
 for(const group of [historical.groups[0],...historical.histories]){
  const row=group.noteRow, events=historical.ids.entries.listeners;
  const target={closest:()=>row};
  assert.equal(row.cue.textContent,'more');assert.equal(row['aria-expanded'],'false');
  events.click({type:'click',target});
  assert.equal(row['aria-expanded'],'true');assert.equal(row.cue.textContent,'more');
  for(const key of ['Enter',' ']){
   events.keydown({type:'keydown',key,target,preventDefault(){}});
   assert.equal(row['aria-expanded'],key==='Enter'?'false':'true');
  }
  events.click({type:'click',target});
  assert.equal(row['aria-expanded'],'false');assert.equal(row.cue.textContent,'more');
 }
 assert.deepEqual(historical.groups.map(rows),[1,1,0],'historic books never alter current balance/coherence');
 assert.deepEqual(historical.histories.map(rows),[2,2],'pre-link and earlier shared books remain complete');
 assert.equal(historical.ids.txCount.textContent,'5','visible count includes history without adding its money');
 const prior=historical.histories[1].innerHTML;
 assert.ok(prior.indexOf('Earlier shared tally')<prior.indexOf('class="chline"')&&prior.indexOf('class="chline"')<prior.indexOf('Backdated after clearance'),'clearance remains at its frozen sequence anchor');
 assert.equal((prior.match(/class="chline"/g)||[]).length,1,'duplicate adjacent anchors collapse');
 assert.match(prior,/Historical balance/);assert.match(prior,/40/);assert.match(prior,/<span class="rcur">AFN<\/span>/);
 const historyPrint=historical.print();assert.match(historyPrint,/Private pre-link tally/);assert.match(historyPrint,/Earlier shared tally/);assert.ok(!historyPrint.includes('NaN'));
 const afn=historyPayload.currencies[0], single=await run({...historyPayload,currencies:[{...afn,balance:0,entries:afn.entries.slice(1)}]});
 assert.deepEqual(single.groups.map(rows),[0],'the settled AFN chapter starts collapsed');
 assert.deepEqual(single.histories.map(rows),[2,2],'a single section still renders both archived groups');
 assert.ok(!single.ids.entries.children.some(child=>child.className==='sectionhead'&&child.textContent==='AFN'),'a sole denomination needs no standalone heading');
 const singlePrint=single.print();assert.match(singlePrint,/afn old/);assert.match(singlePrint,/Private pre-link tally/);assert.match(singlePrint,/Earlier shared tally/);
 assert.match(singlePrint,/<span class="rcur">AFN<\/span>/,'printed transaction amounts keep the denomination');
})().catch(error=>{console.error(error);process.exitCode=1;});`
	cmd := exec.Command(node, "--input-type=commonjs")
	cmd.Stdin = strings.NewReader(program)
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("actual inline renderer: %v\n%s", err, output)
	}
}
