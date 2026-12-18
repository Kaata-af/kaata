//go:build !linux

package sponsors

import (
	"os"
	"path/filepath"
)

// Only development builds may use a local temporary directory outside Linux.
func sponsorVideoScratch(required bool) (input string, output string, cleanup func(), err error) {
	if required {
		return "", "", nil, errVideoUnavailable
	}
	dir, err := os.MkdirTemp("", "sponsor-video-*")
	if err != nil {
		return "", "", nil, err
	}
	return filepath.Join(dir, "upload.mp4"), filepath.Join(dir, "clip.mp4"), func() {
		os.RemoveAll(dir)
	}, nil
}
