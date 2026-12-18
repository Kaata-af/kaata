package sponsors

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"strconv"
	"time"
)

var (
	errVideoUnavailable = errors.New("video processing is temporarily unavailable")
	errInvalidVideo     = errors.New("choose a playable MP4 with H.264 video and AAC audio")
)

// Use server-generated local paths only. Force the MOV/MP4 demuxer, prohibit
// network protocols and disable opening external media references.
func videoInput(path string) []string {
	return []string{
		"-v", "error", "-max_alloc", "134217728",
		"-protocol_whitelist", "file", "-f", "mov",
		"-enable_drefs", "0", "-use_absolute_path", "0", "-i", path,
	}
}

func prepareSponsorVideo(ctx context.Context, input, output string) error {
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()

	// Copy just the first real video and optional audio. Drop metadata, cover
	// art, chapters and ancillary streams. Move the MP4 index up front so
	// playback can begin before the whole file has downloaded.
	args := append(videoInput(input),
		"-nostdin", "-y", "-xerror", "-map", "0:V:0", "-map", "0:a:0?",
		"-map_metadata", "-1", "-map_metadata:s", "-1", "-map_chapters", "-1",
		"-c", "copy", "-fflags", "+bitexact", "-movflags", "+faststart",
		"-fs", strconv.Itoa(maxVideoBytes+1), "-f", "mp4", output)
	if err := exec.CommandContext(ctx, "ffmpeg", args...).Run(); err != nil {
		var exit *exec.ExitError
		if ctx.Err() != nil || !errors.As(err, &exit) {
			return errVideoUnavailable
		}
		return errInvalidVideo
	}
	info, err := os.Stat(output)
	if err != nil || info.Size() == 0 {
		return errInvalidVideo
	}
	if info.Size() > maxVideoBytes {
		return errors.New("prepared video exceeds 80 MB, try a smaller file")
	}

	// Check the actual remuxed clip, not an extension, MIME or upload header.
	args = append(videoInput(output), "-of", "json", "-show_entries",
		"format=duration:stream=codec_name,codec_type,width,height,pix_fmt")
	data, err := exec.CommandContext(ctx, "ffprobe", args...).Output()
	if err != nil {
		return errVideoUnavailable
	}
	var probe struct {
		Format struct {
			Duration float64 `json:"duration,string"`
		}
		Streams []struct {
			Name          string `json:"codec_name"`
			Type          string `json:"codec_type"`
			Format        string `json:"pix_fmt"`
			Width, Height int
		}
	}
	if json.Unmarshal(data, &probe) != nil || probe.Format.Duration <= 0 || len(probe.Streams) == 0 {
		return errInvalidVideo
	}
	if probe.Format.Duration > 180 {
		return errors.New("choose a video up to 3 minutes long")
	}
	video := probe.Streams[0]
	if video.Type != "video" || video.Name != "h264" || video.Width <= 0 || video.Height <= 0 ||
		(video.Format != "yuv420p" && video.Format != "yuvj420p") {
		return errInvalidVideo
	}
	if len(probe.Streams) > 1 && (probe.Streams[1].Type != "audio" || probe.Streams[1].Name != "aac") {
		return errInvalidVideo
	}
	return nil
}
