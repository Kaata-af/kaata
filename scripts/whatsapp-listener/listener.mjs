import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkAccount, draftReply } from "./codex.mjs";

export function parseNumbers(input) {
  const numbers = input
    .split(",")
    .map((n) => n.replace(/[\s()\u200e\u200f\u202a-\u202e\u2066-\u2069-]/gu, ""));
  if (!numbers.every((n) => /^\+[1-9][0-9]{7,14}$/.test(n))) {
    throw new Error("Enter full international numbers starting with +, separated by commas.");
  }
  return [...new Set(numbers)];
}

// Redaction is best effort. Some notification previews need a human instead.
export function cleanPreview(body) {
  if (typeof body !== "string" || !body.trim()) return null;
  const text = body.trim();
  if (
    /(?:\b(?:otp|pin|password|passcode|code|verification)\b|رمز|کود تأیید|کد تایید|پټنوم|کوډ)/iu.test(
      text,
    ) ||
    /^(?:[📷🎤📸🎙🖼\s\ufe0f]*)(?:photo|image|video|document|audio|voice (?:message|note)|sticker|عکس|پیام صوتی)(?:\s*\(?[\d:]+\)?)?$/iu.test(
      text,
    )
  )
    return null;
  const redacted = text
    .replace(/https?:\/\/\S+|www\.\S+|\S+@\S+|\+?(?:\p{Nd}[\s().,-]*){5,}/giu, " [private] ")
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /[\p{L}\p{N}]/u.test(redacted.replaceAll("[private]", "")) ? redacted : null;
}

// No model timer. Each buyer gets one batch after eight seconds of silence.
export class Batches {
  #seen = new Set();
  #pending = new Map();
  constructor(size, onBatch) {
    this.size = size;
    this.onBatch = onBatch;
  }
  push({ key, index, body }) {
    if (!Number.isInteger(index) || index < 0 || index >= this.size || !key || this.#seen.has(key))
      return;
    this.#seen.add(key);
    if (this.#seen.size > 1024) this.#seen.delete(this.#seen.values().next().value);
    const batch = this.#pending.get(index) ?? { previews: [], review: false };
    const text = cleanPreview(body);
    if (!text || batch.previews.length >= 6) batch.review = true;
    else if (text !== batch.previews.at(-1)) batch.previews.push(text);
    clearTimeout(batch.timer);
    batch.timer = setTimeout(() => {
      this.#pending.delete(index);
      this.onBatch(index, batch.review ? null : batch.previews);
    }, 8000);
    this.#pending.set(index, batch);
  }
  stop() {
    for (const batch of this.#pending.values()) clearTimeout(batch.timer);
    this.#pending.clear();
  }
}

const ps = join(
  process.env.SystemRoot ?? "C:\\Windows",
  "System32/WindowsPowerShell/v1.0/powershell.exe",
);
const args = [
  "-NoProfile",
  "-NonInteractive",
  "-File",
  fileURLToPath(new URL("./windows.ps1", import.meta.url)),
];

async function listen(draft) {
  if (!process.stdin.isTTY) throw new Error("Start the listener from an interactive terminal.");
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  let numbers;
  try {
    console.log(
      draft
        ? "Draft mode sends matching previews to Codex for review. Nothing is sent to WhatsApp."
        : "Alerts only. No Codex requests.",
    );
    numbers = parseNumbers(
      await prompt.question("Watch these WhatsApp numbers (+country code, comma separated) > "),
    );
  } finally {
    prompt.close();
  }
  const child = spawn(ps, args, { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: child.stdout });
  let stopped = false;
  let queue = Promise.resolve();
  let attempts = 0;
  const batches = new Batches(numbers.length, (index, messages) => {
    const label = "WhatsApp ending " + numbers[index].slice(-4);
    console.log(new Date().toLocaleTimeString(), label, "· New alert");
    if (!draft) return;
    if (!messages || attempts >= 10) {
      console.log(label, "· Check the chat manually. Preview unsuitable or session limit reached.");
      return;
    }
    attempts++;
    queue = queue
      .then(async () => {
        if (stopped) return;
        const reply = await draftReply(messages);
        if (!stopped)
          console.log(label, "· For review only\n" + reply.replace(/[\p{Cc}\p{Cf}]/gu, " "));
      })
      .catch((error) => console.error(label, error.message));
  });
  const stop = () => {
    stopped = true;
    batches.stop();
    child.kill();
  };
  process.once("SIGINT", stop);
  process.once("exit", stop);
  child.on("error", () => {
    console.error("Could not start Windows PowerShell.");
    process.exitCode = 1;
    stop();
  });
  child.stdin.on("error", stop);
  child.stdin.end(JSON.stringify({ numbers, parent: process.pid, draft }) + "\n");
  try {
    for await (const line of lines) {
      if (line === "ready")
        console.log("Watching", numbers.length, "chat(s). Press Ctrl+C to stop.");
      else {
        try {
          batches.push(JSON.parse(line));
        } catch {
          console.error("Skipped an invalid notification.");
        }
      }
    }
    if (!stopped) throw new Error("Windows listener exited.");
  } finally {
    stop();
    await queue;
  }
}

async function main(flags) {
  const draft = flags.includes("--draft");
  const actions = flags.filter((flag) => flag !== "--draft");
  const mode = actions[0];
  if (actions.length !== 1 || !["--demo", "--check", "--listen"].includes(mode)) {
    throw new Error(
      "Usage: node scripts/whatsapp-listener/listener.mjs --check|--demo|--listen [--draft]",
    );
  }
  if (mode === "--demo") {
    const demo = new Batches(1, async (_, messages) => {
      console.log(
        "One synthetic batch from",
        messages.length,
        "messages. WhatsApp was not opened.",
      );
      if (draft) {
        try {
          console.log("Sample draft:", await draftReply(messages));
        } catch (error) {
          console.error(error.message);
          process.exitCode = 1;
        }
      }
    });
    demo.push({ index: 0, key: "a", body: "Hello" });
    demo.push({ index: 0, key: "a", body: "Hello" });
    demo.push({ index: 0, key: "b", body: "How much does a month of Kaata Gold cost?" });
    console.log("Grouping synthetic alerts for 8 seconds…");
    return;
  }
  if (process.platform !== "win32")
    throw new Error("WhatsApp notification access requires Windows.");
  if (mode === "--check") {
    const result = spawnSync(ps, [...args, "-Check"], {
      stdio: "inherit",
      windowsHide: true,
      timeout: 20000,
    });
    if (result.status !== 0) throw new Error("Windows notification check failed.");
    if (draft)
      console.log(
        "ChatGPT Pro CLI access confirmed. Used allowance:",
        (await checkAccount()).usedPercent + "%",
      );
    return;
  }
  await listen(draft);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
