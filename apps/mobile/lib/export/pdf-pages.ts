import type { File } from "expo-file-system";

/** Count the actual pages across all currencies. WebView counters aren't
 * reliable on every phone, and Android's print result can be an estimate. */
export async function numberPdfPages(source: File | string): Promise<Uint8Array | null> {
  try {
    // Only load the PDF editor when exporting. Expo Go supplies base64 because
    // its print URI is outside the app's accessible directory.
    const { PDFDocument, StandardFonts, grayscale } = await import("pdf-lib");
    const bytes = typeof source === "string" ? source : await source.bytes();
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
    const pages = pdf.getPages();
    if (!pages.length) return null;
    const font = pdf.embedStandardFont(StandardFonts.Helvetica);
    const size = 9;
    const color = grayscale(0.38);
    pages.forEach((page, index) => {
      // Use the same Latin digits as ledger row numbers, also in RTL bills.
      const label = `${index + 1} / ${pages.length}`;
      const { x, y, width } = page.getCropBox();
      page.drawText(label, {
        font,
        size,
        color,
        x: x + (width - font.widthOfTextAtSize(label, size)) / 2,
        y: y + 19, // centered in the 45 pt (16 mm) bottom margin
      });
    });
    return await pdf.save();
  } catch {
    // Preserve the original print if a device produces an unsupported PDF.
    // File writes happen outside this guard so a partial write is never shared.
    return null;
  }
}
