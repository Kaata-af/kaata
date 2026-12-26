package visit

import (
	"regexp"
	"strings"
)

// Agent is what a browser says about itself, in the few words the admin shows.
type Agent struct {
	OS  string // android, ios, windows, mac, linux or other
	App string // the app or browser the link was opened in
	Bot bool   // a preview robot, a crawler or a tool, never a person
}

// Facebook, WhatsApp, Telegram and the others open a link by themselves to draw
// its preview. "bot" has to end a word that is not Cubot, a phone brand.
var botAgent = regexp.MustCompile(`(^|[^a-z])([a-z_-]*bot)([^a-z]|$)|crawl|spider|slurp|facebookexternalhit|facebookcatalog|meta-external|` +
	`^whatsapp/|^viber|preview|headless|lighthouse|pingdom|uptime|monitoring|` +
	`curl/|wget|python|go-http-client|okhttp|^java/|axios|node-fetch|undici|libwww|httpclient|scrapy`)

type agentWord struct{ name, words string }

// In order: an in-app browser also carries the words of Chrome or Safari.
var agentApps = []agentWord{
	{"instagram", "instagram"},
	{"messenger", "messenger|fb_iab/orca|orca-android"},
	{"facebook", "fban|fbav|fb_iab|fbios"},
	{"tiktok", "musical_ly|bytedancewebview|tiktok|trill"},
	{"telegram", "telegram"},
	{"whatsapp", "whatsapp"},
	{"snapchat", "snapchat"},
	{"linkedin", "linkedinapp"},
	{"samsung", "samsungbrowser"},
	{"opera", "opr/|opera|opt/"},
	{"edge", "edg/|edga/|edgios/"},
	{"firefox", "firefox|fxios"},
	{"chrome", "crios/|chrome/|chromium/"},
	{"safari", "safari/"},
}

var agentSystems = []agentWord{
	{"android", "android"},
	{"ios", "iphone|ipad|ipod"},
	{"windows", "windows"},
	{"mac", "macintosh|mac os"},
	{"linux", "linux"},
}

func ParseAgent(userAgent string) Agent {
	agent := strings.ToLower(strings.TrimSpace(userAgent))
	if agent == "" {
		return Agent{Bot: true}
	}
	// Facebook's own robot also calls itself "facebot", so remove only Cubot.
	return Agent{
		OS:  firstWord(agent, agentSystems),
		App: firstWord(agent, agentApps),
		Bot: botAgent.MatchString(strings.ReplaceAll(agent, "cubot", "")),
	}
}

func firstWord(agent string, words []agentWord) string {
	for _, word := range words {
		for part := range strings.SplitSeq(word.words, "|") {
			if strings.Contains(agent, part) {
				return word.name
			}
		}
	}
	return "other"
}
