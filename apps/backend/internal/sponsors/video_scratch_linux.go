//go:build linux

package sponsors

import (
	"fmt"
	"os"

	"golang.org/x/sys/unix"
)

// Keep both anonymous files open until FFmpeg, FFprobe and the database writer
// have finished. The helper processes reopen our paths with their own offsets.
// CLOEXEC prevents unrelated children inheriting descriptors. No disk fallback.
func sponsorVideoScratch(required bool) (input string, output string, cleanup func(), err error) {
	in, err := sponsorVideoMemfd()
	if err != nil {
		return "", "", nil, err
	}
	out, err := sponsorVideoMemfd()
	if err != nil {
		in.Close()
		return "", "", nil, err
	}
	return in.Name(), out.Name(), func() {
		in.Close()
		out.Close()
	}, nil
}

func sponsorVideoMemfd() (*os.File, error) {
	fd, err := unix.MemfdCreate("kaata-sponsor-video", unix.MFD_CLOEXEC|unix.MFD_NOEXEC_SEAL)
	if err == unix.EINVAL { // Linux before 6.3 lacks MFD_NOEXEC_SEAL.
		fd, err = unix.MemfdCreate("kaata-sponsor-video", unix.MFD_CLOEXEC)
	}
	if err != nil {
		return nil, err
	}
	file := os.NewFile(uintptr(fd), fmt.Sprintf("/proc/%d/fd/%d", os.Getpid(), fd))
	if err := file.Chmod(0600); err != nil {
		file.Close()
		return nil, err
	}
	return file, nil
}
