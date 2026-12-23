// Local bookkeeping only. No messaging, database access, or customer text.
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { checkAccount } from "../whatsapp-listener/codex.mjs";
import { caseStates, renderReport } from "./report.mjs";

const marker = "<!-- kaata-sales-v1 -->";
const columns = [
  "[[Kaata/Sales/Home|Sales home]] · [[Kaata/Sales/Scoreboard|Scoreboard]]",
  "",
  "# Activity",
  "",
  "Kabul time · Managed by the sales ledger. Keep observations in Learning.",
  "",
  "| Event | Time | Topic | Outcome | Step |",
  "| --- | --- | --- | --- | --- |",
].join("\n");
const topics = "gold purchase status inventory support sync payment other".split(" ");
const outcomes = "claim sent greeting hold optout deleted human uncertain resolved".split(" ");
const replySteps = [
  "offer",
  "how-to-buy",
  "free-check",
  "ask-email",
  "demo",
  "resend",
  "answer",
  "clarify",
  "monthly",
  "annual",
];
const steps = [...replySteps, "invoice", "paid", "grant", "handoff", "stop", "no-action", "other"];

export const defaultDir = join(homedir(), "Documents", "Obsidian Vault", "Kaata", "Sales");
export function kabulTime(date = new Date()) {
  return new Date(date.getTime() + 270 * 60000).toISOString().slice(0, 16);
}

function minute(value) {
  const time = Date.parse(value + ":00Z");
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 16) !== value) {
    throw Error("Invalid Kabul date or time.");
  }
  return time / 60000;
}

function decode([key, at, topic, outcome, step, ...extra]) {
  const m = /^(K\d{4}[A-Z]?)-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)-[1-9]\d?$/.exec(key);
  if (
    !m ||
    extra.length ||
    !topics.includes(topic) ||
    !outcomes.includes(outcome) ||
    !steps.includes(step)
  ) {
    throw Error("Expected a case key, Kabul minute and approved categories only.");
  }
  const inbound = m[2] + "-" + m[3] + "-" + m[4] + "T" + m[5] + ":" + m[6];
  if (minute(at) < minute(inbound)) throw Error("Inbound time is in the future.");
  if (["paid", "grant"].includes(step) && outcome !== "resolved")
    throw Error("Only verified outcomes can record paid or granted access.");
  return { key, lead: m[1], inbound, at, topic, outcome, step };
}

// A single writer, exclusive creation for the lock, atomic replacement for each view.
function read(dir, name, fallback) {
  const file = join(dir, name + ".md");
  if (!existsSync(file)) return fallback;
  const text = readFileSync(file, "utf8").replaceAll("\r\n", "\n");
  if (!text.startsWith(marker + "\n"))
    throw Error("Unmanaged note at " + name + ".md. No overwrite.");
  return text.slice(marker.length + 1).trimEnd();
}

function put(dir, name, body) {
  if (read(dir, name, null) === body.trimEnd()) return;
  const file = join(dir, name + ".md");
  const temp = file + "." + randomUUID() + ".tmp";
  writeFileSync(temp, marker + "\n" + body.trimEnd() + "\n", { flag: "wx" });
  try {
    renameSync(temp, file);
  } finally {
    if (existsSync(temp)) unlinkSync(temp);
  }
}

export function load(dir) {
  if (!existsSync(join(dir, "Activity.md")) && existsSync(join(dir, "Scoreboard.md"))) {
    throw Error("Activity is missing. Restore it before continuing.");
  }
  const body = read(dir, "Activity", columns);
  if (body === columns) return [];
  if (!body.startsWith(columns + "\n")) throw Error("Unexpected activity header.");
  return body
    .slice(columns.length + 1)
    .split("\n")
    .map((row) => {
      if (!row.startsWith("| ") || !row.endsWith(" |")) throw Error("Malformed activity row.");
      return decode(row.slice(2, -2).split(" | "));
    });
}

function authorize(events, e) {
  const same = events.filter((v) => v.key === e.key);
  const prior = same.at(-1);
  if (same.some((v) => v.outcome === e.outcome && v.step === e.step)) return false;
  if (prior && prior.topic !== e.topic) throw Error("Topic differs for this key.");
  if (e.outcome === "claim") {
    if (!replySteps.includes(e.step)) throw Error("Only routine replies can be claimed.");
    const lead = events.filter((v) => v.lead === e.lead);
    if (
      prior ||
      ["optout", "claim", "uncertain", "hold", "human"].includes(
        caseStates(lead).get(e.lead)?.outcome,
      )
    ) {
      throw Error("Already handled or awaiting human review. Do not send.");
    }
    if (lead.some((v) => v.inbound > e.inbound) || minute(e.at) - minute(e.inbound) >= 1440) {
      throw Error("Stale customer message. Do not send.");
    }
    const sameMinute = lead.filter((v) => v.inbound === e.inbound);
    const sequence = (v) => Number(v.key.split("-").at(-1));
    const previous = Math.max(0, ...sameMinute.map(sequence));
    if (
      sequence(e) !== previous + 1 ||
      (previous &&
        !sameMinute.some(
          (v) => sequence(v) === previous && v.outcome === "sent" && v.at === e.inbound,
        ))
    ) {
      throw Error("Invalid same-minute turn. Verify the previous send before proceeding.");
    }
  }
  if (
    ["sent", "uncertain"].includes(e.outcome) &&
    (prior?.outcome !== "claim" ||
      prior.step !== e.step ||
      events.findLast((v) => v.lead === e.lead) !== prior)
  ) {
    throw Error("No matching open claim. Reconcile in the original chat.");
  }
  return true;
}

