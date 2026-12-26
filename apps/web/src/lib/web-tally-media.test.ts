import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { clearWebSession, getWebSession } from "./web-auth";
import { inventoryChange } from "./web-inventory";
import type { WebLedger } from "./web-ledger";
import { saveInventoryWithPhoto } from "./web-product-photo";
import {
  deleteTallyMedia,
  fetchTallyMedia,
  MAX_MEDIA_BYTES,
  mediaBatches,
  mediaIndex,
  preparePdf,
  readTallyMedia,
  uploadTallyMedia,
  voiceFormat,
  type MediaItem,
} from "./web-tally-media";

const originalFetch = globalThis.fetch;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const storage = new Map<string, string>();
const browser = Object.assign(new EventTarget(), {
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  },
  sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
});
Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
const vaultID = crypto.randomUUID();
const entryID = crypto.randomUUID();
const item: MediaItem = {
  id: crypto.randomUUID(),
  entry_id: entryID,
  scope: "shared",
  kind: "voice",
  content_type: "audio/mp4",
  byte_size: 4,
  can_delete: true,
};
const draft = {
  id: item.id,
  kind: item.kind,
  file: new Blob(["abcd"], { type: item.content_type }),
};
function login() {
  const claims = {
    account_id: crypto.randomUUID(),
    install_id: crypto.randomUUID(),
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
  storage.set(
    "kaata_web_session_v2",
    JSON.stringify({
      ...claims,
      default_vault_id: vaultID,
      user: { has_password: false },
      session_jwt: `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`,
    }),
  );
}
function context() {
  return {
    vaultID,
    scope: item.scope,
    session: getWebSession(),
    signal: new AbortController().signal,
  };
}
beforeEach(() => {
  clearWebSession();
  storage.clear();
  login();
});
after(() => {
  globalThis.fetch = originalFetch;
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

test("metadata batches only request the presented tallies and reject unrelated rows", async () => {
  const ids = Array.from({ length: 203 }, () => crypto.randomUUID());
  assert.deepEqual(
    mediaBatches([...ids, ids[0], "../"]).map((batch) => batch.length),
    [100, 100, 3],
  );
  const result = {
    attachments: [item, { ...item, scope: "private" as const }, { ...item, entry_id: ids[1] }],
    writable_private_ids: [entryID],
    writable_shared_ids: [],
  };
  const index = mediaIndex("shared", [entryID], result);
  assert.equal(index.size, 1);
  assert.deepEqual(index.get(entryID), { items: [item], writable: false, supportsPdf: false });
  const ctx = context();
  globalThis.fetch = (async (url, init) => {
    assert.ok(
      String(url).endsWith(`/v1/vaults/${vaultID}/tally-attachments/query?include_pdf=true`),
    );
    assert.equal(init?.method, "POST");
    assert.deepEqual(JSON.parse(String(init?.body)), { shared_ids: [entryID], private_ids: [] });
    return Response.json(result);
  }) as typeof fetch;
  assert.deepEqual(await fetchTallyMedia(ctx, [entryID]), index);
});

const productPhoto = {
  ...item,
  scope: "product",
  kind: "image",
  content_type: "image/jpeg",
} as const;

test("private product images have scoped metadata, batches of 100 and no bill or PDF access", async () => {
  const ctx = { ...context(), scope: "product" as const };
  const ids = [entryID, ...Array.from({ length: 102 }, () => crypto.randomUUID())];
  const batches: number[] = [];
  const path = `/v1/vaults/${vaultID}/tally-attachments/`;
  const voice = { ...item, scope: "product" as const };
  globalThis.fetch = (async (url, init) => {
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("Authorization"), "Bearer " + ctx.session!.session_jwt);
    assert.equal(init?.cache, "no-store");
    if (init?.method === "POST") {
      assert.ok(String(url).endsWith(path + "query"));
      const body = JSON.parse(String(init.body));
      assert.deepEqual(body, { product_ids: body.product_ids, shared_ids: [], private_ids: [] });
      batches.push(body.product_ids.length);
      return Response.json({
        attachments: [
          productPhoto,
          item,
          voice,
          { ...productPhoto, entry_id: crypto.randomUUID() },
        ],
        writable_product_ids: [entryID],
        writable_private_ids: ids,
        supports_pdf: true,
      });
    }
    assert.ok(String(url).endsWith(path + `product/${entryID}/${productPhoto.id}`));
    return new Response(new Blob(["JPEG"], { type: "image/jpeg" }));
  }) as typeof fetch;
  const rows = await fetchTallyMedia(ctx, ids);
  assert.deepEqual(batches, [100, 3]);
  assert.equal(rows.size, ids.length);
  assert.deepEqual(rows.get(entryID), {
    items: [productPhoto],
    writable: true,
    supportsPdf: false,
  });
  assert.deepEqual(rows.get(ids[1]), { items: [], writable: false, supportsPdf: false });
  assert.equal((await readTallyMedia(ctx, productPhoto)).type, "image/jpeg");
  await assert.rejects(fetchTallyMedia(ctx, ids, true));
  await assert.rejects(readTallyMedia(ctx, voice));
  await assert.rejects(deleteTallyMedia(ctx, voice));
  await assert.rejects(uploadTallyMedia(ctx, entryID, draft));
  await assert.rejects(uploadTallyMedia(ctx, entryID, await preparePdf(pdfFile())));
  assert.deepEqual(batches, [100, 3]);
});

test("an interrupted product photo upload retries the same file without creating another product", async () => {
  const ctx = { ...context(), session: getWebSession()! };
  const change = inventoryChange(
    {
      kind: "product",
      name: "Test catalogue item",
      unit: "kg",
      sku: "",
      category: "",
      currency: "AFN",
      price_minor: 1200,
      cost_minor: 1000,
      opening_milli: 4000,
      low_milli: 0,
      archived: false,
    },
    entryID,
    0,
  );
  const upload = {
    id: productPhoto.id,
    kind: "image" as const,
    file: new Blob(["JPEG"], { type: "image/jpeg" }),
  };
  const submission = { change, photo: { previousId: null, draft: upload } };
  let existing: MediaItem | undefined;
  let writable = true;
  let productWrites = 0;
  const photoWrites: string[] = [];
  globalThis.fetch = (async (url, init) => {
    const path = String(url);
    if (path.endsWith("/inventory/product/" + entryID)) {
      productWrites++;
      assert.equal(init?.method, "PUT");
      return Response.json({ ...change, revision: 1 });
    }
    if (init?.method === "POST") {
      return Response.json({
        attachments: existing ? [existing] : [],
        writable_product_ids: writable ? [entryID] : [],
      });
    }
    const id = path.split("/").at(-1)!;
    assert.ok(path.endsWith(`/tally-attachments/product/${entryID}/${id}`));
    photoWrites.push(init!.method + ":" + id);
    if (init?.method === "DELETE") {
      assert.equal(id, existing?.id);
      existing = undefined;
      return new Response(null, { status: 204 });
    }
    assert.equal(new Headers(init?.headers).get("Content-Type"), "image/jpeg");
    assert.equal(await (init!.body as Blob).text(), "JPEG");
    if (photoWrites.length === 1) return new Response("", { status: 503 });
    existing = { ...productPhoto, id };
    return Response.json(existing);
  }) as typeof fetch;
  const place = { ...ctx, ledger: { vault_id: vaultID } as WebLedger };
  const first = await saveInventoryWithPhoto(place, submission);
  assert.ok(first.photoError);
  const confirmed = first.record;
  const retry = { ...submission, confirmed };
  assert.equal((await saveInventoryWithPhoto(place, retry)).photoError, undefined);
  assert.equal((await saveInventoryWithPhoto(place, retry)).photoError, undefined);
  const replacement = { ...upload, id: crypto.randomUUID() };
  const replace = { ...retry, photo: { previousId: upload.id, draft: replacement } };
  writable = false;
  assert.ok((await saveInventoryWithPhoto(place, replace)).photoError);
  writable = true;
  assert.equal((await saveInventoryWithPhoto(place, replace)).photoError, undefined);
  const remove = { ...retry, photo: { previousId: replacement.id, draft: null } };
  const staleRemoval = { ...retry, photo: { previousId: upload.id, draft: null } };
  assert.ok((await saveInventoryWithPhoto(place, staleRemoval)).photoError);
  assert.equal((await saveInventoryWithPhoto(place, remove)).photoError, undefined);
  assert.equal((await saveInventoryWithPhoto(place, remove)).photoError, undefined);
  assert.equal(productWrites, 1);
  assert.deepEqual(photoWrites, [
    "PUT:" + upload.id,
    "PUT:" + upload.id,
    "PUT:" + replacement.id,
    "DELETE:" + replacement.id,
  ]);
});

test("complete bill review reads up to 1000 entries per batch and preserves the legacy small query", async () => {
  const ids = Array.from({ length: 5000 }, () => crypto.randomUUID());
  const batches: string[][] = [];
  globalThis.fetch = (async (url, init) => {
    assert.ok(String(url).endsWith(billReview ? "/query" : "/query?include_pdf=true"));
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body.shared_ids, []);
    assert.equal(body.bill_review, body.private_ids.length > 100 ? true : undefined);
    batches.push(body.private_ids);
    return Response.json({ attachments: [], writable_private_ids: [], writable_shared_ids: [] });
  }) as typeof fetch;
  const ctx = { ...context(), scope: "private" as const };
  let billReview = true;
  const reviewed = await fetchTallyMedia(ctx, ids, true);
  assert.deepEqual([...reviewed.keys()], ids);
  assert.deepEqual(
    batches.splice(0).map((b) => b.length),
    [1000, 1000, 1000, 1000, 1000],
  );
  await fetchTallyMedia(ctx, ids.slice(0, 1100), true);
  assert.deepEqual(
    batches.splice(0).map((b) => b.length),
    [1000, 100],
  );
  billReview = false;
  await fetchTallyMedia(ctx, ids.slice(0, 101));
  assert.deepEqual(
    batches.map((b) => b.length),
    [100, 1],
  );
});

const pdfContents =
  "%PDF-1.7\nxref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 1 >>\nstartxref\n9\n%%EOF\n";
const pdfFile = () => new File([pdfContents], "private-receipt.pdf", { type: "application/pdf" });
for (const scope of ["private", "shared", "bill"] as const) {
  test(`${scope} PDF upload, lookup, download and removal use the correct target`, async () => {
    const ctx = { ...context(), scope };
    const pdf = await preparePdf(pdfFile());
    assert.equal(pdf.kind, "pdf");
    assert.equal(pdf.file.type, "application/pdf");
    assert.equal((pdf.file as File).name, undefined);
    const saved = {
      ...item,
      scope,
      id: pdf.id,
      kind: "pdf" as const,
      content_type: "application/pdf" as const,
      byte_size: pdf.file.size,
    };
    const methods: string[] = [];
    globalThis.fetch = (async (url, init) => {
      const path = `/v1/vaults/${vaultID}/tally-attachments/`;
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("Authorization"), "Bearer " + ctx.session!.session_jwt);
      assert.equal(init?.cache, "no-store");
      methods.push(init?.method ?? "GET");
      if (init?.method === "POST") {
        assert.ok(String(url).endsWith(path + "query?include_pdf=true"));
        assert.deepEqual(JSON.parse(String(init.body)), {
          private_ids: [],
          shared_ids: [],
          [scope + "_ids"]: [entryID],
        });
        return Response.json({
          supports_pdf: true,
          writable_private_ids: [],
          writable_shared_ids: [],
          writable_bill_ids: [],
          ["writable_" + scope + "_ids"]: [entryID],
          attachments: [saved, { ...item, scope: scope === "bill" ? "private" : "bill" }],
        });
      }
      assert.ok(String(url).endsWith(path + scope + "/" + entryID + "/" + pdf.id));
      if (init?.method === "PUT") {
        assert.equal(headers.get("Content-Type"), "application/pdf");
        assert.equal(init.body, pdf.file);
        return Response.json(saved);
      }
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      assert.match(headers.get("Accept")!, /application\/pdf/);
      return new Response(pdf.file);
    }) as typeof fetch;
    assert.deepEqual(await uploadTallyMedia(ctx, entryID, pdf), saved);
    const rows = await fetchTallyMedia(ctx, [entryID]);
    assert.deepEqual(rows.get(entryID), { writable: true, supportsPdf: true, items: [saved] });
    assert.equal(await (await readTallyMedia(ctx, saved)).text(), pdfContents);
    await deleteTallyMedia(ctx, saved);
    assert.deepEqual(methods, ["PUT", "POST", "GET", "DELETE"]);
  });
}

