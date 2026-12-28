import assert from "node:assert/strict";
import type { InventoryReportDocument } from "../inventory-report";
import { compileUI } from "./ui-fixture";

const report: InventoryReportDocument = {
  kind: "out",
  title: "Stock <out>",
  subtitle: "Today & yesterday\nPartial totals",
  columns: ["Product", "Date", "Type", "Qty", "Rate", "Amount"],
  rows: [
    ["<img src='x' onerror=\"leak()\">", "2026-10-15", "Sale", "1 kg", "1,350 AFN", "1,350 AFN"],
    ["Rice", "2026-10-14", "Sale", "2.5 بوجی", "4 USD", "10 USD"],
  ],
  totals: ["Total   1,350 AFN", "جمع   10 USD"],
};

function fixture({
  locale = "en",
  go = false,
  unnumbered = false,
  expire = "",
  fail = "",
}: {
  locale?: "en" | "fa" | "ps";
  go?: boolean;
  unnumbered?: boolean;
  expire?: string;
  fail?: string;
} = {}) {
  const stages: string[] = [];
  const files = new Set<string>();
  let options: any;
  const stage = (name: string) => {
    stages.push(name);
    if (fail === name) throw new Error("Native failure");
  };
  class File {
    constructor(public uri: string) {}
    get exists() {
      return files.has(this.uri);
    }
    delete() {
      files.delete(this.uri);
    }
    async write(content: unknown, encoding?: unknown) {
      await Promise.resolve();
      assert.deepEqual(content, unnumbered ? "base64-data" : new Uint8Array([42]));
      if (unnumbered) assert.deepEqual(encoding, { encoding: "base64" });
      files.add(this.uri);
      stage("write");
    }
    async move(target: File) {
      await Promise.resolve();
      assert.ok(this.exists);
      this.delete();
      this.uri = target.uri;
      files.add(this.uri);
      stage("move");
    }
  }
  const { outputInventoryReport } = compileUI("../inventory-output", {
    "expo-crypto": { randomUUID: () => "random" },
    "expo-file-system": { File },
    "react-native": { Platform: { OS: locale === "en" ? "android" : "ios" } },
    "./expo-go": { IS_EXPO_GO: go },
    "./i18n": { getLocale: () => locale },
    "./mobile-copy": { tExtraIn: () => "Kaata" },
    "./export/pdf": {
      vazirmatnCss: async () => {
        stage("font");
        return "@font-face{}";
      },
    },
    "expo-print": {
      printAsync: async (args: any) => {
        options = args;
        stage("print");
        if (fail === "cancel") throw { code: "ERR_PRINT_INCOMPLETE" };
      },
      printToFileAsync: async (args: any) => {
        options = args;
        stage("pdf");
        assert.equal(args.base64, go);
        const uri = "file:///temporary.pdf";
        files.add(uri);
        return { uri, base64: go && fail !== "missing" ? "base64-data" : undefined };
      },
    },
    "./export/pdf-pages": {
      async numberPdfPages(source: File | string) {
        if (go) assert.equal(source, "base64-data");
        else assert.ok(source instanceof File && source.exists);
        stage("number");
        return unnumbered ? null : new Uint8Array([42]);
      },
    },
    "./export/data": {
      exportFileTarget(name: string) {
        assert.equal(name, "kaata-stock-random.pdf");
        return new File("file:///cache/" + name);
      },
      async shareExportFile(uri: string, kind: string, check: () => void) {
        stage("handoff");
        await Promise.resolve();
        check();
        assert.equal(kind, "pdf");
        assert.ok(files.has(uri), "Sharing waits for the completed attachment");
        stage("share");
      },
    },
  }) as typeof import("../inventory-output");
  return {
    stages,
    get options() {
      return options;
    },
    async run(action: "pdf" | "print", doc = report) {
      let shared = false;
      try {
        await outputInventoryReport(doc, action, () => {
          if (expire === "initial" || stages.includes(expire)) throw Error("Stale scope");
        });
        shared = action === "pdf";
      } finally {
        assert.deepEqual(
          [...files],
          shared && locale === "en" ? ["file:///cache/kaata-stock-random.pdf"] : [],
          "Only successful Android handoffs retain the attachment for delayed reads",
        );
      }
    },
  };
}

