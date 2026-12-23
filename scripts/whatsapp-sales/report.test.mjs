import assert from "node:assert/strict";
import test from "node:test";
import { renderReport } from "./report.mjs";

const today = "2026-01-03";
function event(change = {}) {
  return {
    key: "K1000-20260103-0900-1",
    lead: "K1000",
    inbound: today + "T09:00",
    at: today + "T09:05",
    topic: "gold",
    outcome: "sent",
    step: "offer",
    ...change,
  };
}

test("empty report has no invented leads or conversion rate", () => {
  const report = renderReport([], today);
  assert.ok(report.includes("| Today | 0 | 0 | — | 0 | 0 | 0 |"));
  assert.match(report, /No sales inquiries/);
  assert.doesNotMatch(report, /NaN|undefined|Infinity/);
});

test("time windows use Kabul dates, include six previous days and deduplicate first sends", () => {
  const older = { inbound: "2025-12-27T23:59", key: "K1000-20251227-2359-1" };
  const report = renderReport(
    [
      event({
        lead: "K2222",
        key: "K2222-20251227-2359-1",
        inbound: older.inbound,
        at: older.inbound,
      }),
      event({ ...older, at: "2025-12-28T00:01" }),
      event({ outcome: "claim", at: today + "T09:02" }),
      event({ ...older, at: today + "T09:03" }),
      event({ text: "DO NOT STORE" }),
      event({ at: today + "T09:25" }),
      event({ lead: "K3333", at: "2026-01-04T08:00" }),
    ],
    today,
  );
  assert.ok(report.includes("| Today | 1 | 1 | 5 min | 0 | 0 | 0 |"));
  assert.ok(report.includes("| Last 7 days | 1 | 2 | 3.5 min | 0 | 0 | 0 |"));
  assert.ok(report.includes("gold **1**"));
  assert.doesNotMatch(report, /DO NOT STORE|K3333/);
});

test("a claim, invoice or complimentary grant is never payment and support does not dilute sales", () => {
  const report = renderReport(
    [
      event({ outcome: "claim", step: "annual" }),
      event(),
      event({ step: "monthly", outcome: "hold" }),
      event({ step: "invoice", outcome: "resolved" }),
      event({ step: "paid", outcome: "resolved" }),
      event({ step: "paid", outcome: "resolved" }),
      event({ lead: "K1000B", key: "K1000B-20260103-0900-1", step: "grant", outcome: "resolved" }),
      event({ lead: "K2000", topic: "payment", step: "handoff", outcome: "hold" }),
      event({ lead: "K3000", topic: "status", step: "paid", outcome: "resolved" }),
      event({ lead: "K4000", topic: "support", step: "invoice", outcome: "uncertain" }),
    ],
    today,
  );
  assert.ok(report.includes("| Today | 5 | 1 | 5 min | 1 | 1 | 2 |"));
  assert.ok(report.includes("**1/2 (50%)** chose a plan. **1/2 (50%)** paid."));
  assert.equal(report.split("| K1000 |").length, 2);
  assert.match(report, /Payment verified/);
  assert.match(report, /Pipeline · 2 to check/);
  assert.match(report, /Owner review/);
  assert.match(report, /Verify send before retry/);
});

test("a later deletion does not cancel a prior opt-out", () => {
  const report = renderReport(
    [
      event({ outcome: "optout", step: "stop" }),
      event({ key: "K1000-20260103-0900-2", outcome: "deleted", step: "no-action" }),
    ],
    today,
  );
  assert.match(report, /Do not contact/);
  assert.doesNotMatch(report, /Deleted · leave alone/);
});

function milestone(lead, at, outcome, step) {
  return event({
    lead,
    at,
    inbound: at,
    outcome,
    step,
    key: lead + "-" + at.replace(/[-:]/g, "").replace("T", "-") + "-1",
  });
}

test("the first real offer owns the chat and each completed window counts a lead once", () => {
  const report = renderReport(
    [
      milestone("K0001", "2025-12-25T23:00", "claim", "offer"),
      milestone("K0001", "2025-12-25T23:01", "greeting", "offer"),
      milestone("K0001", "2025-12-25T23:05", "sent", "offer"),
      milestone("K0002", "2025-12-26T02:30", "sent", "how-to-buy"),
      milestone("K0002", "2025-12-26T03:00", "greeting", "offer"),
      milestone("K0001", "2025-12-26T23:00", "hold", "monthly"),
      milestone("K0001", "2025-12-26T23:00", "resolved", "monthly"),
      milestone("K0002", "2025-12-27T02:30", "sent", "annual"),
      milestone("K0001", "2026-01-01T23:00", "resolved", "paid"),
      milestone("K0001", "2026-01-01T23:00", "resolved", "paid"),
      milestone("K0002", "2026-01-02T02:30", "resolved", "paid"),
    ],
    today,
  );
  assert.ok(report.includes("| Automatic greeting | 1 | 1/1 | 0 | 1/1 | 0 |"));
  assert.ok(report.includes("| Direct offer | 1 | 0/1 | 0 | 0/1 | 0 |"));
});

test("Kabul midnight closes only complete windows, excluding claims and today's activity", () => {
  const report = renderReport(
    [
      milestone("K0001", "2025-12-26T00:00", "claim", "offer"),
      milestone("K0002", "2025-12-27T00:00", "sent", "offer"),
      milestone("K8003", "2025-12-27T00:01", "sent", "offer"),
      milestone("K0004", "2026-01-02T00:00", "sent", "offer"),
      milestone("K0005", "2026-01-02T00:01", "greeting", "offer"),
      milestone("K0005", "2026-01-02T00:02", "sent", "monthly"),
      milestone("K8003", "2026-01-02T10:00", "resolved", "paid"),
      milestone("K0006", "2026-01-03T00:00", "sent", "offer"),
    ],
    today,
  );
  assert.ok(report.includes("| Direct offer | 3 | 0/3 | 0 | 0/1 | 2 |"));
  assert.ok(report.includes("| Automatic greeting | 1 | — | 1 | — | 1 |"));
});

test("outstanding claims and opt-outs remain visible even outside the week", () => {
  const report = renderReport(
    ["optout", "claim", "human", "deleted"].map((outcome, i) =>
      event({
        lead: "K200" + i,
        outcome,
        step: "no-action",
        inbound: "2025-11-01T11:02",
        at: "2025-11-01T11:03",
      }),
    ),
    today,
  );
  assert.match(report, /Pipeline · 1 to check/);
  assert.ok(report.indexOf("| K2001 |") < report.indexOf("| K2000 |"));
  assert.match(report, /Do not contact/);
  assert.match(report, /Deleted · leave alone/);
  assert.match(report, /Human handling/);
  assert.ok(report.includes("| Last 7 days | 0 | 0 | — | 0 | 0 | 0 |"));
});
