package auth

import (
	"bytes"
	"strings"
	"testing"
)

func TestBrowserLabelNamesCommonBrowsers(t *testing.T) {
	for _, tc := range []struct{ name, ua, browser, system string }{
		{"Chrome on Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36", "chrome", "windows"},
		{"Edge on Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36 Edg/148.0.0.0", "edge", "windows"},
		{"Safari on iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1", "safari", "iphone"},
		{"Chrome on iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/148.0.7000.1 Mobile/15E148 Safari/604.1", "chrome", "iphone"},
		{"Safari on Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15", "safari", "mac"},
		{"Firefox on Linux", "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0", "firefox", "linux"},
		{"Samsung Internet", "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36", "samsung", "android"},
		{"Mi Browser", "Mozilla/5.0 (Linux; U; Android 13; en-us; 2201117TG Build/TKQ1) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/112.0.0.0 Mobile Safari/537.36 XiaoMi/MiuiBrowser/14.20", "mi", "android"},
		{"Opera Mini", "Mozilla/5.0 (Linux; U; Android 12; SM-A135F; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36 OPR/70.0", "opera", "android"},
		{"Facebook on Android", "Mozilla/5.0 (Linux; Android 14; SM-A145F; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/520.0;]", "facebook", "android"},
		{"Messenger on Android", "Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36 [FB_IAB/Orca-Android;FBAV/500.0;]", "messenger", "android"},
		{"Instagram on iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 380.0", "instagram", "iphone"},
		{"another app's own page view", "Mozilla/5.0 (Linux; Android 14; SM-A145F; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36", "", "android"},
		{"iPad", "Mozilla/5.0 (iPad; CPU OS 16_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1", "safari", "ipad"},
		{"Chromebook", "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36", "chrome", "chromeos"},
		{"nothing sent", "", "", ""},
		{"a tool", "curl/8.9.1", "", ""},
		{"markup is never kept", `<script>alert(1)</script>`, "", ""},
		{"only the start is read", strings.Repeat("x", 1024) + " Windows Chrome/1", "", ""},
	} {
		if browser, system := browserLabel(tc.ua); browser != tc.browser || system != tc.system {
			t.Errorf("%s: got %q on %q", tc.name, browser, system)
		}
	}
}

func TestBrowserKeyKeepsAccountsApart(t *testing.T) {
	svc := &Service{sessionSecret: emailTestSecret}
	id := strings.Repeat("a1", 32)
	first, again := svc.browserKey("account-1", id), svc.browserKey("account-1", id)
	if len(first) != 32 || !bytes.Equal(first, again) {
		t.Fatal("one browser and account must always give the same key")
	}
	if bytes.Equal(first, svc.browserKey("account-2", id)) {
		t.Fatal("the key shows that two accounts share a browser")
	}
	for _, bad := range []string{"", "short", strings.Repeat("a", 31), strings.Repeat("a", 129), strings.Repeat("a", 40) + " <"} {
		if svc.browserKey("account-1", bad) != nil {
			t.Fatalf("unusable browser number accepted: %q", bad)
		}
	}
}