async function main() {
  const pdf = fixture();
  await pdf.run("pdf");
  assert.deepEqual(pdf.stages, ["font", "pdf", "number", "write", "handoff", "share"]);
  const { html } = pdf.options;
  assert.match(html, /lang="en" dir="ltr"/);
  assert.match(html, /@page\{size:A4;margin:14mm 12mm 16mm/);
  assert.match(html, /@font-face/);
  assert.match(html, /thead\{display:table-header-group/);
  assert.match(
    html,
    /<thead>[\s\S]*Stock &lt;out&gt;[\s\S]*Today &amp; yesterday\nPartial totals[\s\S]*Amount[\s\S]*<\/thead>/,
  );
  assert.doesNotMatch(html, /<img|<script/);
  assert.match(html, /&lt;img src=&#39;x&#39; onerror=&quot;leak\(\)&quot;&gt;/);
  assert.match(html, /جمع   <bdi>10 USD<\/bdi>/);
  assert.match(html, /<bdi>2.5 بوجی<\/bdi>/);
  assert.match(html, /<bdi>1,350 AFN<\/bdi>/);
  // From left to right, a count in several sizes would lose its first number to the end.
  const sizes = fixture({ locale: "fa" });
  await sizes.run("pdf", {
    kind: "value",
    title: "ارزش موجودی",
    subtitle: "",
    columns: ["جنس", "مقدار", "قیمت خرید", "ارزش موجودی"],
    rows: [["تخم مرغ", "2 کارتن + 3 پتنوس", "1,620 AFN / کارتن", "4,239 AFN"]],
    totals: ["مقدار   2 کارتن + 3 پتنوس"],
  });
  assert.equal(sizes.options.html.match(/<bdi>2 کارتن \+ 3 پتنوس<\/bdi>/g).length, 2);
  assert.doesNotMatch(sizes.options.html, /<bdi dir="ltr">/);
  for (const locale of ["fa", "ps"] as const) {
    await fixture({ locale }).run("pdf");
    const native = fixture({ locale });
    await native.run("print", {
      kind: "prices",
      title: "قیمت",
      subtitle: "",
      columns: ["Product", "Code", "Unit", "Price"],
      rows: Array.from({ length: 180 }, (_, i) => ["کالا", String(i), "kg", "28 EUR"]),
      totals: [],
    });
    assert.deepEqual(native.stages, ["font", "print"]);
    assert.ok(native.options.html.includes(`lang="${locale}" dir="rtl"`));
    assert.equal(native.options.margins.bottom, 45);
    assert.equal(native.options.html.match(/>28 EUR</g).length, 180);
    assert.doesNotMatch(native.options.html, /<section|AFN|USD/);
  }
  await fixture({ locale: "fa", fail: "cancel" }).run("print");
  await assert.rejects(fixture({ fail: "print" }).run("print"), /Native failure/);
  await fixture({ unnumbered: true }).run("pdf");
  await fixture({ go: true, unnumbered: true }).run("pdf");
  await assert.rejects(fixture({ go: true, fail: "missing" }).run("pdf"), /unavailable/);
  for (const fail of ["number", "write", "share"]) {
    await assert.rejects(fixture({ fail }).run("pdf"), /Native failure/);
  }
  for (const expire of ["initial", "font", "pdf", "number", "write", "move", "handoff"]) {
    const stale = fixture({ expire, unnumbered: expire === "move" });
    await assert.rejects(stale.run("pdf"), /Stale scope/);
    assert.equal(stale.stages.at(-1), expire === "initial" ? undefined : expire);
  }
  const stale = fixture({ expire: "font" });
  await assert.rejects(stale.run("print"), /Stale scope/);
  assert.deepEqual(stale.stages, ["font"]);
  console.log(
    "PASS inventory report output, localization, scope guards and temporary file cleanup",
  );
}

void main();
