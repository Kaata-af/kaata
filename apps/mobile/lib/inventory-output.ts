import { randomUUID } from "expo-crypto";
import { File } from "expo-file-system";
import { printAsync, printToFileAsync } from "expo-print";
import { Platform } from "react-native";
import { IS_EXPO_GO } from "./expo-go";
import { exportFileTarget, shareExportFile } from "./export/data";
import { vazirmatnCss } from "./export/pdf";
import { numberPdfPages } from "./export/pdf-pages";
import { getLocale, type LocaleCode } from "./i18n";
import type { InventoryReportDocument } from "./inventory-report";
import { tExtraIn } from "./mobile-copy";

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}

// Reports already contain the selected scope, dates, units and formatted
// currencies. Don't re-read the active book or reformat the amounts here.
function reportHtml(report: InventoryReportDocument, locale: LocaleCode, fontCss: string): string {
  const { kind, title, subtitle, columns, rows, totals } = report;
  const movement = kind === "in" || kind === "out";
  const widths = movement
    ? [23, 16, 14, 14, 16, 17]
    : kind === "prices"
      ? [36, 22, 16, 26]
      : [34, 20, 22, 24];
  const numeric = (i: number) => i >= columns.length - (kind === "prices" ? 1 : 3);
  const headings = columns
    .map(
      (label, i) =>
        `<th scope="col" class="${numeric(i) ? "amount" : ""}">${escapeHtml(label)}</th>`,
    )
    .join("");
  // Every cell reads in the direction of its own first letter: an amount with its code from
  // left to right, «2 کارتن + 3 پتنوس» from right to left. The other way round, the 2 would
  // stand behind the last word.
  const body = rows
    .map(
      (row) =>
        `<tr>${row
          .map(
            (value, i) =>
              `<td class="${numeric(i) ? "amount" : ""}"><bdi>${escapeHtml(value)}</bdi></td>`,
          )
          .join("")}</tr>`,
    )
    .join("");
  // Keep an amount and its ISO code together after a Dari or Pashto label.
  const summary = totals
    .map((line) => {
      const [label, amount] = line.split("   ");
      return amount === undefined
        ? `<div>${escapeHtml(line)}</div>`
        : `<div>${escapeHtml(label)}   <bdi>${escapeHtml(amount)}</bdi></div>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="${locale}" dir="${locale === "en" ? "ltr" : "rtl"}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
${fontCss}
@page{size:A4;margin:${Platform.OS === "ios" ? "0" : "14mm 12mm 16mm"}}
*{box-sizing:border-box;margin:0;padding:0}
body{color:#171717;font:${movement ? "11.5px" : "12.5px"}/1.5 Vazirmatn,-apple-system,sans-serif}
table{border-collapse:collapse;table-layout:fixed;width:100%}
thead{display:table-header-group}
thead,tr,.totals{break-inside:avoid;page-break-inside:avoid}
th,td{padding:7px 5px;text-align:start;vertical-align:top;overflow-wrap:anywhere;white-space:pre-line;border-bottom:1px solid #bbb}
th{font-weight:700;border-color:#333;background:#f3f3f3}
.heading{background:white;padding:0 0 12px}
h1{font-size:20px;margin-bottom:3px}
p{font-weight:400;color:#505050}
td:first-child,.totals{font-weight:700}
.amount,.totals{text-align:end;font-variant-numeric:tabular-nums}
.totals{border-top:1px solid #333;padding:10px 5px;font-size:14px;white-space:pre-wrap;overflow-wrap:anywhere}
footer{padding-top:14px;color:#626262;font-size:11px}
</style>
</head>
<body>
<table>
<colgroup>${widths.map((w) => `<col style="width:${w}%">`).join("")}</colgroup>
<thead>
<tr><th class="heading" colspan="${columns.length}"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(subtitle)}</p></th></tr>
<tr>${headings}</tr>
</thead>
<tbody>${body}</tbody>
</table>
${summary ? `<section class="totals">${summary}</section>` : ""}
<footer>${escapeHtml(tExtraIn(locale, "pdf.poweredBy"))}</footer>
</body>
</html>`;
}

function discard(uri: string) {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Expo Go may put Print's temporary file outside the experience's sandbox.
  }
}

export async function outputInventoryReport(
  report: InventoryReportDocument,
  action: "pdf" | "print",
  assertCurrent: () => void,
): Promise<void> {
  assertCurrent();
  const locale = getLocale();
  const fontCss = await vazirmatnCss();
  assertCurrent();
  const options = {
    html: reportHtml(report, locale, fontCss),
    width: 595.28,
    height: 841.89,
    ...(Platform.OS === "ios" ? { margins: { top: 40, right: 34, bottom: 45, left: 34 } } : {}),
  };
  if (action === "print") {
    // Android can return as soon as the print dialog opens. Let the OS render
    // the HTML directly so it never depends on our temporary attachment.
    try {
      await printAsync(options);
    } catch (error) {
      // iOS rejects with this code when the user closes the print window.
      if ((error as { code?: string })?.code !== "ERR_PRINT_INCOMPLETE") throw error;
    }
    return;
  }

  const printed = await printToFileAsync({ ...options, base64: IS_EXPO_GO });
  let attachment: File | undefined;
  let shared = false;
  try {
    assertCurrent();
    const source = IS_EXPO_GO ? printed.base64 : new File(printed.uri);
    if (!source) throw new Error("Inventory PDF unavailable");
    const numbered = await numberPdfPages(source);
    assertCurrent();
    // A fresh path prevents a prior share grant exposing a different report.
    attachment = exportFileTarget(`kaata-stock-${randomUUID()}.pdf`);
    if (numbered) await attachment.write(numbered);
    else if (typeof source === "string") await attachment.write(source, { encoding: "base64" });
    else await source.move(attachment);
    assertCurrent();
    await shareExportFile(attachment.uri, "pdf", assertCurrent);
    shared = true;
  } finally {
    discard(printed.uri);
    // Android's chooser can return before the receiving app reads its URI.
    // Keep successful handoffs in the same app cache as other shared exports.
    if (attachment && (!shared || Platform.OS !== "android")) discard(attachment.uri);
  }
}
