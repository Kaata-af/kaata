package sync

import (
	"bytes"
	"encoding/binary"
	"image/jpeg"
	"math/bits"
	"mime"
	"regexp"
	"strconv"
)

// Check the declared file type and size against the bytes before storage.
// No arbitrary filename, browser-provided URL, or path is persisted.
func validateTallyMedia(header string, data []byte) string {
	contentType, _, err := mime.ParseMediaType(header)
	if err != nil || len(data) == 0 || len(data) > maxTallyFile {
		return ""
	}
	switch contentType {
	case "image/jpeg":
		config, err := jpeg.DecodeConfig(bytes.NewReader(data))
		if err != nil || config.Width <= 0 || config.Height <= 0 || config.Width > 4096 || config.Height > 4096 || config.Width*config.Height > 6*1024*1024 {
			return ""
		}
		if _, err = jpeg.Decode(bytes.NewReader(data)); err != nil {
			return ""
		}
	case "audio/mp4":
		if !aacFile(data) {
			return ""
		}
	case "audio/webm":
		if !opusFile(data) {
			return ""
		}
	case "application/pdf":
		if !pdfFile(data) {
			return ""
		}
	default:
		return ""
	}
	return contentType
}

var (
	pdfHeader = regexp.MustCompile(`^%PDF-(1\.[0-7]|2\.0)[\r\n]`)
	pdfEnd    = regexp.MustCompile(`^startxref\s+([0-9]{1,10})\s+%%EOF[\s\x00]*$`)
	pdfTable  = regexp.MustCompile(`^xref\s+[0-9]+\s+[0-9]+\s`)
	pdfStream = regexp.MustCompile(`^[0-9]+\s+[0-9]+\s+obj\s*<<`)
)

// Check the PDF envelope and the final cross-reference offset. Older PDFs
// use a table and trailer, newer ones can use a cross-reference stream.
// Do not expand streams or render untrusted documents on the server.
func pdfFile(data []byte) bool {
	if !pdfHeader.Match(data) {
		return false
	}
	end := bytes.LastIndex(data, []byte("startxref"))
	if end < 0 {
		return false
	}
	match := pdfEnd.FindSubmatch(data[end:])
	if match == nil {
		return false
	}
	offset, err := strconv.Atoi(string(match[1]))
	if err != nil || offset < 9 || offset >= end {
		return false
	}
	xref := data[offset:end]
	if pdfTable.Match(xref) {
		return bytes.Contains(xref, []byte("trailer"))
	}
	dict, _, stream := bytes.Cut(xref, []byte("stream"))
	return stream && pdfStream.Match(dict) && bytes.Contains(dict, []byte("/XRef"))
}

// ISO BMFF boxes have a 32-bit size, an extended 64-bit size, or extend
// through the end of their parent. Stop at the first invalid boundary.
func mp4Boxes(data []byte, visit func(string, []byte) bool) bool {
	for len(data) > 0 {
		if len(data) < 8 {
			return false
		}
		size, header := uint64(binary.BigEndian.Uint32(data)), 8
		if size == 1 {
			if len(data) < 16 {
				return false
			}
			size, header = binary.BigEndian.Uint64(data[8:]), 16
		} else if size == 0 {
			size = uint64(len(data))
		}
		if size < uint64(header) || size > uint64(len(data)) || !visit(string(data[4:8]), data[header:size]) {
			return false
		}
		data = data[size:]
	}
	return true
}

// Follow a fixed path without allocating a copy of the file. A missing
// or duplicate field anywhere in the path is not a single audio track.
func mediaPart[K comparable](data []byte, walk func([]byte, func(K, []byte) bool) bool, path ...K) []byte {
	for _, tag := range path {
		var found []byte
		ok := walk(data, func(id K, value []byte) bool {
			if id == tag {
				if found != nil {
					return false
				}
				found = value
			}
			return true
		})
		if !ok || found == nil {
			return nil
		}
		data = found
	}
	return data
}

// Both conventional M4A and fragmented browser MP4 use these fields.
func aacFile(data []byte) bool {
	if len(data) < 16 || string(data[4:8]) != "ftyp" || len(mediaPart(data, mp4Boxes, "ftyp")) < 8 {
		return false
	}
	media := mediaPart(data, mp4Boxes, "moov", "trak", "mdia")
	handler := mediaPart(media, mp4Boxes, "hdlr")
	desc := mediaPart(media, mp4Boxes, "minf", "stbl", "stsd")
	if len(handler) < 12 || string(handler[8:12]) != "soun" || len(desc) < 44 ||
		binary.BigEndian.Uint32(desc[4:8]) != 1 || string(desc[12:16]) != "mp4a" {
		return false
	}
	payload := false
	ok := mp4Boxes(data, func(tag string, box []byte) bool {
		if tag == "mdat" && len(box) > 0 {
			payload = true
		}
		return true
	})
	return ok && payload
}

// WebM uses EBML IDs followed by variable-length sizes. MediaRecorder
// writes unknown-sized Segment and Cluster containers while streaming.
func ebmlElements(data []byte, visit func(uint32, []byte) bool) bool {
	for len(data) > 0 {
		n := bits.LeadingZeros8(data[0]) + 1
		if n > 4 || n >= len(data) {
			return false
		}
		var id uint32
		for _, v := range data[:n] {
			id = id<<8 | uint32(v)
		}
		data = data[n:]
		n = bits.LeadingZeros8(data[0]) + 1
		if n > 8 || n > len(data) {
			return false
		}
		size := uint64(data[0] & (0xff >> n))
		for _, v := range data[1:n] {
			size = size<<8 | uint64(v)
		}
		data = data[n:]
		if size == (1<<(7*n))-1 && (id == 0x18538067 || id == 0x1f43b675) {
			size = uint64(len(data))
		}
		if size > uint64(len(data)) || !visit(id, data[:size]) {
			return false
		}
		data = data[size:]
	}
	return true
}

func opusFile(data []byte) bool {
	if len(data) < 5 || binary.BigEndian.Uint32(data) != 0x1a45dfa3 {
		return false
	}
	header := mediaPart(data, ebmlElements, 0x1a45dfa3, 0x4282)
	segment := mediaPart(data, ebmlElements, 0x18538067)
	track := mediaPart(segment, ebmlElements, 0x1654ae6b, 0xae)
	kind := mediaPart(track, ebmlElements, 0x83)
	codec := mediaPart(track, ebmlElements, 0x86)
	if string(header) != "webm" || !bytes.Equal(bytes.TrimLeft(kind, "\x00"), []byte{2}) || string(codec) != "A_OPUS" {
		return false
	}
	frames := false
	ok := ebmlElements(segment, func(id uint32, child []byte) bool {
		if id != 0x1f43b675 || frames {
			return true
		}
		return ebmlElements(child, func(id uint32, block []byte) bool {
			// SimpleBlock or BlockGroup
			if (id == 0xa3 || id == 0xa0) && len(block) > 4 {
				frames = true
			}
			return true
		})
	})
	return ok && frames
}
