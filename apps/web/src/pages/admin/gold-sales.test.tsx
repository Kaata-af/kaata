import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AdminTokenContext,
  ConflictError,
  getGoldSalesContact,
  goldSalesContactKey,
  saveGoldSalesContact,
  type GoldSalesContact,
} from "./api";
import { GoldSales } from "./GoldSales";

const settings: GoldSalesContact = {
  destination: "telegram",
  whatsapp_e164: "+93781696644",
  telegram_username: "kaata_sales",
  message: "Hello, I’d like Gold.",
  monthly_message: "Please send me a monthly Gold invoice.",
  yearly_message: "Please send me a yearly Gold invoice.",
  help_message: "سلام، در مورد گولد کمک می‌خواهم.",
  revision: 4,
};

test("the sales settings editor shows all destinations and separate monthly and yearly drafts", () => {
  const client = new QueryClient();
  client.setQueryData(goldSalesContactKey("test"), settings);
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AdminTokenContext.Provider value="test">
        <GoldSales />
      </AdminTokenContext.Provider>
    </QueryClientProvider>,
  );
  client.clear();
  assert.match(html, /option value="website">Website subscription page/);
  assert.match(html, /option value="whatsapp">WhatsApp/);
  assert.match(html, /option value="telegram" selected="">Telegram/);
  assert.ok(html.includes(settings.telegram_username));
  assert.ok(html.includes(settings.message));
  assert.match(html, /for="gold-sales-monthly_message"[^>]*>Monthly invoice message/);
  assert.match(html, /for="gold-sales-yearly_message"[^>]*>Yearly invoice message/);
  assert.ok(html.includes(settings.monthly_message));
  assert.ok(html.includes(settings.yearly_message));
  assert.ok(html.includes(settings.help_message));
});

test("saving sends the destination and drafts with the current settings revision", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (input, options) => {
      assert.ok(String(input).endsWith("/v1/admin/pro/sales-contact"));
      assert.equal(options?.method, "PUT");
      assert.deepEqual(JSON.parse(String(options?.body)), settings);
      return Response.json({ ...settings, revision: 5 });
    };
    assert.deepEqual(await saveGoldSalesContact("test", settings), { ...settings, revision: 5 });

    globalThis.fetch = async () =>
      Response.json({ error: "Reload the current settings before saving." }, { status: 409 });
    await assert.rejects(saveGoldSalesContact("test", settings), ConflictError);
  } finally {
    globalThis.fetch = original;
  }
});

test("older settings use blank plan drafts and website by default", async () => {
  const original = globalThis.fetch;
  const { whatsapp_e164, message, revision } = settings;
  try {
    globalThis.fetch = async () => Response.json({ whatsapp_e164, message, revision });
    assert.deepEqual(await getGoldSalesContact("test"), {
      whatsapp_e164,
      message,
      revision,
      destination: "website",
      telegram_username: "",
      monthly_message: "",
      yearly_message: "",
      help_message: "",
    });

    globalThis.fetch = async () => Response.json({ ...settings, telegram_username: "" });
    await assert.rejects(getGoldSalesContact("test"), /Gold sales settings were incomplete/);
  } finally {
    globalThis.fetch = original;
  }
});
