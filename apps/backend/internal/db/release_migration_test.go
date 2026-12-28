package db

import (
	"strings"
	"testing"
)

func TestReleaseMigrationsUseShortLockWaitAndRetry(t *testing.T) {
	files := []string{
		"159_tab_corrections.sql",
		"160_shared_customer_list_preferences.sql",
		"161_inventory_adjustment_undo.sql",
		"162_live_links.sql",
		"163_tab_direct_changes.sql",
		"164_inventory_adjustment_undo_registry.sql",
		"165_bill_replacements.sql",
		"166_living_bill_replacements.sql",
		"167_bill_replacement_refusals.sql",
		"168_private_invitation_entries.sql",
		"173_customer_numbers.sql",
		"174_me2u_payments.sql",
		"175_rial_phone_sync.sql",
	}
	const timeout = "SET LOCAL lock_timeout = '250ms';"
	for _, file := range files {
		t.Run(file, func(t *testing.T) {
			if !shortLockMigration(file) {
				t.Error("migration must retry after a lock timeout")
			}
			body, err := migrationFS.ReadFile("migrations/" + file)
			if err != nil {
				t.Fatal(err)
			}
			sql := strings.TrimSpace(string(body))
			for strings.HasPrefix(sql, "--") {
				_, rest, _ := strings.Cut(sql, "\n")
				sql = strings.TrimSpace(rest)
			}
			if !strings.HasPrefix(sql, timeout) || strings.Count(sql, "lock_timeout") != 1 {
				t.Error("migration must set the short lock timeout before taking locks")
			}
		})
	}
}
