// These internal Pinlyx modules are locked to 0.1.0. Deliberately skip its CLI,
// environment parser, live adapters, disk stores and network listeners.
import { DemoAdapter } from "messaging-mcp/dist/demo.js";
import { ingestItems } from "messaging-mcp/dist/ingest.js";
import { MessagingService } from "messaging-mcp/dist/service.js";
import { MemoryStore } from "messaging-mcp/dist/store.js";
import { parse } from "unified-message";

const channel = "whatsapp";
const account = "kaata-fictional-number";
const scope = { channels: new Set([channel]), whatsappPhoneNumberId: account };

// No phone numbers or production identifiers in the pilot.
export const profiles = new Map([
  ["safa", { name: "Safa Market", plan: "Free" }],
  ["mina", { name: "Mina Stationery", plan: "Gold" }],
  ["aziz", { name: "Aziz Textiles", plan: "Free" }],
  ["atlas", { name: "Atlas Exchange", plan: "Free" }],
  ["noor", { name: "Noor Bakery", plan: "Free" }],
  ["gul", { name: "Gul Trading", plan: "Gold" }],
  ["sadaf", { name: "Sadaf Books", plan: "Free" }],
  ["omid", { name: "Omid Mobile", plan: "Free" }],
]);

export function createTransport(clock) {
  const store = new MemoryStore();
  const now = () => Math.floor(clock() / 1000) * 1000;
  const service = new MessagingService({
    store,
    now,
    demo: true,
    readOnly: false,
    adapters: new Map([[channel, new DemoAdapter(channel, account, "Kaata demo")]]),
  });

  function profile(id) {
    const entry = profiles.get(id);
    if (!entry) throw new Error("Choose an existing fictional conversation.");
    return entry;
  }

  // Replay Cloud API-shaped events locally, including duplicate deliveries.
  function receive(id, externalId, text, kind = "text", minutesAgo = 0) {
    const contact = profile(id);
    const value = {
      metadata: { phone_number_id: account },
      contacts: [{ wa_id: id, profile: { name: contact.name } }],
      messages: [
        {
          id: externalId,
          from: id,
          timestamp: String(now() / 1000 - minutesAgo * 60),
          type: kind,
          [kind]: kind === "text" ? { body: text } : { id: "sample-attachment" },
        },
      ],
    };
    const payload = {
      object: "whatsapp_business_account",
      entry: [{ changes: [{ field: "messages", value }] }],
    };
    return ingestItems(store, parse(channel, payload), scope).stored === 1;
  }

  function seedReply(id, text, minutesAgo) {
    store.addMessage({
      channel,
      conversationId: id,
      direction: "out",
      text,
      demo: true,
      timestamp: new Date(now() - minutesAgo * 60000).toISOString(),
      attachments: [],
    });
    store.markRead(channel, id);
  }

  receive("safa", "s1", "Can I keep different currencies in one account?", "text", 22);
  seedReply("safa", "Yes, Kaata keeps each currency’s balance separate.", 19);
  receive("safa", "s2", "How much is Kaata Gold?", "text", 1);
  receive("mina", "m1", "سلام", "text", 4);
  receive("mina", "m2", "چطور صورت حساب مشتری را PDF بگیرم؟", "text", 3);
  receive("aziz", "a1", "I already paid for Gold. Should I pay again?", "text", 6);
  receive("atlas", "v1", "", "audio", 12);
  receive("noor", "n1", "کاټا وړیا ده؟", "text", 18);
  receive("gul", "g1", "Where is the calculator?", "text", 32);
  receive("sadaf", "b1", "Is the customer ledger free?", "text", 60);
  seedReply("sadaf", "Yes, keeping ordinary customer accounts is free.", 57);
  receive("omid", "o1", "Gold price?", "text", 1500);

  return {
    profile,
    receive,
    search(query) {
      return service.searchMessages({ channel, query, limit: 50 }).results;
    },
    read(id) {
      const contact = profile(id);
      const thread = service.getConversation({ channel, conversationId: id, limit: 100 });
      const messages = thread.messages.map((m) => ({
        id: m.message_id,
        at: m.at,
        direction: m.direction,
        text: m.text ?? "",
        kind: m.attachments?.[0]?.type ?? "text",
      }));
      return {
        id,
        ...contact,
        messages,
        allowed:
          thread.can_message_now.allowed && now() - Date.parse(thread.last_inbound_at) < 86400000,
      };
    },
    async simulate(id, text) {
      profile(id);
      const result = await service.sendMessage({ channel, conversationId: id, text });
      if (!result.sent || !result.demo)
        throw new Error("Demo reply refused by the messaging rules.");
      store.markRead(channel, id);
      return result.message_id;
    },
  };
}
