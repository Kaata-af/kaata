package metal

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

func phone(t *testing.T, name string) string {
	t.Helper()
	source, err := os.ReadFile("../../../mobile/lib/" + name)
	if os.IsNotExist(err) {
		t.Skip("the phone app is not part of this checkout")
	}
	if err != nil {
		t.Fatal(err)
	}
	return string(source)
}

// One bill is read on the phone, on the website and on the server's page, so
// all of them call a metal the same. The website takes the phone's list.
func TestUnitsAreTheApps(t *testing.T) {
	entries := regexp.MustCompile(`"code": "([A-Z]{3})"(?:[^{}]|\{[^{}]*\})*?"unit": \{\s*"en": "([^"]+)",\s*"fa": "([^"]+)",\s*"ps": "([^"]+)"`).
		FindAllStringSubmatch(phone(t, "currency-catalog.ts"), -1)
	if len(entries) != len(units) {
		t.Fatalf("%d metals in the app, %d here", len(entries), len(units))
	}
	for _, entry := range entries {
		for i, lang := range []string{"en", "fa", "ps"} {
			// The app's file spells the invisible mark out, as this one does.
			if got := Unit(entry[1], lang); got != strings.ReplaceAll(entry[2+i], `\u200f`, "\u200f") {
				t.Errorf("%s in %s is %q here and %q in the app", entry[1], lang, got, entry[2+i])
			}
		}
	}
	if Unit("AFN", "fa") != "AFN" || Mark("AFN", 32) != "" {
		t.Fatal("money keeps its code and its sign")
	}
}

func TestMarksAreTheApps(t *testing.T) {
	source := phone(t, "metal-weight.ts")
	for name, m := range map[string]mark{"gold": gold, "silver": silver} {
		drawing := regexp.MustCompile(name + `: \{\s*tile: "([^"]+)",\s*word: "([^"]+)"`).FindStringSubmatch(source)
		colors := regexp.MustCompile(name + `: \{ fill: "([^"]+)", line: "([^"]+)", ink: "([^"]+)" \}`).FindStringSubmatch(source)
		if drawing == nil || colors == nil {
			t.Fatalf("the app's %s stamp was not found", name)
		}
		if (mark{drawing[1], drawing[2], colors[1], colors[2], colors[3]}) != m {
			t.Errorf("the %s stamp differs from the app's", name)
		}
	}
	if !strings.Contains(source, "METAL_MARK_LINE = 1.5;") {
		t.Error("the app draws the edge in another width")
	}
}
