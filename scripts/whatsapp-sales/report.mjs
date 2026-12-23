// Timestamps in the ledger are Kabul wall times, independent of the machine's zone.
const minute = (stamp) => Date.parse(stamp + "+04:30") / 60000;
const day = (event) => event.at.slice(0, 10);
const distinct = (rows) => new Set(rows.map((row) => row.lead)).size;
const paid = (row) => row.outcome === "resolved" && row.step === "paid";
const invoiced = (row) => ["sent", "resolved"].includes(row.outcome) && row.step === "invoice";
const chosen = (row) =>
  ["sent", "hold", "human", "resolved"].includes(row.outcome) &&
  ["monthly", "annual"].includes(row.step);
const directOffer = (row) => row.outcome === "sent" && ["offer", "how-to-buy"].includes(row.step);
const greetingOffer = (row) => row.outcome === "greeting" && row.step === "offer";

// A new event on one turn must never silently release a different turn's hold.
export function caseStates(events) {
  const latest = new Map();
  const pending = new Map();
  for (const row of events) {
    if (latest.get(row.lead)?.outcome === "optout") continue;
    latest.set(row.lead, row);
    if (["claim", "uncertain", "hold", "human"].includes(row.outcome)) pending.set(row.key, row);
    if (["sent", "resolved"].includes(row.outcome)) pending.delete(row.key);
  }
  for (const row of pending.values()) {
    if (latest.get(row.lead)?.outcome !== "optout") latest.set(row.lead, row);
  }
  return latest;
}

function medianReplyTime(replies) {
  const delays = replies
    .map((reply) => minute(reply.at) - minute(reply.inbound))
    .filter((delay) => delay >= 0)
    .sort((a, b) => a - b);
  if (!delays.length) return "—";
  const mid = Math.floor(delays.length / 2);
  const median = delays.length % 2 ? delays[mid] : (delays[mid - 1] + delays[mid]) / 2;
  return median + " min";
}

function activity(label, events, replies) {
  return [
    label,
    distinct(events),
    replies.length,
    medianReplyTime(replies),
    distinct(events.filter(chosen)),
    distinct(events.filter(invoiced)),
    distinct(events.filter(paid)),
  ].join(" | ");
}

function conversion(events) {
  const prospects = new Set();
  const choices = new Set();
  const buyers = new Set();
  for (const row of events) {
    if (
      row.topic === "gold" ||
      row.topic === "purchase" ||
      directOffer(row) ||
      greetingOffer(row) ||
      chosen(row) ||
      invoiced(row)
    ) {
      prospects.add(row.lead);
    }
    if (chosen(row)) choices.add(row.lead);
    if (paid(row) && prospects.has(row.lead)) buyers.add(row.lead);
  }
  if (!prospects.size) return "No sales inquiries recorded yet.";
  const rate = (n) => `${n}/${prospects.size} (${Math.round((100 * n) / prospects.size)}%)`;
  return `**${rate(choices.size)}** chose a plan. **${rate(buyers.size)}** paid.`;
}

function offerPerformance(events, today) {
  // Half-open windows let a deadline exactly at midnight close with yesterday's data.
  const cutoff = minute(today + "T00:00");
  const offers = new Map();
  for (const row of events) {
    if (day(row) >= today) continue;
    if (!offers.has(row.lead) && (directOffer(row) || greetingOffer(row))) {
      offers.set(row.lead, { start: minute(row.at), automatic: greetingOffer(row) });
    }
    const offer = offers.get(row.lead);
    if (!offer) continue;
    if (chosen(row)) offer.choice ??= minute(row.at);
    if (paid(row)) offer.payment ??= minute(row.at);
  }

  function result(group, field, duration) {
    const mature = group.filter((offer) => offer.start + duration <= cutoff);
    const hits = mature.filter((offer) => offer[field] < offer.start + duration).length;
    return [mature.length ? `${hits}/${mature.length}` : "—", group.length - mature.length];
  }
  function summarize(label, automatic) {
    const group = [...offers.values()].filter((offer) => offer.automatic === automatic);
    const choices = result(group, "choice", 1440);
    const payments = result(group, "payment", 7 * 1440);
    return `| ${[label, group.length, ...choices, ...payments].join(" | ")} |`;
  }
  return [summarize("Direct offer", false), summarize("Automatic greeting", true)];
}

