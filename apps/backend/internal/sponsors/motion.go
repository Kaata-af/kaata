package sponsors

import (
	"bytes"
	"encoding/binary"
	"errors"
	"image"
	"image/color"
	"image/draw"
	"image/gif"
)

const (
	maxGIFBytes  = 2 << 20
	maxGIFFrames = 120
	maxGIFPixels = 12_000_000
)

var errInvalidGIF = errors.New("upload a valid GIF image")

// DecodeAll allocates a frame for every descriptor. Walk GIF blocks first
// without decompressing pixels. Even a tiny partial frame costs the player a
// full canvas, so the limit counts logical dimensions for every frame.
func checkGIF(raw []byte, width, height int) error {
	if width <= 0 || height <= 0 || width > 1024 || height > 512 || width < 2*height {
		return errors.New("GIFs must be at least twice as wide as they are tall and no larger than 1024 × 512 pixels")
	}
	paletteSize := func(flags byte) int {
		if flags&0x80 == 0 {
			return 0
		}
		return 3 << ((flags & 7) + 1)
	}
	if len(raw) < 13 {
		return errInvalidGIF
	}
	frames := 0
	for pos := 13 + paletteSize(raw[10]); pos < len(raw); {
		switch raw[pos] {
		case 0x3b: // Trailer. Any trailing bytes are discarded by re-encoding.
			if frames == 0 {
				return errInvalidGIF
			}
			return nil
		case 0x21: // Extension label followed by size-prefixed data blocks.
			if len(raw)-pos < 3 {
				return errInvalidGIF
			}
			label, size := raw[pos+1], raw[pos+2]
			// The decoder reads a fixed text header, and application headers
			// must be nonempty so a zero size cannot hide another block.
			if (label == 0x01 && size != 12) || (label == 0xff && size == 0) {
				return errInvalidGIF
			}
			pos += 2
		case 0x2c: // Descriptor, optional local palette, LZW minimum code size.
			if len(raw)-pos < 10 {
				return errInvalidGIF
			}
			frames++
			if frames > maxGIFFrames || frames*width*height > maxGIFPixels {
				return errors.New("GIFs can have up to 120 frames and 12 million total pixels across all frames")
			}
			u16 := func(off int) int { return int(binary.LittleEndian.Uint16(raw[pos+off:])) }
			x, y, w, h := u16(1), u16(3), u16(5), u16(7)
			if w == 0 || h == 0 || x+w > width || y+h > height {
				return errInvalidGIF
			}
			pos += 11 + paletteSize(raw[pos+9])
		default:
			return errInvalidGIF
		}
		// Image data and extensions both end with a zero-length sub-block.
		for pos < len(raw) {
			n := int(raw[pos])
			pos += 1 + n
			if n == 0 {
				break
			}
		}
	}
	return errInvalidGIF
}

// A GIF may start with a partial frame at an offset. The poster must still
// have the same canvas as the animation, including any transparent area.
func gifPoster(g *gif.GIF) image.Image {
	first := g.Image[0]
	canvas := image.Rect(0, 0, g.Config.Width, g.Config.Height)
	if first.Bounds() == canvas {
		return first
	}
	poster := image.NewNRGBA(canvas)
	palette, _ := g.Config.ColorModel.(color.Palette)
	if int(g.BackgroundIndex) < len(palette) {
		background := palette[g.BackgroundIndex]
		for _, c := range first.Palette {
			if _, _, _, a := c.RGBA(); a == 0 {
				background = color.Transparent
				break
			}
		}
		draw.Draw(poster, canvas, image.NewUniform(background), image.Point{}, draw.Src)
	}
	draw.Draw(poster, first.Bounds(), first, first.Bounds().Min, draw.Src)
	return poster
}

func normalizeGIF(raw []byte, config image.Config) (normalizedArtwork, error) {
	if err := checkGIF(raw, config.Width, config.Height); err != nil {
		return normalizedArtwork{}, err
	}
	g, err := gif.DecodeAll(bytes.NewReader(raw))
	if err != nil {
		return normalizedArtwork{}, errInvalidGIF
	}
	poster, err := encodeStill(gifPoster(g), "png")
	if err != nil || len(g.Image) == 1 {
		return poster, err
	}
	g.LoopCount = 0
	for i, delay := range g.Delay {
		g.Delay[i] = max(delay, 5) // Hundredths of a second, at most 20 fps.
	}
	output := artworkBuffer{limit: maxGIFBytes}
	if err := gif.EncodeAll(&output, g); err != nil {
		return normalizedArtwork{}, errors.New("GIF could not be saved within 2 MiB")
	}
	return normalizedArtwork{
		data: output.buf.Bytes(), contentType: "image/gif", aspectRatio: poster.aspectRatio, posterPNG: poster.data,
	}, nil
}
