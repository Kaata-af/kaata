import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { panelAction } from "./tools.mjs";

export async function openPanel(inbox) {
  const assets = new Map([
    ["/", ["text/html", readFileSync(new URL("panel.html", import.meta.url))]],
    ["/panel.css", ["text/css", readFileSync(new URL("panel.css", import.meta.url))]],
    ["/panel.js", ["text/javascript", readFileSync(new URL("panel.js", import.meta.url))]],
    ["/sample.wav", ["audio/wav", readFileSync(new URL("sample.wav", import.meta.url))]],
  ]);
  const server = createServer(async (req, res) => {
    function send(code, body, type = "application/json") {
      res.writeHead(code, {
        "Content-Type": type === "audio/wav" ? type : type + "; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      });
      res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
    }
    const host = "127.0.0.1:" + req.socket.localPort;
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== "http://" + host)
    )
      return send(403, { error: "Use the local inbox URL." });
    if (req.method === "GET") {
      const asset = assets.get(req.url);
      if (asset) return send(200, asset[1], asset[0]);
      if (req.url === "/api/inbox") return send(200, inbox.snapshot());
    }
    if (req.method !== "POST" || req.url !== "/api/action")
      return send(404, { error: "Unknown route." });
    if (
      req.headers.origin !== "http://" + host ||
      req.headers["content-type"]?.split(";")[0] !== "application/json"
    )
      return send(403, { error: "Use the local inbox." });
    try {
      let body = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 8192) return send(413, { error: "Request too large." });
      }
      const parsed = panelAction.safeParse(JSON.parse(body));
      if (!parsed.success) return send(400, { error: "Check the message and try again." });
      const { action, id, text, draftId } = parsed.data;
      switch (action) {
        case "check":
          await inbox.check();
          break;
        case "flag":
          inbox.flag(id);
          break;
        case "edit":
          inbox.edit(id, draftId, text);
          break;
        case "receive":
          inbox.receive(id, text);
          break;
        case "reply":
          await inbox.reply(id, draftId);
          break;
      }
      send(200, inbox.snapshot());
    } catch (error) {
      if (error instanceof SyntaxError) return send(400, { error: "Invalid JSON." });
      send(409, { error: error.message });
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { url: "http://127.0.0.1:" + server.address().port, close: () => server.close() };
}
