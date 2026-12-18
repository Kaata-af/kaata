package mediastore

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestMountedConfig(t *testing.T) {
	for _, k := range []string{"ACCOUNT_ID", "BUCKET", "ACCESS_KEY_ID", "SECRET_ACCESS_KEY", "SECRET_ACCESS_KEY_FILE"} {
		t.Setenv("KAATA_MEDIA_R2_"+k, "")
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "media.json")
	if s, err := FromEnvOrFile(path); err != nil || s != nil {
		t.Fatal("empty environment should leave storage unconfigured")
	}
	if s, err := FromEnvOrFile(dir); err != errConfig || s != nil {
		t.Fatal("directory accepted as secret")
	}
	valid := fmt.Sprintf(`{"account_id":"%s","bucket":"test-media","access_key_id":"%s","secret_access_key":"%s"}`, testAccount, testKeyID, testSecret)
	for _, raw := range []string{"", "{}", valid + "{}", valid + strings.Repeat(" ", 4096), strings.Replace(valid, "test-media", "bad/bucket", 1), valid[:len(valid)-1] + `,"extra":"value"}`} {
		if err := os.WriteFile(path, []byte(raw), 0600); err != nil {
			t.Fatal(err)
		}
		if s, err := FromEnvOrFile(path); err != errConfig || s != nil {
			t.Fatal("invalid secret must fail with a redacted error")
		}
	}
	if err := os.WriteFile(path, []byte(valid), 0600); err != nil {
		t.Fatal(err)
	}
	if s, err := FromEnvOrFile(path); err != nil || s == nil {
		t.Fatal("valid secret rejected")
	}
	configure(t)
	if s, err := FromEnvOrFile(path); err != errConfig || s != nil {
		t.Fatal("two credential sources accepted")
	}
	if s, err := FromEnvOrFile(filepath.Join(dir, "absent")); err != nil || s == nil {
		t.Fatal("environment configuration was lost")
	}
}