test("reject oversized, truncated or mislabeled PDFs and keep them out of public links", async () => {
  await assert.rejects(preparePdf(new File([pdfContents], "x.jpg", { type: "image/jpeg" })));
  await assert.rejects(preparePdf(new File([pdfContents.slice(0, -6)], "short.pdf")));
  await assert.rejects(preparePdf(new File([new Uint8Array(MAX_MEDIA_BYTES + 1)], "big.pdf")));
  const pdf = await preparePdf(pdfFile());
  const saved = {
    ...item,
    kind: pdf.kind,
    content_type: "application/pdf" as const,
    byte_size: pdf.file.size,
  };
  const invalid = new Blob([pdfContents.replace("xref", "xxxx")], { type: "application/pdf" });
  const ctx = context();
  let calls = 0;
  globalThis.fetch = (async (_, init) => {
    calls++;
    if (init?.method === "POST")
      return Response.json({ attachments: [saved], writable_shared_ids: [] });
    return new Response(invalid);
  }) as typeof fetch;
  await assert.rejects(uploadTallyMedia(ctx, entryID, { ...pdf, file: invalid }));
  await assert.rejects(fetchTallyMedia({ ...ctx, scope: "bill" }, [entryID], true));
  assert.equal(calls, 0);
  await assert.rejects(readTallyMedia(ctx, saved), /Invalid attachment/);
  await assert.rejects(fetchTallyMedia(ctx, [entryID], true), /Incomplete attachment/);
  assert.equal(calls, 2);
});

