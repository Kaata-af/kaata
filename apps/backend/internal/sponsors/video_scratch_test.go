package sponsors

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"testing"
)

func TestSponsorVideoScratch(t *testing.T) {
	if runtime.GOOS != "linux" {
		if _, _, _, err := sponsorVideoScratch(true); !errors.Is(err, errVideoUnavailable) {
			t.Fatalf("required memory storage must fail closed: %v", err)
		}
	} else {
		t.Setenv("TMPDIR", "/nonexistent/kaata-no-tmp")
	}
	input, output, cleanup, err := sponsorVideoScratch(runtime.GOOS == "linux")
	if err != nil {
		t.Fatal(err)
	}
	defer cleanup()
	if input == output {
		t.Fatal("input and output must be distinct")
	}
	for _, path := range []string{input, output} {
		if runtime.GOOS == "linux" {
			target, err := os.Readlink(path)
			if err != nil || !strings.HasPrefix(target, "/memfd:") {
				t.Fatalf("expected anonymous memory-backed file: %q %v", target, err)
			}
		}
		file, err := os.Create(path)
		if err != nil {
			t.Fatal(err)
		}
		// Reach the upload limit without allocating two full clips for this test.
		_, writeErr := file.WriteAt([]byte{42}, maxVideoBytes-1)
		if err := file.Close(); writeErr != nil || err != nil {
			t.Fatalf("scratch write: %v, close: %v", writeErr, err)
		}
		info, err := os.Stat(path)
		if err != nil || info.Size() != maxVideoBytes {
			t.Fatalf("scratch size: %v %v", info, err)
		}
	}
	// Model separate remux and probe processes reopening these paths.
	if err := os.WriteFile(input, []byte("clip"), 0600); err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS == "linux" {
		// Open the existing descriptor for writing. BusyBox cp tries to
		// create a new destination when it sees a /proc symlink.
		if data, err := exec.CommandContext(t.Context(), "dd", "if="+input, "of="+output).CombinedOutput(); err != nil {
			t.Fatalf("child write: %s %v", data, err)
		}
		if data, err := exec.CommandContext(t.Context(), "cat", output).Output(); err != nil || string(data) != "clip" {
			t.Fatalf("child read: %q %v", data, err)
		}
	}
	if data, err := os.ReadFile(input); err != nil || string(data) != "clip" {
		t.Fatalf("parent read: %q %v", data, err)
	}
	cleanup()
	for _, path := range []string{input, output} {
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Fatalf("scratch path survived cleanup: %v", err)
		}
	}
}

func TestSponsorVideoScratchRemux(t *testing.T) {
	for _, tool := range []string{"ffmpeg", "ffprobe"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skipf("%s is required for the MP4 remux test", tool)
		}
	}
	input, output, cleanup, err := sponsorVideoScratch(runtime.GOOS == "linux")
	if err != nil {
		t.Fatal(err)
	}
	defer cleanup()
	cmd := exec.CommandContext(t.Context(), "ffmpeg", "-v", "error", "-nostdin", "-y",
		"-f", "lavfi", "-i", "testsrc2=size=128x96:rate=2", "-t", "1",
		"-c:v", "libx264", "-f", "mp4", input)
	if data, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("generate test clip: %s %v", data, err)
	}
	if err := prepareSponsorVideo(t.Context(), input, output); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(output)
	if err != nil || !bytes.Contains(data, []byte("avc1")) || bytes.Index(data, []byte("moov")) < 0 ||
		bytes.Index(data, []byte("moov")) >= bytes.Index(data, []byte("mdat")) {
		t.Fatalf("expected readable fast-start H.264 video: %v", err)
	}
}
