package httpx

import "net/http"

// KnowsInventorySizes reports whether a client can show and return a line in
// its own size. Phones send "1". The website sent "1" too for a while on
// 28 December 2026, although it still dropped the size, and such pages stay
// open for days. Browsers name their origin on every request to this API and
// phones never do, so "1" counts only without one. A page that keeps sizes
// sends "2".
func KnowsInventorySizes(r *http.Request) bool {
	switch r.Header.Get("X-Kaata-Inventory-Units") {
	case "2":
		return true
	case "1":
		return r.Header.Get("Origin") == ""
	}
	return false
}