test("authenticated binary transfer, stable retry IDs and deletion rights", async () => {
  const ctx = context();
  const methods: string[] = [];
  globalThis.fetch = (async (url, init) => {
    assert.ok(
      String(url).endsWith(`/v1/vaults/${vaultID}/tally-attachments/shared/${entryID}/${item.id}`),
    );
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.redirect, "error");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("Authorization"), "Bearer " + ctx.session!.session_jwt);
    methods.push(init?.method ?? "GET");
    if (init?.method === "PUT") {
      assert.equal(init.body, draft.file);
      assert.equal(headers.get("Content-Type"), "audio/mp4");
      if (methods.length === 1) throw new Error("Lost upload response");
      return Response.json(item);
    }
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    return new Response(draft.file);
  }) as typeof fetch;
  await assert.rejects(uploadTallyMedia(ctx, entryID, draft));
  assert.deepEqual(await uploadTallyMedia(ctx, entryID, draft), item);
  assert.equal(await (await readTallyMedia(ctx, item)).text(), "abcd");
  await assert.rejects(deleteTallyMedia(ctx, { ...item, can_delete: false }));
  await deleteTallyMedia(ctx, item);
  assert.deepEqual(methods, ["PUT", "PUT", "GET", "DELETE"]);
});

test("draft scope, type and size validation fail before transport and stale replies are dropped", async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    login();
    return new Response(draft.file);
  }) as typeof fetch;
  const ctx = context();
  await assert.rejects(readTallyMedia({ ...ctx, scope: "private" }, item));
  await assert.rejects(uploadTallyMedia(ctx, entryID, { ...draft, kind: "image" }));
  await assert.rejects(
    uploadTallyMedia(ctx, entryID, {
      ...draft,
      file: new Blob([new Uint8Array(MAX_MEDIA_BYTES + 1)], { type: "audio/mp4" }),
    }),
  );
  assert.equal(calls, 0);
  await assert.rejects(readTallyMedia(ctx, item), { name: "AbortError" });
  await assert.rejects(deleteTallyMedia(ctx, item), { name: "AbortError" });
  assert.equal(calls, 1);
  assert.equal(
    voiceFormat((type) => type.includes("opus")),
    "audio/webm;codecs=opus",
  );
  assert.equal(
    voiceFormat(() => false),
    undefined,
  );
});
