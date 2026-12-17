export const MAX_TALLY_MEDIA_BYTES = 4 * 1024 * 1024;

// Check only the PDF envelope. A provider can report application/pdf for a
// renamed or truncated file. Never parse or execute the document in the app.
export function isTallyPdf(bytes: Uint8Array): boolean {
  const ascii = (start: number, end?: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (!/^%PDF-(1\.[0-7]|2\.0)[\r\n]/.test(ascii(0, 9))) return false;
  const trailer = /startxref\s+(\d{1,10})\s+%%EOF[\s\x00]*$/.exec(ascii(-1024));
  if (!trailer) return false;
  const offset = Number(trailer[1]);
  return (
    offset >= 9 &&
    offset < bytes.length - trailer[0].length &&
    /^(xref\s+\d+\s+\d+\s|\d+\s+\d+\s+obj\s*<<)/.test(ascii(offset, offset + 64))
  );
}