function nextStep(row) {
  if (paid(row)) return "Payment verified";
  if (row.outcome === "sent") {
    if (invoiced(row)) return "Await payment";
    if (row.step === "offer" || row.step === "how-to-buy") return "Await plan";
    if (row.step === "ask-email") return "Await account";
    if (chosen(row)) return "Check billing";
    return "Await reply";
  }
  return {
    greeting: "Greeting sent · await plan",
    claim: "Check in-flight reply",
    uncertain: "Verify send before retry",
    hold: "Owner review",
    human: "Human handling",
    optout: "Do not contact",
    deleted: "Deleted · leave alone",
    resolved: "Resolved",
  }[row.outcome];
}

/** Read-only view of validated ledger events in chronological order. */
export function renderReport(events, today) {
  const start = new Date(Date.parse(today) - 6 * 86400000).toISOString().slice(0, 10);
  const rows = events.filter((row) => day(row) <= today);
  const week = rows.filter((row) => day(row) >= start);
  const isToday = (row) => day(row) === today;
  const latest = caseStates(rows);
  const firstReply = new Map();
  for (const row of rows) {
    if (row.outcome === "sent" && !firstReply.has(row.key)) firstReply.set(row.key, row);
  }
  const replies = [...firstReply.values()].filter((row) => day(row) >= start);
  const review = (row) => ["hold", "uncertain", "claim"].includes(row.outcome);
  const pipeline = [...latest.values()].sort(
    (a, b) => Number(review(b)) - Number(review(a)) || b.at.localeCompare(a.at),
  );
  const topics = Object.groupBy(week, (row) => row.topic);
  const mix = Object.entries(topics)
    .map(([topic, group]) => [topic, distinct(group)])
    .sort(([a, n], [b, m]) => m - n || a.localeCompare(b))
    .map(([topic, count]) => `${topic} **${count}**`);

  return [
    "# WhatsApp sales",
    "",
    `[[Kaata/Sales/Home|Sales home]] · ${today} · Kabul`,
    "",
    "## Activity",
    "",
    "| Period | Chats | Replies | Median wait | Chose plan | Invoiced | Verified paid |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    `| ${activity("Today", week.filter(isToday), replies.filter(isToday))} |`,
    `| ${activity("Last 7 days", week, replies)} |`,
    "",
    "Counts use distinct chats by event date. Each inbound request contributes its first confirmed reply and wait time once, on the reply date.",
    "",
    "**Topics over 7 days** · " + (mix.join(" · ") || "No activity"),
    "",
    "## Sales conversion to date",
    "",
    conversion(rows),
    "",
    "A chat enters the sales group at its first Gold or purchase inquiry, offer, plan choice or invoice. Only verified payments from that point count toward conversion. Support alone stays separate.",
    "",
    "## Results by first offer",
    "",
    "| First offer | Chats | Chose plan in 24h | Pending 24h | Paid in 7 days | Pending 7 days |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
    ...offerPerformance(rows, today),
    "",
    "Through yesterday in Kabul. Each fraction counts results before the deadline among chats with a complete window. A dash means no window has closed yet.",
    "",
    `## Pipeline · ${pipeline.filter(review).length} to check`,
    "",
    "Open holds and opt-outs take priority over the latest activity. Check the original conversation before acting. Silence requires no follow-up.",
    "",
    "| Chat | Last activity | Topic | Step | Status |",
    "| --- | --- | --- | --- | --- |",
    ...pipeline.map(
      (row) =>
        `| ${row.lead} | ${row.at.replace("T", " ")} | ${row.topic} | ${row.step} | ${nextStep(row)} |`,
    ),
    "",
  ].join("\n");
}