function health(dir) {
  const current = read(dir, "Health", "");
  const last = current.match(/Last attempt · (\S+) · (\S+)/);
  return {
    last: last?.[1] ?? null,
    result: last?.[2] ?? null,
    good: current.match(/Last successful check · (\d\S+)/)?.[1] ?? null,
  };
}

function save(dir, events, today) {
  const rows = events.map(
    (v) => "| " + [v.key, v.at, v.topic, v.outcome, v.step].join(" | ") + " |",
  );
  put(dir, "Activity", [columns, ...rows].join("\n"));
  put(dir, "Scoreboard", renderReport(events, today));
}

// Optional initial history comes from verified sends, without inventing earlier claims.
export function initialize(dir, rows = [], today = kabulTime().slice(0, 10)) {
  const lock = join(dir, ".sales-writer.lock");
  writeFileSync(lock, today, { flag: "wx" });
  try {
    if (["Activity", "Scoreboard", "Health"].some((n) => existsSync(join(dir, n + ".md"))))
      throw Error("Sales ledger already exists.");
    const entries = rows.map(decode);
    if (
      new Set(entries.map((e) => e.key)).size !== entries.length ||
      entries.some((e) => e.outcome === "claim")
    )
      throw Error("Invalid history.");
    save(
      dir,
      entries.sort((a, b) => a.at.localeCompare(b.at)),
      today,
    );
  } finally {
    unlinkSync(lock);
  }
}

export function run(dir, args, at = kabulTime()) {
  minute(at);
  const lock = join(dir, ".sales-writer.lock");
  writeFileSync(lock, at, { flag: "wx" });
  try {
    const [cmd, ...params] = args;
    if (!existsSync(join(dir, "Activity.md")))
      throw Error("Initialize or restore the sales ledger first.");
    const events = load(dir);
    const today = at.slice(0, 10);
    const state = health(dir);
    if (cmd === "status" && !params.length) {
      const latest = caseStates(events);
      const held = [...latest.values()]
        .filter((v) => ["hold", "claim", "uncertain", "human"].includes(v.outcome))
        .map((v) => v.key);
      const learning = readFileSync(join(dir, "Learning.md"), "utf8");
      const review = [...new Set(events.map((v) => v.at.slice(0, 10)))].filter(
        (d) => d < today && !learning.includes("## Review " + d),
      );
      return { at, ...state, held, review };
    }
    if (
      cmd === "finish" &&
      params.length === 1 &&
      ["ok", "blocked", "budget", "partial", "checking"].includes(params[0])
    ) {
      const result = params[0];
      // Keep the start of the scan as the next cutoff. A new message may have
      // arrived while a different chat was being handled.
      const since = state.result === "checking" && state.last ? state.last : at;
      const good = result === "ok" ? since : state.good;
      put(
        dir,
        "Health",
        [
          "[[Kaata/Sales/Home|Sales home]]",
          "",
          "# Inbox coverage",
          "",
          "Kabul time. A successful check records the start of the last completed scan. The next scan overlaps it to pick up messages received while answering.",
          "",
          "Last attempt · " + at + " · " + result,
          "",
          "Last successful check · " + (good ?? "pending"),
          "",
          "If the last success is more than two intervals old, inspect the scheduled task and WhatsApp before relying on coverage.",
        ].join("\n"),
      );
      if (result !== "checking") put(dir, "Scoreboard", renderReport(events, today));
      return { at, result, good };
    }
    if (cmd === "case" && params.length === 1 && /^K\d{4}[A-Z]?$/.test(params[0]))
      return events.filter((e) => e.lead === params[0]).slice(-10);
    if (cmd !== "record" || params.length !== 4)
      throw Error("Use status, case LEAD, record KEY TOPIC OUTCOME STEP, or finish RESULT.");
    const [key, topic, outcome, step] = params;
    const entry = decode([key, at, topic, outcome, step]);
    if (!authorize(events, entry)) return { key, result: "duplicate", send: false };
    events.push(entry);
    save(dir, events, today);
    return { key, result: outcome, send: outcome === "claim" };
  } finally {
    unlinkSync(lock);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const dir = process.env.KAATA_SALES_DIR || defaultDir;
    const args = process.argv.slice(2);
    if (args[0] === "tick") {
      const snapshot = run(dir, ["status"]);
      let budget;
      try {
        budget = await checkAccount();
      } catch (error) {
        run(dir, ["finish", "budget"]);
        console.log(
          JSON.stringify({ proceed: false, previous: snapshot.result, reason: error.message }),
        );
        process.exitCode = 2;
      }
      if (budget) {
        run(dir, ["finish", "checking"]);
        console.log(JSON.stringify({ ...snapshot, ...budget, proceed: true }));
      }
    } else {
      console.log(JSON.stringify(run(dir, args)));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
