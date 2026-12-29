package tabs

import (
	"strings"
	"testing"
)

func TestProposalRequestWording(t *testing.T) {
	const old = "\u2066−50.12 AFN\u2069"
	const next = "\u2066+75.43 AFN\u2069"
	for _, tc := range []struct{ locale, correction, removal, update, terms string }{
		{"en", "asks to correct this tally", "asks to delete this tally", "Update Kaata", next + " instead of " + old},
		{"fa", "می‌خواهد این ثبت اصلاح شود", "می‌خواهد این ثبت حذف شود", "کاتا را تازه کنید", next + " به‌جای " + old},
		{"ps", "غواړي دا ثبت سم شي", "غواړي دا ثبت ړنګ شي", "کاټه تازه کړئ", "د " + old + " پر ځای " + next},
	} {
		direct := detailedPushBody("entry_created", tc.locale, "Ahmad", 7543, "b_to_a", "AFN", "b", true,
			noticeChange{minor: 5012, direction: "a_to_b"})
		if !strings.Contains(direct, tc.terms) || strings.Contains(direct, "→") {
			t.Fatal(tc.locale, direct)
		}
		for kind, words := range map[string]string{
			"entry_correction_requested": tc.correction, "entry_removal_requested": tc.removal,
		} {
			for _, preview := range []string{"full", "name", "private"} {
				body := notificationBodyWithPreferences(NotificationPreferences{Previews: preview}, kind, tc.locale,
					"Ahmad", 5012, "a_to_b", "AFN", "b", true, noticeChange{minor: 7543, direction: "b_to_a"})
				fix := kind == "entry_correction_requested"
				if !strings.Contains(body, words) || strings.Contains(body, "Ahmad") != (preview != "private") ||
					strings.Contains(body, "−50.12 AFN") != (preview == "full") ||
					strings.Contains(body, "+75.43 AFN") != (preview == "full" && fix) ||
					strings.Contains(body, ": "+tc.terms) != (preview == "full" && fix) ||
					strings.Contains(body, "("+old+")") != (preview == "full" && !fix) ||
					strings.Contains(body, "→") || strings.Contains(body, tc.update) != fix {
					t.Fatal(tc.locale, kind, preview, body)
				}
			}
		}
	}
}
