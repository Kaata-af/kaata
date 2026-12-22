import { connectDemo } from "./client.mjs";

const { list, call, close } = await connectDemo();
try {
  const { chats } = await call("list_unanswered_chats");
  console.log("Kaata · Fictional conversations · " + (await list()).length + " MCP tools");
  console.table(
    chats.map(({ name, status, reason }) => ({ customer: name, status, reason: reason ?? "" })),
  );
  const { matches } = await call("search_messages", { query: "Kaata Gold" });
  const { id } = matches[0];
  const chat = await call("get_conversation", { id });
  console.log(chat.name + " · " + chat.messages.at(-1).text);
  console.log("Suggested reply · " + chat.draft.text);
  const result = await call("simulate_reply", { id, draftId: chat.draft.id, confirm: true });
  if (!result.simulated || result.delivered) throw new Error("Expected a simulation.");
  console.log("Reply simulated. Nothing was sent to WhatsApp.");
  const next = await call("check_inbox");
  console.log(
    "Next check · " +
      next.processed.length +
      " new chats · " +
      next.modelCallsAttempted +
      " model attempts",
  );
} finally {
  await close();
}
