import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Inbox, watch } from "./inbox.mjs";
import { createServer } from "./tools.mjs";
import { openPanel } from "./panel.mjs";

const flags = new Set(process.argv.slice(2));
const model = flags.has("--codex");
const panelOnly = flags.has("--panel-only");
const panel = panelOnly || flags.has("--panel");
const allowed = ["--demo", "--watch", "--panel", "--panel-only", "--codex"];
if (
  !flags.has("--demo") ||
  [...flags].some((flag) => !allowed.includes(flag)) ||
  (panel && model) ||
  (panelOnly && flags.has("--panel"))
) {
  console.error("Usage: node server.mjs --demo [--watch] [--panel | --panel-only | --codex]");
  process.exit(2);
}

const refine = model ? (await import("../whatsapp-listener/codex.mjs")).refineFAQ : undefined;
const inbox = new Inbox({ refine });
// Never spend allowance on the seed inbox, even if --codex is supplied.
await inbox.check({ useModel: false });
const ui = panel ? await openPanel(inbox) : null;
if (ui) console.error("Kaata fictional inbox · Open " + ui.url + " · Ctrl+C to stop");
const stopTimer = flags.has("--watch")
  ? watch(inbox, () => console.error("Local inbox check skipped."))
  : null;

function close() {
  stopTimer?.();
  ui?.close();
}

if (!panelOnly) {
  const server = createServer(inbox);
  server.server.onclose = close;
  process.stdin.once("end", close);
  await server.connect(new StdioServerTransport());
}
process.once("SIGINT", () => {
  close();
  process.exit(0);
});
process.once("SIGTERM", () => {
  close();
  process.exit(0);
});
