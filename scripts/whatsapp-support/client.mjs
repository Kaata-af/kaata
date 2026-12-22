import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

export async function connectDemo() {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("server.mjs", import.meta.url)), "--demo"],
  });
  const client = new Client({ name: "kaata-demo-client", version: "0.1.0" });
  await client.connect(transport);
  return {
    close: () => client.close(),
    list: async () => (await client.listTools()).tools.map((t) => t.name),
    async call(name, args = {}) {
      const result = await client.callTool({ name, arguments: args });
      const output = result.content[0].text;
      if (result.isError) throw new Error(output);
      const response = JSON.parse(output);
      if (response.demo !== true) throw new Error("Expected a fictional response.");
      return response;
    },
  };
}
